# Per-account usage

How much each signed-in user uses Bldrs, how loads perform for them, and how
many accounts hit each limit, recorded against the account on our own
server. Google Analytics gets only counts, under one fixed client id, and
never anything per user.

It is the signed-in half of the move off browser-side GA (owner, 2026-11-25):
- #2354 removes GA from the page;
- #2355 sends a cookieless, anonymous count of every model open
  (`model_open_count`, [model-open-counts.md](model-open-counts.md));
- this doc covers signed-in users, recorded per account.

## Why, and on what footing

The owner wants to see, per account:
- how much each user uses Bldrs;
- how it performs for them (load times, failures, empty models);
- how many users reach each limit.

The anonymous count can't answer any of that: it has no account and no
timings.

**The legal footing is legitimate interest** in providing and improving the
service. It is disclosed in the privacy policy's "Your account’s usage."
paragraph (`src/pages/Privacy.jsx` and `marketing/src/app/privacy/page.tsx`,
kept word for word alike by `Privacy.test.jsx`), and the Profile menu has an
opt-out that is easy to find. Signing in already stores what sign-in strictly
needs, and this adds nothing to the device, so no cookie consent is involved.
That is why a report is sent whatever the visitor chose about analytics, and
why the report carries no `consent` field, unlike #2355's.

## What is recorded

Everything is a closed enum, a bounded integer or a server timestamp. The
schema is `src/privacy/accountUsageReport.js`, shared by the page and the
function, and the function refuses (400) any body that isn't exactly one of
its shapes. **No file name, path, URL, content id or free text can be
stored**, because no field can hold one.

### A load report, per real model open

Sent from `Containers/modelOpenEvents.js#reportModelOpened`, beside
`real_model_open` and `model_open_count`. It uses the same `isRealModelOpen`
gate (never the demo) and fires once per open (a theme toggle's reload is not
a new open).

| Field | Values | From |
|---|---|---|
| `content_type`, `size_bucket`, `source`, `open_kind`, `form_factor` | #2355's enums, imported from `modelOpenCountReport.js` so the two can't divide opens differently | `app/modelOpenCount.js#modelOpenSource`, `loadAnalytics#bucketFileSize` |
| `load_outcome` | `displayed` \| `no_geometry` \| `unusable` | quotas.md §"Load outcome" |
| `cache_hit` | `true` \| `false` | `stats_cacheHit` |
| `tier` | `free` \| `pro` | the page's reading of the token (`proStatus.js`). Only analytics rides on it, so the server takes the page's word rather than pay a Management API read per open |
| `loadTime`, `openMs`, `firstMeshMs`, `vertexCount`, `triangleCount`, `productCount`, `productsWithGeometryCount`, `engineErrorTotal`, `engineErrorDistinct`, `engineWarnDistinct`, `dataDefectTotal`, `pageErrorCount`, `pageWarnCount` | optional non-negative integers ≤ 10¹⁰, rounded by the page | `real_model_open`'s `stats_*` (quotas.md §"Load outcome" says what each means) |
| `at` | ISO time | the function's clock, not the page's |

The exact file size (`stats_fileSize`) is deliberately left out: a byte count
can identify a file. Only its bucket is kept. For the same reason the
model-size counts (`vertexCount`, `triangleCount`, `productCount`,
`productsWithGeometryCount`) are kept to two significant figures: exact,
together they would identify a model about as well as its byte count. The
function rounds them as it parses (`COUNT_METRICS`, `roundSignificant`), so a
page can't store an exact count. Timings and error counts are kept exact.

### A limit hit, per refusal, where the refusal is decided

| Field | Values |
|---|---|
| `limit` | `private_model` (record-load's ledger) \| `export_slot` (pro-module's free model slot) |
| `gate` | `blocked` (refused) \| `soft` (a direct link, loaded over the limit anyway) |
| `decided_by` | `server` \| `client` |
| `route_kind` | `gdrive` \| `github` \| `local` for a private model: the key reduced to its kind (`limitRouteKindOfKey`), never the key, which can name a private repo's file |
| `tier`, `at` | `free`; the function's clock |

Where each is recorded:

