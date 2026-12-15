# Live browser smoke: GLB export and the subscription tiers

An automated Playwright harness that drives a **deployed** Share — a Netlify
deploy preview, a branch deploy or production — with real Auth0 accounts in
each tier, in every Playwright engine. It replaces most of the manual
cross-browser checklist in [glb-export-premium.md](glb-export-premium.md) §8.
Tracking issue: bldrs-ai/Share#1941.

The mocked suite (`bun run test-flows`) cannot do this job. It runs against
`http-server` plus MSW:

- there are no Netlify Functions behind it;
- Auth0 is an intercept;
- the tier is injected into the store;
- it runs only in Chromium.

Everything §8 exists to catch lives in the gap between that suite and a real
deploy. That gap includes:

- the gated `pro-module` delivery;
- `record-export` writing through the real Management API;
- the free tier's server-side ledger;
- Draco's assets being served;
- Firefox's and WebKit's own OPFS, download and `CompressionStream`
  behaviour.

## Contents

- [Owner decisions](#owner-decisions)
- [Placement](#placement)
- [Target and browsers](#target-and-browsers)
- [Accounts](#accounts)
- [Logging in](#logging-in)
- [The reset script](#the-reset-script)
- [Why comped Pro is safe from the sweep](#why-comped-pro-is-safe-from-the-sweep)
- [Secrets](#secrets)
- [Skip, don't fail](#skip-dont-fail)
- [Which free tier a deploy has](#which-free-tier-a-deploy-has)
- [What stands in for the third-party viewers](#what-stands-in-for-the-third-party-viewers)
- [The workflow](#the-workflow)
  - [Scheduled runs](#scheduled-runs)
  - [The runner's network](#the-runners-network)
- [§8 mapping](#8-mapping)
- [Found while building it](#found-while-building-it)
- [What ran where](#what-ran-where)
- [Owner setup](#owner-setup)
- [Phase 2: Stripe (documented, not built)](#phase-2-stripe-documented-not-built)
- [Open questions](#open-questions)


## Owner decisions

These are final.

1. **A separate PR off `main`**, not stacked on #1939. #1939 turns the
   `export` flag on and adds 2 free exports per rolling 7 days (since
   2026-10-27 replaced by model slots, glb-export-premium.md §4.8). The harness
   targets a deployed URL, so it is run against #1939's deploy preview, and
   #1939 merges once that run passes. Every spec loads its model with
   `?feature=export`, which turns the Export tab on where it is still flagged
   off and is a no-op where it is on, so the same specs serve main and #1939.
2. **Browsers: Playwright's engines only.**
   - Chromium stands in for Chrome and Edge, Firefox for Firefox, and WebKit
     for Safari.
   - One iPhone-class and one Pixel-class profile are emulated.
   - There is no paid device cloud. A short residual manual list stays (see
     [§8 mapping](#8-mapping)).
3. **Stripe: none in phase 1.**
   - The Pro test account is **comped Pro**: `comped: true`, `sharePro`, no
     `stripeCustomerId`.
   - The daily `reconcile-subscriptions` sweep leaves such an account alone
     ([below](#why-comped-pro-is-safe-from-the-sweep), with the code cited).
   - Phase 2 is [documented only](#phase-2-stripe-documented-not-built).
4. **The pending-reauth account is reset before every run.**
   - The reset sets it back to `shareProPendingReauth`.
   - An Auth0 Action outside this repo promotes it to `sharePro` on re-login,
     so without the reset it drifts.
   - The Action is not changed.


## Placement

| What | Where |
|---|---|
| Config | `tools/playwright.live.config.js`: `testDir: ../src`, `testMatch: **/*.live.spec.ts`, no webServer. |
| Specs | `src/Components/Share/export{Anonymous,Pro,Free,Pending,NoCompressionStream}.live.spec.ts`, beside `exportGlb.spec.ts` ([src/tests/e2e/README.md](../../src/tests/e2e/README.md): specs live with their subject). |
| Mocked suite | `tools/playwright.config.js` lists `**/*.live.spec.ts` in `testIgnore`. Against MSW they could only ever skip. |
| Playwright-side helpers | `src/tests/e2e/live/liveSession.ts`: skip decisions, login, response watching, the OPFS container probe, the `CompressionStream` shim. |
| Pure helpers, Jest-tested | `src/tests/e2e/live/{liveEnv,loginCompletion,freeAllowance,glbBytes,glbNode,spz}.ts`, each with a `.test.js`. They carry no Playwright import (the README says why that is load-bearing). |
| Checker fixtures | `src/tests/e2e/live/__fixtures__/`: two real Share exports of `index.ifc`, for the `glbNode` tests. |
| Accounts, reset, reporter | `tools/live-smoke/`: `accounts.js`, `auth0Management.js`, `resetAccounts.mjs` (+ tests), and `liveReporter.js`. |
| Workflow | `.github/workflows/live-smoke.yml` |

Running it:

```sh
bun run live-smoke-reset            # node tools/live-smoke/resetAccounts.mjs [--dry-run]
LIVE_BASE_URL=https://deploy-preview-1939--bldrs-share-prod.netlify.app \
  bun run test-flows-live [--project=chromium] [spec]
```


## Target and browsers

**`LIVE_BASE_URL` is an origin and nothing else.** The specs navigate by
absolute path (`/share/v/p/index.ifc?feature=export`), so a path prefix would
be silently dropped. `liveEnv.ts#liveTargetFrom` handles the variable this way:

- **Unset:** every spec skips, and says so.
- **Set but malformed, or off the allow-list:** the run fails.
- **`http://localhost`:** accepted outside CI only. Specs that need Auth0 or
  Netlify Functions then report "not applicable on this target".

**The target is an allow-list** (`tools/live-smoke/targets.js`), because a run
carries real test credentials (Codex, P1 on #1942). It allows:

- `https://deploy-preview-<n>--<project>.netlify.app`, for a project in
  `LIVE_NETLIFY_PROJECTS` — just `bldrs-share-prod`, the one Netlify project,
  which also serves `https://bldrs.ai`;
- the production origins in `LIVE_PRODUCTION_ORIGINS` (`https://bldrs.ai`);
- localhost, outside CI only.

The URL must be an origin: no credentials, path, query, fragment or port.
`live-smoke.yml` checks the target with `checkTarget.mjs` before any step that
is given a secret, and the specs check it again (`liveEnv.ts#liveTargetFrom`).
To smoke another origin, add it to `targets.js` in a reviewed PR.

**Five projects**, named as the `free` keys of the account map:

| Project | Device |
|---|---|
| `chromium` | Desktop Chrome |
| `firefox` | Desktop Firefox |
| `webkit` | Desktop Safari |
| `mobile-iphone` | iPhone 13, so WebKit |
| `mobile-pixel` | Pixel 7, so Chromium |

How they run:

- **Each project runs one test at a time** (per-project `workers: 1`), and
  the projects run side by side.
- **There are no retries.** A retried free-tier spec would find the allowance
  its first attempt spent, and the pending account is single-use per reset.


## Accounts

| Role | How many | State the specs need | Reset before each run |
|---|---|---|---|
| anonymous | — | — | — |
| `free.<project>` | 1 per project (5) | No `subscriptionStatus` (or `"free"`), no `stripeCustomerId` | `app_metadata.exports` emptied |
| `pro` | 1, shared | `subscriptionStatus: "sharePro"`, `comped: true`, no `stripeCustomerId` | Verified, never written |
| `pending` | 1, used by the `chromium` project only | `subscriptionStatus: "shareProPendingReauth"`, no `stripeCustomerId` | Set back to `shareProPendingReauth` |

**Why one free account per project.** The free-tier spec spends the account's
two weekly exports, and projects run in parallel. Two projects on one account
would each count the other's exports.

**Why one Pro account is enough.** The Pro specs read nothing that a parallel
project disturbs. Concurrent `record-export` writes can drop a history row,
which `record-export.js` documents as an accepted race. So the Pro specs
assert on each `record-export` response, not on reading the ledger back.

**Why the pending account runs in one project only.** The login itself can
promote it, so it is single-use per reset.

The `LIVE_SMOKE_ACCOUNTS` secret is one JSON object
(`tools/live-smoke/accounts.js`):

```json
{
  "pro":     {"email": "live-smoke+pro@…",     "password": "…"},
  "pending": {"email": "live-smoke+pending@…", "password": "…"},
  "free": {
    "chromium":      {"email": "live-smoke+free-chromium@…", "password": "…"},
    "firefox":       {"email": "…", "password": "…"},
    "webkit":        {"email": "…", "password": "…"},
    "mobile-iphone": {"email": "…", "password": "…"},
    "mobile-pixel":  {"email": "…", "password": "…"}
  }
}
```

**A partial map is allowed.** A run with only `pro` runs the Pro specs and
skips the rest, saying why.

**A map that is wrong in shape fails the run.** That covers:

- an unknown key (`"pendng"`);
- a free key that is not a project;
- a missing password;
- one email used in two roles.

Each of these would otherwise turn into a skip that nobody investigates.
Messages name the field, never its value: GitHub masks a secret only where
its whole value appears.


## Logging in

Share's login dialog offers only GitHub and Google. Its popup route takes any
Auth0 connection, though:

1. `<base>/popup-auth?connection=share-live-smoke` calls
   `loginWithRedirect`.
2. Auth0's Universal Login asks for the email and password.
3. Auth0 returns to `<origin>/popup-callback`.
4. The SDK caches the tokens in localStorage (`cacheLocation: 'localstorage'`,
   rotating refresh tokens).

`liveSession.ts#loginWithPassword` drives this in a page of its own, because
`PopupCallback` ends with `window.close()`. It waits for the SDK's cache
entry, then closes the page. The test's own page then loads the model and
finds the session. Details:

- **Both login forms are handled.** It fills `username` (New Universal Login)
  or `email` (Classic), and handles an identifier-first form, where the
  password is on a second screen.
- **A consent screen is accepted** if one appears.
- **Known Auth0 refusals are turned into a pointer to the setup below.**
  "Callback URL mismatch" and "connection is not enabled" are two of them.

**The session is fresh per test, never shared through a saved
`storageState`.** Share's refresh tokens rotate, and every page load
force-refreshes once (BaseRoutes' fresh-claims pass). Two contexts started
from one saved state would present the same refresh token twice, and Auth0's
reuse detection answers that by revoking the whole token family mid-run. The
brief asked for a per-run fresh `storageState`. Per-test is the same idea,
taken as far as rotation requires.

**The login page closing is how a login ends, not an error** (Codex, second
P1 on #1942). `PopupCallback.jsx` awaits `handleRedirectCallback()`, which is
when the tokens are cached, and then calls `window.close()`. A browser that
honours that closes the very page the harness was polling, and a poll of a
closed page could only ever read "no session".

So completion is decided by `loginCompletion.ts` from what was observed:

- **Done:** an Auth0 session is in the context's localStorage. It is read from
  the login page while that page lives, and afterwards from a probe page on
  the target's `/robots.txt`. localStorage is per origin and shared by the
  context's pages, and a static document runs no SDK, so it spends no refresh
  token.
- **Failed at once:** the page closed before it reached `/popup-callback`.
- **Failed:** the callback closed its page and the cache is still empty 5 s
  later. Also failed: the 45 s budget ran out, with the reason saying whether
  the callback was ever reached.

**How it was checked.** The flow was replayed against a routed stand-in
target and Auth0 (so the host gate passes), with the callback page caching the
tokens and then closing.

- **Old code:** after a successful login it timed out ("never cached a
  session").
- **New code:** it completes in under a second, fails an empty callback after
  the grace period, and fails an early close immediately.

This sandbox's Chromium ignores `window.close()` on a page that has navigated
(its history is longer than one entry). The replay therefore closes the page
from the harness at the moment the script asks. Browsers that honour the call
do the same thing.

**Values are entered with an `evaluate`, not `locator.fill`.** Playwright
names a `fill` value in the step title, which the HTML report prints and CI
uploads.

**Credentials go only to an allow-listed Auth0 host** (Codex, P1 on #1942).
The redirect from `/popup-auth` is the target's to choose. A wrong or
compromised target could send the login page to any form with a username and
a password field, and the old check, "the page has left the target's
origin", would have typed the reusable credentials into it. Now
(`tools/live-smoke/loginHosts.js`, `liveSession.ts#loginWithPassword`):

- **The allowed hosts** are `LIVE_SMOKE_AUTH0_DOMAIN` and, if the browser
  logs in through a custom domain, `LIVE_SMOKE_AUTH0_LOGIN_HOST`. Both are
  matched exactly, case-insensitively. https is required, and a non-default
  port is refused.
- **The page is checked before the email and again before the password,**
  since Universal Login can be two screens.
- **Each value is set by an evaluate that repeats the check** against the
  document it writes into, in the same turn, and refuses a field inside a
  frame. A navigation between the check and the write cannot redirect it.
- **It fails closed.** With neither variable set, the tiered specs skip and
  `loginWithPassword` refuses to start. A malformed value fails the run.
- **Verified with a local phishing page.** A target whose `/popup-auth`
  redirected to a page that reports every keystroke received the email and
  the password from the old code. The new code throws "Refusing to enter
  credentials" and the page received nothing.


## The reset script

`tools/live-smoke/resetAccounts.mjs` uses the Auth0 Management API with client
credentials, through `tools/live-smoke/auth0Management.js`. That module builds
nothing at module scope: the token is fetched on the first call, and `fetch`
is injectable. It also waits out a 429 or 5xx the way Auth0's `retry-after`
asks, up to three times.

**How each account is found and read:**

1. Look the account up by email (`users-by-email`).
2. Keep only users with a `share-live-smoke` identity, so a
   GitHub login with the same address is ignored.
3. There must then be exactly one. None or two is drift.
4. Read the user back from the primary store.

**What happens to each role:**

| Role | Expected state | Write | Drift: fail, write nothing |
|---|---|---|---|
| `free.<project>` | No status or `"free"`, no `stripeCustomerId` | `{exports: []}` | A Pro status, `freePendingReauth`, or a `stripeCustomerId` |
| `pending` | `shareProPendingReauth`, or `sharePro` (what the Action leaves) | `{subscriptionStatus: 'shareProPendingReauth'}` | Any other status, or a `stripeCustomerId`, which the sweep would demote |
| `pro` | `sharePro`, `comped === true`, no `stripeCustomerId` | Never writes | Any deviation. Comping is an owner action: a script that could set `comped` could hand out Pro. |

**Every write is read back.** A write that did not land is drift.

**Output.** It prints a Markdown table of roles and Auth0 user ids, never
emails, and appends it to the step summary. Exit codes:

- `0`: clean.
- `1`: drift.
- `2`: not configured.

**Flags:**

- `--dry-run` writes nothing.
- `--if-configured` turns "nothing configured at all" into exit 0 with a
  "Skipped" line, which is how CI runs it. A half-configured run is still
  exit 2.

**Tests.** `tools/live-smoke/resetAccounts.test.js` runs the script against an
in-memory Auth0, with `fetch` mocked. It was written red against a stub first,
then made green. It covers:

- the token request;
- the exact writes;
- each drift case;
- the social-identity filter;
- read-after-write;
- rate-limit retries;
- dry run;
- exit codes;
- that no secret reaches the output.


## Why comped Pro is safe from the sweep

This was verified against `main` at a40d5b56. #1939 changes only a comment in
this block.

`netlify/functions/reconcile-subscriptions.js` starts from Auth0's PRO users:

- **Line 95** is the query
  `app_metadata.subscriptionStatus:(sharePro OR shareProPendingReauth)`.
- **The demote item, line 305**, begins `if (!linked) { … return }`, where
  `linked` is `stored.stripeCustomerId` read from the primary store. A user
  with no Stripe customer returns there, before any Stripe lookup and before
  `settleUser`, so the sweep never writes to them.
- **Inside that branch, line 313:** `comped === true && subscriptionStatus ===
  'sharePro'` puts the user in `summary.comped`, which raises no Sentry
  warning.
- **Line 315:** anything else there lands in `summary.unverifiable`
  (`pro_without_stripe_customer`). That raises a Sentry warning (line 425),
  but still writes nothing.
- **The promote item** starts from Stripe customers with an entitling Pro
  subscription. It reaches an Auth0 user only through a linked
  `stripeCustomerId` or a same-email customer. Even then, **line 372** returns
  for any user the PRO search already listed, because those belong to their
  demote item.

So the comped test account is never demoted and never warned about.

**The pending test account is not comped.** Before it was handled, the sweep
reported it as `unverifiable` (`pro_without_stripe_customer`) on every run
while it sat at `shareProPendingReauth`: one daily Sentry warning naming the
pending test user. The sweep now recognises the smoke's accounts by their
**primary identity's connection**, `share-live-smoke` (the same key the reset
uses to find them), and lists such a user under `testAccounts`, logged at
INFO, with no Sentry warning. It is still never written to. Only the
primary identity counts, so a real user who linked a smoke identity stays
loud. The connection must hold nothing but these test accounts for that to
be safe.


## Secrets

The owner provisions all of these. Names only; the workflow references them as
`secrets.<NAME>`.

| Secret | What | Used by | Absent → |
|---|---|---|---|
| `LIVE_SMOKE_ACCOUNTS` | The account map above | Login in every tiered spec; the reset | Tiered specs skip ("LIVE_SMOKE_ACCOUNTS has no pro account", …) |
| `LIVE_SMOKE_AUTH0_DOMAIN` | The tenant's canonical domain, e.g. `bldrs.us.auth0.com` (not a custom domain) | Reset; ledger reads in the free and pending specs; the allowed login host | Every tiered spec skips (no host is trusted with a password); the reset prints "Skipped" |
| `LIVE_SMOKE_AUTH0_CLIENT_ID` | A machine-to-machine application for the Management API | Same | Same; if only some of the three are set, the run fails |
| `LIVE_SMOKE_AUTH0_CLIENT_SECRET` | Its secret | Same | Same |

One optional repository variable:

- **`LIVE_SMOKE_AUTH0_LOGIN_HOST`** names the browser's Universal Login host,
  if that is a custom domain (e.g. `login.bldrs.ai`) rather than the tenant
  domain. It is a variable, not a secret: it is a host name.

A PR run always targets `bldrs-share-prod`'s deploy preview: `live-smoke.yml`
sets `NETLIFY_PROJECT` to it directly. (While Share had a second Netlify
project, a `LIVE_SMOKE_NETLIFY_PROJECT` variable chose between them; the
workflow no longer reads it.)


## Skip, don't fail

A missing input is a **skip with its reason**, never a pass and never a
failure:

- no `LIVE_BASE_URL`;
- no account for this role or project;
- no Management API credentials;
- a local target that has no functions;
- **a non-Chromium engine whose Playwright build has no OPFS** (WebKit, on
  Linux), for the specs that need the GLB cache. Chromium is never skipped
  for this: no OPFS there is a regression, and fails;
- **a Firefox or WebKit whose Playwright build gets no WebGL2 on the runner**,
  for every spec that loads a model (all of them), decided by
  `loadDiagnosis.ts#webglSkipReason` from a probe in `openLiveModel` before it
  navigates. Chromium is never skipped for this either: it renders in
  software, so no WebGL there is a regression, and fails.

A malformed input is a **failure**.

**Skips are decided before the browser launches** where possible.
`skipAllWithoutTarget()` decides the no-target case before any fixture is
built, so a run with no secrets needs no browsers installed.

**Every reason is listed.** `tools/live-smoke/liveReporter.js` prints each
skipped test grouped under its reason, on the console and in the GitHub step
summary.

**"Not applicable on this deploy"** is reported the same way: the free-tier
spec against main, the step-12 spec against main, and the main-only free spec
against #1939.

**A check a passing test could not make is listed as a note**, through
`noteUnverified`. Two examples:

- The writer finished before the Export tab opened, so "Preparing GLB…"
  could not be observed.
- The pending session's token already claimed `sharePro`, so the UI half of
  step 12 was not exercised.

A note is never used for a check that failed.


## Which free tier a deploy has

**The probe:** an unauthenticated `GET /.netlify/functions/record-export`
(`liveEnv.ts#freeTierFromProbe`).

| Answer | Meaning |
|---|---|
| **401** | #1939's `record-export` answers GET with the caller's allowance, so with no token it refuses at the auth check. |
| **405** | Main's `record-export` takes POST only and refuses GET before it looks for a token. A free user on main is gated straight to `/subscribe/`. |
| Anything else | A 404 from a target with no functions, or a 5xx. Reported, not guessed from. |

**The free-tier spec cross-checks the probe against the Export tab.** On a 401
deploy the `export-free-remaining` line must appear and count 2, 1, 0. If it
never appears, that fails rather than skips.

**The pending spec makes the same distinction with the account's own token.**
#1939 answers `{tier: 'paid'}`; main answers 405.


## What stands in for the third-party viewers

§8 sends files to gltf-viewer.donmccurdy.com, 3dviewer.net and the three.js
editor. The harness checks the downloaded bytes in Node
(`src/tests/e2e/live/glbNode.ts`) with two engines that are not Share's own
reader.

### glTF-Validator

This is Khronos' validator (`gltf-validator`, pinned at `2.0.0-dev.3.10`), the
engine behind donmccurdy's validation panel. Any **error** fails the spec.
Its "unsupported extension" infos for `BLDRS_*`, Draco, Meshopt and
`EXT_mesh_gpu_instancing` are expected, and are returned so a spec can assert
what is declared.

### three.js `GLTFLoader`

This is the loader donmccurdy's viewer and the three.js editor are built on.
It runs in Node with two decoders:

- **Meshopt:** `meshoptimizer`.
- **Draco:** an in-process decoder, `NodeDracoLoader`. Node has no Web Worker
  pool for `DRACOLoader`, so this evaluates three's bundled pure-JS
  `draco_decoder.js`.

The specs assert two things:

- **Every triangle decodes.** The count must equal the uncompressed export's.
- **The node hierarchy is named** (`hasNodeChain`). The chain is Bldrs › Build
  › Every › Thing › Together, which is the three.js editor's outline check
  from §8 step 5c. three.js renames the root `Bldrs_1`, because the scene is
  also "Bldrs", so a trailing `_<n>` is ignored.

### Byte framing

`glbBytes.ts#glbFramingProblems` checks more than the `glTF` magic:

- the version;
- that the length field equals the file length;
- that the chunks tile the file;
- that JSON comes first.

A truncated download or a leaked container passes the 4-byte check and fails
this one.


## The workflow

`.github/workflows/live-smoke.yml`.

### Triggers

It never runs on every push.

- **`workflow_dispatch`** with an https origin, plus optional projects.
- **The `live-smoke` label** on any PR, draft or not. This is the only PR
  trigger: marking a PR ready does not start a run. CI is capped at 4
  concurrent jobs and a full run holds one runner for tens of minutes, so a
  run is always asked for. To re-run, remove the label and add it again.
- **`schedule`**, daily at 10:41 UTC, against production only
  (§"Scheduled runs").

### Scheduled runs

Before the schedule, the suite ran only when asked, and went unrun from
2026-10-08 to 2026-11-27 while export changed under it; nine failures were
waiting. So it now runs every day against `https://bldrs.ai`. 10:41 UTC is
off the hour and outside the 13:00–16:00 UTC busy band. It joins the same
`live-smoke` concurrency group as every other run, since all runs share the
test accounts, and the allow-list accepts the production origin as it does
for a dispatch.

**The reminder while it's broken.** After a scheduled run, the `remind` job
(`tools/live-smoke/remindBroken.mjs`) keeps one GitHub issue with the
**`live-smoke-broken`** label:

| The run | No issue open | An issue open |
|---|---|---|
| failed | opens one, assigned to the repository owner | comments on it |
| passed | nothing | comments with the green run, closes it as completed |

There is one run a day, so the reminder is one comment per failing day. Each
report has the run link and the failed tests by project and title. These are
names only: never an error message (which can carry a URL or a private
model's name), never an account, never a secret. The owner is notified by
assignment, not by an `@` mention. A run that broke before any test ran
(the browser install's apt 403 from packages.microsoft.com, say) is still
reported. The report says plainly that the cause is the runner, not the app.

`issues: write` is on the `remind` job alone, which holds no secret and runs
only on a schedule, so only `main`'s code ever gets it. The smoke job's token
stays read-only. Dispatch and label runs write nothing. A dispatch with
**`reminder_dry_run`** runs the same reminder logic against that run's
results in a separate `remind-dry-run` job, whose token can read issues but
not write them, and prints the writes a scheduled run would make. The token
holds the promise, not the script: a dispatch can name any ref (Codex on
Share#2398). That, and the Jest suite
against a mocked `gh` (`remindBroken.test.js`), is how the logic is checked
without waiting a day.

Why an issue, not Sentry or GA: a broken smoke is about the deploy, found by
CI, and the person who fixes it works from GitHub. Sentry is for conditions
in the running app, and GA counts users. A daily comment on one issue is a
reminder that ends itself when the run goes green.

**To silence it:** fix what's failing, and the next green run closes the
issue. Closing it by hand stops the comments only until the next failing
run, which opens a new issue. To stop the runs themselves, disable the
schedule: Actions → live-smoke → "Disable workflow", which also turns off
dispatch and label runs, or delete the `schedule:` block. A schedule only
fires from the default branch.

**The results reach the reminder as an artifact.** GitHub drops a job
output that contains any masked value, and it masks a multi-line secret
line by line. `LIVE_SMOKE_ACCOUNTS` is pretty-printed JSON, so its lone `{`
and `}` lines are masks, and every JSON results output was dropped
("Skip output 'results' since it may contain secret", on every run up to
46503462580). The reminder then saw a failed smoke with no failed tests and
would have called each failing day runner infrastructure. Base64 is no way
around it, since the masker masks the base64 forms of each value too (a
trailing `}` encodes as `fQ==`, Codex on Share#2408), so the smoke job
uploads the results file as the `live-smoke-results` artifact (one day's
retention) and the reminder jobs download it (`RESULTS_FILE`). Storing the
secret as single-line JSON would stop the per-line masks too, including
the `{` and `}` they scatter through ordinary log lines. That is an owner
change to the repository secret, and the artifact path doesn't depend on it.

### The runner's network

Two runs against production (46503462580, 46532649821) failed loads that
sat on "Preparing file download…" or "Downloading model data…" for the full
90 s, and Node-side requests to the same origin died with `read ETIMEDOUT`
and `socket hang up`. The harness now records every request a page makes
(`liveSession.ts#captureRequests`), and a model or artifact timeout lists
what was still open: in 46532649821 it was `index.ifc`, `OPFS.worker.js`
and a font, each with **no response headers** after 80–90 s. The server
answers the same requests in well under a second from elsewhere.

`tools/live-smoke/netWatch.sh` runs beside the whole job and probes the
target every 5 s, one TCP connection per resolved address, plus
`bldrs-share-prod.netlify.app` as a control. In 46532649821, 6 of 468
probes got no SYN-ACK within 20 s — on bldrs.ai's addresses and on the
control alike, so it is the path from that runner to Netlify, not the
production deploy or its apex domain. The next run, 46535544483, came from a
runner whose control host resolved to another AWS region: 0 of 340 probes
failed, and the smoke passed 28/0.

**The runs after #2408 merged show the stalls are specific to production.**
The SYN-ACK misses above are rare, about 1 in 160 fresh connections.
Connections that were already open and then went silent are far more
common.

| Target | Runs | Result |
|---|---|---|
| Deploy previews of the same code | 5 (incl. 46538905920, 46540984677, 46543029064) | all 28/0 |
| bldrs.ai | 46532649821 | 5 failed |
| bldrs.ai | 46535544483 | green |
| bldrs.ai | 46546565615 | 8 failed |
| bldrs.ai | 46547826044 | 5 failed |

Every production failure has the same signature: requests that were already
open got no response headers for 80–98 s.

The two targets are served differently. The apex `bldrs.ai` resolves to
Netlify's apex load balancer (75.2.60.5, 99.83.231.61). A preview,
`*.netlify.app`, is served from Netlify's CDN edge. So the earlier reading,
that a preview run is exposed the same way, does not hold.

The likely remedy is DNS, which is an owner decision. Either serve the apex
from Netlify's edge through Netlify DNS, or make `www.bldrs.ai` the primary
domain and redirect the apex to it. Whether real users see these stalls is
unknown: all the evidence so far comes from GitHub-hosted runners.

This is not retried away. A test that fails on it still fails, and the run
is still red; what changed is that it says so. The summary step prints the
watch's per-address tally, and a scheduled run's reminder adds a line
naming how many of the runner's probes of the target got no answer
(`remindBroken.mjs#readNetworkWatch`). If a failing day's tests list open
requests with no response headers and the watch saw failures, the runner's
network is the first suspect, and the next day's run is the check. If it
recurs often enough to matter, the remedy is a runner with a different
network path (a larger or self-hosted runner, an owner decision), not a
longer timeout: a dead TCP flow does not come back within any wait the
suite could afford.

### Target

For a PR, the target comes from the **newest** `netlify/<project>/deploy-preview`
status on the head commit (`tools/live-smoke/previewStatus.mjs`):

- **Success:** its URL is the target.
- **Pending, or no status yet:** wait. The workflow waits up to 20 minutes.
- **Failure or error:** the run stops.

An older `success` never counts (Codex on #1942). The preview URL is a stable
alias for the PR, so after a redeploy of the same head it serves the previous
deploy until the new one lands. Picking any success would smoke that previous
deploy and report it green. It is validated with functions-smoke.yml's
regex: `^https://deploy-preview-[0-9]+--[a-z0-9-]+\.netlify\.app/?$`.

Then, for every trigger, `node tools/live-smoke/checkTarget.mjs` holds the URL
to the allow-list, after checkout and before the install. No step up to that
point is given a secret, and every step that is given one uses the checked
URL. A PR run executes the PR's own code with the secrets; that is
`pull_request`'s trust boundary for same-repository branches, and a fork's PR
gets no secrets.

### Steps

1. Start the network watch (§"The runner's network"), then install, then
   `npx playwright install --with-deps chromium firefox webkit`.
2. Mask every email and password in the account JSON with `::add-mask::`.
3. Run the reset with `--if-configured`.
4. Run `bun run test-flows-live`. The reporter also writes the counts and
   the failed tests' names to a results file for the `remind` job.
5. Summarize the network watch, and upload the HTML report for 7 days.
6. On a scheduled run (or a dispatch with `reminder_dry_run`), the `remind`
   job updates the reminder issue (§"Scheduled runs").

### Safeguards

- **Concurrency:** one group, `live-smoke`, repository-wide, with
  `cancel-in-progress: false`. Every run shares the accounts.
- **Traces and videos are off in CI.** A trace records request headers
  (bearer tokens) and form contents, and a public repository's artifacts are
  public. Locally they stay on for failures.
- **Secrets:** a `pull_request` run gets them only for same-repository
  branches. A fork's PR runs as a list of skips.

### When the workflow file takes effect

A `workflow_dispatch` workflow must exist on the default branch before it can
be dispatched. So until this PR merges, run against #1939 locally:

```sh
LIVE_BASE_URL=https://deploy-preview-1939--bldrs-share-prod.netlify.app bun run test-flows-live
```

After it merges, use the dispatch, or the `live-smoke` label on #1939. A
label run uses #1939's merge ref, which includes main's harness.


## §8 mapping

**How to read this table:**

- Step numbers follow #1939's §8 (`claude/elegant-rubin-k7trgh-export-flag`).
  Steps 2b and 9–12 exist only there.
- **Automated** means a spec makes the check.
- **Replaced** means a spec makes an equivalent check, as the
  third-party-viewer stand-ins do.
- **Residual manual** means it stays with a person.
- Projects: all five, unless noted.

| Step | What | Status | Where |
|---|---|---|---|
| 1 | "Preparing GLB…" until the writer finishes, then enabled | Automated. The tab is opened before the artifact can exist, and one in-page snapshot reads the label, the disabled state and the store together; if the writer won the race, that is noted, not passed. | `exportPro` › Preparing… |
| 2 | Anonymous: login prompt | Automated: the gated Save, its help, Log in → `login-with-github` | `exportAnonymous` › Save is gated… |
| 2 | Free on main: → `/subscribe/` | Automated, on deploys without the allowance | `exportFree` › gated straight to /subscribe/ |
| 2 | Pro: a `.glb` lands, `glTF` magic, opens in donmccurdy; nothing new on the tab | Automated (framing, size = estimate, no count line, no chip) + replaced (validator, three.js) | `exportPro` › Preparing… |
| 2b | Free (model slots, 2026-10-27/28): with both slots holding other models (set through the Management API), the hosted sample says "Public model: unlimited export" and exports three times, taking no slot; the exported file reopened from disk is a local file, which meets the gated look, help + date, Upgrade → `/subscribe/` | Automated, including the date three ways: the stamps the spec wrote + 7 days = what the server reports = what the page formats with the same `toLocaleString` options | `exportFree` › a public sample exports unlimited… |
| 3 | Pro: `pro-module` 200, `text/javascript`, `private, no-store`, no `x-bldrs-model-slots`; memoised | Automated via `page.on('response')` | `exportPro` › Preparing… |
| 3 | Free: each export of the public sample its own 200 with `x-bldrs-model-slots` (`public`, never `taken`); the slots untouched and one history row per export; with both slots full, a forged request for a local file → 403 `no_free_model_slot`, and for the sample → 200 with nothing written | Automated, with the session's own token for the forged requests and the Management API for the ledgers | `exportFree` › a public sample exports unlimited… |
| 3 | No token → 401 | Automated (`missing_auth0_token`) | `exportAnonymous` › pro-module answers… |
| 4 | Reload: enabled at once (cache hit), export again → same bytes | Automated: `cache HIT`, no writer pass, byte-identical | `exportPro` › a reload hits the cache… |
| 5 | Metadata off: smaller, no `BLDRS_` in the JSON chunk | Automated (on before, off after) | `exportPro` › Preparing… |
| 5b | Meshopt, then Draco: settles; weighs what it said; opens in donmccurdy; `BLDRS_` kept; Draco's script + `.wasm` served | Automated + replaced. The `.wasm` must be served as `application/wasm`. | `exportPro` › Meshopt and Draco… |
| 5c | Portable: settles, weighs what it said, no `EXT_mesh_gpu_instancing` (3dviewer.net), named hierarchy (three.js editor), Portable + Draco keeps names, reopens in Share with NavTree + highlight | Automated + replaced. Scene → row picking on the reopened file stays with the mocked suite (`exportGlb.spec.ts`), and so does the editor's autosave. | `exportPro` › Portable… |
| 6 | Export history list, Download again, Clear Local Cache | **Partly.** The server half is automated: each export's `record-export` POST is 200 and the stored row carries the file's bytes and the model's key. The list is not mounted on main (§4.5, dormant), so the UI half is noted as unverified and is not tested. | `exportPro` › Preparing… |
| 7 | Safari: the download is a file, not an inline tab; OPFS available | The download half is automated in WebKit (a download event, the page not navigated), but only where the Pro specs get that far: Playwright's Linux WebKit has no OPFS, so every cache-dependent spec **skips** there ([below](#found-while-building-it)). **Residual manual** for real Safari: the download, and its OPFS cache. | `webkit` + `mobile-iphone` skip; `chromium` and `mobile-pixel` run |
| 8 | Mobile: no horizontal scroll at 390 px, snackbar readable over the dialog | Automated in the emulated profiles (`expectNoHorizontalScroll`, `expectSnackbarOnTop`) | `exportPro` › Preparing…, mobile projects |
| 8 | The download lands in Files (iOS) / Downloads (Android) | **Residual manual** | — |
| 9 | No `CompressionStream`: cache falls back to v2 and still hits; no Compress download row; plain `.glb` works | Automated, in the page **and the writer's worker** ([below](#found-while-building-it)), with the v3 control in `exportAnonymous` | `exportNoCompressionStream` (both tests) |
| 10 | `.glb.gz` back in by drag and by the Open dialog; NavTree, colours, picking; a `.spz` still loads | Automated. The drop is a synthetic `DataTransfer` on the viewer. The `.spz` is generated (`spz.ts`), and was checked against a corrupt one, which shows "Load failed" and never sets model-ready. | `exportPro` › .glb.gz reopens… |
| 11 | Google Drive `.glb.gz` | **Residual manual** (Drive picker + OAuth) | — |
| 12 | Pending reauth: no count, chip or gate; export works; `pro-module` 200 without `x-bldrs-export-id`; no free row added | Automated, `chromium` only. The server half is always checked, with Auth0 confirmed pending before and after the click. The UI half is checked when the session's token claims pending, and noted otherwise. | `exportPending` |

**Residual manual list**, which is what §8 becomes once this and #1939 have
merged (follow-up PR):

- **Firefox, the whole flow**, until #1947 gets WebGL working on the runner.
  The live specs skip there (`webglSkipReason`), so no automated run covers
  it: Firefox's own download, OPFS and `CompressionStream`, and the export
  itself, by hand.
- Real iOS Safari and Android Chrome: the file lands in Files / Downloads.
- Real desktop Safari: the download is a file and not an inline tab.
- **Real Safari's OPFS cache** (step 7): the GLB artifact is written, the
  reload hits it, and Export enables at once. Playwright's WebKit has no
  `navigator.storage`, so no automated run exercises the cache path on that
  engine; Safari's sync-access-handle write (#1686) is the part most worth
  a person's five minutes.
- The Google Drive `.glb.gz` path (§4.7).
- The three.js editor's autosave on a large portable file, and Edge as itself
  rather than through Chromium, both optional.


## Found while building it

- **Meshopt exports fail glTF-Validator.**
  - The defect: NORMAL is stored as normalized BYTE (quantized), but the file
    does not declare `KHR_mesh_quantization`.
  - glTF allows that only with the extension, so the validator reports
    `MESH_PRIMITIVE_ATTRIBUTES_ACCESSOR_INVALID_FORMAT` once per primitive.
  - Adding the declaration to the same file validates clean. three.js loads
    it anyway; a strict consumer may not.
  - Step 5b therefore **fails on Meshopt against any deploy until that is
    fixed**. `glbNode.test.js` pins that the checker sees it, on a real export
    kept as a fixture.
- **§8 step 9's manual recipe does not reach the writer.**
  - Deleting `window.CompressionStream` before load removes it from the page
    only.
  - The cache container is packed in `GlbWriter.worker.js`, which keeps its
    own, so the writer goes on writing gzipped v3 and the fallback never runs.
  - The harness also wraps `Worker` for the GlbWriter worker:
    - The worker starts from a blob that removes `CompressionStream`, then
      imports the real script.
    - The harness counts the wraps.
  - Verified both ways: without the wrap, or without the removal inside it,
    the test fails.
- **Chromium's file chooser drops a file whose path holds "§".** Playwright
  builds each test's output directory from its title, so the titles say
  "step 5c", not "§8 step 5c".
- **Step 12's UI half may fail on #1939.** `BaseRoutes.processAccessToken`
  returns early for a `shareProPendingReauth` claim, before
  `setAppMetadata`. So the store may hold no tier, and `getTier` would then
  read free and show the Pro chip. This is untested against a real deploy;
  the spec will say.
- **The first CI run (#1942's preview, no account secrets) failed 7 tests,
  all outside Chromium, and both shapes were bare timeouts.**
  - Firefox: `cadview-dropzone` "element(s) not found" for 90s, on every
    spec that loads a model. CadView renders the dropzone unconditionally,
    so the app tree never mounted or was torn down — in production, by
    `index.jsx`'s ErrorBoundary. Reproduced in Chromium by taking WebGL
    away: the same "not found", the page left blank (#659). Whether that is
    Firefox's actual cause is not known; the run kept no page errors.
  - WebKit and the iPhone profile: the model loaded, then `writer: wrote`
    never came and **no `[glb]` line at all was captured**. Those lines are
    main-thread `console.info` calls, which Playwright's WebKit forwards
    like Chromium's, so this is not a capture gap: the loader never reached
    its GLB cache lookup, which happens only on its OPFS path. Either the
    app found no OPFS in that context or the OPFS block threw and fell back
    to a direct fetch — reproduced in Chromium by rejecting
    `getDirectory()`. Real Safari does reach the reader (#1686's console),
    so a Playwright-WebKit-only cause such as its ephemeral contexts is
    plausible, but unconfirmed.
  - The harness now says which (`src/tests/e2e/live/loadDiagnosis.ts`):
    `openLiveModel` reports page errors, whether the ErrorBoundary fallback
    is showing, and whether a fresh canvas gets WebGL2;
    `waitForArtifactWritten` fails as soon as the artifact can no longer
    come — no OPFS in the store, the loader's "OPFS path failed" warning, a
    writer skip, or no reader line — and prints an OPFS probe:
    `getDirectory()` and a worker `createSyncAccessHandle()` write.


- **The second CI run (#1942's preview, still no account secrets) read both
  causes off the new diagnostics. Both are the test environment, not the
  product.**
  - **Firefox, all 3 tests: the runner has no GPU, and headless Firefox
    blocks WebGL.**
    - The diagnostics: `WebGL2: none (WebGL creation failed: * AllowWebgl2:false
      restricts context creation on this system.)`, then three.js'
      `A WebGL context could not be created`, then the ErrorBoundary's
      "Oh no!".
    - That looked like Firefox's graphics blocklist refusing the driver, so
      the `firefox` project was given `firefoxUserPrefs` (`webgl.force-enabled`
      and two guards). The prefs and the two attempts after them all failed;
      see the third run below.
    - The product's silent crash without WebGL is #659, and is not touched
      here.
  - **WebKit and `mobile-iphone`, the 4 cache tests: Playwright's Linux
    WebKit has no `navigator.storage` at all.**
    - The app reports `isOpfsAvailable: false`, and
      `navigator.storage.getDirectory()` throws `TypeError: undefined is not
      an object (evaluating 'navigator.storage.getDirectory')`.
    - The app degrades correctly: it loads from the network and just has no
      cache. Real Safari has OPFS (#1686, closed), so this is the build and
      not a product bug.
    - So every spec that waits for the artifact now **skips** there, with the
      reason in the reporter, rather than failing
      (`liveSession.ts#skipUnlessOpfs`, called by `waitForArtifactWritten`;
      the decision is `loadDiagnosis.ts#opfsSkipReason`). That is the cache
      half of steps 4 and 9 and every Pro, free and pending spec, because the
      Export button is enabled by the artifact.
    - The gate is narrow: the probe is `typeof navigator.storage?.getDirectory
      !== 'function'` read in the page, and only `webkit` and `firefox` skip
      on it. **Chromium never skips**; a missing OPFS there fails.
    - The specs that do not need the cache (the step 2 gate) keep running on
      WebKit.
    - **Safari's OPFS cache therefore stays a manual check** (step 7 and the
      residual list above).


- **The third CI run (prefs, then Mesa): Firefox still has no WebGL, and the
  owner stopped spending runs on it.**
  - With the prefs, the error was `Exhausted GL driver options` (run
    37725256026). Installing Mesa (`libegl1 libgles2 libgl1-mesa-dri`) and
    setting `LIBGL_ALWAYS_SOFTWARE=1` changed nothing: `WebGL creation failed:
    * tryNativeGL () * Exhausted GL driver options.
    (FEATURE_FAILURE_WEBGL_EXHAUSTED_DRIVERS)` (run 37726235368). The app then
    crashed to "Oh no!" (#659).
  - **Decision:** the model-loading specs now SKIP on Firefox (and WebKit)
    when the page cannot make a WebGL2 context, with a reason naming #659 and
    #1947. The Mesa install, `LIBGL_ALWAYS_SOFTWARE` and the Firefox prefs were
    all removed from the workflow and the config. The prefs were harmless, but
    they did nothing, and `webgl.force-enabled` overrides Firefox's blocklist,
    so leaving it would only confuse the next attempt. #1947 lists what is
    untried: headed Firefox under `xvfb-run`, more prefs, `MOZ_WEBGL_FORCE_EGL`
    and `MOZ_X11_EGL`, a GPU runner.
  - The gate is narrow, like the OPFS one: `webglSkipReason` allows only
    `firefox` and `webkit` to skip, and only when `getContext('webgl2')` is
    null on the page BEFORE the model is navigated to. A Firefox that does get
    a context still runs, and a crash then still fails.
- **The fourth CI run: one Chromium spec failed on a `goto` that never
  finished.**
  - The annotation: `page.goto: net::ERR_ABORTED; maybe frame was detached?`
    and `Test timeout of 240000ms exceeded`, in `exportAnonymous` step 2, after
    three earlier runs where it passed.
  - **Mechanism.** The two errors are one event, not two. Playwright raises
    that message when the page's pending DOCUMENT request is cancelled
    (`frames.js#requestFailed` with `canceled`), and what cancels it is the
    test timeout closing the page. So the `goto` was still pending for the
    whole 240s; `ERR_ABORTED` is the teardown, not a navigation superseding
    it. Playwright's `navigationTimeout` defaults to none, so nothing else
    bounded it.
    - Reproduced: a socket that accepts and never answers, with a test timeout
      shorter than the `goto`'s, gives exactly that pair of errors.
  - **Ruled out: the app navigating the page.**
    - Nothing of the app runs before the document commits.
    - A client-side route change is a `history` call, which does not cancel a
      pending navigation.
    - The only load-time route code is `BaseRoutes` and `ShareRoutes`
      forwarding from `/` and `/share`, which this URL is neither of.
    - The only full navigations in the app are user actions
      (`navigateToModel`, `reloadAfterCacheClear`).
    - `isFirstTime` only decides whether the About panel opens
      (`privacy/firstTime.js`); it never redirects.
    - Another test's page cannot interfere: each test has its own context.
  - **Not found: why the document request hung.** Whether Netlify's preview
    stalled, the runner's network did, or the request raced five browsers
    starting at once is not in the run's output; the log keeps nothing of the
    request. Locally, 5 repeats of the same spec on a local build all passed.
  - **What changed.** `openLiveModel` bounds the `goto` at 60s
    (`NAVIGATION_TIMEOUT_MS`) and, on failure, says which stage stalled: no
    response at all, an HTTP status with no DOMContentLoaded, or a network
    failure (`loadDiagnosis.ts#describeNavigationFailure`). It does **not**
    retry. A deploy that does not serve the page is what this smoke exists to
    report, and a retry would hide a flake that should be counted. The next
    occurrence therefore fails in 60s and says whether the server or the page
    stalled.


## The landing page's News badge (no account)

`src/Containers/Shell/LandingNews.live.spec.ts` checks the one thing the
mocked suite can't: the marketing site's real `/blog` index resetting the
viewer's News badge (interface-shell.md Follow-up AL, D21). On a fresh
profile it opens the bare root with `?feature=shell2` and expects the dot
(`data-unseen="never"`, which also proves `/news.json` was served), opens
`/blog/` and waits for the marker in `localStorage`, then opens the root
again and expects no badge (`data-unseen="none"`). It reads the state, not a
count, so it doesn't depend on how many posts are published. It needs no
account and no secret, only `LIVE_BASE_URL`, and skips without WebGL as the
model specs do. It needs `?feature=shell2` until the new shell is on by
default; drop the flag then.

## What ran where

| Check | Where it ran | Result |
|---|---|---|
| Jest: `tools/live-smoke` (accounts, Management API client, reset, target and login-host allow-lists) | This sandbox, `yarn test-tools` runner | 49 passed. Each suite was written red against stubs first. |
| Jest: `src/tests/e2e/live` (6 helper suites) | This sandbox, `jest --config tools/jest/jest.config.js` | 49 passed. Each helper was mutated and its tests went red. |
| Login gate against a local phishing redirect | This sandbox, chromium | Old code: the page received the email and password. New code: refused, nothing received. |
| Live config, no secrets, all 5 projects | This sandbox | 65 of 65 skipped, each with its reason. No browser launched. |
| Live config, `LIVE_BASE_URL` = a local `test-flows-build` (MSW) | This sandbox, `chromium` + `mobile-pixel` | 6 passed: the anonymous gate, the cache, and the step-9 fallback. 20 skipped as not applicable on a local target. |
| The same, against a local `yarn build-prod` (no MSW, `window.useStore`) | This sandbox, `chromium` + `mobile-pixel` | The same 6 passed, 20 skipped. |
| Step 9 can fail | This sandbox, chromium | Red without the worker wrap, and red with the wrap but without the removal. |
| Pro and step-9 Pro spec bodies, with login swapped for the mocked suite's | This sandbox, mocked build, chromium | All passed except Meshopt validation, the finding above |
| Anonymous live specs on #1942's preview | CI (`live-smoke`, b75e09e) | chromium and mobile-pixel passed; firefox 3 and webkit/mobile-iphone 4 failed — the first-run finding above |
| Anonymous live specs on #1942's preview | CI (`live-smoke`, 00b895d) | chromium and mobile-pixel passed again; firefox 3 failed on WebGL (`AllowWebgl2:false`) and webkit/mobile-iphone 4 on `navigator.storage` being undefined: the second-run finding above |
| `opfsSkipReason` | This sandbox, Jest | Red against a missing export, then green: webkit and firefox skip without `getDirectory`, chromium never does, an engine that has it never does, an unnamed engine never does |
| The OPFS skip, end to end | This sandbox, chromium, temporarily mutated to treat chromium as OPFS-less | The cache spec skipped with the reason in the summary; mutation reverted. Unmutated: no skip on chromium or mobile-pixel, 6 passed, 20 skipped for the same target reasons as before |
| The failure diagnoses, shapes forced in Chromium (`getDirectory()` rejected; `getContext('webgl*')` null) | This sandbox, local `test-flows-build` | Each named its cause: no OPFS in the store, in 0.8s instead of 90s; the dropzone gone with "Error creating WebGL context." and WebGL2 none. Anonymous and step-9 specs still pass on chromium + mobile-pixel. |
| Anonymous live specs on #1942's preview | CI (`live-smoke`, 491c983, with Mesa and the prefs) | firefox still had no WebGL (`FEATURE_FAILURE_WEBGL_EXHAUSTED_DRIVERS`); chromium's step 2 `goto` hung to the 240s timeout; the rest as before |
| `webglSkipReason`, `describeNavigationFailure` | This sandbox, Jest | Red against missing exports, then green: firefox and webkit skip without WebGL2 naming #659 and #1947; chromium and an unnamed engine never skip; an engine with WebGL2 never skips |
| The WebGL skip, end to end | This sandbox, chromium, temporarily mutated to probe `false` and to treat chromium as WebGL-less | The anonymous spec skipped with the reason in the summary; mutation reverted. Unmutated: no skip on chromium or mobile-pixel |
| The hung `goto` | This sandbox, chromium, against a socket that accepts and never answers | With no `goto` timeout and a short test timeout: `Test timeout` plus `page.goto: net::ERR_ABORTED; maybe frame was detached?`, the CI signature. With the 60s bound: `Timeout 60000ms exceeded` and "no response to the document request came within 60s" |
| Live config on a local `test-flows-build`, after this change | This sandbox, `chromium` + `mobile-pixel`; the anonymous spec `--repeat-each=5` on chromium | 6 passed, 20 skipped as not applicable; 10 passed, 5 skipped with the repeats. No WebGL skip |
| First account-backed run, #1939's preview | CI ([37733161733](https://github.com/bldrs-ai/Share/actions/runs/37733161733)), all 5 projects | Reset clean (7 roles, no drift). 13 passed, 36 failed, 16 skipped: every login clicked Auth0's hidden default submit button. Fixed by submitting with Enter (#1948) |
| Account-backed runs 2–5, #1939's preview | CI ([37738031064](https://github.com/bldrs-ai/Share/actions/runs/37738031064), [37740697840](https://github.com/bldrs-ai/Share/actions/runs/37740697840), [37742719516](https://github.com/bldrs-ai/Share/actions/runs/37742719516), [37747107871](https://github.com/bldrs-ai/Share/actions/runs/37747107871)) | Logins pass from run 2 on: 23, then 25, 25, 25 passed. The failures were test timing and an exact `Cache-Control` match (fixed in #1948), plus the `/subscribe/` redirect loop, a real bug (#1949) |
| `/subscribe/` fix, #1949's preview | CI ([37750199168](https://github.com/bldrs-ai/Share/actions/runs/37750199168)), chromium | 11 passed, 2 skipped (the #1939-only specs) |
| Full run, #1939's preview with #1948 and #1949 merged | CI ([37820640515](https://github.com/bldrs-ai/Share/actions/runs/37820640515)), all 5 projects | 27 passed, 1 failed, 37 skipped. The failure was mobile-pixel's Exported snackbar auto-hiding during the download read (#1950) |
| mobile-pixel with #1950 | CI ([37823278603](https://github.com/bldrs-ai/Share/actions/runs/37823278603)) | 11 passed, 2 skipped, 0 failed |
| `LandingNews.live.spec.ts`, `LIVE_BASE_URL` = a local `bun run build-prod` (marketing overlaid) served by `http-server docs` | This sandbox, `chromium` + `mobile-pixel` (2026-12-14) | 2 passed. Red (both) with the index's `NewsVisit` mount commented out and marketing rebuilt: no marker after `/blog/`. Without `LIVE_BASE_URL`, 5 skipped |
| chromium after #1939's stale-memo fix | CI ([37828097215](https://github.com/bldrs-ai/Share/actions/runs/37828097215)) | 12 passed, 1 skipped, 0 failed |

**Verified since the owner's setup (2026-10-08):** real Auth0 login in
every project, and the anonymous, free and Pro specs against #1939's
deploy preview on chromium and mobile-pixel (the pending spec runs on
chromium only, by design), per the CI rows above. The free-tier spec fills both model slots through the Management API, and the reset script empties the account's
`usageQuota.loads` and `exports` before each run.

**Still unverified:**

- Firefox, entirely: until #1947 lands it only skips. Its coverage is the
  manual list in [glb-export-premium.md](glb-export-premium.md) §8.
- WebKit's model-loading specs when WebGL is present, and Safari's OPFS
  cache, which no automated run reaches;
- the cause of the fourth anonymous run's hung `goto`: it has not recurred,
  locally or in any account-backed run.

This sandbox's network policy blocked the browser download from
`cdn.playwright.dev` and every Netlify and Auth0 host.


## Owner setup

1. **Auth0, Database connection.** A dedicated database connection,
   `share-live-smoke`, holds only the test users. It has sign-ups disabled and
   Email as the only identifier, and is enabled for the Share SPA application
   alone (Applications → the SPA → Connections). A connection of their own
   keeps the test users apart from any real password users, and the reset
   script only ever touches users with an identity in it.
2. **Test users**, in that connection, email verified:
   - **5 free:** one per project. No `subscriptionStatus` (or `"free"`).
   - **1 Pro:** app_metadata `{"subscriptionStatus": "sharePro", "comped":
     true}`, with no `stripeCustomerId`. Comp it in the dashboard: User →
     Details → app_metadata.
   - **1 pending:** app_metadata `{"subscriptionStatus":
     "shareProPendingReauth"}`, with no `stripeCustomerId`.
3. **SPA application settings.** `<site>` is the Netlify project, e.g.
   `bldrs-share-prod`.
   - Allowed Callback URLs: add
     `https://deploy-preview-*--<site>.netlify.app/popup-callback`.
     Production's `https://bldrs.ai/popup-callback` is presumably already
     there.
   - Allowed Web Origins: add `https://deploy-preview-*--<site>.netlify.app`.
     The SDK's silent refresh needs it.
   - Allowed Origins (CORS): the same entry.
   - Check that the tenant accepts a wildcard inside a hostname label
     (`deploy-preview-*--…`). If it does not, add each preview's URL as
     needed.
4. **A machine-to-machine application**, e.g. "Share live smoke", authorized
   for the **Auth0 Management API** with exactly these scopes:
   - `read:users`: `users-by-email` and `GET /users/{id}`;
   - `update:users_app_metadata`: `PATCH /users/{id}` with `app_metadata`.

   Nothing else.
5. **GitHub Actions secrets:** `LIVE_SMOKE_ACCOUNTS`,
   `LIVE_SMOKE_AUTH0_DOMAIN`, `LIVE_SMOKE_AUTH0_CLIENT_ID`,
   `LIVE_SMOKE_AUTH0_CLIENT_SECRET`. Optionally, if Universal Login runs on
   a custom domain, the repository variable `LIVE_SMOKE_AUTH0_LOGIN_HOST`.
6. **Label:** create `live-smoke`.
7. **First run:** run `bun run live-smoke-reset --dry-run` locally with the
   secrets exported. It should print the seven accounts and no drift.


## Phase 2: Stripe (documented, not built)

Phase 2 uses Stripe **test mode** only, against a deploy whose Stripe keys
are test keys: a deploy preview, never production.

1. **The full subscribe flow.**
   - A fresh free account clicks Upgrade to Pro → `/subscribe/`, then pays
     with `4242 4242 4242 4242`.
   - `stripe-webhook` receives `checkout.session.completed` /
     `customer.subscription.created`.
   - The spec polls Auth0 until `subscriptionStatus` reads
     `shareProPendingReauth` with `stripeCustomerId` linked.
   - It re-logs in. The Action promotes the account, and the Export tab shows
     Pro.
   - Teardown cancels the subscription and deletes the test customer.
2. **Test clocks for cancel and renew.**
   - Attach the customer to a Stripe test clock.
   - Advance past the period end with the subscription canceled at period
     end, and assert the webhook writes `freePendingReauth`.
   - Advance past a renewal and assert nothing changes for a `sharePro` user
     (glb-export-premium.md / netlify-functions-testing.md §"stripe-webhook's
     response contract").
   - Also run `reconcile-subscriptions` in report mode against the clock's
     state.
3. **The stale-Pro-JWT refusal.**
   - Demote a logged-in Pro account through the Management API (or a canceled
     subscription) without a re-login.
   - Assert that `pro-module` refuses on its fresh `app_metadata` read even
     though the token claims `sharePro`.
   - Assert that on #1939 the client then force-refreshes the claim and shows
     the free UI (`useExport`'s refresh on denial).

Phase 2 needs a Stripe test-mode secret in CI and a webhook endpoint that the
preview's Stripe test account delivers to. Both are owner setup and are not
part of phase 1.


## Open questions

1. **The pending test account's daily Sentry warning.** Resolved: the owner
   chose to have the sweep list the smoke's accounts separately. It keys on
   the `share-live-smoke` connection rather than a new `app_metadata`
   marker, so there is nothing extra to set by hand
   ([above](#why-comped-pro-is-safe-from-the-sweep)).
2. **Ready-for-review scoping.** Resolved: the owner chose label-only PR
   runs. Marking a PR ready no longer starts one.
3. **Which Netlify project.** Resolved: Share has one Netlify project,
   `bldrs-share-prod`, and PR runs target its preview. Its previews and
   production share one Auth0 tenant and the Share client, whose allowed
   URLs include `https://*--bldrs-share-prod.netlify.app`, so the accounts
   live there. (A second project, `bldrs-share-dev`, once served production
   and was retired in 2026-11.)
4. **The Auth0 Action and the token claim.** Whether a token minted at the
   pending account's login claims `shareProPendingReauth` or `sharePro`
   depends on the Action. The pending spec reads the claim and says which
   half it could check.
