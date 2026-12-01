# Usage quotas

Server-enforced metering of *private* model loads — tier-aware, counted per
user in a 30-day metering period (§"Metering periods"), with GitHub
public/private detection and Drive visibility. Nudges free-tier users toward
upgrade without ever blocking public or sample content for a signed-in user.
Enforcement is the `quotas` feature flag, on in production since
Share#1970. Since 2026-10-27 the same model slots also decide a free user's
GLB exports (§"Exports use the same slots"). Since 2026-11-25 a signed-out
visitor's *remote* loads are metered too, 2 per period on a server-issued
anonymous token (§"Anonymous metering").

This is the design of record for the feature. The Open-dialog UI wiring is in
[src/Components/Open/README.md](../../src/Components/Open/README.md) §Usage Quotas.

## Rollout

- **Feature-flagged, now on.** `quotas` in `src/FeatureFlags.js` is
  `isActive: true` since Share#1970, in a commit of its own ("Enable quotas in
  production") so it can be staged apart from the pricing copy. Flipping it
  back to `false` is the prod-wide off switch (`?feature=` can only turn a
  flag on). When off, `useQuota` reports unlimited capacity and `record()` is
  a no-op, so nothing is counted, blocked, or badged.
- **What turning it on changes in production:** signed-in free users get 2
  private models (Drive, private GitHub) per 30-day metering period (a
  rolling 7 days 2026-10-26 → 2026-11-25, a rolling 30 before;
  §"Metering periods") and see
  `QuotaLimitDialog` on the 3rd opened from the Open dialog (a pasted link
  to a 3rd still opens, and is counted in GA: §"Direct links: soft gate");
  signed-out visitors get 2 remote models a period (since 2026-11-25,
  §"Anonymous metering"; its own kill switch is `disableAnonymousMetering`,
  and `quotas` off turns it off too); local files, public GitHub and Drive
  files shared "Anyone with the link" stay unlimited. `quota_limit_reached`
  starts firing in production GA (§"Funnel analytics"), and every Drive or
  `/v/gh/` open by a signed-in user now calls `record-load`.
- **Landed as a 4-PR stack** (supersedes #1494). See the Implementation map.

## Status & remaining work

*Updated 2026-08-07 with the #1740 re-land.*

**Where things stand:** the core lib + this doc landed on `main` via #1550.
The other three stacked PRs (#1551 → #1553) were merged into their stacked
*branch* bases rather than `main` — GitHub only retargets a stacked PR to
`main` when the merged base branch is deleted — so their content initially
landed nowhere reachable. **#1740** (`quota/5-reland`) re-lands all three
layers (server gate, client hook + UI + flag, load-site wiring) onto current
`main` in one reviewed merge, with the Open-dialog conflicts resolved in
favor of main's shapes (sampleModelRoster cards, the #1682 storage-id
semantics, the loosened GitHub file gate) and the click-handler ordering
contract preserved (§UI surfaces below; Open/README §Gating wiring).
Enforcement ships dark behind the `quotas` flag.

1. **Land #1740** — watch its CI (this is `Quota.spec.ts`'s first-ever CI
   run), then merge. Afterwards delete the spent `quota/*` branches; leaving
   merged stacked branches undeleted is exactly what caused the stranding.