| Refusal | Recorded by | How |
|---|---|---|
| record-load's 403 (Open dialog, Recents) | `record-load.js` | `recordServerLimitHit` on its existing 403 branch: one line |
| record-load's 403 for a direct link | `record-load.js`, as `soft` | `useDirectLinkQuota` passes `gate: 'soft'` through `useQuota#record` in the body. It only labels the record and changes nothing about the decision |
| pro-module's `no_free_model_slot` | `pro-module.js` | `recordServerLimitHit` on that 403: one line |
| the Open dialog's pre-check of the ledger (`check(key)` refusing before any server call) | the page → `account-usage` | `OpenModelDialog#refuseLocally` |
| `useQuota`'s offline fallback refusing (record-load unreachable) | the page → `account-usage` | `useQuota#recordLocallyAndReport` |

So every refusal is recorded once, by whoever made it, and a 403 the page
merely relays is never reported twice. **Limit hits are recorded whatever the
opt-out says**: enforcing a limit is the service, not analytics, and the
record is what the limit runs on.

**Agnostic of the window.** A limit hit records which limit, never which
window. The period records are filed under (below) is the reporting month,
not the metering window in `quota/limits.js`. The per-user 30-day periods
(branch `claude/metering-periods`) therefore change nothing here.

### Funnel steps: forwarded, and counted once per account

The page sends `login` and `begin_checkout` to `account-usage`, which forwards
them to GA with `source: 'server'`:
- `login` carries `from: 'gate'` and `feature` when a gate started the
  sign-in;
- `begin_checkout` carries `from` and `destination`.

The forwarded event carries no account, so the opt-out doesn't stop it
(§"Opt-out"). But every click is one event, so counting them counts clicks,
not accounts. To let the bizdev funnel count **accounts** per step without
any per-account id in GA, the function also writes a step marker,
`step/<YYYY-MM>/<account>/<step>`, `onlyIfNew` (`recordFunnelStep`):
- the steps are `signin` (any `login`) and `checkout` (a `begin_checkout`
  bound for `checkout`; a billing-portal visit is an existing customer
  managing billing, and takes no step);
- only the write that creates the marker sends that step's event,
  `signin_first_reached` or `checkout_first_reached`, so it goes once per
  account and period, however the clicks race, and its count **is** the
  number of distinct accounts at that step. One event name per step, not one
  name with a `step` param: a GA4 custom dimension applies only from the day
  it is registered, so a filter on it would read nothing for earlier days;
- the marker holds the account's key, so it is analytics and follows the
  opt-out: none is written for an opted-out account, opting out deletes the
  account's markers, and retention reduces them to per-step counts
  (`steps` in `rollup/<period>`);
- a marker that can't be stored is a log line: the forwarded event is
  already counted, so the page still gets 204.
- a marker means GA has the first, so a first-reached send that doesn't go
  (GA unset, a timeout, a non-2xx) deletes its marker and the account's next
  sign-in or click that month retries. A timeout GA did receive then counts
  twice, which is rarer and smaller than an account never counted.

