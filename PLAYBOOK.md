# Playbook

This doc describes how to work in the project as a developer and in our team.

## Development Commands

### Build Commands
- `bun run build` / `bun run build-conway` - Main production build using Conway engine
- `bun run build-cosmos` - Build React Cosmos component library documentation
- `bun run build-share-analyze` - Build with bundle analysis enabled
- `bun run clean` - Remove build artifacts in `docs/` directory

### Development Server
- `bun run serve` - Start development server with hot reload (default: Conway, HTTP)
- `bun run serve-https` - Start development server with HTTPS
- `bun run serve-cosmos` - Start React Cosmos component development environment
- Environment variables: `SHARE_CONFIG=dev|prod`, `serveHttps=true|false`

### Testing
- `bun run test` - Run all tests (src and tools)
- `bun run test-src` - Run source code tests with Jest
- `bun run test-tools` - Run build tool tests
- `bun run lint` - Run ESLint and TypeScript type checking
- `bun run typecheck` - Run TypeScript type checking only
- `bun run precommit` - Run lint and test (pre-commit hook)

**Don't `git commit --no-verify` unless you have an active reason.** The
husky pre-commit hook runs `bun run precommit` = eslint + typecheck + jest.
It catches things ad-hoc `npx jest <file>` won't — cross-file lint
rules, unused imports, `prefer-const` after a refactor, etc. Typical
cost on a quiet machine is lint ~20 s + jest ~90 s.