2. **Close #1494 as superseded** (a pointer comment is already on that PR).
3. **Deploy-preview smoke test** (checklist in #1740): with `?feature=quotas`
   and a real Auth0 free user — public GH repo loads without counting;
   private repo counts; 3rd private load → 403 + `QuotaLimitDialog`, no
   navigation; `sharePro` unlimited; `/share/quotas` renders.
4. **Bake, then roll out.** Test per-session via `?feature=quotas`; when
   satisfied, flip the flag's `isActive` to `true` in `src/FeatureFlags.js`.
5. **Follow-ups** — each small and independent: see §Out of scope below.

## Tiers & limits

| Tier | Limit | Period | Determined by |
|---|---|---|---|
| — (signed out) | 2 *remote* loads (GitHub, Drive, URL); no private models | the token's 30-day period | no Auth0 session; the `meter` function (§"Anonymous metering") |
| Free (signed in) | 2 private-model slots | per-user 30-day period (rolling 7 days 2026-10-26 → 2026-11-25; rolling 30 before) | `subscriptionStatus` not a Pro status |
| Paid (`sharePro`, `shareProPendingReauth`) | Unlimited | — | `isProSubscriptionStatus(subscriptionStatus)` |

**What Pro is limited on (checked 2026-11-25).** Nothing in this ledger:
private models and exports are unlimited, and `record-load` never writes a
Pro row. Pro's one metered limit anywhere is the hosted assistant's USD
budget (`src/quota/aiCredits.js`, a 30-day window of its own on the AI
ledger, design/new/ai-workspace.md §6–§7). Moving that budget onto Pro's
Stripe billing period, which the owner allowed, is a follow-up for the AI
ledger, not for model slots: §"Out of scope".

The numbers live in one place, `src/quota/limits.js` (`LIMITS`,
`FREE_PRIVATE_MODEL_LIMIT`, `SLOT_PERIOD_DAYS`, `ANONYMOUS_REMOTE_LOAD_LIMIT`,
`ANONYMOUS_IP_DAILY_REMOTE_LOADS`), with the period in `src/quota/period.js`,
imported by the client,
`record-load`, its MSW mock and the marketing pricing plans (§"Pricing copy"
below). Until Share#1966's PR the function hand-copied `FREE_LIMIT = 4`. The
free limit went from 4 to 2 private models per window in that PR, with the
pricing page's three tiers (bizdev#331).

`getTier(appMetadata, isAuthenticated)` in `src/quota/quota.js` is the single
mapping on the client. Which statuses are Pro is defined once, in
`src/quota/proStatus.js`, and `record-load.js` imports that same definition
(it is ESM now, so the old hand-copied `'sharePro'` check is gone).
`shareProPendingReauth` — paid, waiting on a re-login for the GitHub scope —
has counted as Pro since the GLB-export S4 decision
([glb-export-premium.md](glb-export-premium.md) §7.2), so a pending-reauth
user gets unlimited loads; that is intended.

**Signed out has no private-model tier.** Its remote loads are metered
since 2026-11-25, on a ledger of their own (§"Anonymous metering"); what
follows is about the private-model ledger, which a signed-out user still
never touches. There used to be an
anonymous tier: a *lifetime* cap of 2, kept only in an OPFS ledger that never
pruned. It was removed because a signed-out user can't reach a private model
at all (§"What counts"): private GitHub needs a token, and a restricted Drive
file needs the user's own Google authorization. So all it ever metered was
link-shared Drive files, which are public. Now `getTier` returns `null` when
signed out, `useQuota` gives that the same unlimited passthrough as the flag
being off (no OPFS read or write, `record()` admits everything), `TIERS` and
`LIMITS` hold only free and paid, and `QuotaLimitDialog` lost the "Sign up
free" offer that existed only for the cap. A browser may still hold the old
anonymous ledger in `quota.json`; `loadQuota` drops it whole (`tier:
"anonymous"`), so those rows never follow the user into a free account's
local mirror. The GA `tier: 'anon'` dimension on analytics events is a
different thing (sign-in state) and is unchanged.

**Signing out forgets Drive, so "never metered" can't become a bypass**
(codex P1 on Share#1977). Drive's access token lives in localStorage and
outlives the Auth0 session; a user who signed out with Drive connected could
otherwise keep opening restricted files without a private-model slot. Two
parts (both still hold with the anonymous meter: it counts the signed-out
visitor's *public* remote loads, and this keeps restricted Drive files out of
their reach altogether, so the two don't meet):

- `connections/useSignedOutDriveCleanup.js` (mounted in `Share.jsx`) clears
  every Drive connection, its token and its sources whenever Auth0 settles
  signed out. Keyed on the settled state rather than one `logout()` call, so
  ProfileControl, BaseRoutes' `invalid_grant` logout, the Open dialog's
  GitHub Remove and a session that ended between visits are all covered.
  Connecting Drive needs a sign-in, so nothing a signed-out user legitimately
  holds is lost.
- `CadView#loadModel` never downloads through a Drive connection while signed
  out; it takes the API-key path, which serves link-shared files only, so a
  restricted file fails with the usual alert. A Drive route with a connection
  waits (bounded, `AUTH_SETTLE_GRACE_MS`) for auth to settle first, as GitHub
  routes do, so a signed-in user's restricted link isn't misread as signed
  out on a cold load; if auth takes longer, the API-key attempt that fails
  is retried once through the connection when auth settles signed in
  (`loadModelWithAuthRetry`, codex review on Share#1977).

Covered by `useSignedOutDriveCleanup.test.js`, CadView.test.jsx's "Drive
loads and sign-in", and `signOutForgetsDrive.spec.ts` (desktop and mobile:
connect Drive, Log out, the token and connection are gone).

### Exports use the same slots

The slots this ledger holds also decide a signed-in free user's **GLB
exports** (owner, 2026-10-27: "export your model as much as you want, same
logic as views ... ultimately controlled by open slots, not export counts";
[glb-export-premium.md](glb-export-premium.md) §4.8). A **public** model —
one this page's rules don't count: public GitHub (the same server lookup,
now shared from `netlify/functions/_lib/modelVisibility.js`), a Drive file
the client finds link-shared (§"Drive visibility", the same client-trust
model, sent as `X-Bldrs-Drive-Public`), a hosted sample, a generic URL —
exports unlimited and never takes a slot (owner, 2026-10-28). A model
holding a slot — a private model opened this week — has unlimited export
too. A private model or a **local file** holding none **takes a slot on its
first export**: the `pro-module` function appends `{key,
loadedAt, via: 'export'}` to this same `usageQuota.loads` list, with
record-load's own write, before it hands over the exporter. With every slot
holding another model the export is refused (403 `no_free_model_slot`). So
there is one allowance: a slot an export took counts toward the next private
open, and a private open's slot covers that model's exports.

Two consequences for this ledger:

- It now holds keys that record-load would never write: local-file keys
  (`<appPrefix>/v/local-only/<uuid>.<ext>`, the key the viewer already uses
  for local-only models and the one the `meterLocalFiles` switch would
  count). record-load just dedupes against them —
  reopening such a model is `alreadyCounted` — and the `QuotaBadge` counts
  them like any other slot.
- The export key must equal the open's key exactly
  (`src/quota/modelSlotKey.js` reuses `directLinkQuotaKey` for GitHub and
  Drive), or a private model would take a second slot on export.
- A URL model's key (`/v/u/`) is `<appPrefix>/v/u/sha256-<hex>`, a digest
  of the URL, so neither a presigned URL's length nor its credentials ever
  reach this ledger. record-load has never stored `/v/u/` keys (it doesn't
  count the `u` route), so nothing older needs reconciling.

The retired export rule — 2 exports per rolling 7 days, counted as `free:
true` rows in `app_metadata.exports` — gates nothing any more; those rows are
export history. The window is the slot period (§"Metering periods"), because
it is the same slots, not just the same timing.

## What counts

Only *private* loads count. **A private model is one the viewer can only see
because the provider authorizes *them*:** they are a member of the private
GitHub repo, or the Drive file is shared with their Google account (or their
Workspace domain). Signing in to Bldrs is necessary but not sufficient;
provider authorization is what makes a model private. Anything anyone with
the URL can open (a public repo, a Drive file shared "Anyone with the link")
is public and never counted.

A load is quotable when its share path matches:

| Path | Classifier | Privacy |
|---|---|---|
| `/v/local-only/<filename>` (legacy `/v/new/`, #1959) | `isLocallyQuotable` | local file — **not counted** (Share#1966), unless `meterLocalFiles` is on |
| `/v/g/<fileId>` | `isDrivePath` | Google Drive — the **client** looks up its visibility (§"Drive visibility") |
| `/v/gh/<org>/<repo>/...` | `isServerResolvedPath` | GitHub — **server** resolves public vs private |

`isQuotablePath` is their union. Public GitHub repos, link-shared Drive files
and sample models are **not** counted. The route-kind rules live in
`limits.js`: `isMeteredLocalRouteKind(routeKind, meterLocalFiles)` (local
files, shared by `isLocallyQuotable`, `record-load` and the MSW mock) and
`isCountedByRouteKind` (what `record-load` and the mock count without a
lookup of their own: Drive, and metered local files). The route kind is the
segment after the FIRST `/v/` (#1967). The dedup key is the share path
itself, so reloading the same model never consumes a new slot (surfaced as
`alreadyCounted`).

### Drive visibility

A Drive file counts only when it is private. The client decides, in
`useQuota#record(key, {resolveDriveVisibility})`, and only for a free user
(Pro is never refused, so it costs no lookup). The answer comes from
`quota/driveVisibility.js#driveFileQuotaVisibility(connection, fileId)`,
which never rejects:

| How the file was opened | Visibility | Counted? |
|---|---|---|
| No `google-drive` connection: `CadView#loadModel` downloads with the app's API key (`routeResult.downloadUrl`) | public: that download only succeeds for a file shared "Anyone with the link" (or published) | No |
| Through a connection, lookup says `'public'` (an `anyone` permission) | public | No |
| Through a connection, lookup says `'private'` or `'org'` (domain-only) | private (the lookup answered, so no second check) | **Yes** |
| Through a connection, lookup says `null` (a domain grant whose domain can't be told), fails, or no provider answers, **and** the API-key download probe succeeds (200 or 206) | public: Drive served the file's first byte to the app's API key alone, which only a file anyone with the link can download allows | No |
| Same, **and** the probe fails (any other status, a network error, a timeout, or no key built in) | private: the behaviour before Drive visibility, when every Drive file counted | **Yes** |
| Drive key with no resolver (a caller that can't tell) | private | **Yes** |

The lookup is the connection provider's `getVisibility`
(`GoogleDriveSharing#driveGetVisibility`, one `permissions.list` reduced as
documented on `Visibility` in `src/connections/types.ts`). Who passes it:

- **Open dialog** (`OpenModelDialog#handleOpenById`, `#handlePickerSelect`):
  the clicked connection. It runs after the token preflight, so it never
  spends the click's user activation. `check(key)` no longer refuses a Drive
  key on its own (it can't know the visibility), so a link-shared file opens
  at the limit and a restricted one is refused by `record()` instead.
- **Direct links** (`useDirectLinkQuota`): `CadView` keeps how it last
  downloaded a Drive file (`driveDownloadRef`: `{fileId, connection}`, with
  `connection: null` for the API-key path) and passes it with the loaded
  route. A route it has no download for counts as private.

A public Drive file is never sent to `record-load`, so nothing is recorded
and nothing refused, and the direct-link soft gate stays silent.

**The lookup may fail for files the user can only read, so a failure gets one
more check.** Drive can refuse `permissions.list` to a reader, so a
link-shared file opened *through a connection* by someone who isn't its owner
or an editor fails the lookup. Counting that as private would charge the same
file that a pasted link opened without a connection does not. So when the
lookup fails, returns `null`, or no provider answers,
`driveFileQuotaVisibility` makes one request for the first byte of the file's
media with the app's API key and no user token: the very URL of the
no-connection download in `CadView#loadModel` (`routes/google.ts#getGoogleDownloadUrl`,
`alt=media`) with `Range: bytes=0-0` (a CORS-safelisted range, so no preflight).
Drive answers it only for a file anyone with the link can download. 200 or 206
means public and the file is not counted; anything else (a 403/404, a network
error, a 5 s timeout, or no `GOOGLE_API_KEY` built in) keeps the file private
and counted. If Drive ignores the range and answers 200, the body is aborted
unread. The probe is the download, not the file's metadata, on purpose: a
link-shared file whose owner disabled downloads for viewers still serves its
metadata to the key, but not its bytes, so only the user's own token opens
it and it must count (Codex on #1979). A lookup that *answered* (`'public'`,
`'private'`, `'org'`) never triggers the check, so it costs nothing for the
common cases. Tests: `quota/driveVisibility.test.js` (including the
downloads-disabled case). Residual: a link-shared file that needs a Drive
resource key fails the probe, as it already fails the no-connection download,
and counts.

**Server trust (a known gap).** `record-load` decides GitHub privacy itself
(unauthenticated `api.github.com/repos/{owner}/{repo}`, §"GitHub privacy
detection") and never takes the client's word for it. It can't do the same
for Drive: seeing a file's sharing needs the user's Drive token, which the
function doesn't hold, and no server-side Google call was built. So it
counts every `/v/g/` key it is sent, and the client sends only the Drive
files it classified private (the API-key metadata check above is part of that
client-side classification; the server trusts it no more than the rest). A
modified client could skip the call for a restricted file and go uncounted. That is no wider than the gap every load
already has (whether `record-load` is called at all is the client's choice),
and nothing is sent as a client-asserted "visibility" field the server would
have to trust.

**Local files are free and unmetered (Share#1966).** The owner's direction
(2026-10-22): viewing a file from your own computer is never counted and never
refused, at any tier. The pricing page promises it, and its guard fails on
any limit claim about local files (§"Pricing copy"). Three things moved
together so local files aren't left half-metered:

- The classifiers: `isLocallyQuotable` and `record-load` stop matching
  `/v/local-only/` and the legacy `/v/new/`.
- The `hasCapacity` pre-gates, which refused a drop or pick *before* its key
  was known, are gone: `dragAndDrop.js#handleFileDrop` (ViewerContainer's
  dropzone and OnboardingOverlay) and `OpenModelDialog#openFile`. A local open
  now goes straight to `record(key)`, which passes the unmetered key.
- `QuotaLimitDialog.spec.ts` reaches the limit on a Drive pick instead of a
  local drop, and `localFilesUnmetered.spec.ts` drops three local files
  signed out (one past the old anonymous cap) and asserts no dialog and an
  empty ledger.

Ledgers may still hold `/v/new/` or `/v/local-only/` rows from before. They
age out of the rolling window.

### Metering local files again

The meter is kept available for abuse, behind a switch that is **off by
default**: the `meterLocalFiles` flag in `src/FeatureFlags.js`.

- **Client:** `quota.js#isLocalFileMeteringEnabled()` reads it through
  `isFeatureEnabled`, so `?feature=meterLocalFiles` turns it on for one
  session, and `isActive: true` for everyone.
- **Signed-out users stay unmetered with the switch on.** It meters signed-in
  free users' local files only. The rule that a signed-out user is never
  metered wins, so a signed-out user can still open local files without
  limit; if local-file abuse ever needs stopping for them too, the lever is
  a sign-in requirement for local files, not this switch.
- **Server:** `record-load` honours the same flag's `isActive`, **or** the
  `METER_LOCAL_FILES=true` Netlify env var, which meters this function alone
  (a URL flag never reaches it). Testing signed-in metering on a deploy
  preview needs both the URL flag and the env var.
- **MSW mock:** reads the flag, standing in for both.

With the switch on, `record(key)` is again a local open's only gate at
open time: the removed pre-gates don't come back, so an upload is stored
before `record-load` answers. A refused one is then taken back out
(bldrs-ai/ops#39): `OPFS/utils.js#deleteUploadFromOPFS` for an OPFS write
(`dragAndDrop.js#onWritten`, which serves the dropzone, the onboarding
overlay and a zip entry chosen from a drop; `OpenModelDialog#openFile`'s
`onLoad`, which serves the picker and a zip entry chosen from a pick), and
`forgetInMemoryUpload` for one held in memory, as before. Left in OPFS, a
refused file still opened from its `/v/local-only/<id>` URL. The delete isn't
awaited, so a failed one (logged) never swallows the dialog. A refused reopen
from Recents deletes nothing: that file is the user's from an earlier open.

The load itself is then soft-gated like any other direct link
(§"Direct links: soft gate"): loading `/v/local-only/<id>` straight from
the URL, which also covers reopening a past upload after its slot rolled off,
is recorded under the same key, and over the limit sends
`quota_soft_limit_exceeded` with `route_kind: local` instead of blocking.

**The limit dialog for a drop is ViewerContainer's** (bldrs-ai/ops#39). Both
drop targets raise it through the store (`OpenSlice#isDropQuotaDialogVisible`):
the dropzone, and the onboarding overlay, which has to close itself (its
zIndex is above MUI's modal layer) and so unmounts. HelpControl and
AboutControl render it only while it has a source. A dialog kept in the
overlay's own state went with it, and the refusal showed nothing. The
overlay closes with `onClose(true)`, as a successful drop does, so Help
doesn't open over the dialog.

Covered by `app/dragAndDrop.test.js` and `Open/OpenModelDialog.test.jsx`
(a refused drop or pick is deleted, an allowed one and a refused Recents
reopen are not), `OnboardingOverlayQuota.test.jsx` (the dialog shows after
the overlay unmounts, and Help doesn't), and
`Components/Onboarding/onboardingQuotaDialog.spec.ts` (desktop and mobile: a
signed-in free user at the limit, with `?feature=quotas,meterLocalFiles`,
drops a file on the overlay opened from Help: the dialog shows, Help
doesn't, the URL and the ledger are unchanged, and no upload is left in
OPFS).

All of this is client-side and stops casual reuse, nothing more: a local
file never reaches the server, and whether `record()` is called at all is
the client's choice (bldrs-ai/ops#39 item 3). Turning the switch on also makes
the pricing page untrue. Change the copy first, or the guard test fails once
the copy says otherwise.

### GitHub privacy detection

The server calls `api.github.com/repos/{owner}/{repo}` unauthenticated:

| Response | Meaning | Counted? |
|---|---|---|
| `200` | public repo | No (free) |
| `404` | private or missing | **Yes** |
| `403` / `5xx` | rate-limited / GitHub hiccup | No (conservative) |

Conservative on failure by design: a GitHub outage or the 60/hr unauth rate
limit must never wrongly burn a user's quota. Lookups are cached module-scope
(15-min TTL) across warm Lambda invocations.

### Direct links: soft gate (measured, not blocked)

A model opened straight from its URL (a pasted or clicked `/share/v/g/…` or
`/share/v/gh/…` link) never passes the Open dialog, which is where every
`record()` call above sits. Until Share#1971 such loads were not metered at
all (codex P1 on that PR). The owner's decision (Pablo, 2026-10-23) is to
**meter direct links but not block them**, and to measure how often the
workaround is used before deciding whether it should be gated:

- **What is metered.** After each successful load, `CadView#onViewerInternal`
  hands the loaded route to `quota/useDirectLinkQuota.js`, which calls the
  same `useQuota().record(key)` the dialog does: private Drive files (a
  link-shared one, which is what a pasted link with no Drive connection
  downloads, is public and never counted: §"Drive visibility"), and `/v/gh/`
  files, whose privacy record-load decides (a public repo comes back
  not-quotable and is never counted). With the `meterLocalFiles` switch on
  (§"Metering local files again"), local `/v/local-only/` files too
  (bldrs-ai/ops#39); with it off, the hook makes no `record()` call for one
  at all. Never hosted `/v/p/` models or generic `/v/u/` URLs, and never
  anything a signed-out user opens.
- **Same key as the dialog**, so the ledger's dedup by share path holds:
  Drive is `${appPrefix}/v/g/<fileId>` (a `/v/g/<drive URL>` link parses to
  the same id), GitHub is `navigateBaseOnModelPath(org, repo, branch, path)`
  without the element path, and a local file is
  `localOnlyPath(appPrefix, <storageId>)`, as the drop and the picker record
  it. A model the dialog already recorded, or one
  reloaded within the window, comes back `alreadyCounted` from `record()`
  (record-load's ledger) and costs no new slot.
  The hook does not short-circuit on the local mirror: OPFS is per browser,
  not per user, so a row from an offline fallback or another account would
  silence this user's server call (codex review on Share#1971). A signed-in
  direct load is therefore one `record-load` call per open.
- **Once per open**, and only after Auth0 settles: before it does,
  `record()` would treat the user as signed out and meter nothing. An open
  is one route result from `Share.jsx` (`routes/modelOpen.ts`): a theme
  toggle, an auth or view-settings re-run and StrictMode's double effect
  reload the same open and are not counted again; an in-app return to a
  model (`?feature=spaModelNav`, A → B → A) is a new open and is recorded
  again (decided on #2011, decision 1). That costs no slot, since the key is
  `alreadyCounted`, but a user over the limit sends
  `quota_soft_limit_exceeded` again on the return. With every open a page
  load, as without the flag, per open is per page (open-205 #2022,
  `in-app-model-switch.md` §5).
- **Never blocks.** If `record()` comes back `allowed: false` (record-load's
  403, or the offline OPFS fallback at the limit), the model stays loaded,
  `QuotaLimitDialog` is not shown, and `quota_soft_limit_exceeded` is sent
  instead (params below). A refused load is not written to the ledger, so the
  same link opened again on a later page load is refused, and counted in GA,
  again. The Open dialog keeps blocking exactly as before.

| Event | Params | Fires |
|---|---|---|
| `quota_soft_limit_exceeded` | `tier` (`free`; `anonymous` before the anonymous tier was removed), `used`, `limit`, `route_kind` (`gdrive` \| `github` \| `local`, the last only with `meterLocalFiles` on), `open_cid` | `useDirectLinkQuota`, when a direct-link load is over the limit; at most once per open |

`route_kind` is a closed set, registered GA-side. `local` was added for
bldrs-ai/ops#39. It is `MODEL_ROUTE_KINDS.LOCAL`, the value `model_view` and
`model_share` already send for a local file, so the events still share one
vocabulary and no new registration is needed. Its `model_share {gate: soft}`
twin carries `source: local`, not `hosted`.

**What the removal of the anonymous tier and Drive visibility changed in
these numbers** (bizdev#341's soft-gate count): `tier: anonymous` events stop
entirely, since signed-out users are never metered; and a free user's Drive
"Anyone with the link" opens stop counting, so a pasted link to one (the
API-key path) no longer produces a `route_kind: gdrive` event. What remains
of `gdrive` is restricted (or unclassifiable) files opened through a Drive
connection. Compare across the deploy date with that in mind.

Sent through `gtagEventWithCid` (`GATE_EVENTS.QUOTA_SOFT_LIMIT_EXCEEDED`),
so it joins the same client's `real_model_open`. GA4 side: register `tier`,
`route_kind` and `open_cid` as event-scoped custom dimensions (the last two
may already exist) and `used` / `limit` as custom metrics.

**Revisit weekly; decide on blocking by 2026-11-23 (Pablo).** Blocking would
mean showing `QuotaLimitDialog` over the loaded model (or before the load)
from this same seam; the event count is the input to that decision.

Covered by `src/quota/useDirectLinkQuota.test.js` (including local files
with the switch on and off, signed in and out),
`src/quota/directLinkSoftGate.spec.ts` (desktop and mobile: a free user at the
limit opens a private GitHub link, it loads, no dialog, one event; it used a
Drive link with no connection until that became public) and
`src/quota/driveLinkVisibility.spec.ts` (desktop and mobile: a link-shared
Drive link opened signed out, over an old full anonymous ledger, and by a
free user at the limit, loads with no `record-load` call and no event).

## Anonymous metering

*Owner decisions 2026-11-25.* A signed-out visitor may open
**`ANONYMOUS_REMOTE_LOAD_LIMIT` (2) remote models per 30-day period**. A
remote load is a model from GitHub (`/v/gh/`), Google Drive (`/v/g/`) or a URL
(`/v/u/`). Local files, the hosted demo and other `/v/p/` models, and the
sample models (GitHub routes, but the first thing a visitor is offered) are
never metered. The rule is `src/quota/anonMeterKeys.js#isAnonMeteredKey`,
which the page, the function and its mock share.

| Stage | When | What the visitor sees | What is recorded |
|---|---|---|---|
| — | 1st remote model | it opens | the token's count, the model's keyed digest, the network's day count |
| `last_free` | 2nd remote model | it opens, with a non-blocking notice (`AnonLastFreeNotice`): "This was your last free model from GitHub, Google Drive or a link until …", with Sign in | the stage, and its one GA event |
| `gated` | 3rd remote model (or any, from a network past its day cap) | it does **not** open: `AnonLimitDialog`, "Sign in to open more models" | the stage (`gatedBy: token \| ip`), and its one GA event |

A model the token has already counted reopens freely, at the limit too (the
ledger keeps a keyed digest per counted model), so a reload, a theme toggle or
an in-app return costs nothing. The gate blocks pasted links as well as the
Open dialog: it runs in `CadView`'s load, before the download, for every
remote route, once sign-in has settled signed out. This differs from the
signed-in direct-link soft gate below, which still only measures. A signed-in
user is never anonymously metered: the load waits for Auth0 to settle
(`AUTH_SETTLE_GRACE_MS`), and past that grace it loads unmetered.

**A load is counted when it is admitted, before the download.** That is
what lets the gate refuse before anything is fetched, and it means a load
that then fails (a mistyped link's 404, a parse error) or that the visitor
leaves mid-way has still used one of the period's remote loads. Opening the
same model again is free (the reopen dedupe), so a retry costs nothing.
Counting only on success would need a second, commit call after the load;
it is a follow-up if failed loads turn out to matter (review on Share#2368).

**Fails open.** The page loads the model unmetered when the meter can't be
reached, answers 5xx, or isn't configured, as `useQuota` does for
`record-load`. And whether the page asks at all is the client's choice: the
known gap of every client-side gate (§"Drive visibility"). What is enforced
against a page that does ask is the per-token count and the IP cap.

### The metering token

One server-issued, HMAC-signed anonymous identity for every metered
anonymous feature (`netlify/functions/_lib/meteringToken.js`), generalized
from the AI relay's token (`_lib/anonToken.js` is the shared scheme;
design/new/ai-workspace.md §7 D5). `bm1.<anonId>.<issuedAt>.<sig>`:

- **It lives exactly one period.** `issuedAt` is the period's start; it
  expires 30 days later. It is **never renewed in place**: the next metered
  use after it expires is answered with a new token with a new random id,
  unrelated to the old one, which starts the next period. Nothing links the
  two.
- **Stored only once used.** The page writes it to localStorage
  (`bldrs.meter.token`) only when the meter's answer carries one, which is
  only on a metered remote load. A visitor who opens only local files, the
  demo or the samples never gets one.
- **Signing out keeps it**, until its period ends.
- Signed with `METERING_TOKEN_SECRET`, or `AI_TOKEN_SECRET` when that is
  unset, so production needs no new secret to start. The schemes differ in
  prefix and key namespace, so neither's token or IP hash is ever accepted as
  the other's (`_tests/meteringToken.test.js`).
- **AI chat is keyed to it too** (owner, 2026-11-25): the hosted
  assistant's anonymous budget is the token's, with nested day, 7-day and
  period caps (design/new/ai-workspace.md §6), and the page keeps one token
  for both (`src/quota/meterToken.js`). The relay's old 24-hour `ba1` token
  is retired.

### The IP cap

What bounds a visitor who clears storage to mint a fresh token is a
**day-salted IP-hash cap: `ANONYMOUS_IP_DAILY_REMOTE_LOADS` (20) remote loads
per network per UTC day**, across every token, env-tunable as
`METER_ANON_IP_DAILY_REMOTE_LOADS`. Twenty is ten visitors' allowance from one
network a day: a shared office or classroom NAT gets well past one person's,
and a script churning tokens is held to twenty. The hash is
HMAC(key, `<UTC day>|<ip>`), so no IP is stored and hashes don't link across
days, as the AI relay's (§7 D5). A network at its cap gates with the same
sign-in prompt (`gatedBy: 'ip'`, worded "This network has opened its free
models … for today"); it doesn't count the load.

### Link at sign-in

When a visitor holding a token signs in, `useAnonMeterLink` (mounted in
`Share.jsx`, keyed on Auth0's settled state like
`useSignedOutDriveCleanup`) asks the meter to **carry the token's
current-period counts and stage into the account**, so signing in or out
can't reset a budget:

- `app_metadata.usageQuota.anonymous = {periodStart, periodEnd, features:
  {remote_load: {count, stage}}, mergedAt}`, in the account's running slot
  period if there is one, else the token's own. A repeat (or a second
  browser's token) takes the larger count and the further stage, so the write
  is idempotent and two tokens count as the larger, not the sum.
- **It does not use up private-model slots.** A signed-in free user's public
  remote loads are unlimited; the remote-load carry records how far the
  visitor got signed out, for the funnel.
- **AI spend is the carry that limits something.** The token's AI spend is
  added to the account's AI ledger record (`aiLedger.js#carryAnonymousSpend`),
  so it counts toward the free account's day, 7-day and period caps
  (ai-workspace.md §6). The carry is a per-day delta: the account's record
  remembers, under a keyed digest of the token, how much of each day it
  holds, and adds only what the token spent since.
- **Only the current token is linked.** No older period is backfilled. The
  token keeps metering after a sign-out, so the visitor who signs out is
  where they were (`anonMeter.spec.ts`). The page asks for the link once per
  token, and again after any signed-out use of it (a remote load, an
  assistant turn: `meterToken.js#forgetMeterLink`). So spend made after
  signing out reaches the account at the next sign-in instead of staying
  outside its caps (codex review on Share#2368). The ledger marks the token
  merged at the first link. Only that one answers `merged: true` and sends
  `anon_limit_signin`, so the event is at most once per token; later links
  answer `already_merged`, carry only what is new, and write nothing to
  Auth0 when nothing changed. A request still held when the link runs and
  settled after it is left out, unless the token is used signed-out again.
- The account write comes first and the merge mark second, so a failure
  between them is retried at the next sign-in and adds nothing twice.
- **A known race:** the link's Auth0 write and a `record-load` (or
  `pro-module`) write at the same sign-in are both read-modify-writes of
  `usageQuota` with no compare-and-swap (§"Out of scope": the Auth0 store
  has none), so one can lose the other's addition: a `loads` row (a free
  extra slot, the user's favour) or the `anonymous` carry (funnel data
  only; the AI carry is in the AI ledger, under compare-and-swap).

**One-time resets at deploy (2026-11-25), each forgiving spend once:**
anonymous AI budgets on the retired `ba1` token start afresh on a new
metering token; free and Pro AI ledger records, which have no
`periodStart` yet, start their first period at their next booked spend,
dropping what the 30 rolling days held; and a browser whose first meter
and AI calls race can be minted two tokens, the last one stored winning.

### Anonymous ledger: retention and purpose

Netlify Blobs store `metering` (`_lib/meterLedger.js`, compare-and-swap
through `_lib/blobCas.js`, which the AI ledger shares):

- `meter/anon/<UTC day the period began>/<anonId>`: per token, only the
  current period's data. **Counts per feature, the limit stage reached**
  (`null`, `last_free`, `gated`, and `gatedBy`), the stages already reported,
  the merge time, and a keyed digest per counted model (HMAC of the token's
  id and the model key, to tell a reopen from a new model; never a key, path
  or URL).
- `meter/ip/<UTC day>/<hash>`: one count per network per day.
- `meter/aggregate/<YYYY-MM>`: ID-free monthly totals (tokens, remote loads
  counted, how many reached each stage, how many were gated by the IP cap,
  how many were carried into an account).

**Retention.** A token's record is **deleted 30 days after its period ends**;
a network's bucket the day after its day. The daily `meter-sweep` scheduled
function does both, finding expired records by their key's day alone, and
folds each deleted token record into that month's aggregate first. Beyond
that only the ID-free aggregates remain. The 30 days are for the link at
sign-in to find a token whose period has only just ended, and for abuse to
be looked into.

**Purpose: limit data stays limit data.** This ledger exists to apply
free-use limits and must never feed general analytics: no per-visitor
reports, no feature-usage profiles, no join to GA or Sentry. The only
statistics allowed out of it are about the limits themselves: how many
visitors reached each stage, how many signed in from a gate. They leave as
ID-free counts:

| Event (GA4, Measurement Protocol) | Params | Sent |
|---|---|---|
| `anon_limit_stage` | `stage` (`last_free` \| `gated`), `feature` (`remote_load`), `gated_by` (`token` \| `ip`, gated only) | by `meter`, the first time a token reaches each stage |
| `anon_limit_signin` | `from_stage`, `feature` | by `meter`, when a token that reached a stage is carried into an account |

All of them under **one fixed client id** (`METER_CLIENT_ID`, the
`client-capabilities` construction), so GA counts each anonymous visitor
once per stage, adds no "users", and can never follow one. The browser sends
nothing for the meter, so it doesn't depend on GA in the page (blocked,
declined, or removed in Share#2354). The rule is written into
`_lib/meterLedger.js`'s header and `meter.js`'s, where it binds. A change
that reads the ledger for anything else is a privacy-policy change first.

## The server is authoritative

`netlify/functions/record-load.js` is the source of truth for signed-in users.

- **Auth:** Bearer token (Auth0), mirroring `unlink-identity.js`.
- **Store:** `app_metadata.usageQuota` via the Auth0 Management API (management
  token cached module-scope across warm invocations).
- **Each call:** prune loads older than the rolling window (7 days) → classify
  privacy → if the path counts and a free user is at limit, deny. GitHub
  privacy is its own lookup; a Drive key counts as sent, since only the client
  can see Drive sharing (§"Drive visibility", server trust).
- **Returns** `{allowed, used, limit, tier, alreadyCounted}`; `limit` is `null`
  for paid (unlimited). HTTP `403` means over quota.
- **Each 403 is recorded against the account** (`_lib/accountUsage.js#recordServerLimitHit`,
  best-effort, at most 1.5 s, production only): a `private_model` limit hit,
  `soft` when the body says `gate: 'soft'` (the direct-link caller), else
  `blocked`. The key is reduced to its route kind and never stored. pro-module
  records its `no_free_model_slot` 403 the same way, as `export_slot`. The
  refusals the page decides itself (the Open dialog's `check()`, the offline
  fallback) are reported through `account-usage`
  ([account-usage.md](account-usage.md) §"A limit hit").
- **Optional body field `gate: 'soft'`** labels that record and nothing else.

> **Why Auth0 `app_metadata` and not a KV store?** Expedient for launch scale.
> Migrating to Netlify Blobs (or similar) is a flagged follow-up for when the
> Management API's rate limits start to bite.

## Client (`useQuota`)

`src/hooks/useQuota.js` exposes `{used, limit, tier, hasCapacity, check, record}`.

- **Signed in:** `record(key)` awaits `record-load`, mirrors the authoritative
  response into OPFS, and force-refreshes the JWT so other `app_metadata`
  readers observe the bumped count. `403` → `{allowed: false}` → the UI shows
  `QuotaLimitDialog`.
- **Signed out:** not metered at all; the same passthrough as the flag off.
- **Drive:** `record(key, {resolveDriveVisibility})`; a public file returns
  `allowed` without calling `record-load` (§"Drive visibility").
- **Server unreachable / `5xx`:** degrades to OPFS-only counting rather than
  blocking — quotas must never make the app *less* available than it is without
  them.
- **Flag off:** short-circuits to unlimited + a no-op `record()` (see Rollout).

The flag is read via `isFeatureEnabled('quotas')` — the `window.location`
function, **not** the `useExistInFeature` hook — so `useQuota` imposes no
React-Router context on its consumers (it renders in containers that some tests
mount without a router).

## Local persistence (OPFS)

OPFS is the **local** backend only: the signed-in mirror and offline
fallback. It is *not* the authority.

- One file, `quota.json`, at the OPFS root, written via the raw browser API
  (`navigator.storage.getDirectory()` → `getFileHandle('quota.json', {create})`).
  There is **no** dependency on the OPFS *service / worker* modules — which is
  why the lib lives in `src/quota/` (a domain module) rather than `src/OPFS/`
  (storage primitives). OPFS is one backend, not the module's identity.
- `loadQuota()` → `{tier, loads}`, returning an empty free default on any
  error, and dropping a legacy anonymous ledger (§"Tiers & limits").
  `saveQuota()` **swallows OPFS errors** so tracking degrades to
  in-memory-only when OPFS is unavailable (private browsing), still notifying
  subscribers via `subscribeToQuota`.

### Schema

```jsonc
// quota.json (client, OPFS); app_metadata.usageQuota (server) mirrors it
{
  "tier": "free" | "paid",
  "loads": [
    { "key": "/v/gh/owner/repo/main/m.ifc", "loadedAt": "2026-06-03T10:00:00Z" }
  ]
}
```

> **No `resetDate`.** Earlier sketches (#1472) used a fixed monthly reset date;
> this design replaced it with a rolling window (30 days, then 7). `loadQuota` silently
> drops a legacy `resetDate` field if present, so older clients upgrade cleanly.

## Metering periods

*Owner decision 2026-11-25. Was a rolling 7 days from 2026-10-26, and a
rolling 30 before that.*

Every metered limit is counted in a **per-user 30-day period**, the same for
an anonymous visitor, a signed-in free user and Pro (whose model limits are
unlimited, so it has none to count). A period starts at the user's first
metered use after their previous period ended, and lasts `PERIOD_DAYS` (30).
It is **not** a calendar month and **not** a sliding window: resets are
staggered per user, and everything a period counted comes back together at
its end. The definition is `src/quota/period.js`, the one module the client,
`record-load`, `pro-module`/`record-export` (through
`export/exportSlots.js`), the MSW mock, the anonymous meter and the pricing
copy all use.

**An account's period is not stored; it is chained from the ledger.**
`period.js#currentPeriod(uses, now)` walks the metered uses' timestamps
oldest first: the first starts a period, a use inside the running period
joins it, the first use at or after its end starts the next. So
`usageQuota.loads[].loadedAt` is all it needs, and `limits.js#slotPeriod` /
`#loadsInCurrentPeriod` are the rows that hold a slot. A writer keeps the
running period's rows and drops the rest; the row that started the period is
always kept, so the chain finds the same start on the next read. No new
field, no migration, and no conflict with how `record-load` stores loads.

**An anonymous visitor's period is its token's life.** The metering token
carries its own start (`issuedAt`) and expires exactly one period later
(§"Anonymous metering"), so the server needs no store to know when a
visitor's period ends.

The edge is exclusive, as every window here has been since Share#1974: a use
exactly 30 days after a period's start is the first of the next period.
`useQuota#check()` re-prunes at call time, so an open tab frees the slots at
the period's end rather than at the next `record()`.

**Existing ledgers at the switch (2026-11-25).** Nothing is migrated. Every
row in `usageQuota.loads` younger than 30 days chains into a period: a free
user who used both slots this week keeps them held to that period's end, up
to 30 days, where the rolling window would have freed each 7 days after it
was taken. That is the owner's tightening. **It also takes back slots that
had already come back:** the old writer pruned to 7 days only when it wrote,
so a user who opened two private models 20–29 days ago and none since still
has those rows, and they chain into a period that hasn't ended (review on
Share#2368: up to 22 days without slots they had back). The owner chose a
one-time prune at deploy (2026-11-30, option (b) on Share#2368), below.
Rows older than 30 days chain into periods that have ended and stay
uncounted. `exportSlots.js#modelSlots`' `nextFreeAt` is now the period's
end, so the Export tab and the slot header say when *all* the slots come
back ("they free up …"), not when the oldest rolls off.

**The one-time prune at the switch.** `tools/quota/pruneLegacySlotRows.mjs`
removes every `usageQuota.loads` row older than 7 days, for every Auth0
user. Under the old rule such a row counted for nothing, so nobody loses a
slot they were owed; rows inside 7 days stay and chain as above. It walks
the tenant through the Management API search, split by `created_at` so no
query passes Auth0's 1000-result cap, and waits out a 429 for as long as
`retry-after` says. Apply re-reads each user from the primary store and
patches `usageQuota` with only `loads` changed (`limits.js#usageQuotaWithLoads`),
so every other field stays as it was. It prints counts only: users
scanned, rows that would go, users regaining slots and how many of those
are at the free limit today. No user id, email or model key is printed.
Report is the default and writes nothing; `--apply` writes. Both are
idempotent. It takes the deploy's own credentials, the ones `record-load`
writes this ledger with:

```sh
export AUTH0_DOMAIN=… AUTH0_CLIENT_ID=… AUTH0_CLIENT_SECRET=…   # Netlify production context
node tools/quota/pruneLegacySlotRows.mjs           # 1. before merging: report, read the counts
# 2. merge Share#2368 and wait for the production deploy to be published
node tools/quota/pruneLegacySlotRows.mjs --apply   # 3. right after: prune
node tools/quota/pruneLegacySlotRows.mjs           # 4. report again: 0 rows older than 7 days
```

Apply right after the deploy, not days before it. A row 5 days old at
apply would otherwise reach 7 days under the old rule and come back
counted under the new one. Exit code 1 means some users failed after their
retries (the summary gives their HTTP statuses) or the walk came up short
of the tenant's count; run it again. Tests:
`tools/quota/pruneLegacySlotRows.test.js`. Once it has run in production
the script has done its job, and it can be deleted in a later PR.

**One period for private models and exports.** As the rolling window was
(owner, 2026-10-26: "private shares and exports should be on the same timing
to keep it simple"), and since 2026-10-27 they are the same slots
(§"Exports use the same slots").

## UI surfaces

Summary only; the wiring lives in
[src/Components/Open/README.md](../../src/Components/Open/README.md) §Usage Quotas.

- **`QuotaBadge`** on the Open toolbar button: hidden < 50% used, shown 50–75%,
  amber ≥ 75%; hidden entirely when `limit === Infinity` (paid or flag-off).
- **`QuotaLimitDialog`** on `403`: states the numeric limit per 30-day
  period, says the slots all come back when the period ends, links to
  `/share/quotas`. Only a signed-in free user can see it,
  so it offers Subscribe only (the anonymous tier's "Sign up free" is gone).
- Gated load sites: Drive picker + recents, GitHub recents + browser, sample
  chips (public, so they pass), and local file + recents + drag-and-drop, which
  `record()` passes while local files are unmetered.

## Pricing copy

The marketing pricing page is a static Next.js build, and its quota copy can't
drift from what is enforced, by construction. `PLANS`
(`marketing/src/lib/pricingPlans.mjs`) is the only place that copy lives, and it
**builds** the Free account allowance from the enforced constants:
`FREE_PRIVATE_MODEL_LIMIT` / `SLOT_PERIOD_DAYS` from `limits.js` ("2 private
models every 30 days — unlimited open, share and export"; "every 30 days",
not "a month", because the period is the user's own 30 days, not a calendar
month; it read "a week" until 2026-11-25; the
separate "2 GLB exports a week" line went with the export count on
2026-10-27). Share Pro reads "Unlimited private models and exports". The signed-out tier ("Bldrs Share", no login) has
the owner's four lines (2026-10-28) from `src/quota/tierCopy.js`, which
`/share/quotas` renders too: local models in the browser with no upload; IFC
and STEP by Conway, "fastest in the industry", with "see the benchmark"
linking `/share/about/conway`; USD, GLB, STL, OBJ and more; public Drive and
GitHub models with unlimited open and share — the last line, since the
anonymous meter (2026-11-25), reads "2 remote models every 30 days from
public GitHub, Google Drive or a URL, plus every sample — sign in free for
unlimited", its count built from `ANONYMOUS_REMOTE_LOAD_LIMIT` and
`PERIOD_DAYS` (`tierCopy.js#anonymousRemoteModelsLine`). No export: it starts
at a free account.
`PricingTiers.tsx`
renders `PLANS` and states no limit of its own; the monthly/yearly toggle only
changes the price. (`.mjs` because `marketing/package.json` has no `"type":
"module"`; marketing's tsconfig has `allowJs` for it.)

`tools/marketing/pricingTiers.test.js` is a drift tripwire over that data, not
a proof against a hostile author. It checks that the Free account plan states
the claim as worded from the constants and says its models export freely,
that the signed-out tier's remote-model count is the enforced one,
that Pro says unlimited for both, that no plan entry (CTA included) puts a
limit on local files, and that every count of models/files/exports/loads
equals the generated claim exactly, window included — so an export count of
any wording, the retired cap coming back, goes red. It proves itself:
`buildPlans()` with other allowances yields their claims, and a hard-coded
wrong number, a removed claim, a local-file limit or load-count copy in
`PLANS` each go red.
Header, enterprise and FAQ copy on the page are reviewed by hand. (Round 1
and 2 of codex review on #1971 tried source-line scanning and then rendered-HTML
parsing; both had bypasses, so the copy moved into data built from the
constants instead.)

It no longer depends on the `quotas` flag. #1965's version allowed no limit
copy while enforcement was off. Now the copy must match the enforced
constants whatever the flag says, so the flag can be staged separately from
the copy. In-app surfaces (`QuotaLimitDialog`, `/share/quotas`, the Export
tab) read the constants directly.

## Funnel analytics

> **Status since #2354 (2026-11-25): browser GA is off**
> (`privacy/analytics.js#IS_BROWSER_GA_ON`), so every event below that the
> browser sends (`real_model_open`, `load_failed`, `model_view` and the rest
> of the normalized events, `quota_limit_reached`, `login`,
> `begin_checkout`, the gate events, `subscription_*_client`,
> `engaged_use` / `return_visit`) is dormant: it only buffers in the inert
> inline stub. What still reaches GA4 is sent from servers:
> `subscription_started` / `_ended` (stripe-webhook) and the cookieless
> per-load `model_open_count` (#2355, `design/new/model-open-counts.md`).
> Server-side limit, gate, login and checkout counts follow in
> `claude/account-usage`. The tables below describe the events as built,
> for when they move server-side or a later opt-in turns browser GA back on.

GA4 events that let the bizdev GA dashboard's funnel card (`bldrs-ai/bizdev`,
`ga/static/index.html`) show **Visit → Model open → Hit a limit → Signed in →
Upgrade click → Subscribed**, so there is a baseline before `quotas` flips on.
The names live in one place, `FUNNEL_EVENTS` in `src/privacy/analytics.js`;
the dashboard queries them verbatim, so rename both ends together or neither.
Everything except `real_model_open` is sent through `gtagFunnelEvent`, which
adds `open_cid` (the `cid.`-prefixed GA client id; left out when GA hasn't
resolved one) so one client can be followed down the funnel. All of it sits
behind the same analytics consent check as every other `gtagEvent`, except
`model_open_count`, which is not a `gtagEvent` (below).

| Step | Event | Params | Fires |
|---|---|---|---|
| Visit | `session_start` / `page_view` | — | GA4 sends these itself |
| Model open | `real_model_open` | `content_id`, `content_type`, `load_outcome`, `stats_*` (below), `local_hour`, `open_kind` (`page` \| `in_app`: the page's first open, or one switched to in-app; `utils/reportModelOpen.js`, open-205 step F), `open_cid` | `CadView` after a real (non-demo) load, once per open: not again for a theme toggle or a view-settings change, which reload the same open (`routes/modelOpen.ts`; open-205 #2022). See `analytics#isRealModelOpen` |
| Visit (all visitors) | `page_visit` | `route_kind` (`home` \| `viewer-demo` \| `viewer-local` \| `viewer-github` \| `viewer-gdrive` \| `viewer-url` \| `marketing` \| `other`), `referrer_class` (`direct` \| `search` \| `social` \| `bldrs` \| `other`), `utm_source` and `utm_medium` (allowlists, plus `other` and `none`), `form_factor`, `session_id` (model_open_count's, so a visit joins its loads), `country` (ISO alpha-2 or `unknown`, added by the function from Netlify's geolocation). No path, referrer or campaign text | **Server:** the `page-visit` function, under the same fixed client id, from a first-party beacon sent once per page load (`index.jsx`). GA's visit count since browser GA went (#2354) ([model-open-counts.md](model-open-counts.md) §"Page visits") |
| Model load (all visitors) | `model_open_count` | `content_type`, `size_bucket`, `source` (`local` \| `sample` \| `github` \| `gdrive` \| `url`), `sample_id` (roster samples only, else `none`), `open_kind`, `form_factor`, `load_outcome` (`displayed` \| `no_geometry` \| `unusable` \| `failed`), `reason_class` and `last_phase` (`none` unless failed), `triangle_bucket`, `error_bucket` and `warning_bucket` (decade buckets, never exact counts), `session_id` (GA's own session param: random, per page load, in memory only); timings in ms when measured: `load_ms`, `first_mesh_ms`, `open_ms`, `parse_ms`, `geometry_ms`. No `open_cid` or content id | **Server:** the `model-open-count` function, through the Measurement Protocol under one fixed client id, from a first-party beacon sent beside `real_model_open` (`modelOpenEvents.js`, same opens) and beside `load_failed` (`loadFailure.js`, same failures). Needs no consent: no identifier of the browser, nothing stored, the visitor's IP not forwarded ([model-open-counts.md](model-open-counts.md)). The main usage signal since browser GA went (#2354) |
| (failed open) | `load_failed` | `content_type`, `size_bucket`, `reason_class`, `last_phase`, `open_kind`, `open_cid` | `CadView#onViewerInternal`'s catch, once per failed attempt, real (non-demo) models only |
| Hit a limit | `quota_limit_reached` | `tier` (`free`; `anonymous` before that tier was removed), `feature` (`QUOTA_FEATURES`: `private_load`) | `QuotaLimitDialog`, once each time the dialog opens, whatever made it show. **Server copy** (`source: 'server'`, `feature` `private_load` \| `export`): once per refusal, where it is decided, under one fixed client id ([account-usage.md](account-usage.md) §"GA"), with `limit_first_reached` once per account, limit and month for the distinct-account count |
| Signed in | `login` (GA4 recommended) | `method`: `google` \| `github` \| `email` \| `unknown`; plus `from: 'gate'` and `feature` (`export` \| `share`) when a visible gate started the sign-in (§"Gate events") | `src/Auth0/useLoginTracking.js`, once per completed sign-in (below); the same claim also forwards it through `account-usage`, which sends it from the server with `source: 'server'` ([account-usage.md](account-usage.md)) |
| Upgrade click | `begin_checkout` (GA4 recommended) | `from`: `profile` \| `export` \| `quota`; `destination`: `checkout` \| `portal` | `goToSubscription` (`Profile/subscriptionNav.js`), which every upgrade CTA goes through; also forwarded through `account-usage` and sent from the server with `source: 'server'` |
| Subscribed | `subscription_started` | `tier: 'pro'`, `source: 'server'`, `cid_source` (`checkout` \| `fallback`), `open_cid` (checkout only), `interval`, `plan` (when the price says) | **Server:** `stripe-webhook`, through the GA4 Measurement Protocol, on the FREE→PRO Auth0 write (§"Server-side subscription events") |
| (lapsed) | `subscription_ended` | same | same, on the PRO→FREE write |
| (seen in app) | `subscription_started_client` / `subscription_ended_client` | `open_cid` | `BaseRoutes#processAccessToken` on `shareProPendingReauth` / `freePendingReauth` (below); the browser *seeing* the transition, not the funnel step |
| (anonymous limit stage) | `anon_limit_stage` | `stage`, `feature`, `gated_by` | **Server:** `meter`, once per metering token per stage, under one fixed client id (§"Anonymous ledger: retention and purpose") |
| (signed in from an anonymous limit) | `anon_limit_signin` | `from_stage`, `feature` | **Server:** `meter`, at the link at sign-in |
| Engaged | `engaged_use` | `window_days` (7), `opens_in_window`, `threshold` (3), `open_cid` | `src/privacy/engagementTracking.js`, on the 3rd real open in a rolling 7 days; at most once per browser per 30 days (below) |
| Returned | `return_visit` | `days_since_last_open` (1-14), `open_cid` | same, on an open 1-14 calendar days after the previous one; once per return day |

### Gate events (Share#1964)

A small set of features sits behind sign-in, shown to everyone, and every hit
is counted, so the paywall axis (bizdev#331) is decided on measured intent.
The names are `GATE_EVENTS` in `src/privacy/analytics.js`. All are sent
through `gtagEventWithCid`, the same `open_cid` attachment as the funnel
events, so a gate hit joins the same client's `real_model_open`, `login` and
`begin_checkout`.

| Event | Params | Fires |
|---|---|---|
| `export_gated` | `reason`: `anonymous` \| `free` | `ExportSection`, when the gate's help opens. `anonymous` is reachable since #1964: the Save dialog opens for a signed-out user, on its Export tab. `free` means, since 2026-10-27, a free user whose model holds no slot while every model slot is taken (it was the 2-exports-a-week cap) |
| `export_model` | `format`, `bytes_bucket`, `source_kind`, `portable`, `free_export`, `slot_taken` | `useExport`, on a delivered download. `free_export`: exported on the free tier (until 2026-10-27: spent one of the 2 free exports). `slot_taken`: that export took a new model slot |
| `export_failed` | `format`, `reason`: `no_slot` \| `denied` \| `unavailable` \| `error` | `useExport`, once per run that delivers no file (`unavailable`: the cached artifact is gone; `no_slot`: refused for want of a free model slot, replacing `free_limit` on 2026-10-27) |
| `share_gated` | `reason`: `local_file`; `signed_in` | `ShareControl`, when the local-only Share gate's help opens |
| `share_interest` | `feature`: `save_to_cloud`; `signed_in` | `ShareControl`, the "Save to Google Drive or GitHub to share — coming soon" line; at most once per opening of the help |
| `local_link_missing` | `origin`: `this_browser` \| `unknown`; `legacy_route`; `signed_in` | `CadView`, the first `UploadNotInBrowserError` per route, beside (never instead of) AlertDialog's `alert` event. `legacy_route`: the URL arrived as the pre-#1959 `/v/new/` form (`ShareRoutes#LegacyUploadRedirect` marks the redirect in router state). Same `isRealModelOpen` guard as `load_failed` |
| `local_link_missing_action` | `action`: `open_file` \| `dismiss`; `origin` (the paired `local_link_missing`'s) | `AlertDialog`, once per shown "File not in this browser" dialog: the "Open a file" button, or any other close. Skipped for a repeat alert, like `alert` |
| `quota_soft_limit_exceeded` | `tier`, `used`, `limit`, `route_kind`: `gdrive` \| `github` | `quota/useDirectLinkQuota.js`, when a model opened from its URL is over the limit; the load is not blocked (§"Direct links: soft gate"). Server copy from record-load's 403, labelled soft by the `gate: 'soft'` the hook now sends ([account-usage.md](account-usage.md)) |

A sign-in started from a gate (`Auth0/gateLogin.js`) adds `from: 'gate'` and
`feature` to `login`. The gate writes one attempt record to localStorage,
`{feature, returnTo, attemptId, at}`:
- **Attribution.** `feature` is taken by whichever tab wins `login`'s
  cross-tab claim, inside the claim, so it lands on the one `login` sent.
- **Return.** `returnTo` (the export gate's 'export') reopens the Save dialog
  on Export, and only in the page that started the attempt.
- **Lifetime.** The record is dropped on dismissal of the login dialog and
  when a sign-in starts from the Profile menu. Both parts expire after 10
  minutes, so an abandoned popup neither labels nor reopens anything for a
  later sign-in.
- **No storage.** Without storage it records nothing: no attribution, no
  return.

GA-side these params need **event-scoped custom dimensions** before they
appear in reports: `reason`, `signed_in`, `format`, `source_kind`,
`portable`, `free_export`, `slot_taken`, `bytes_bucket`, `origin`,
`legacy_route` and `action`. `feature` and `from` are
already on the funnel's list below; GA4 keys a dimension by parameter name,
so one registration covers these events too, and the same goes for
`open_cid`. They are added to the GA4-admin follow-ups at the end of this
section.

`origin` on `local_link_missing` comes from the upload ledger
(`connections/uploadLedger.js`), a never-pruned localStorage list of the local-only
storage ids this browser has held. It is written when an upload loads
successfully (CadView) and seeded from local recents at app start, before
`pruneLocalRecents` deletes the recents of lost uploads. Profile -> Clear Local
Cache does not clear it, because "held it, lost it" is the case it measures.
A full site-data wipe clears the ledger with OPFS, so a miss in it means
another machine or a full wipe; that is why the value is `unknown` and not
`other_browser`. The ledger holds UUID-derived ids only, and only the
closed-set verdict reaches GA.

`signed_in` on `local_link_missing` is read after auth settles, not at the
failure: a local-only route never awaits auth, so a signed-in visitor opening
a dead link on a cold load would otherwise be counted signed out. The alert
still shows at once; only the GA send waits. `legacy_route` undercounts: the
`/v/new/` marker lives in router state on the history entry, so a hash push
before the failure drops it (never a mislabel). The ledger seed can race too:
`OpenModelDialog` also prunes local recents, and on a cold load with `#open`
it can prune a recent before the seed runs; that is bounded, because the seed
has run on every earlier startup and every successful load records its id.

The parts that aren't obvious:

- **`login` is a completed sign-in, not an authenticated boot.** Most
  authenticated page loads just restore the cached session (`cacheLocation:
  'localstorage'`), and those don't count. A popup login is counted in the
  opener, on its in-page signed-out → signed-in edge. A redirect login has no
  such edge, so it's counted from the SDK's one `onRedirectCallback` call
  (`Auth0ProviderWithHistory` → `markRedirectLogin`). The popup's own callback
  is skipped, because the popup closes before its beacon can be relied on.
  Other open tabs see the same edge (they all get the `refreshAuth` storage
  event), so the first tab to report writes `sub|auth_time` (from the ID
  token) to localStorage and the others skip it. Those tabs hear the event
  at the same moment, so the read-compare-write-emit runs under a Web Lock
  (`navigator.locks`, via `src/privacy/crossTabLock.js`); without one two
  tabs could both read the old value and both emit. Where the Web Locks API
  is missing the claim runs unlocked and that race remains. `method` comes
  from the user id's connection prefix (`google-oauth2|`, `github|`,
  `auth0|`). For a linked account that is the *primary* identity, not
  necessarily the button the user pressed.
  - **A sign-out forgets the reported sign-in.** `auth_time` alone can't
    tell a sign-in apart from the one before a signed-out period that left
    the Auth0 session alive: the next popup sign-in (no `prompt: 'login'`
    unless a scope is being changed) completes from that live session and
    its ID token carries the same `auth_time`. The app's own sign-outs —
    Profile → Log out, the Open dialog's GitHub Remove and the
    `invalid_grant` logout — all end the session, via `/v2/logout` and back
    to the origin (`src/Auth0/logoutOptions.js`, Share#1923). A tab can
    still settle signed out with the session alive, though: auth0-react
    re-derives `isAuthenticated` from the SDK's cached user after every
    token call, and a `logout` passing `openUrl` flips it in place without
    visiting `/v2/logout`. So whenever a tab settles signed out — in place,
    or on a page load that comes up signed out, as on the return from
    `/v2/logout` — it clears the marker, under the same Web Lock, whichever
    way it got there. A cached-session boot never passes through signed out,
    so it never clears. Other tabs aren't told about a sign-out (the SDK doesn't
    broadcast it): a tab still signed in in memory makes no edge for the
    next sign-in, so it neither clears nor claims. The tabs that do claim
    are signed out themselves and cleared on the way in, well before the
    sign-in they then race on, so they still dedupe each other. Re-counting
    one sign-in would take a tab that first settles signed out inside that
    sign-in's completion window.
- **No `sign_up`.** Nothing in the token reliably marks a brand-new account
  (no `logins_count` or `created_at` claim; that would take an Auth0 Action).
  "Sign up free" therefore reports as `login`.
- **`begin_checkout` includes portal visits.** A known Stripe customer goes to
  the billing portal instead of checkout. That might be a lapsed subscriber
  resubscribing, or a current one managing billing, so `destination` keeps
  them apart. For the strict "upgrade click" step, filter to
  `destination = checkout`. `QuotaLimitDialog`'s Subscribe button used to set
  its own `/subscribe/` URL; it now goes through `goToSubscription` too.
- **`subscription_*_client` fires once per tier change seen.** These were
  `subscription_started` / `subscription_ended` until the server took those
  names (§"Server-side subscription events"); the dedupe below is unchanged.
  One pending token is
  processed on the cached and fresh-claims passes, again on every reload
  until the reauth, and in every tab. `src/app/subscriptionTracking.js`
  keeps the last pending status it reported for each user (Auth0 `sub`) in
  localStorage, with an in-memory fallback when storage throws, and a repeat
  of it doesn't report again. A *different* pending status always does,
  because the server writes the two pending statuses strictly alternately,
  one per tier change (`netlify/functions/_lib/subscriptions.js`).
  - **The marker resets on a settled status from a fresh token.** The same
    pending status can be a new transition too: subscribe, reauth, lapse,
    resubscribe, where this browser never saw the lapse's
    `freePendingReauth`. So when a *fresh* token carries a settled status
    (`sharePro`, or any free status, unset included), the marker is cleared
    and the next pending status counts. Two tokens count as fresh. One is
    BaseRoutes' fresh-claims pass (`cacheMode: 'off'`). It starts only after
    the boot's cached (`cacheMode: 'on'`) call has settled: auth0-spa-js
    coalesces concurrent `getTokenSilently` calls on
    `clientId::audience::scope`, without `cacheMode` in the key, so an `'off'`
    call made while the `'on'` one is in flight just gets the cached token
    back, which would be labeled fresh. It is chained after `isAuthResolved`
    is set, so it still doesn't hold up the first model load, and it's
    skipped when the cached call fails with `login_required` or
    `invalid_grant`. The other is the
    token `ProfileControl` reads when it hears `refreshAuth` after a popup
    sign-in, which is how the reauth modal completes. That read uses
    `cacheMode: 'on'`, but the popup has just written its newly minted token
    to the shared localstorage cache under the same key, so its claims are
    current. The fresh-claims pass alone isn't enough: it runs once per page
    load, at boot, so it sees the pending status and not the reauth that
    settles it. SPA navigations after that only use the cache.
    Settled statuses on the *cached* token are ignored. Every boot runs the
    cached pass first, and a stale cached token can still say free after
    the fresh one has gone pending, so clearing on it would count again on
    every boot. Both callers decode the token through
    `trackSubscriptionFromToken`, so they read the same claim.
  - **Cross-tab claims are locked.** Two tabs processing the same pending
    token could both read the old marker before either writes. The
    read-compare-write-emit runs under a Web Lock named for the marker key,
    with the in-page guard set before the lock is requested, so this page's
    own cached and fresh passes can't both queue a claim. Without the Web
    Locks API the claim runs unlocked and the race remains.
  - **Gaps.** If the user never completes the reauth between two
    transitions, nothing clears the marker, so a repeat of the same pending
    status is still missed. The post-popup reset also needs `ProfileControl`
    mounted to hear `refreshAuth`, as the popup `login` edge does
    (`useLoginTracking.js`). Where it isn't mounted, the reset waits for the
    next full page load. The marker is also per-browser, so seeing the
    pending state on two devices counts twice.

- **`engaged_use` and `return_visit` are browser-side counters (Share#1960,
  bizdev#339).** GA4 cannot express "3rd model open in a rolling 7 days" as
  a key event, so `trackEngagementOnOpen` (`src/privacy/engagementTracking.js`) keeps a
  capped list of open timestamps, the last `engaged_use` time and the last
  `return_visit` day under localStorage key `bldrs.ga.engagement`, and sends
  the event when the open earns it. They are retention steps on the bizdev
  funnel (§"Funnel analytics").
  - **What counts as an open** is `real_model_open`: `CadView` calls it from
    inside the `isRealModelOpen` branch, right after that event. The hosted
    demos (`index.ifc` and `index.step`, the latter the `/viewer/step`
    landing page's target) and `*.netlify.app` are excluded exactly as there,
    and gtag/js only loads on prod hosts (`index/ga.js#shouldInitGa`), so
    review and CI traffic never reaches it. Team members' own opens on
    bldrs.ai are counted, as for `real_model_open`: they are filtered at
    query time on the bizdev dashboard (`GA_CONFIG.orgUsers`), not in the
    client. A reload of the same model's open (a theme change or Widget API
    view settings re-create the viewer and re-run the load) is not a second
    open: `CadView` sends none of the open events for it (below), and the
    tracker skips a call whose open key (`routes/modelOpen.ts`) equals the
    previous counted open's. Opening the same model again counts, on a later
    page load or in-app (A → B → A, and A → demo → A, which the model-keyed
    guard before open-205 #2022 skipped).
  - **Consent:** analytics is opt-in since Share#2051, and since #2354 Google
    Analytics is off in the browser for everyone, with nothing that asks
    (`design/new/analytics-consent.md`). So these two events are dormant:
    `isAllowed()` (`allowsAnalytics(getConsentLevel())`) is true only for a
    visitor who accepted under #2051, and even then gtag/js never loads to
    send them. They come back with a later opt-in. Nothing is read, written
    or sent without consent, and opens made before it are never counted
    retroactively. The check repeats
    inside the lock, because consent can be withdrawn while an open waits
    behind another tab's hold.
  - **Fails closed.** If localStorage cannot be read or written the open is
    not counted: a per-page fallback would fire `engaged_use` for anyone who
    opens three models in one session and again on every reload. Under-count
    is the safe error for a retention metric, because over-counting inflates
    it. It is also per browser, so one person on two browsers counts twice.
  - **Windows:** the 7-day window excludes its edge (an open exactly 7 days
    old is outside it); `return_visit` is measured in local calendar days, so
    DST cannot make a day 23 or 25 hours, and sends once per day. Stored times
    in the future (clock moved back) are dropped, and a future `engaged_use`
    time is clamped to now, so a clock step-back cannot send it twice. The
    read-compare-write-emit runs under a Web Lock so two tabs cannot both
    emit.

### Server-side subscription events

Until 2026-10 the funnel's Subscribed step was counted only by the browser,
when an open app processed the user's `shareProPendingReauth` token. A
subscription that started or ended while the app wasn't open — or by a user
who never came back to it — was never counted. The Stripe webhook now sends
`subscription_started` and `subscription_ended` itself, through the
[GA4 Measurement Protocol](https://developers.google.com/analytics/devguides/collection/protocol/ga4)
(`netlify/functions/_lib/subscriptionAnalytics.js`).

- **When: once per subscription status transition, read off the Stripe
  event.** Each Share Pro subscription's move into an entitling status
  (`active`, `trialing`, `past_due` — `_lib/subscriptions.js`) sends
  `subscription_started`, and its move out sends `subscription_ended`. Stripe
  describes each status change in exactly one event, so that event is the
  trigger (`subscriptionAnalytics.js#subscriptionTransitionOf`):

  | Event | Counts as |
  |---|---|
  | `customer.subscription.created`, already entitling (card checkout, trial) | started |
  | `customer.subscription.updated`, entitling now, `previous_attributes.status` not (incomplete → active after 3-D Secure; unpaid → active) | started |
  | `customer.subscription.updated`, not entitling now, previous status was (past_due → unpaid, → paused) | ended |
  | `customer.subscription.deleted`, unless the user was already FREE in Auth0 when it arrived | ended |
  | anything else: a renewal, past_due ↔ active, incomplete → incomplete_expired, another price | nothing |

  **Why not the Auth0 tier write** (#1983's first design): one checkout
  sends `created` and `updated` seconds apart, their deliveries overlap, both
  read FREE, both write PRO — and each would have sent `subscription_started`.
  GA4 never dedupes a Measurement Protocol event, so the double count would
  be permanent (Codex P1 on #1983; owner's call, 2026-10-28, to count per
  subscription). The `deleted` guard is the one read of Auth0: a deleted
  event carries no previous status, and a subscription canceled after going
  `unpaid` already ended at `unpaid`, when the user went FREE.

  **Sent only when the webhook answers 200** (applied, or acknowledged as
  not applicable, e.g. no Auth0 user for the customer: the subscription
  still changed in Stripe). A delivery answered 500 sends nothing, and
  Stripe's redelivery of it sends it once.

  **Where this diverges from the user's tier.** A user holding two Share Pro
  subscriptions at once counts a start for each, and an end when either one
  ends, though they were Pro throughout. Rare (the billing portal manages one
  subscription); the tier is still exact in Auth0.

  Known gaps, each a missed event and never a double count unless noted,
  accepted because Stripe — not this column — is the record of revenue:
  - a delivery that reaches the report with under 3 s of its budget left;
  - a `deleted` whose user Auth0 already shows FREE for another reason (a
    lost promotion) is not counted as an end;
  - Stripe's at-least-once delivery can, rarely, deliver one event twice even
    after a 200 (its docs say to dedupe by event id). Nothing here stores
    event ids, so that rare duplicate would count twice;
  - a PATCH that Auth0 applies but whose response is lost no longer matters
    here (the count doesn't depend on Auth0 writes), and the sweep's
    repairs are not reported, as before.
- **Who: the paying browser's visitor id.** `goToSubscription` adds
  `gaRef=gacid_<id with _ for .>` to the `/subscribe/` URL. Since 2026-12-01
  the id is the first-party visitor id (`app/funnelStep.js
  #visitorCheckoutReference`; analytics-consent.md §"The funnel"), so the
  subscription lands on the same GA client as that visitor's page visits,
  model opens and funnel steps; before, it was the GA cookie id, gone since
  #2354. Stripe keeps it with the payment, which the owner accepted. The
  page then sets it as the Stripe pricing table's `client-reference-id`.
  That is the pricing table's only per-session field — it cannot set `metadata` —
  and Stripe copies it to the Checkout Session's `client_reference_id`. It
  accepts only alphanumerics, `-` and `_`, silently dropping anything else,
  hence the encoding (`src/privacy/gaClientReference.js`, shared by both
  ends). The webhook lists the event's customer's Checkout Sessions (one
  Stripe call, 1.5 s, no retry) and decodes the reference from the session
  that created the event's subscription, else the newest completed one (a
  resubscribe through the billing portal has no session of its own), else
  the newest of any. That
  id is the Measurement Protocol `client_id`, and also goes out as `open_cid`
  (`cid.<id>`), the same join key every app funnel event carries.
- **Fallback.** With no reference (consent withheld, GA blocked, a checkout
  that didn't go through the pricing table, or a key that can't read Checkout
  Sessions) the `client_id` is a SHA-256 of the Stripe customer id
  (`<uint32>.<uint32>`), stable per customer so a start and its end pair up.
  The event says so with `cid_source: 'fallback'` and carries no `open_cid`,
  so it is never joined to a browser it doesn't belong to.
- **Params.** `tier: 'pro'`, `source: 'server'`, `cid_source`, `open_cid`
  (checkout only), `interval` (`month` / `year`) from the Pro price on the
  event's subscription, and `plan` = that price's `lookup_key` when one is
  set. Never an email, a name, or a Stripe id.
- **Never breaks the webhook.** Every step is best-effort: the Checkout
  Session lookup and the POST each time out after 1.5 s, and any failure is
  logged (`console.warn`, with the API secret scrubbed) and swallowed. A GA
  failure never changes the response code: a 5xx would make Stripe redeliver
  the event, and the redelivery would send it again. Nor may GA push the delivery past the
  function's time limit, which Stripe sees the same way (Codex on #1983): the
  report runs against the handler's deadline (Lambda's
  `getRemainingTimeInMillis()`, else 10 s from the start), is skipped with
  under 3 s left, and otherwise shortens both timeouts so it finishes a
  second before the deadline. Without `GA4_MEASUREMENT_ID` and
  `GA4_API_SECRET`, or for a test-mode (`livemode: false`) event, it logs one
  INFO line and sends nothing.
- **The browser's events were renamed, not removed.** The client-side
  sighting (`subscriptionTracking.js`) now reports
  `subscription_started_client` / `subscription_ended_client`. Under the old
  names every subscriber who returned to the app would have counted twice.
  Kept because the gap between the two counts is "subscribers who came back
  to the app", and the client event rides a real browser session (landing
  page, source/medium) that a Measurement Protocol event, with no
  `session_id`, does not. The names live in `src/privacy/subscriptionEventNames.js`,
  which the app and the function both import.
- **Reading the series across the change.** Before the deploy,
  `subscription_started` was the client event; after it, the server's. Mark
  the date on the dashboard. The server count should run at or above the old
  one, never below.

**Setup (owner, once).** Nothing is sent until both are done:

1. GA4 → Admin → Data streams → the bldrs.ai web stream (`G-GRLNVMZRGW`,
   the id in `src/index/ga.js`) → **Measurement Protocol API secrets** →
   Create. Accept the user data collection acknowledgement if asked, name
   it `stripe-webhook`, and copy the secret value.
2. Netlify → **`bldrs-share-prod`** → Site configuration → Environment
   variables, scoped to **Functions** and the **Production** context only:
   `GA4_MEASUREMENT_ID` = `G-GRLNVMZRGW`, `GA4_API_SECRET` = the secret.
   Not on deploy previews: their test traffic must not reach the
   production property (the `livemode` check is a second guard,
   not the only one).
3. If `STRIPE_SECRET_KEY` is a restricted key (`rk_live_…`), give it
   **Checkout Sessions: Read**. Without it the lookup gets a 403 and every
   event goes out with the fallback client id.
4. Redeploy production so the function picks up the variables, then watch
   the function log for `subscription_started … sent to GA (client id from
   checkout)` on the next subscription. GA answers 2xx even to a malformed
   event or a wrong secret, so a one-off check against
   `https://www.google-analytics.com/debug/mp/collect` (same query and body)
   is the way to see validation messages.

### Load outcome (Share#1954)

`real_model_open` only ever sees loads that returned, so GA could not see
loads that failed, loads that "succeeded" with an empty viewer, or how big the
model was. The numbers it did carry (`stats_errorCount`, `stats_warningCount`,
`stats_loadTime`) did not mean what their names said (ops#28 §1, §4). Source
trace: <https://github.com/bldrs-ai/ops/issues/28#issuecomment-6322838217>.
The params are assembled in `src/loader/loadAnalytics.js`; the per-load tallies
live on the reporter in `src/loader/loadProgress.js`.

- **`load_failed`** carries only closed-set values, never text from the error,
  file or URL. `reason_class` is `oom` | `parse` | `unsupported_schema` |
  `unrecognized_format` | `other` (`classifyLoadFailure`, a heuristic over the
  error's type and message: `parse` means the bytes arrived and could not be
  turned into a model, a network or routing failure is `other`;
  `unrecognized_format` is conway's own verdict that the bytes are not a STEP
  file it recognises, read from the load status of an `EngineOpenFailureError`
  — the reason text itself never reaches GA, it is on the Sentry event).
  `size_bucket` is `<1mb` | `1-10mb` | `10-50mb` | `50-200mb` | `200mb+` |
  `unknown`. `last_phase` is the reporter's last phase as a slug from a fixed
  list, `other` for anything else, `none` when no load had begun. It is sent from the one catch every failure of an attempt
  reaches, not from `loadModel`'s own, which also sees the auth-shaped first try
  that `loadModelWithAuthRetry` retries and may win.
- **`load_outcome`** is `displayed`, `no_geometry` or `unusable`, from
  `classifyLoadOutcome`. Only the conway path reports geometry counts, so every
  other format reads `displayed` (the same default the Sentry tag has). A build
  of 0 vertices is `no_geometry` when conway's own counts say the file has
  nothing to draw (Share#1962): no products (`getProductCount() === 0`), or
  products none of which has a drawable representation
  (`getProductsWithGeometryCount() === 0`), in both cases with a confirmed
  `getErrorCount() === 0` and no errors in the reporter's Logger tally
  (`engineErrorTotal`, for errors `getErrorCount()` can omit). It is `unusable`
  when conway logged errors alongside (zero products with errors is a parse that
  died before recording any), when it counted geometry yet nothing was built,
  and whenever a count the verdict needs is absent (an engine that does not say
  has not said zero). A `no_geometry` open is still a
  `real_model_open`, so it counts as an open, and not a `load_failed`; the user
  gets a non-error "No 3D geometry" dialog (`AlertDialog`, `noGeometry`) that
  leaves the model in place, counted as an `alert` event under a constant
  message. Its Sentry diagnostics event, when the load had warnings, is sent at
  `info` level instead of `error`, tagged `load_outcome:no_geometry`. `load_outcome`
  is a text dimension, so the new value needs no GA4 admin change; any dashboard
  query that read `unusable` as "empty viewer" now needs `no_geometry` too.
- **Severity.** `stats_engineErrorTotal` / `stats_engineErrorDistinct` /
  `stats_engineWarnDistinct` / `stats_dataDefectTotal` come from conway's
  `Logger` through the reporter's proxy, which sees every occurrence, not only
  the first one conway echoes to the console. A data defect (conway's
  `dataDefect` category, plus the two unmarked fallback messages
  `isDataDefectDiagnostic` knows) is counted in `dataDefectTotal` and not in the
  engine counts. They are absent, not zero, for a load no engine reported on.
- **Page noise.** The console tee is every `console.warn` / `console.error` on
  the whole page during the load, download window included. It is now
  `stats_pageErrorCount` / `stats_pageWarnCount`. The unqualified
  `stats_errorCount` / `stats_warningCount` are reserved for conway's own counts
  and are **not sent** until conway#740 adds `Statistics.getErrorCount()` /
  `getWarningCount()`: `ShareIfcLoader` already forwards them when they exist.
  The Sentry diagnostics gate in `CadView` uses the engine pair when present,
  else the page pair, so #1767's chip behaviour is unchanged.
- **Timings.** `stats_loadTime` is the wall clock from load start to the load
  returning, the same definition for every format. Conway's total is
  `stats_openMs`: open + parse + demand-prep only, no download, wasm init,
  geometry pump, batched build or scene add. `stats_firstMeshMs` is the same
  clock at the first geometry on screen: the first preview mesh or streamed
  batch on the progressive IFC/STEP path, otherwise the moment the finished
  model is added to the scene. `stats_cacheHit` is `"true"` when the GLB
  artifact cache served the model (which `content_type` reports as plain `glb`),
  `"false"` otherwise, including every format that has no artifact cache.
- **Sentry-only counts.** The load diagnostics event's `loadDiagnostics` context
  carries `productCount`, `productsWithGeometryCount` and `dataDefectCount`
  (conway's `getProductCount`, `getProductsWithGeometryCount`,
  `getDataDefectCount`, absent when the engine does not report them), so the
  "built nothing" population can be split by cause from data. Of the three
  only `productCount` and `productsWithGeometryCount` are also GA params (below);
  the data-defect count stays reporter-only, because `stats_dataDefectTotal`
  already carries the reporter's own tally.
- **Counts.** `stats_vertexCount`, `stats_triangleCount` (conway path only),
  `stats_productCount` (`Statistics.getProductCount`) and
  `stats_productsWithGeometryCount` (`Statistics.getProductsWithGeometryCount`,
  conway#740; absent, not 0, when the engine does not report it). The
  partial-load fraction is not computed client-side: GA derives it as
  `stats_productsWithGeometryCount / stats_productCount`.
- **Not covered.** A GLB cache hit has no geometry counts, so it reports no
  vertex or triangle counts and `load_outcome` defaults to `displayed`.

GA4-admin follow-ups (Admin → Custom definitions / Key events). None of this
has a backfill, so these only start accruing data once registered:

- Load outcome (Share#1954), event-scoped, **dimensions** (text): `load_outcome`,
  `reason_class`, `size_bucket`, `last_phase`, `stats_cacheHit`. **Metrics**
  (standard, numeric): `stats_vertexCount`, `stats_triangleCount`,
  `stats_productCount`, `stats_productsWithGeometryCount`, `stats_firstMeshMs`
  and `stats_openMs` (unit:
  milliseconds), `stats_engineErrorDistinct`, `stats_engineErrorTotal`,
  `stats_engineWarnDistinct`, `stats_dataDefectTotal`, `stats_pageErrorCount`,
  `stats_pageWarnCount`. `content_type` is shared with `real_model_open`.
  `stats_loadTime` changes meaning for IFC/STEP (it was conway's parse timer, so
  it jumps up); mark the change date on the dashboard rather than comparing the
  series across it.

- Register **event-scoped custom dimensions** for `method`, `tier`, `feature`,
  `from` and `destination`, and, for the gate events (§"Gate events",
  Share#1964), `reason`, `signed_in`, `format`, `source_kind`, `portable`,
  `free_export`, `slot_taken`, `bytes_bucket`, `origin`, `legacy_route` and
  `action`. `open_cid` needs nothing new: GA4 keys an
  event-scoped dimension by parameter name, not by event, so the one
  registered for `real_model_open` applies to these events too.
- Mark **`login`** and **`subscription_started`** as **key events**.
- For the server-side subscription events (§"Server-side subscription
  events"): register **event-scoped custom dimensions** for `cid_source`,
  `interval` and `plan` (`tier` and `source` are already registered). The
  Measurement Protocol API secret is set up as described there.
- For `engaged_use` / `return_visit`: register **event-scoped custom
  dimensions/metrics** for `window_days`, `opens_in_window`, `threshold` and
  `days_since_last_open` (numeric, so metrics), mark both events as **key
  events** (bizdev#339).
- For the normalized events (§"Analytics: normalized tier events"):
  register **event-scoped custom dimensions** for `source` and `gate`.
  `tier`, `route_kind` and `open_cid` are already registered.
- For `page_visit` ([model-open-counts.md](model-open-counts.md) §"Page
  visits"): register **event-scoped custom dimensions** for `referrer_class`,
  `utm_source`, `utm_medium` and `country`. `route_kind` and `form_factor`
  are already registered (`form_factor` with `model_open_count`); `session_id`
  needs none.
- For `model_open_count` ([model-open-counts.md](model-open-counts.md)):
  register **event-scoped custom dimensions** for `sample_id`, `open_kind`,
  `form_factor`, `load_outcome`, `triangle_bucket`, `error_bucket` and
  `warning_bucket`, and **metrics** (numeric, unit: milliseconds) for
  `load_ms`, `first_mesh_ms`, `open_ms`, `parse_ms` and `geometry_ms`. `content_type`, `size_bucket`, `source`, `reason_class`
  and `last_phase` are already registered. `session_id` is GA's own session
  parameter and needs no registration for session grouping; try registering
  it as an event-scoped dimension for per-session rows, and if GA refuses
  the reserved name, group by GA's sessions.
- For the per-account usage events ([account-usage.md](account-usage.md)
  §"GA"): register **event-scoped custom dimensions** for `limit` and
  `period` (on `limit_first_reached`); the rest, `gate` included, are
  already registered.
- For the feedback events (§"Feedback events"): register **event-scoped
  custom dimensions** for `feedback_source`, `rating`, `has_note`,
  `has_screenshot`, `model_choice` and `stage`, and **metrics** for `steps`
  and `tool_calls` (numeric). `tier`, `source`, `route_kind` and `reason`
  are already registered.

### Feedback events (Share#2306)

Feedback to Bldrs (the assistant's thumbs under a reply now, the general
feedback item #2312 next) sends two GA events, structured fields only. The
text, the note and any screenshot go to Bldrs' own store, never to GA; the
two share only `feedback_id`. [feedback.md](../tracks/community-t100/feedback.md) is the source for
the module, the record and the privacy rules.

| Event | Params | Fires |
|---|---|---|
| `feedback_submitted` | `feedback_id`, `feedback_source` (`assist_reply` \| `general`), `rating` (`up` \| `down` \| `none`, left out for none at all), `has_note`, `has_screenshot`, `tier`, the model's `source` and `route_kind`; for `assist_reply` also `model_choice` (`default` \| `free_models` \| `picked` \| `byok`), `steps`, `tool_calls` | `feedback/submitFeedback.js`, once per record: one per rating change |
| `feedback_failed` | `feedback_source`, `stage` (`send` \| `screenshot`), `reason`, `status` (refused send), `feedback_id` (send) | a failed post (`postFeedback`, each failed retry too), or a failed screenshot capture (`captureViewerScreenshot`) |

`feedback_source` is not `source`, which on these events stays the model's
source as on the normalized events below: GA keys a dimension by name.

### Analytics: normalized tier events

The events above grew one at a time, each shaped by where it fires: a tier
on `quota_limit_reached`, a `reason` on `export_gated`, `signed_in` on
`share_gated`, nothing at all on `share`. So "how often does a free user
hit a wall exporting a local file?" means joining four differently-shaped
events. Three normalized events sit **beside** them instead: one per action,
with who, from where, and what the gate did as params. This is "normalized in
the database sense" (owner, 2026-10-26).

| Event | Action | Params |
|---|---|---|
| `model_view` | a real model open | `tier`, `source`, `route_kind`, `content_id`, `gate: 'none'`, `open_cid` |
| `model_share` | handing out, or opening, a model in a way the tiers meter as sharing (below) | `tier`, `source`, `route_kind` and `content_id` (where known), `gate`, `open_cid` |
| `model_export` | a GLB export | `tier`, `source`, `route_kind` and `content_id` (where known), `gate`, `open_cid` |

- **`tier`**: `anon` \| `free` \| `pro`. Derived the way the quota code
  derives it, `quota.js#getTier` (and so `proStatus.js`:
  `shareProPendingReauth` is `pro`). Where the gate already had a tier, that
  tier is used: QuotaLimitDialog's prop, and record-load's answer on the
  soft gate. `anon` is the SIGN-IN tier, not a quota tier: since #1977
  signed-out users are never metered, so quota tiers are `free` / `paid`
  only (`getTier` returns null when signed out) and a gate's explicit tier is
  never "anonymous". A missing quota tier (null or undefined) is not mapped to
  anything: the event falls back to the sign-in tier read at emit time
  (`modelActionTier`, `trackModelActionWhenAuthSettled`), so a signed-in user
  can't land in the `anon` cell by a gate that had no tier to give. Note the
  vocabulary: `quota_limit_reached` and `quota_soft_limit_exceeded` send
  `tier` as `free` / `paid` (`anonymous` only on events from before #1977) in
  the same (registered) dimension, so filter by event name when you cut by
  tier.
- **`source`**: `local` (a file from the user's computer, `/v/local-only/`)
  \| `hosted` (everything else: Drive, GitHub including the samples, a
  generic URL, a hosted `/v/p/` project file).
- **`route_kind`**: the finer cut under `source`. The values are `local`,
  `project` (`/v/p/`), `github`, `gdrive` and `url`. `github` and `gdrive`
  are the values `quota_soft_limit_exceeded` already sends.
- **`gate`**: `none` (the action happened), `upsell` (a gate showed an upsell
  in place of the action), `blocked` (refused), `soft` (allowed, but over
  the limit and recorded as such).
- **`content_id`** (Share#1981): the model's key, so GA can count **distinct
  models** from these events (activity per action is not models: a model
  already in a slot is opened, shared and exported without limit). It is the
  value `real_model_open` sends under the same parameter, from the same
  function, `analytics#modelContentId` (the route's `downloadUrl`, else its
  `filepath`), which `CadView` calls for both. Nothing new is sent and
  nothing is stripped: the privacy treatment is `real_model_open`'s, so a
  local file's id is its UUID-derived upload path (not the name the user's
  file had) and a Drive id is the file's download URL. `content_id` is
  already a registered event-scoped custom dimension, and GA keys a
  dimension by parameter name, so no new registration is needed. It is
  **omitted rather than wrong** where the model acted on is not the one on
  screen or has no `real_model_open`: `QuotaLimitDialog`'s `blocked`
  (the refused model was never loaded) and a "Download again" of a history
  row (the row carries a share-path key, not this value).
- **`open_cid`**: attached by `gtagEventWithCid`, as on every funnel and gate
  event.

Consent and org users work exactly as for the legacy events.
`trackModelAction` (`src/privacy/analytics.js`, always called through
`trackModelActionWhenAuthSettled`) sends through
`gtagEventWithCid` → `gtagEvent`, which re-reads the consent cookie on every
call. Team members are not filtered in the client; the dashboard drops them
at query time by `open_cid` (`GA_CONFIG.orgUsers`). `model_view` fires inside
CadView's `isRealModelOpen` branch, so it inherits the demo and
`*.netlify.app` exclusions of `real_model_open`.

**The grid, and the legacy event each cell shadows.** The legacy events stay,
unrenamed, for continuity: GA4 has no rename, and the bizdev
dashboard queries the old names verbatim. Each new event fires at the same point as the legacy one, in
the same handler.

| New event | `gate` | Shadows | Fires | `source` |
|---|---|---|---|---|
| `model_view` | `none` | `real_model_open` | `CadView`, every real open, once per open like `real_model_open`; sent once auth settles | from the route |
| `model_share` | `none` | `share` | `ShareDialog`, when it opens | from the route (always `hosted`: local files get the gate instead) |
| `model_share` | `upsell` | `share_gated` | `ShareControl`'s local-file gate, when its help opens | `local` |
| `model_share` | `blocked` | `quota_limit_reached` | `QuotaLimitDialog`, once per showing | `hosted` |
| `model_share` | `soft` | `quota_soft_limit_exceeded` | `useDirectLinkQuota`, a direct link over the limit | `hosted`, with `route_kind` `gdrive` / `github` |
| `model_export` | `none` | `export_model` | `useExport`, on a delivered download | from the route as it was when the export started; omitted for "Download again" of a history row |
| `model_export` | `upsell` | `export_gated` (both reasons) | `ExportSection`'s anonymous and free gates, when their help opens | from the route |
| `model_export` | `blocked` | `export_failed {reason: 'no_slot'}` — "refused: no free model slot" since the slot rule (2026-10-27; it was `free_limit`, the 2-exports-a-week cap) | `useExport`; `tier` is always `free` | as `none` |

`export_failed` with any other reason (`denied`, `unavailable`, `error`) sends
no `model_export`: no gate refused anything, the export just did not happen.

Three timing rules keep the cells honest (codex review on Share#1976):
- **Every normalized event waits for auth to settle** (`isAuthResolved`,
  capped at `AUTH_SETTLE_RETRY_MS`) and reads the tier then. All of them go
  through `trackModelActionWhenAuthSettled`
  (`src/app/modelActionTracking.js`); a static test keeps
  `trackModelAction` from being called anywhere else. Share loads models and
  opens dialogs without waiting for Auth0 to restore a returning user's
  session: a local, Drive, `/v/p/` or URL model can finish loading, the
  Share dialog can open, an export gate's help can open, all before the
  session lands. None of those handlers re-runs when it does (the
  auth-change reload is deduped; ShareDialog keeps auth out of its effect's
  deps so a sign-in doesn't count a second share), so the tier would
  otherwise be the pre-auth `anon`. `tier` is who the user is; `gate` is what
  they saw. A caller with an explicit tier (QuotaLimitDialog's prop,
  record-load's answer, `no_slot` below) sends at once: nothing there is
  read from auth.
- **"Settled" means settled for the sign-in state the user is in now.**
  The rule: an event's tier is the tier of the sign-in state the user is in
  when it is sent, read from *that state's own* claims, never from another
  state's. This matters for an in-page sign-in. The login popup opens in a page that
  already settled as signed out, so `isAuthResolved` is true the whole
  time. When the popup finishes, Auth0 flips `isAuthenticated` to true
  while BaseRoutes is still fetching the new session's token. An event sent
  in that window read "signed in" with no claims yet, so a Pro user's share,
  export or view was counted as `free` (codex review on Share#1976, round 3,
  kept as a follow-up). So BaseRoutes records which state each settlement
  was for (`authResolvedFor`, `store/RepositorySlice.js`), and the helper
  waits until that equals the caller's live `isAuthenticated`. An action
  while the popup is still open is not delayed: the user is signed out
  then, and `anon` is right. An export allowed because the user just signed
  in as Pro is `pro`. `isAuthResolved` itself is not reset when the popup
  finishes. The load gates read it (CadView, the GitHub hooks), and what
  they need is "the token, if any, is in", not whose claims these are. So
  only the analytics wait is per sign-in state. The reverse holds too.
  Signing out can happen in place, with no reload. The app's own sign-outs
  navigate to `/v2/logout` (Share#1923), but auth0-react still flips
  `isAuthenticated` in place when the SDK's cached user is gone after a
  token call, or on a `logout` that passes `openUrl`. A signed-in pass
  whose token fetch was still in flight then must not record its late
  settlement over the signed-out one. BaseRoutes drops it by generation (`authPassRef`), so
  anon actions after the sign-out are not held for the 60 s cap (codex
  review on Share#1986). One case is left uncovered: switching accounts
  with no signed-out state in between keeps `isAuthenticated` true. Share
  has no such path, since Log in shows only when signed out, so a switch
  always goes through `false`.
- **`source` and `content_id` are snapshotted at the call, not at emit.**
  That matters most for `model_export`, whose event goes out after the
  module load and conversion while navigation isn't locked, but every
  caller passes the route it read when the action happened, so the wait for
  auth can't relabel it either, nor credit it to the next model.
  `useDirectLinkQuota` snapshots `content_id` with the route it metered,
  before `record()` answers.
- **A free-allowance refusal is `free`**, even when the local claim still
  says Pro. That is the stale-JWT case on a canceled account, which
  `useExport` already refreshes.
A soft-gated open still sends `model_view {gate: 'none'}`. The view was not
gated; the over-limit fact is on `model_share {gate: 'soft'}`.

**Why private-model opens are "share" (flagged for the owner).** The tier
model sells private models as one allowance, "Open and share 2 private models
a week" (§"Pricing copy"), and the quota code meters *opens* of private
hosted models (§"What counts"). So the quota walls (`blocked` and `soft`)
are cells of `model_share`, not of `model_view`. This means `model_share`
covers two user actions:
- clicking Share (`none` and `upsell`)
- opening a private hosted model past the allowance (`blocked` and `soft`)

An allowed private open is not a `model_share {gate: 'none'}`: it is just a
`model_view`. If the owner would rather keep sharing and opening apart, the
`blocked` and `soft` cells move to `model_view` in two call sites, and this
table changes with them.

**Share "completed" means the dialog opened.** `model_share {gate: 'none'}`
fires where the legacy `share` event does, when ShareDialog opens and shows
the link and QR code. It does not fire on the Copy Link click. That keeps
`none` and `upsell` the same user action (clicking Share) with different
outcomes, and it counts a QR-code share that never copies. Counting copies
instead would be a one-line move to `ShareDialog#onCopy`.

**`blocked` on QuotaLimitDialog is `hosted` by construction.** Local files
are unmetered, so only a Drive or private-GitHub open can reach the dialog.
With the `meterLocalFiles` abuse switch on, a local drop could reach it as
well and would still be labelled `hosted`. The dialog is not given the key.

GA-side, register **event-scoped custom dimensions** for `source` and `gate`.
`tier` ("Quota tier"), `route_kind` and `open_cid` are already registered,
and GA4 keys a dimension by parameter name, so those registrations cover the
new events too.

## Implementation map

| Layer | Files | PR (branch) |
|---|---|---|
| Core lib (tiers, window, classifiers, OPFS) + this doc | `src/quota/quota.js` (+ test) | [#1550](https://github.com/bldrs-ai/Share/pull/1550) (`quota/1-core-lib`) |
| Server gate | `netlify/functions/record-load.js`, `src/__mocks__/api-handlers.js` | [#1551](https://github.com/bldrs-ai/Share/pull/1551) (`quota/2-server-enforcement`) |
| Client hook + UI + flag | `src/hooks/useQuota.js`, `QuotaBadge.jsx`, `QuotaLimitDialog.jsx`, `src/FeatureFlags.js` | [#1552](https://github.com/bldrs-ai/Share/pull/1552) (`quota/3-client-hook-ui`) |
| Load-site wiring + docs page | Open dialog + containers, `src/pages/share/Quotas.jsx`, `Quota.spec.ts` | [#1553](https://github.com/bldrs-ai/Share/pull/1553) (`quota/4-wire-load-sites`) |

| Metering periods + anonymous meter (2026-11-25) | `src/quota/period.js`, `limits.js`, `anonMeterKeys.js`, `anonMeter.js`, `useAnonMeterLink.js`, `Open/AnonLimitDialog.jsx`, `CadView.jsx`; `netlify/functions/meter.js`, `meter-sweep.js`, `_lib/{anonToken,meteringToken,meterLedger,blobCas}.js`; `anonMeter.spec.ts` | `claude/metering-periods` |

The per-layer PRs carry the review history; layers 2–4 reached `main` via the
[#1740](https://github.com/bldrs-ai/Share/pull/1740) re-land (see §Status).

## Out of scope / follow-ups

- **Pay-as-you-go above an AI cap** (cost plus a configurable markup): a billing feature; its seam
  is `ai-chat.js#capReachedDecision` (ai-workspace.md §6).
- **Pro's AI budget on its Stripe billing period**: the one metered Pro
  limit (§"Tiers & limits"). Needs the period start from the subscription
  (`current_period_start`), which stripe-webhook could stamp into
  `app_metadata`.
- **Showing the period's end** in the QuotaBadge and on `/share/quotas` for a
  signed-in user (`quota.js#slotPeriodEnd` is there for it).

- `WidgetApi` / `LoadModelEventHandler` programmatic loads bypass the Open
  dialog; any that end in a CadView load of a Drive or GitHub route are
  soft-metered like a direct link (§"Direct links: soft gate"), never blocked.
- Migrate quota storage off Auth0 `app_metadata` to a KV store when
  Management-API limits bite. This also fixes the known read-modify-write
  race: `record-load` has no compare-and-set, so two concurrent loads for
  one user can last-write-win a `loads` entry away (loss direction is a
  free extra load, never a wrongful block).
- Authenticated GitHub API to dodge the 60/hr unauth privacy-lookup limit.
- Free-tier "at-limit dialog" / "public sample doesn't count" e2e (flaky around
  navigation timing; unit-covered in `src/quota/quota.test.js`). Relatedly, the
  Pro-tier `Quota.spec.ts` currently early-returns (passes vacuously) because
  its seeded Drive recent renders only under a connection card no test
  connection creates — fixing it needs the same connection-seeding pattern.