The anonymous steps (`anon_limit_stage`, `anon_limit_signin`, Share#2368)
follow the same rule on the metering token: one event per token per stage.

`begin_checkout` is awaited for at most 300 ms (`FUNNEL_REPORT_WAIT_MS`) before
the checkout navigation. `keepalive` protects a fetch already issued, and this
one first waits for a token.

## Where it lands

One Netlify Blobs store, `account-usage`, append-only, one blob per event
(`netlify/functions/_lib/accountUsage.js`):

```
load/<YYYY-MM>/<account>/<iso time>-<uuid>   one load report
limit/<YYYY-MM>/<account>/<iso time>-<uuid>  one limit hit
first/<YYYY-MM>/<account>/<limit kind>       this account first reached it this period
step/<YYYY-MM>/<account>/<funnel step>       this account first took a funnel step this period
pref/<account>                               {usage_reports: false} once opted out
rollup/<YYYY-MM>                             counts left after retention, no account
```

- **`<account>` is `accountKey(sub, secret)`**, the first 32 hex digits of
  HMAC-SHA-256 of the sub under **`ACCOUNT_USAGE_KEY_SECRET`**. A plain hash
  wouldn't hide anything: Auth0 subs are enumerable (`github|<small
  integer>`), so anyone holding a listing could hash candidates until one
  matched. The reader's per-account lookup computes the same HMAC.
  Changing the secret orphans every record, so it is set once and kept.
- **Listed per period and account, never the whole store.** An opt-out, a
  lookup or a deletion lists `<type>/<period>/<account>/` for every period
  that can hold the account's records:
  - the live window (`liveUsagePeriods`);
  - every period the store still holds (`usagePeriodsInStore`, a
    `directories: true` listing per type).

  So a retention backlog (expired months not yet swept) is reached too, and a
  deletion request leaves nothing behind. Reads go 25 at a time.
- **One blob per event**, so two concurrent writes from one account can't
  lose each other. record-load's `app_metadata` ledger has no compare-and-set
  and can lose a write (quotas.md §"Out of scope").
- **The period is the UTC calendar month** the event happened in. That is a
  reporting granularity (accepted by the coordinator, 2026-11-25), not the
  metering window. The metering window becomes a per-user 30-day period with
  `claude/metering-periods`. Aligning the `first/` markers to that period,
  once it lands, is preferred if it is cheap, but is not a blocker.

## GA

Everything goes through the Measurement Protocol
(`_lib/measurementProtocol.js`) under **one fixed client id**,
`ACCOUNT_USAGE_CLIENT_ID` = `188986569.3581900407`: the first eight bytes of
SHA-256(`bldrs-share:account-usage`), in GA's `<uint32>.<uint32>` shape
(client-capabilities.md says why the shape matters). GA counts events, never a
user, and no per-account id ever reaches it.

| Event | Params | Sent when |
|---|---|---|
| `quota_limit_reached` | `tier`, `feature` (`private_load` \| `export`), `source: 'server'`, `route_kind` | every `blocked` limit hit |
| `quota_soft_limit_exceeded` | same | every `soft` limit hit |
| `limit_first_reached` | `limit`, `gate`, `tier`, `period` | the first hit of a limit by an account in a period: only the write that creates the `first/` marker (`onlyIfNew`) sends it, so the event count **is** the number of distinct accounts, however hits race |
| `login` | `method`, `from`, `feature`, `source: 'server'` | forwarded from the page, every sign-in |
| `begin_checkout` | `from`, `destination`, `source: 'server'` | forwarded from the page, every click |
| `signin_first_reached` | `period`, `from`, `source: 'server'` | an account's first sign-in in a period: only the write that creates the `step/…/signin` marker sends it, so its count **is** the number of distinct accounts that signed in; not sent for an opted-out account |
| `checkout_first_reached` | same | an account's first upgrade click (bound for checkout) in a period, the same way, behind `step/…/checkout` |

**Why one fixed id is enough.** The question "how many users hit a limit" is
answered by counting `limit_first_reached`, and "how many signed in / clicked
upgrade" by counting `signin_first_reached` and `checkout_first_reached`, so no per-user id is
needed.
Per-user questions go to our own reader (§"The reader"), never to GA.

**The page's own copies are dormant.** `quota_limit_reached`,
`quota_soft_limit_exceeded`, `login` and `begin_checkout` keep their names, so
the bizdev dashboard's funnel card reads the server's events without a query
change. The page's `gtagFunnelEvent` / `gtagEventWithCid` calls are still in
the code. Since #2354, browser GA is off for everyone
(`privacy/analytics.js#IS_BROWSER_GA_ON = false`), so gtag/js never loads and those
calls only buffer in the inline stub. They are never sent, and nothing is
double-counted. The server's events are the source of truth. Removing the
dormant client calls, or routing them through the server, is a follow-up
(coordinator, 2026-11-25).

Two differences from the old page events:
- the server's `quota_limit_reached` counts refusals, where the page's
  counted dialog showings;
- the server's copy carries no `open_cid`, so it can't be joined to a browser.

GA admin: register `limit` and `period` as event-scoped dimensions.
`tier`, `feature`, `gate`, `route_kind`, `source`, `method`, `from` and
`destination` are already registered.

## Opt-out

**"Use my usage to improve Bldrs"**, a checkbox item in the Profile menu
(`ProfileControl`, `data-testid='menu-usage-reports'`). It shows signed in
only and is on by default. A click saves the new value. A save that fails
leaves it as it was and says so.

- **Stored on the Auth0 user** as `app_metadata.usageReports` (`true` /
  `false`). That is the repo's pattern for per-user state: a function writes
  `app_metadata` through the Management API (`patchUserAppMetadata`, a
  top-level key of its own, so nothing else is touched), and the page reads it
  from the token's `https://bldrs.ai/app_metadata` claim (`Auth0/appMetadata.js`).
  After a save the page updates `store.appMetadata` at once, so the item shows
  the new value before the next token refresh brings the claim.
- **Mirrored to `pref/<account>`**, which `account-usage` checks before
  storing a load report. A stale page, or a modified client, can't record
  past an opt-out. The page skipping the call is an optimisation, not the
  enforcement.
- **A report in flight can't outlive an opt-out.** After writing a load
  report, the function reads the mirror again, and deletes what it just wrote
  if the account has opted out meanwhile. The opt-out writes the mirror before
  it lists the reports to delete, and the store is strongly consistent. So
  either the deletion sees the report, or the report's second read sees the
  opt-out.
- **Writes are ordered so a failure part-way errs towards not recording.**
  - *Off:* the mirror and the deletion first, then Auth0. If Auth0 then
    fails, the page says the save failed and still shows on, but nothing is
    recorded; a retry writes Auth0.
  - *On:* Auth0 first, then the mirror is removed. If the removal fails, the
    account stays unrecorded until a retry.
- **After a save the page fetches a fresh token** (`cacheMode: 'off'`) and
  takes its claim, with the new value on top in case the claim lags. Without
  that, BaseRoutes re-applies the cached token's stale claim, and the toggle
  flips back. This assumes the Auth0 Action stamps all of `app_metadata` into
  the claim, as it does for `subscriptionStatus`; if it lists keys, add
  `usageReports` there.
- **Turning it off deletes the account's stored load reports** and its
  funnel-step markers, across every period. An objection to processing should stop it, not just pause it.
- **What it doesn't cover:**
  - limit hits and their GA counts, which are the service's records (above);
  - the forwarded funnel events (`login`, `begin_checkout`), which carry no
    account and are not stored, so like #2355's count they are only counts.
    The once-per-account counts of the same steps (`signin_first_reached`,
    `checkout_first_reached`) *are*
    covered: its `step/` marker holds the account's key, so none is written
    for an opted-out account and opting out deletes them. The cost is a small
    skew in the funnel's per-account steps: an opted-out account's first limit
    hit still counts (it is the service's record), but not its first sign-in
    or upgrade click;
  - the anonymous `model_open_count`, which has no account to opt out of.

## Retention and deletion

- **13 whole months raw.** `account-usage-retention`, scheduled daily at
  03:41 UTC (`netlify.toml`), reduces periods older than
  `oldestKeptPeriod(now)`, 13 months before the current one, so a record is
  kept at least 13 months and at most 14.

  **One period at a time, resumable.** Each run works on the oldest expired
  period, checking the 20 s budget (`RUN_BUDGET_MS`) after each batch.
  It lists one page of raw records at a time by event type.
  It counts the period's records into a checkpoint, `rollup-partial/<period>`,
  200 at a time:
  1. delete the checkpoint's `pendingDelete` keys, which were counted last
     time and maybe not deleted;
  2. count the next batch and write the checkpoint with that batch as
     `pendingDelete`;
  3. delete the batch.

  When nothing is left, it writes `rollup/<period>` (`onlyIfNew`) and deletes
  the checkpoint. An unfinished checkpoint remains visible to the next sweep
  even if the last raw record has been deleted. The rollup holds totals, the
  distinct-account count, counts by outcome, format, source and tier, and
  limit hits by kind and gate, with no account in it.

  A record is never counted twice, since a resumed run deletes what the
  checkpoint already counted before it lists again. It is never deleted
  uncounted. A month too large for one run finishes over several, and the
  summary's `pending` counts the expired periods still to go. The checkpoint
  holds the period's account hashes while it exists, to count distinct
  accounts across batches.
- **Account deletion.** Share has no account-deletion path (nothing in
  `netlify/functions` deletes an Auth0 user). A deletion request is honoured
  by hand: `DELETE /.netlify/functions/account-usage-stats?sub=<sub>` removes
  every record held against that account (loads, limits, markers). Rollups
  hold no account and stay. **An opt-out outlives the deletion**: removing
  the records must not turn recording back on for an account that still
  exists and said no. When a deletion path is
  built, it calls `deleteAccountRecords`.

## The reader

`account-usage-stats`, modelled on `ai-ledger-stats` (#2254), for bldrs-ai/
bizdev's private admin site: same caller, same `ADMIN_STATS_SECRET`
(`_lib/adminStatsAuth.js`, now shared by both), and the same reason for
living on this site: a function reads its own site's store with no token.

| Request | Answer |
|---|---|
| `GET` | the current period's aggregate: `periods` (opens and active accounts per period, from the keys alone), `opens` (opens per account: mean, p50/p90/p99, max, a histogram), `performance` (p50/p90/p99 of `loadTime`, `firstMeshMs`, `openMs`, overall and per format; loads with errors), `outcomes` (counts by outcome, format, source, tier, cache hit, form factor), `limits` (per kind: hits, blocked, soft, by decider, and accounts reaching it), `steps` (accounts taking each funnel step: `signin`, `checkout`), `rollups` |
| `GET ?period=YYYY-MM` | the same for that period |
| `GET ?sub=<Auth0 sub>` | one account: its hash, whether it opted out, and per period its load reports, limit hits and first-hit kinds |
| `DELETE ?sub=<Auth0 sub>` | a deletion request (above) |

The aggregate names no account. A lookup returns only the looked-up account's
own records, which hold no identifier. Cost: the aggregate reads every load
report of one period. That is fine at today's volume; §"Follow-ups" says what
replaces it.

## The functions

| Function | Answers |
|---|---|
| `account-usage` (POST, the user's Auth0 bearer) | 204 recorded, forwarded or skipped; 200 `{usage_reports}` for a preference; 400 `invalid_account_usage`; 401 (`verifyAuth0Bearer`'s); 403 `account_usage_forbidden_origin`; 413; 500 `account_usage_not_configured` (no Auth0, store or key secret); 502 `account_usage_store_failed` / `preference_write_failed` |
| `account-usage-stats` (GET/DELETE, `ADMIN_STATS_SECRET`) | 200; 400 `invalid_period` / `missing_sub`; 401 `admin_stats_unauthorized`; 500 `admin_stats_not_configured`, or `account_usage_not_configured` for a lookup without the key secret; 503 `account_usage_unavailable` |
| `account-usage-retention` (scheduled) | 200 summary; 500 when the store can't be opened |

`account-usage` checks the shape before the token, so a junk body costs no
`/userinfo` round trip, and the deployed smoke probe's `{}` is answered 400
without auth. Origin is `_lib/aiOrigin.js#isAllowedOrigin`, the relay's and
feedback's rule.

### Production only: `ACCOUNT_USAGE_RECORDING`

A Blobs store is shared by every deploy of the site. Without a switch, a
deploy preview's test traffic (the live smoke's test accounts, a reviewer's
clicks) would land in production's records. So nothing is recorded, and no GA
event is sent, unless **`ACCOUNT_USAGE_RECORDING=on`** and
**`ACCOUNT_USAGE_KEY_SECRET`** (at least 32 characters, §"Where it lands") are
both set. Set it in Netlify for
the **Production** context only, beside `GA4_MEASUREMENT_ID` and
`GA4_API_SECRET` (quotas.md §"Server-side subscription events", setup).
Elsewhere `account-usage` answers 204 before the token check, and
record-load's and pro-module's hooks return at once.

The opt-out is not behind the switch: a user's choice is real wherever they
make it, and it writes the same Auth0 user and store.

**Owner setup:**
1. On `bldrs-share-prod`, for Functions, set:
   - `ACCOUNT_USAGE_RECORDING=on`, in the Production context only;
   - `ACCOUNT_USAGE_KEY_SECRET` = a random string of at least 32 characters
     (e.g. `openssl rand -hex 32`), in every context, so the opt-out works on
     previews too. Keep it: changing it orphans every record.
2. Redeploy production.

`ADMIN_STATS_SECRET` is already set for `ai-ledger-stats`.

## Reported Conditions

| Condition | User sees | Sentry | GA | Why |
|---|---|---|---|---|
| A load report, limit hit or funnel step not stored (Blobs down) | nothing | nothing | nothing (a limit hit's GA count still goes out) | best-effort analytics; a function log line (`account-usage: … not stored`) is enough |
| A report from another origin | nothing | nothing | nothing | not actionable; INFO log line |
| GA not configured, or recording off | nothing | nothing | nothing | expected in every context but production; INFO log line |
| The opt-out save fails | an alert: "Couldn't save your usage setting. Please try again." The toggle is unchanged | nothing | nothing | the user can retry; the function logs which step failed |
| A limit hit's store write is slow | nothing: the refusal answers within `LIMIT_HIT_BUDGET_MS` (1.5 s) | nothing | the hit, if GA answered in time | the user waits on a refusal; the record is best-effort |

`verifyAuth0Bearer` already captures a failed `/userinfo` to Sentry. That is
existing behaviour, shared with every function that uses it.

## Known gaps

- **Opting out and back in can count a funnel step twice.** Opting out
  deletes the account's `step/` markers, and they are the only record that the
  account already took a step this month. If it opts back in and signs in or
  clicks upgrade again in the same month, `signin_first_reached` or
  `checkout_first_reached` goes out a second time. Keeping a dedupe record
  through an opt-out would keep account-keyed analytics the user asked us to
  drop, so the rare double count is the accepted cost (codex on #2407).
  A narrower form of it: a send that fails deletes its marker, and Blobs has
  no conditional delete. So an opt-out and an opt-in landing inside one GA
  send's 1.5 s timeout, followed by another step, could see the late
  failure delete the newer marker, and a later step counts again. Closing
  that needs a "failed" state claimed with `onlyIfMatch`, which every reader
  then has to skip. That's not worth it for a sequence this narrow.
- **An opt-out can finish while a first-reached send is in flight.** The
  marker write is followed by a fresh preference read, and only an
  opted-in answer lets the GA send go. An opt-out that completes between
  that read and the send can't stop it, so one count can land just after
  the opt-out returned. The marker itself is still deleted (the opt-out
  removes it, and a marker written later is withdrawn by the read). What
  goes out carries no account: `period`, `from` and `source` under the
  shared client id. It was admitted while the account was opted in.
  Closing the window would need a lock shared by the two functions, which
  Blobs doesn't provide, for one anonymous count (codex on #2407).
- **A deletion request racing an in-flight report.** `DELETE ?sub=` removes
  everything held against the account, but a report already past its
  authentication when the deletion runs can still write afterwards: a load
  report or a funnel-step marker. An opt-out is safe from this (both paths
  read the preference again after writing), but a deletion writes no
  preference. Deletions are manual and rare; running the DELETE a second time
  a minute later clears a straggler. A deletion tombstone the writers check
  would close it.
- **Two retention runs at once.** The sweep assumes one run at a time. That
  holds for the daily schedule, since a run stops after about 20 s. A manual
  trigger during a scheduled run would race on the checkpoint, last write
  wins, and the final counts would come out low (never double). A conditional
  (`onlyIfMatch`) checkpoint write would close it. The summary's `deleted`
  also reads slightly high after a resume, because it counts `pendingDelete`
  keys an earlier run already removed.
- **The checkpoint holds account hashes** (keyed, never subs) of accounts that
  may since have opted out or asked for deletion, until that period's rollup
  is finished, normally within a day or a few.
- **Two tabs toggling at once.** The Profile item is disabled only in its own
  tab. An opt-out and an opt-in racing from two tabs can interleave so that
  Auth0 ends at off with no mirror, and the server records. Closing that
  needs a conditional (etag) write on the mirror. It is rare, and either
  tab's retry settles it.
- **Client-reported limit hits aren't verified.** Any signed-in account can
  post `{kind: 'limit'}` bodies, each stored as `tier: 'free'` and counted as
  `quota_limit_reached`. Only `limit_first_reached` is capped, at once per
  account and month. That inflates analytics only; a per-account rate cap is a
  follow-up.
- **A deadline can delay a limit hit's GA event.** The record-load and
  pro-module hooks give a hit 1.5 s. The two writes run side by side, then the
  two sends, so `limit_first_reached` never queues behind the other send.
  Still, if the marker lands and the deadline passes before its send
  completes, Lambda may freeze before it goes out, and the marker stops any
  retry. That is a rare undercount; page-reported hits get 5 s.
- **Attribution during the auth wait.** A load report waits up to 60 s for
  auth to settle and then uses the current token. A sign-out and a sign-in as
  another account inside that window would file the open under the second
  account. Share has no in-place account switch, so this needs a sign-out in
  between.

- **`/userinfo` per report.** Each load report is a `/userinfo` round trip,
  as each `record-load` call is. Auth0 rate-limits `/userinfo` per user (5 a
  minute, bursts of 10). A burst of opens can get a 429, which drops that
  report (a 401) and, through `verifyAuth0Bearer`, reaches Sentry. The
  export path outgrew the same limit (the live smoke's Pro account: Sentry
  SHARE-1ZJ, SHARE-1ZK), so `pro-module` and `record-export` now verify the
  token locally against the tenant's JWKS (`_lib/auth0Jwt.js`,
  `verifyAuth0Bearer`'s `acceptLocalJwt`). `account-usage` doesn't opt in:
  local verification is only for a caller that reads the account through
  the Management API next and refuses when that fails. A signature can't
  say a user still exists, and `/userinfo` can. Opting this function in
  would need that read first.
- **The page decides to report.** As with record-load (quotas.md §"Drive
  visibility", server trust), whether a load report is sent at all is the
  client's choice. A modified client can under-report its own usage. Limit
  hits the server decides are not subject to this.
- **`tier` on a load report is the page's word.** Only analytics depends on
  it.

## Follow-ups

- A daily precomputed aggregate, once a period's reports reach the tens of
  thousands and the reader's per-request read becomes slow.
- Local JWT verification for `account-usage` (above), behind an account read.
- A per-account rate cap on client-reported limit hits (above).
- Remove the dormant client `gtag` calls for the events the server now sends,
  or route them through the server (§"GA").
- Align the `first/` markers to the per-user metering period once
  `claude/metering-periods` lands.
- An account-deletion path that calls `deleteAccountRecords`.

## Tests

- **Unit:**
  - `src/privacy/accountUsageReport.test.js`: the schema, each refusal, route
    kinds;
  - `netlify/functions/_tests/account-usage.test.js`: the lib, the handler's
    branches, the reader's arithmetic, retention. Uses `_tests/memoryBlobs.js`;
  - `src/app/accountUsage.test.js`: the page's reports, the opt-out;
  - call sites in `modelOpenEvents.test.js`, `useQuota.test.js`,
    `useDirectLinkQuota.test.js`, `OpenModelDialog.test.jsx`,
    `subscriptionNav.test.js`, `useLoginTracking.test.jsx` and
    `ProfileControl.test.jsx`.
- **Replays:** `_tests/replay/account-usage/` (11, including an opt-out
  racing a load and an opt-out whose Auth0 write fails), `account-usage-stats/`
  (5), `account-usage-retention/` (2: a full reduction, and a resume from a
  checkpoint), and
  `record-load/refusal-records-a-limit-hit.json`, run against the source and
  the bundle.
- **Smoke:** probes for `account-usage` (`{}` → 400 `invalid_account_usage`)
  and `account-usage-stats` (no bearer → 401). The retention sweep is
  scheduled, so it is unprobed.
- **E2E, desktop and mobile:**
  - `src/app/accountUsage.spec.ts`: a signed-in in-app open sends one load
    report of enums and numbers, never the path, and the sign-in sends the
    `login` step. With the toggle off, the same open sends nothing;
  - `src/Components/Profile/usageReportsToggle.spec.ts`: the toggle is not
    offered signed out, is on by default, turns off and on with each save
    posted, and a failed save leaves it as it was.