Legitimate bypass reasons exist (system under memory pressure with
parallel jest workers fighting a dev server; intermediate rebase
commits you'll squash). When you do bypass, run
`bun run lint && npx jest <changed paths>` as the manual substitute —
**not** just `npx jest <file>`. AI assistants should make this
substitution explicit (and visible to the user) rather than letting
`--no-verify` quietly calcify into a default.


### Playwright E2E Testing
- `bun run test-flows [spec]` - Run Playwright tests (builds first, starts its own server — no separate setup needed)
- `bun run test-flows [spec] --update-snapshots` - Run and update screenshot snapshots
- `bun run test-flows [spec] -g "test name"` - Run a single test by name grep

**Build config**: Playwright tests use `SHARE_CONFIG=playwright` (`tools/esbuild/vars.playwright.js`).
Key differences from production: `MSW_IS_ENABLED=true`, `NODE_ENV=development`. `OPFS_IS_ENABLED` is
**on**, as in production — it was off until #1779, so treat any older note saying otherwise as stale.
The webServer also sets `SKIP_MARKETING=true`, so the Next.js marketing overlay is not built —
no flow spec loads `/pricing` or `/blog` (they assert `href`s to bldrs.ai). `bun run build` / Netlify
still chain marketing.

**SPA routing**: The static file server (`http-server docs`) has no SPA fallback. Missing paths return
a 404 which serves `docs/404.html`, which redirects to `/?/the/path`. `docs/index.html` then uses
`history.replaceState` to restore the real URL before React mounts.

**Simulating local file opens**: `window.location.assign` is unforgeable in Chrome — overriding it
silently fails and navigation still occurs. To test the "recently opened local file" flow without a
full DnD pipeline, seed both halves of an upload: the bytes in OPFS at `<id>/<id>` (where
`writeModelToOPFS` puts them) and the recent in localStorage. A recent alone is no longer enough —
the Open dialog and startup both drop local recents whose upload is missing from OPFS
(`connections/pruneLocalRecents.js`, #1548), so a localStorage-only row vanishes when the dialog
opens:
```ts
await page.evaluate(async (id) => {
  const root = await navigator.storage.getDirectory()
  const folder = await root.getDirectoryHandle(id, {create: true})
  const writable = await (await folder.getFileHandle(id, {create: true})).createWritable()
  await writable.write('ISO-10303-21;')
  await writable.close()
  localStorage.setItem('bldrs:recent-files', JSON.stringify({
    version: 1,
    files: [{id, source: 'local', name: 'model.ifc', lastModifiedUtc: null}],
  }))
}, 'ADD77535-D1B6-49A9-915B-41343B08BF83.ifc')
```
The `OpenModelDialog` reads `loadRecentFilesBySource('local')` from localStorage whenever the dialog
opens (`isDialogDisplayed` → true), so the entry is visible immediately without a page reload. See
`src/Components/Open/OpenModelDialog.spec.ts` for a worked example.

**OPFS in tests**: on since #1779, so a spec exercises the same OPFS path as production —
`saveDnDFileToOpfs` runs (without OPFS, local opens are held in memory instead,
`loader/inMemoryUploads.js`, #1906), and the GLB cache round-trip
(writer → OPFS → reader) is reachable at all. That round-trip is what the cache-hit specs guard;
without OPFS they could only ever have tested a live parse.

The flag is compile-time and all-or-nothing (`store/BrowserSlice.js` hard-gates the setter), so it
cannot be enabled per-spec. Four consequences worth knowing:

- **It changes every model-loading spec, not just the cache-hit ones.** `Loader.js#load` gates the
  whole OPFS block on `isOpfsAvailable`, so turning the flag on also turns on, suite-wide: the model
  fetch moving into `OPFS.worker.js` (see "Intercept model fetches" below); a full GLTFExporter +
  gzip + OPFS write scheduled on `requestIdleCallback` at the tail of every load, fire-and-forget and
  often still in flight when the context closes; and `spillModelSource` + `ReleaseModelGeometry`,
  which free Conway's native geometry mid-test. A spec that picks, isolates or screenshots late is
  running against a materially different runtime state than it was written against. If a spec starts
  failing after touching this flag, that is the first place to look.
- Per-test isolation comes from Playwright's fresh `BrowserContext`, not from anything the app does —
  Chromium partitions OPFS per context, and a retry gets a fresh context too. A spec that populates
  the cache and then reloads can still `clearOpfs`, but put it in `beforeEach`: the case it insures
  against is a run interrupted mid-write, which is exactly the case where an `afterEach` never runs.
- Waiting on a `[glb]` console line is the way to observe cache state (`cache HIT`, `writer: wrote`).
  Use `waitForGlbLog` from `src/tests/e2e/glbLogs.ts` and **not** `page.waitForFunction(pred, {logs})`
  — that serialises its argument into the page once, so Node-side pushes never reach the predicate and
  the wait can only succeed if the line already arrived. Two specs sat `fixme`'d on exactly that
  mistake, and a third was written already-`fixme`'d beside them, for five weeks (#1779).
- Wait for `writer: wrote`, never for a `.glb` to appear in OPFS. The file exists from creation, so
  the existence check is satisfied while the artifact is still half-written and the reload then reads
  it as a `cache MISS`.

**Intercept model fetches**: For tests that navigate to a GitHub model URL, use `setupVirtualPathIntercept`
from `src/tests/e2e/models.ts` to serve a fixture file in place of the real network request. Note that
with OPFS on, the model fetch is issued from `OPFS.worker.js`, not the page — so page-level
`context.route` handlers (`setupVirtualPathIntercept`'s own, and `blockExternalNetwork`'s
real-network guard) are not the mechanism keeping it hermetic; MSW's service worker is. Gate
navigation on the service worker being active (`visitHomepageWaitForModel` does; a bare `page.goto`
does not) before assuming a fixture will be served.

**Screenshot goldens**: A new `expectScreen(page, 'Name.png')` test has no baseline, so it fails until
you generate one:
```bash
bun run test-flows src/path/To.spec.ts --update-snapshots -g "test name"
```
The PNG lands in `src/path/To.spec.ts-snapshots/` (see `snapshotPathTemplate` in
`tools/playwright.config.js`) and is committed with the test. Two things to know:

- **Look at the generated golden before committing it.** `--update-snapshots` writes whatever
  rendered, so a broken render becomes the baseline and CI then enforces the bug.
- **Fixtures must live in `src/tests/fixtures/github/...`,** not `docs/__test_fixtures__/`. The
  `test-flows` web server runs `bun run test-flows-build`, which starts with `bun run clean` and then
  copies the fixture tree in — so anything hand-placed under `docs/` is deleted before the run.

Re-running `--update-snapshots` over an existing golden rewrites it, which is how you intentionally
accept a visual change; without the flag, a diff fails the test and the actual/expected/diff PNGs
land in `tools/playwright-report`.


# Specific Guides

## Testing OPFS Worker Code

`OPFS.worker.js` runs in a Web Worker and uses browser-only globals. Tests for it require the
node environment and manual polyfills. See `src/OPFS/OPFS.worker.test.js` for the full setup,
key points:
- Use `/** @jest-environment node */` at the top of the file
- Declare `global.self`, `global.CacheModule`, `global.importScripts` before `require`ing the worker
- Polyfill `File`, `DOMException`, `WritableStream` if needed
- `require('./OPFS.worker.js')` returns the worker's exported functions for direct testing

To simulate the worker sending multiple messages in `utils.test.js`, call the listener multiple
times inside one `process.nextTick`:
```js
const mockWorker = {
  addEventListener: jest.fn((_, handler) => {
    process.nextTick(() => {
      handler({data: {completed: true, event: 'download', file: mockFile}})
      handler({data: {completed: true, event: 'renamed', file: mockFile, lastModifiedGithub: 123}})
    })
  }),
  removeEventListener: jest.fn(),
}
```


## Debugging Silent No-ops in Persistence

`updateRecentFileLastModified(id, ms)` and similar persistence helpers are **silent no-ops** when
no entry matches the `id`. If an update appears not to be working, verify:

1. The entry was created (via `addRecentFileEntry`) before the update runs
2. The `id` at creation and update sites are byte-for-byte identical

For GitHub files the id is the share path built by `navigateBaseOnModelPath`. A common mistake
is passing `filepath` without a leading `/` — this fuses the branch and filename with no separator
and the lookup silently fails. See DESIGN.md for the `filepath` format contract.

## Test Fixture Data Should Match Production Shape

When writing test fixtures for route-derived data (e.g. `modelPath`), use the exact shape that the
production code produces — not a "nicer" variant. The routes layer strips leading slashes from
`filepath` via `splitAroundExtensionRemoveFirstSlash`. A fixture with `filepath: '/model.ifc'`
accidentally passes tests that would fail with the real `filepath: 'model.ifc'`, masking bugs.


## Playwright workers

`tools/playwright.config.js` derives the local webServer port from the
playwright ancestor PID (`tools/get-port-please.js`), so every worker
points at the same server. Local default is 4 workers.

An older scheme probed for a free port on every worker import, which
handed workers 2–N a different port than the server — `ERR_CONNECTION_REFUSED`.
If you still see that, the ancestor lookup failed (the config prints a
warning) and you can fall back to `--workers=1`.

**CI:** Share is public, so `ubuntu-24.04` is 4 vCPU / 16 GB and free.
Each shard still runs `--workers=2` (the density that stayed green on
the old 8 GB larger runner; packing 4 SwiftShader Chromiums onto 4
cores contends). The suite runs as eight shards so sixteen Chromiums run
across eight free machines. Six levelled each shard at about 8 min when
they were introduced (four had left the slowest at about 11, and up to
14.7 on a stale plan), but the suite kept growing: across seven main runs
on 2026-12-06 and 12-07 the six shards' jobs averaged 12.1 min (10.5 to
15.1), 13 of the 42 took 13 min or more, and one was cancelled at the
15-minute limit with its tests passing. The plan was already balanced
(every shard planned at 21.9 test-minutes on fresh timings), so the fix
was a seventh shard, not a refresh: 18.8 planned test-minutes each. The
first two seven-shard runs (2026-12-07) averaged 10.7 min per shard job
(9.5 to 12.9), about a minute and a half under six. Shard 1 was the
slowest in both, at 12.9 and 12.6 min: on main's run its tests took 23.4
test-minutes against the 18.8 planned, while the other six ran at or
under their plan (17.5 to 18.2). The excess is in its paint-heavy tests
(`hoverOverlay.spec.ts`, `debugPanels.spec.ts`), which ran up to 15 s
longer each than their medians from the six-shard runs. They now share a
machine; whether that is the cause was not established. If shard 1 stays
there, refresh the timings from seven-shard runs (below) before adding a
shard, so the plan sees those tests at their new cost. When the shards approach
the limit again on a balanced plan, add another the same way (the matrix,
the job name and `--of` in `test-flows.yml`). We
once believed the org capped CI at 4 concurrent runners; that is not
what was observed: on 2026-11-18 around 22:35 UTC, 10 Actions jobs ran
at once without queuing (two PRs' four shards plus `build` each). GitHub's
documented limit for standard runners on a plan is higher than 4, but we
have not confirmed which plan the org is on. Concurrency is still shared
across PRs: a full PR run is now 8 shards + `playwright-build` + `build` +
the aggregator, so the draft gate still matters. One `playwright-build` job
produces `docs/` as `bun run test-flows-build` left it; shards set
`PLAYWRIGHT_SERVE_ONLY=true`, install `@playwright/test@1.56.1` plus
`http-server`, and run `npx http-server` inside `docs/` (no Share
`bun install`). The required
check is still `playwright-run` (an aggregator over the shards). The paid
`ubuntu-24.04-4vcpu-8gb-150gbssd` larger runner is not used here —
larger runners are billed even on public repos.

**Eighth shard (2026-12-14).** The seven-shard plan had drifted: 248 of
1,403 tests (the Bot, shell and workspace specs among them) had no timing and
were planned at the 13 s default, and each shard carried 26.4 planned
test-minutes, about 13.2 min of wall time at 2 workers before the minute of
container start. On 2026-12-11 shard 7 was cancelled at the 15-minute limit with
no test failing (190 of 193 passed), and main's run of 63e5ea9 on 2026-12-14
lost shard 1 the same way. The timings were refreshed from the annotations of
three green runs (main cf59f79 and bd024bd, and 80ea2d6 on a pull request)
and the six passing shards of that run, so every test now has a timing, and an eighth shard cut
each shard to 20.5 planned test-minutes, about 10.3 min of wall time at 2
workers. The 15-minute limit was not raised.

### Playwright shards are balanced by measured duration

Playwright's own `--shard=N/M` splits by test COUNT in contiguous file order
(`playwright/lib/runner/testGroups.js#filterForShard`), but tests run from
4 s to over a minute and the slow ones (big STEP/IFC loads, the share-140
export specs) cluster by file. That left shard 1 at 14.5 of its 15 min
(`timeout-minutes`, the hang guard: **never raise it to absorb an
imbalance**) and cancelled it twice with every test green (#1892). The
first fix, a light pass and a heavy pass per shard (`PW_SPEC_SET`), only
rebalanced the export specs: across 25 green main runs (2026-10-07 to
10-28) the then four shards' jobs averaged 12.7 / 12.1 / 9.5 / 9.2 min. Shard 1
took 14 min or more in 8 of the 25 runs (max 14.6) and 13 or more in 14;
shard 2 took 13 or more in 11. The slowest shard averaged 13.3 min and sat
4.8 min above the fastest. Per-run noise is large on top of that: one
shard's light pass ranged 3.5-7.9 min and its heavy pass 2.1-7.5 min
between runs, so a two-minute swing needs no code change to appear.

Now every shard does the same three things (`test-flows.yml`,
`tools/playwrightShards.mjs`):

1. **Plan.** List the whole suite (`playwright test --list --reporter=json`)
   and pack it into 8 bins greedily, longest test first, each into the
   lightest bin so far (ties break on test name, so every shard computes the
   same partition from the same inputs). Costs come from
   `tools/playwrightTimings.json`, seconds per test keyed by exactly the
   `--test-list` line (`[chromium] › file › describes › title`). A test with
   no entry (new, or renamed) is planned at `defaultSeconds` (the 90th
   percentile of the measured tests, so an unmeasured test is more likely
   over- than under-weighted) and is **still run**: the plan comes from the
   live list, never from the timings file. Files that configure
   `mode: 'serial'` are kept whole in one shard, as Playwright's own
   sharding does. The plan, with what the old count split would have given,
   goes to the job summary.
2. **Run** one pass over that shard's tests with `--test-list=shard-tests.txt`
   (one pass, so both workers stay busy to the end).
3. **Verify** that the tests the JSON report shows ran are exactly the plan,
   failing the shard on any difference, so a title the `--test-list` matcher
   mishandled can never silently drop a test. (`plan` itself refuses a title
   with `›`, edge whitespace or a newline.)

**Keeping the timings fresh.** A stale file costs balance, never
correctness. Refresh it when the shards drift apart again (compare the eight
`playwright-shard N/8` job durations on a recent main run), and after adding
a spec whose tests are slow:

```sh
# every shard of a green run publishes its per-test seconds as a check-run
# annotation; collect reads them back with the REST API (needs `gh`)
node tools/playwrightShards.mjs collect --repo bldrs-ai/Share --out /tmp/timings <run id> <run id> ...
# the current list, so renamed/deleted tests drop out of the file
CI=true npx playwright test --config=tools/playwright.config.js --list --reporter=json > /tmp/all-tests.json
node tools/playwrightShards.mjs refresh --out tools/playwrightTimings.json --list /tmp/all-tests.json /tmp/timings/*.json
```

Use 3-5 recent green `main` runs: each test's value is the median across
runs, so one slow runner doesn't move it, and failed tests are not measured
(their duration is a timeout). Local timings are not a substitute: the
sandbox runs 2 cores and a different network, and a loaded laptop ranks
tests differently from a 4 vCPU runner. `collect` and `refresh` can also
take JSON reporter output (`PLAYWRIGHT_JSON_OUTPUT_NAME`) directly.

Reading a plan locally (no browsers needed) shows what the shards would do:

```sh
CI=true npx playwright test --config=tools/playwright.config.js --list --reporter=json > /tmp/all-tests.json
node tools/playwrightShards.mjs plan --list /tmp/all-tests.json --shard 1 --of 8 --out /tmp/shard-1.txt
CI=true bun run test-flows --test-list=/tmp/shard-1.txt   # run that shard's tests
```

The balance has a floor: a shard's wall time is its summed test time over 2
workers plus the tail (Playwright dispatches in file order, so a long test
that starts last runs alone), plus about a minute of container start,
checkout and npm install. Expect shards within a minute or two of each
other, not identical.

**Load measurement** (`loadTiming.spec.ts`) still wants `--workers=1` so
the numbers aren't contended — that's isolation, not the port bug. See
[design/new/browser-load-measurement.md](design/new/browser-load-measurement.md).

**Keeping the total down (#1985).** Balancing moves test time between shards;
it does not remove any. The share-140 export specs (`exportGlb.spec.ts`,
`exportCollapsed.spec.ts`) were 2,270 of the suite's 5,458 test-seconds
(42%) and pushed every shard toward its limit, so they were cut two ways,
neither of which drops an assertion:

- **The viewer is paused while a test works a dialog or reads the store.**
  Headless CI paints through SwiftShader, which pins the page's main thread,
  and Playwright's actionability checks wait on rAF, so every click on the
  Export tab cost about a second. Paused, a click is ~0.1 s: the Export-tab
  half of the longest test went from 134 s to 12 s on the same box
  (`pauseViewerRendering`, which the dialog-heavy specs already use; it now
  has a `resumeViewerRendering` for a test that wants the painter back).
  Do NOT pause a test whose subject is the canvas: screenshots, the camera,
  or a highlight asserted on pixels. The picks, selections and highlights in
  the export specs are asserted through the store and the NavTree, and the
  mutation checks in the PR show those assertions still go red with the
  viewer paused.
- **One page per fixture family, one `test.step` per old test.** Each old
  test paid its own `index.ifc` load, artifact wait, login and tab open
  (~30 s on desktop) to look at one thing. The steps now share one page and
  each carries a `// Was: '<old title>'` comment, so an old test's name
  still greps to the assertions that replaced it. A step states every
  control it depends on rather than trusting the one before it, and a pick
  that follows a reopen in the same page starts from `expectNothingSelected`,
  because `doubleClickSelectsAnElement` passes on the same element selected
  twice.
  Cache-hit steps reload the model's own URL (`reloadFromCache`) instead of
  paying a fresh parse. When you add an export assertion, add it to the step
  whose subject it belongs to; open a new page only for a different fixture
  family or for a flag that must be set before the load.


## Netlify's Lighthouse Best Practices score is flaky — check, don't assume

The preview comment's **Best Practices** number moves between 83, 92 and 100
across audits of unrelated commits, and presents each swing as "down 9 from
production" / "up 8 from production". Twice it cost a real investigation:

- On #1783 it read −9 on a diff of specs, docs and `vars.playwright.js` — none
  of which reach the `SHARE_CONFIG=prod` bundle the audit loads — and later read
  +8 on the same PR with no change in between.
- On #1790 it read −9 on a diff that **does** touch production code. Building
  `main` and the branch side by side under one config and capturing console
  errors on load gave byte-identical results; the score recovered to 92 on the
  next head unaided.

So the score is known-flaky and a delta is not by itself evidence of a
regression. **It is also not by itself evidence of nothing:**

- **If the diff cannot reach the prod bundle** (specs, docs, Playwright-only
  config), a delta is the audit. Nothing to do.
- **If the diff can reach it, open the audit and read which check changed.**
  Best Practices aggregates several — console errors are only one of them, so a
  local console A/B is a useful first cut and *not* a clearance: a production
  change can leave the console identical and still move a legitimate check. The
  Netlify deploy log names the failing audit; that is the artefact to look at,
  and it is what neither investigation above actually managed to read (the
  agent sandbox's proxy blocks `netlify.app`, which is why both fell back to a
  local A/B).

## A git worktree is not a place to commit from, or to check config in

Agents that work in a linked worktree (`.claude/worktrees/…`, gitignored
since #1792) hit two problems that both present as "the repo is broken"
rather than "this checkout is incomplete".

**1. You cannot commit there, and the obvious workaround is the bad one.**
`core.hooksPath = .husky` lives in `.git/config`, which linked worktrees
*share*, so git looks for the hook in the worktree. `.husky/pre-commit` is
tracked, so it is there — but it starts by sourcing `.husky/_/husky.sh`,
which `husky install` generates and which is **untracked**, so it is not.
Verified on a fresh worktree of this repo: the commit aborts with

```
.husky/pre-commit: 2: .: cannot open .husky/_/husky.sh: No such file
```

and exits 1. That failure is at least loud. The danger is what it invites:
`--no-verify` clears it instantly and lands a commit that nothing has
linted, typechecked or tested — the exact gate CLAUDE.md tells you to trust
instead of running by hand. **Don't.** Either `bun install` in the worktree
(which reinstalls `.husky/_`, and a full `node_modules`), or — cheaper, and
what actually worked here — do the editing in the worktree, export the change,
and `git apply` + `git commit` it in the main checkout, where the hook is
wired. Stage first and ask for binary, or the export quietly loses work:

```sh
# in the worktree
git add -A && git diff --cached --binary > /tmp/x.patch
# in the main checkout
git apply /tmp/x.patch && git commit
```

A plain `git diff` shows tracked modifications only, so a **new** file — a
module, a spec, a fixture — is simply absent from the patch, with no warning;
`--binary` is what carries a changed image or model fixture. Measured on a
scratch worktree: a patch made with plain `git diff` after adding one `.js`
and one `.png` contained **zero** references to either, while the staged form
above carried both and applied cleanly in the main checkout. The failure mode
is the bad kind — the commit looks complete, and the missing work sits in a
worktree that gets deleted.

**2. Anything resolution-sensitive gives the wrong answer there.** A
worktree starts with no `node_modules` at all, so the reflex is to symlink
or copy the main checkout's. Done the wrong way, that makes the worktree lie
about anything that depends on *where* a module resolves from:

- **A symlinked `node_modules` fails the hook.** `singleThreeInstance.test.js`
  is the guard behind the muted "Multiple instances of Three.js being
  imported" warning (`tools/jest/setupTests.js` silences it, so this test
  is what still catches a duplicate three). It runs
  `find node_modules -name three …` and expects every match to resolve to
  the one real directory behind `node_modules/three` (Bun's isolated store,
  `node_modules/.bun/three@<version>/node_modules/three`). Without `-L`,
  `find` does not descend into a symlink given as its starting point, so a
  linked tree yields **no** match and the test fails on source that is
  fine. Checked on a scratch copy of the isolated tree: linked, no match;
  hardlink-copied, the copy's own `.bun/three@0.184.0` (the store's links
  are relative, so they resolve inside the copy).
- **A partial copy fails it differently.** A `node_modules` that was only
  partly hardlink-copied (some packages real directories, some missing or
  linked from elsewhere) let the deferred-BVH picking tests load two copies
  of three, which is exactly the duplicate the muted warning would have
  named. Seen in a worktree while committing the #2054 doc refresh,
  2026-11-09.
- **What passed:** a *full* hardlinked copy of a sibling checkout's tree,
  plus the untracked husky shim the hook sources:

  ```sh
  cp -al ../Share-other/node_modules ./node_modules
  mkdir -p .husky && cp -a ../Share-other/.husky/_ .husky/
  ```

  `cp -al` shares the file data, so it costs inodes but almost no disk —
  the reason to prefer it over a second `bun install` on a tight sandbox.
  It is only right when the worktree's `package.json`/`bun.lock` match the
  sibling's; if the branch changes dependencies, `bun install` instead.
- An eslint probe run in a worktree did **not** reproduce the plugin-
  uniqueness error that motivated #1792's `root: true`, because the config
  cascade above the worktree is a different set of directories.

So a worktree is fine for reading and editing. Confirm any result about
module resolution, the eslint/babel config cascade, or the hook in the main
checkout (or a worktree set up as above) before you believe it — and before
you write it into a PR body.


## Drive Picker fails on Brave with Shields up

When testing the Drive Picker on Brave at `bldrs.ai`:

- **Symptom:** clicking Select on a picked file → OS spinny, picker stays
  open, console shows two 401s from `docs.google.com/pick…` with empty
  response body.
- **Root cause:** Brave Shields (default-on) blocks third-party cookies on
  `docs.google.com` even when the OAuth `access_token` URL parameter is
  correct. The picker's confirm-pick endpoint needs the docs.google.com
  session cookie alongside the OAuth token.
- **Fix to test:** click the 🦁 icon in URL bar on bldrs.ai → Shields
  **down** → retry. Chrome works without changes because its 3p-cookie
  default is currently looser than Brave's.

Not to be confused with Brave's popup blocker (separate feature, default-on
in all major browsers) — that one trips on `requestAccessToken({prompt:''})`
outside a user gesture and is handled by the GDrive auth pre-flight
pattern. See [`src/connections/README.md`](src/connections/README.md).


## `gh pr edit` silently drops title/body updates

`gh pr edit <num> --title ... --body ...` warns about Projects (classic)
deprecation and **silently fails the entire mutation** without a non-zero
exit. The PR title/body don't actually update — verifying with
`gh pr view` is the only way to catch it.

Root cause: the underlying GraphQL `updatePullRequest` mutation pulls
`repository.pullRequest.projectCards`, a field GitHub is sunsetting. The
whole call rejects.

Use the REST API directly:

```bash
# Title only
gh api -X PATCH /repos/<owner>/<repo>/pulls/<num> -f title='...'

# Body — large bodies via --input
jq -Rs '{body: .}' < /tmp/body.md > /tmp/body.json
gh api -X PATCH /repos/<owner>/<repo>/pulls/<num> --input /tmp/body.json
```

Verify with `gh pr view <num> --json title,bodyText`. Once GitHub removes
the classic Projects GraphQL field, regular `gh pr edit` will work again.


## Git network operations need generous timeouts

Use `timeout: 120000` (120 s) or higher for any `git push`, `git pull`,
`git fetch`, or `git clone` invocation. A 30 s timeout can kill the
process mid-run and return partial/garbage output that **looks like
success** — e.g. an aborted push has been observed to produce a bogus
remote URL string that downstream parsers misread as the destination
remote.

After a push, verify with `git log origin/<branch>` or `git status` rather
than trusting the push command's output alone.


## Keep the test console clean

**A test run should print nothing unexpected.** Noise isn't cosmetic: once a
run logs a hundred lines of warnings, the one *new* warning that flags a real
regression drowns in them and nobody sees it. So a green run is also a *quiet*
run — treat a stray warning as a defect to resolve, not scenery. There are
four moves, in priority order; reach for a lower one only when the one above
it genuinely can't apply.

**1. Fix the warning at the source.** Most React `act()` warnings mean a state
update wasn't awaited. Await it — don't mute it. `actAsyncFlush()`
(`src/utils/tests.js`) settles the pending microtask after a render:

```js
import {actAsyncFlush} from '../utils/tests'
render(<Thing/>)
await actAsyncFlush() // flush the mount effect's setState before asserting
```

Keep that helper **timer-agnostic** — a single awaited `Promise.resolve()`,
never a `setTimeout(0)`. Under `jest.useFakeTimers()` a real timer never fires
unless the clock is advanced, so a `setTimeout`-based flush would hang every
caller that uses fake timers. Same rule for any flush helper you add.

**2. Divert expected diagnostics into a buffer and assert on them.** When code
is *supposed* to log — the `[glb]` loader emits error-path diagnostics by
design — don't let it reach the console and don't silently swallow it either.
Route it through a swappable sink and assert the expected line is present, so
the diagnostic becomes a *tested signal* instead of spam:

- `src/utils/logSink.js` — the mechanism. `createLogChannel(prefix, sinkKey)`
  returns `{emit, setSink}`: `emit` writes `<prefix> <args>` to the console
  until a sink is installed. The sink lives on `globalThis` (under `sinkKey`)
  so it survives `jest.resetModules()`.
- `src/utils/glbLog.js` — the `[glb]` emit side. `glbInfo/glbWarn/glbVerbose`
  emit on that channel; tests swap the sink via `setGlbLogSink`.
  `src/engine/conwayDirectLog.js` is the same for the `[conwayDirect]` IFC
  parse summary and parse-failure error.
- `tools/jest/logCapture.js` + its per-channel wrappers
  (`glbLogCapture.js`, `conwayDirectLogCapture.js`) — the test side.
  `installGlbLogCapture()` / `installConwayDirectLogCapture()` (wired once in
  `setupTests.js`, cleared per test) buffer everything; a spec reads a buffer
  with `getGlbLogs()` / `getConwayDirectLogs()`:

```js
import {getGlbLogs} from '../../tools/jest/glbLogCapture'
// ...trigger the malformed-GLB path...
expect(getGlbLogs().some((l) => l.text.includes('out-of-range bufferView 99')))
  .toBe(true)
```

Pin values, not presence: `Loader.test.js` asserts the whole
`parsed modelID=0 — vertices=3 triangles=1 …` text, so a regression that
silently drops geometry fails the test — `some(l => l.text.includes('parsed'))`
would not have.

Apply this pattern to any subsystem with intentional, assertable logging:
build it a channel with `createLogChannel` rather than calling `console.*`
directly.

**3. Suppress only what you genuinely can't reach — narrowly, and restore it.**
Some updates fire outside any `act` scope RTL can enclose: a mocked model load
that resolves on its own timers and drives a `setState` *during* a `waitFor`.
There's nothing to await. `suppressActWarnings()` (`src/utils/tests.js`)
swallows **only** the `"not wrapped in act"` line and passes every other
`console.error` through. Scope it to the one test and wrap in `try/finally` so
a failed assertion can't leave `console.error` mocked for the rest of the file
(which would hide every later test's real errors):

```js
const restore = suppressActWarnings()
try {
  // ...the one test whose cascade can't be awaited...
} finally {
  restore()
}
```

This is the escape hatch, not the norm — prefer move 1 whenever the update is
reachable.

**4. If you mute a real signal globally, back it with a static test.** A global
`console.warn` filter is a blunt instrument: it can hide a genuine problem
alongside the false positive. `setupTests.js` mutes three's *"Multiple
instances of Three.js"* warning because under jest it's a false positive (the
harness resets the module registry and re-imports three against an already-set
`window.__THREE__`). But that same warning would also fire for a *real* on-disk
duplicate — a nested `node_modules/three` pulled in by some dependency's
version range — which the filter would now swallow. So the mute is paired with
`src/viewer/three/singleThreeInstance.test.js`, a static scan that fails if
`three` appears in `node_modules` more than once. **Rule:** any global console
filter that could mask a real defect needs a compensating detector for the case
that actually ships.

**Bonus — kill jsdom "not implemented" spam at the setup seam.** jsdom logs a
`console.error` every time app code calls an unimplemented canvas method
(`getContext`, `toDataURL` — PerfMonitor's overlay, screenshot capture). The
code already treats their falsy return as "headless — skip", so
`setupTests.js` stubs them to exactly those falsy values. Same runtime the code
already saw under jsdom, minus the per-call error. A test needing a real
context still overrides these on its own canvas object.

The shared wiring lives in **`tools/jest/setupTests.js`** (glb capture install
+ per-test clear, the three filter, the canvas stubs); per-test helpers live in
**`src/utils/tests.js`**.
