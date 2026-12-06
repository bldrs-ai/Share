# E2E shared helpers

This directory holds **shared Playwright E2E helpers only** — not test
specs. Keep it that way.

- `formFactor.ts` — `describeMobileAndDesktop`: run a suite once per form
  factor (`[desktop]` / `[mobile]`) by flipping the viewport width.
- `models.ts` — `setupVirtualPathIntercept` (serve a repo fixture for a
  `/share/v/gh/...` model URL) and `waitForModelReady`.
- `loadMeasure.ts` — `measureLoad`: drive a real model load and record
  first-mesh / load-complete timings, the load report, and CDP CPU
  metrics as a diffable JSON record. Driven by
  `src/viewer/loadTiming.spec.ts`; see
  [design/new/browser-load-measurement.md](../../../design/new/browser-load-measurement.md).
- `loadProbe.ts` — the in-page probe `loadMeasure` injects, plus
  `toViewerUrl`/`measureAllowHosts`/`modelBasenameOf`/`urlMatchesModel`/
  `withFeatures` (what the browser is pointed at, and how its responses are
  recognized).
- `loadReport.ts` — parsers for `loadReportLines` (stage / `Total:` /
  `Preview:`).
- `networkGuard.ts` — `isBlockedRealNetworkHost`, the decision
  `utils.blockExternalNetwork` wraps in a `context.route`, plus the host
  denylist itself.
- `loadRun.ts` — run-level bookkeeping for a measurement: `summarizeSamples`
  (statistics over *completed* samples only) and `measureTestTimeoutMs`.
- `exportEstimate.ts` — `estimateKey` / `settledEstimateBytes`: which
  selection the Export tab's size line is quoting (`data-estimate-key`), and
  the decision `export.ts#waitForEstimate` polls on. Keyed on the selection
  and never on the byte count, which two selections can share.
- `canvasFrame.ts` — `edgeFraction` / `frameDifference`: whether a frame the
  viewer drew shows a model or an empty background, and whether two frames
  show the same thing, over the coarse RGB grid
  `utils.ts#captureRenderedFrame` reads. A paused viewer keeps its last
  frame, so store/scene assertions alone pass on a model that never reached
  the canvas; `export.ts#expectModelOnCanvas` is the check the export specs
  make after every reopen (#1985).

  All six are deliberately free of any Playwright import so they can be
  unit-tested under Jest (`loadProbe.test.js`, `loadReport.test.js`,
  `networkGuard.test.js`, `loadRun.test.js`, `exportEstimate.test.js`,
  `canvasFrame.test.js`). That
  is load-bearing, not tidy: importing
  `@playwright/test` into a module a Jest suite loads brings Playwright's
  own `expect` along, and every `toEqual` in that suite then dies with
  `TypeError: this.customTesters is not iterable`.
- `utils.ts` — `homepageSetup`, returning-user/auth setup, snackbar/grace
  dismissal, `pauseViewerRendering` (freeze the WebGL loop after the model
  is ready — pass `{pauseRenderer: true}` to `visitHomepageWaitForModel` /
  `waitForModel` for dialog/panel specs) and `resumeViewerRendering` (undo
  it, for a test that wants a paused viewer over a dialog and the real
  renderer back before it paints, screenshots or moves the camera),
  `captureRenderedFrame` (a fresh frame of the current scene, from the app's
  own render path, read off the drawing buffer; works on a paused viewer),
  `openLinkCold` (open a hash link as a fresh page load, not a same-document
  hash change, so the link's own state is what the store starts from),
  and the rest of the page-bootstrap helpers.
- `homepage.ts`, `workspace.ts` — page-object-ish helpers for those areas.
- `live/` — the live smoke harness's helpers (`*.live.spec.ts` under
  `tools/playwright.live.config.js`, against a deployed Share with real
  Auth0 accounts): `liveSession.ts` is the Playwright side (skip decisions,
  password login, response watching, the OPFS container probe, the
  no-`CompressionStream` shim); `liveEnv`, `loginCompletion`, `freeAllowance`, `glbBytes`,
  `glbNode` and `spz` are Playwright-free and Jest-tested beside it. See
  [design/new/live-browser-smoke.md](../../../design/new/live-browser-smoke.md).

## Specs must not value-import mocks

A spec may not value-import from `src/__mocks__/` or from anything that imports
`msw`. The CI Playwright shards install only `@playwright/test`, not Share's
dependencies, so such an import crashes `playwright test --list` for every shard
(#2255). `import type` is erased and is fine; restate a constant in the spec if you
need its value. `specImportBoundary.test.js` enforces this.

## Put specs next to their subject, not here

A new E2E `*.spec.ts` belongs **next to the code it exercises**, so the
test travels with its subject and a reader finds it where they'd look:

| Subject | Put the spec in |
|---|---|
| A component | `src/Components/<Area>/` (e.g. `src/Components/Camera/permalinkCamera.spec.ts`) |
| A container / page-level flow | `src/Containers/` (e.g. `src/Containers/sceneHighlightPermalink.spec.ts`) |
| Engine / viewer internals with no component home | `src/viewer/` (e.g. `src/viewer/loadTiming.spec.ts`) |

Co-location is already the norm across `src/Components/**` — match it.
Only add files here when they are genuinely **shared** across specs.

## How this still works after co-locating

The Playwright configs set `testDir: ../src` with a `**/*.spec.ts`
glob, so a spec anywhere under `src/` is discovered — location is
purely organizational.

Import the helpers by their path back to this directory, e.g. from a spec
in `src/Components/<Area>/`:

```ts
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
```

from `src/Containers/` or `src/viewer/` it's one fewer `..`
(`../tests/e2e/...`).

## The render look is opt-in here

The Playwright build turns the §6e render look (PBR, IBL, N8AO) off unless
a spec opts in, because CI's software renderer can't afford it on every
load. A spec about the look calls `withLook(page)` (`look.ts`) before its
first `goto`. See design/new/viewer-replacement.md §6e.
