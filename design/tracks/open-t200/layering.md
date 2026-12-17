# Layering: engine, model, loader, session, viewer, UI (open-205)

**Status:** built. Every slice of §7 landed, and the track closed on
2026-12-07 ([README.md](README.md)); the rest of this paragraph is how
the design began. Design, 2026-11-23. The owner decided
the six layers on 2026-11-23 (decision 8 on #2011,
[in-app-model-switch.md](../../new/in-app-model-switch.md) §0); this doc turns that
decision into a layer map, the seams between the layers, a lint rule that
holds them, and a slice plan. On 2026-11-24 the owner answered this
doc's six questions (decisions 9 and 10, §9). The last of them named the
engine: one format-neutral `Engine` interface on the lease, implemented
by `WorkerEngine` and `ConwayEngine` (§4.1). Later that day the owner
named the session classes (decision 11, §4.1 "Session names") and put
`src/workspace/` in the session layer (§2.2), and this track agreed the
model key (§4.5a) and the edit log's place (§4.5) with the create-t300
and Conversational CAD sessions.
**Track:** `open-t200` (#2315): in-app model lifecycle. Its snapshot is
[README.md](README.md), and each slice of §7 is a sub-issue of #2315.
**Epic:** `open-205` (#2011). Stories #2021 (done) and #2265. This is the
design of #2031 (`EngineHost`) and of the cleanup that comes with it.
**Related:** #2019 (per-model sessions, #2247), #2023 (memory E2E), #2250
(CadView split), #2024 (multi-model).
**Reads with:** [engine-worker.md](../../new/engine-worker.md) §5.2–§5.5, which keeps
the engine layer's internals (the cap, what an engine costs, the estimate,
admission, eviction, rehydrate, Reported Conditions) and §5.2a (one viewer
for the page). This doc is the source for the layers, the seams and the
slice plan; engine-worker.md points here for them.
[workspace-sessions.md](../../new/workspace-sessions.md) is the source
for the user's document, the `WorkspaceSession` (§4.1 "Session names"),
and [model-edit.md](../../new/model-edit.md) for the edit layers whose
files §2.2 places.

Read on code at `origin/main` `7cbc995d`, which has #2247's per-model
sessions. §10 says what was read, what was run and what was not checked.


## 0. Decision 8, as given

Six layers. Each may import only from the layers below it.

1. **engine**: the worker protocol, the per-worker connection (named
   `WorkerEngine` on 2026-11-24, §4.1), sources, sidecars, and
   `EngineHost`, the one owner of every engine.
2. **model**: the in-memory model: `ShareModel`, element subsets, the
   batched-mesh builders, the instance tables.
3. **loader**: fetch, sniff, cache and convert into a model, given a load
   context instead of `(viewer, useStore)`.
4. **session**: `ModelSession`. It holds an engine *lease* from the host,
   and can have none. The workspace's model list and, later, the
   `WorkspaceSession` sit here too (§2.2).
5. **viewer**: one per page, `attach(root)` / `detach(root)`. It owns no
   engines.
6. **UI**: React and the store. The store is a projection of the active
   session, written by one binder.

Also decided: rename `EngineSession`; lint the boundaries from the first
slice, with an allowlist that only shrinks; bundle the cleanups into the
`EngineHost` slices, plus one standalone mechanical move; nothing below
the UI touches the DOM, with how far to go left open (§6).


## 1. Conclusion first

- **The move does most of it.** Counted on production imports (§3),
  the tree holds **79 upward imports in 37 files** under the six layers
  as the directories stand. Moving 89 files to where they belong,
  changing no logic, leaves **19 in 15 files**. The loader ↔ viewer cycle is two things in one directory: the
  model representation (39 files of `viewer/` that `loader/` imports) and
  three Conway load files that sit in `viewer/ifc/`.
- **The other 19 are real seams**, and each is removed by the slice that
  builds its seam: the reporter (6), the session's scene root and attach
  (3), the store projection (6), the split of the Conway loader (1, in
  slice 1a), the dead `?view=` stack (2), and one that is not this
  redesign's (§3).
- **Three ownership faults no import shows**, each fixed by slice 1b:
  - a viewer owns engines (`viewer/ifc/ShareIfc.js:142, 161, 247`);
  - `engine/spawnEngine.js:181` keeps a second, partial list of them;
  - a `.bld` assembly's child engines are closed by the viewer's dispose
    and by nothing else.
- **The lease replaces the session-shaped host API.** #2244's host took
  model sessions (`host.spawnFor(session)`, `host.leave(session)`), which
  made the engine layer import the session layer. `host.acquire(meta)`
  returns a lease; the host never sees a session (§4.2).
- **One engine interface.** A lease exposes `lease.engine`, an `Engine`:
  the reads, the pump and the events, the same for IFC and STEP, in a
  worker or on the page. `WorkerEngine` (today's `EngineSession`) and
  `ConwayEngine` (the kill-switch path's raw `IfcAPI`) implement it.
  Conway's `IfcAPI` is named only inside `src/engine`, and a lint rule
  holds that (§4.1).
- **One load path.** `load(source, ctx)` with five things in `ctx`: a
  signal, a reporter, an engine port, a scene root and a state writer
  (§4.3). IFC and STEP ask the port for a lease. Mesh formats never do.
  Nothing else differs.
- **`Loader.js` (3,172 lines) is not rewritten.** Its 33 lines that use
  `viewer` and its store writes go behind a context built from today's
  arguments, in a neutral change; each later slice changes where one
  field comes from (§4.3, "Getting there").
- **The lint rule works today.** `import/no-restricted-paths` with
  generated per-file exceptions, run on the repo's eslint 8.22 and
  eslint-plugin-import 2.26 over all of `src` (§5).
- **Headless:** the session layer can be shown to run under Node, by a
  Jest test in the node environment that loads `public/index.ifc` and
  `public/index.step` through a `ModelSession` with no DOM. It goes green
  with the slice that removes the store from the loader (§6).
- **Thirteen slices**, each neutral or flagged but two that say what
  they change (V and 1a, §7). The first is the mechanical move, which
  also lands the lint rule.


## 2. The layers

```
6  ui        Components, Containers, pages, hooks, store, tools, export, connections,
             quota, WidgetApi, Auth0, Infrastructure, theme, layouts, index, …
5  viewer    src/viewer/     one per page: canvas, renderer, camera, picking, look, clipping
4  session   src/session/    ModelSession, LoadJob, ModelSessionHost, per-model state, the edit log
             src/workspace/  the workspace's projects and models, and their persistence
3  loader    src/loader/     fetch, sniff, cache, parse into a model; the GLB artifact
2  model     src/model/      ShareModel, batched meshes, instance tables, subsets, refs
1  engine    src/engine/     Engine (WorkerEngine, ConwayEngine), protocol, sources, sidecars, EngineHost
0  base      src/utils/, src/privacy/, src/routes/, src/net/, src/OPFS/, src/search/,
             src/FeatureFlags.js, src/Filetype.js
```

A file may import its own layer, any layer below it, and npm packages.

| Layer | Owns | Exports upward | Must not |
|---|---|---|---|
| 0 base | pure helpers, flags, the reporting sinks (GA, Sentry redaction), route and URL parsing, HTTP, OPFS storage, the search index | functions and constants | import any layer above; touch the DOM at module scope (§6) |
| 1 engine | every engine: its worker, its client, its budget, its OPFS entry lock, the capture job that runs beside it. The only place Conway's `IfcAPI` is named | `getEngineHost()`, `EngineLease`, the `Engine` interface, the part-21 format list, failure classes | know what a session, a scene or a store is |
| 2 model | the `Object3D` tree a model is, and everything that mutates it (`batchedEdit.js`), picks in it, or disposes it | builders, `decorateShareModel`, refs (`e`/`o`/`n`), `disposeModelRoot`, the load events a root emits | import a renderer, a camera rig or a canvas. A camera it needs is handed in (`ResidencyController`'s `getCamera`) |
| 3 loader | one load: download, OPFS staging, format sniff, parse, cache hit, the idle GLB writer, the load report | `load(source, ctx)`, `LoadReporter`, the artifact codecs | see a viewer or a store |
| 4 session | one open model for the life of its tab entry: its load job, its leases, its root, its per-model state, its selection, its reporter, its edit log (§4.5). The workspace's projects and model refs and their local persistence (`src/workspace/`) | `ModelSession`, `ModelSessionHost`, the per-model state fields, the edit log's ops; `workspace/persistence.ts`, `workspace/modelPath.ts` | see a viewer or a store; touch the DOM (`workspace/persistence.ts` reads `localStorage` at call time, inside `try`, so it answers its empty defaults under Node) |
| 5 viewer | the page's canvas and WebGL context, camera, render loop, look, picking machinery, clip planes | `ShareViewer#attach(root)` / `#detach(root)`, view state | own an engine, a model's lifetime, or per-model state |
| 6 ui | React, the zustand store, routing, the binder, analytics wiring, the assistant's tools | — | — |

### 2.1 The base leaves

`utils/`, `FeatureFlags.js`, `Filetype.js`, `privacy/`, `routes/`, `net/`,
`OPFS/` and `search/` are one level, below the engine. Any layer imports
them. They import nothing above.

- **`FeatureFlags` is a leaf, not injected.** It is read from every layer
  (9 files in `viewer/`, 3 in `loader/`, 2 in `engine/`), it imports
  nothing, and `isFeatureEnabled` already answers from the static table
  when there is no `window` (`FeatureFlags.js:529`), so it is safe in a
  worker and under Node. Injecting a flags object would thread it through
  about 40 call sites to remove an import that breaks nothing. Two rules
  keep it honest: a flag is read where the decision is made, never at
  module scope (a module-scope read freezes the flag at import; the
  MVC-core review §3.4 names `scene.js` and `lookMaterial.js`), and a
  worker gets a snapshot (`spawnEngine.js#engineFlagSnapshot`), because it
  has no URL.
- **`privacy/` is the reporting sinks**: `gtagEvent`, the Sentry redaction
  helpers. A lower layer may call them. Reporting *policy* for a load
  (which condition, once per load) belongs to the reporter (§4.4).
- **`routes/`, `net/`** are parsing and HTTP, already leaves.
- **`OPFS/`** is storage. The engine layer does not import it (the worker
  reaches OPFS through the browser API, `engine/engineSources.js`); the
  loader does. The ordering contract between the two is §4.7.
- **`search/`** holds `SearchIndex`, which becomes per session (§4.5), so
  it has to sit below the session.
- **Eight app-level files sit in leaf directories today** and import
  upward: `utils/dragAndDrop.js`, `utils/loader.js`, `utils/navigate.js`,
  `utils/shortcutKeys.js`, `utils/modelDisplayName.js`,
  `privacy/modelActionTracking.js`, `privacy/subscriptionTracking.js` and
  `OPFS/uploadLedger.js` (16 upward imports between them). They move to
  the UI layer in the second mechanical PR (§7, M2). No lower layer
  imports any of them. **Moved in M2 (#2317)**, the seven to `src/app/` and
  `uploadLedger.js` to `src/connections/`, with two more of the same kind
  that landed after this count: `privacy/consentChoice.js` (the About
  dialog's consent writes, over the store and `index/ga.js`) and
  `privacy/localOnlyMode.js` (which models "Test only mode" allows, over the
  sample roster), both imported only by the UI (#2051).

### 2.2 Where every file goes

Production files only. Tests move with their subject.

**Status: M1 landed these moves (#2316).** Every file in the `model`,
`engine`, `loader` and `base` rows below, `Containers/modelSession.js` and
`src/viewer/edit/` are at their new paths, flat in each directory
(`src/model/bvhBuild.js`, `src/engine/ShareIfcManager.js`,
`src/loader/ShareIfcLoader.js`, `src/utils/glbLog.js`,
`src/session/modelSession.js`, `src/session/edit/`), with the two splits and
`utils/sizeClass.js`. A test or fixture named after its subject moved with
it, the E2E `streamingBatchPick.spec.ts` included (to `src/model/`); the two
tests named after no one file went where their subject went
(`batchedEditGuard.test.js` to the model, `bldrsCaptureWindowed.test.js` to
the engine). `src/session/index.js` is new: the session layer's surface,
which §6's static guard bundles. The tables below keep the paths as they
were, since they are the record of what moved.

**Status: M2 landed the rest (#2317).** `viewer/tools/` is `src/tools/`
(all 29 files, `assistTools.spec.ts` included); the leaves of §2.1 are in
`src/app/` and `src/connections/uploadLedger.js`; `engineDevHook.js` is
`src/app/engineDevHook.js` and `useLegacyViewRulesNotice.js` is
`src/hooks/useLegacyViewRulesNotice.js`, beside the other React hooks.
`src/tools/` is not the repo-root `tools/` (build, lint and Jest tooling):
from a file under `src/`, `../tools/` is the assistant's tools and
`../../tools/` the root's.

**`src/engine/` (15 files today)**

| To | Files |
|---|---|
| stays (13) | `Engine.worker.js`, `EngineSession.js` (renamed `WorkerEngine.js`, §4.1), `engineHandler.js`, `engineModelLoad.js`, `engineRoute.js`, `engineSidecars.js`, `engineSources.js`, `engineStream.js`, `engineThreading.js`, `protocol.js`, `sourcePolicy.js`, `spawnEngine.js`, `transports.js` |
| ui (2) | `engineDevHook.js` (installs `window.__bldrsEngine`), `useLegacyViewRulesNotice.js` (a React hook) |
| in, from `loader/` (11) and `viewer/` (5) | listed in the two tables below |
| in, from the UI (1) | `Components/Properties/propertyTable.js`: the worker's `propertyTables` op runs it (`engineHandler.js:28`); the Properties panel imports it downward |
| new | `Engine.js` (the interface), `ConwayEngine.js`, `EngineHost.js`, `engineBudget.js` (§4.1) |

**`src/loader/` (69 files today)**

| To | Files |
|---|---|
| engine (11) | `conwayOpen.js`, `openAttempt.js`, `glbEngineCapture.js`, `bldrsElementPropertiesCapture.js`, `bldrsFaceIds.js`, `bldrsSpatialTree.js` (the capture job the worker runs, `engineHandler.js`'s imports; the reader halves ride along and the loader imports them downward), `part21Formats.js`, `opfsSourceByteStore.js`, `stepFormat.js`, `unsupportedSchema.js`, `engineOpenFailure.js` |
| model (1) | `bldrsInstanceTables.js` (the codec of the model's own tables; `instancedGlbToBatchedModel.js` reads it) |
| base (1) | `glbLog.js` → `utils/glbLog.js` (a log sink over `FeatureFlags` and `utils/logSink.js`; the worker, the model and the loader all use it) |
| stays (56) | `Loader.js`, `BLDLoader.js`, `loadProgress.js`, `loadAnalytics.js`, `loadCaptureContext.js`, `reportLoadDiagnostics.js`, `reportRendererLimits.js`, `urls.js`, `notFoundError.js`, `inMemoryUploads.js`, `matcher.js`, `formatGuidance.js`, `unrecognizedFormat.js`, `opfsSourceHealth.js`, `modelArchive.js`, `zipArchive.js`, `gzipEnvelope.js`, `contentKey.js`, `sourceCacheKey.js`, the GLB artifact (`glbArtifactHealth.js`, `glbArtifactPublish.js`, `glbArtifactSize.js`, `glbBatchedBuild.js`, `glbBatchedExport.js`, `glbBatchedSnapshot.js`, `glbCacheKey.js`, `glbCollapse.js`, `glbCompress.js`, `glbContainer.js`, `glbExport.js`, `glbSlim.js`, `glbStrip.js`, `injectGlbExtensions.js`, `bldrsElementProperties.js`, `ExtBldrsPropertiesPayload.js`, `GlbWriter.worker.js`, `GlbWriterService.js`), and the format front-ends (`glb.js`, `obj.js`, `stl.js`, `pdb.js`, `xyz.js`, `splats.js`, `nrrd.js`, `dicom.js`, `adf.js`, `adf/*` (3), `mts/*` (7)) |
| in, from `viewer/` (3) | `ifc/ShareIfcLoader.js`, `ifc/conwayDirectIfcLoader.js`, `ProgressiveLoadSession.js` |
| in, from `export/` (1) | `glbGzip.js` (three loader files import it; the MVC-core review §3.5 item 4) |

**`src/viewer/` (122 files today)**

| To | Files |
|---|---|
| model (39) | `ShareModel.js`, `visibilityRefs.js`, `lookMaterial.js`, `lookMode.js`, `looks.js`, `previewSelection.js`, `streamingBatchPick.js`, `residency/ResidencyController.js`, `three/elementSubsets.js`, `three/subsetMaterialGroups.js`, `three/robustBounds.js`, `three/sceneGraphVisibility.js`, and from `ifc/`: `IfcInstanceMap.js`, `IfcItemsMap.js`, `appliedCoordination.js`, the twelve `batched*.js`, `buildBatchedConwayModel.js`, `buildConwayIfcModel.js`, `bvhBuild.js`, `deferredBatchedBvh.js`, the three `flatMeshTo*.js`, `ifcItemsMapParity.js`, `incrementalBatchedBuilder.js`, `instancedGlbToBatchedModel.js`, `parsePreviewMesh.js`, `productPalette.js` |
| engine (5) | `ifc/ShareIfcManager.js` (the accessor facade over Conway's `IfcAPI`), `ifc/conwayDirectLog.js`, `ifc/conwayVector.js`, `ifc/pumpTestSeams.js`, `legacyViewRules.js` |
| loader (3) | as above |
| ui (16) | all of `tools/` → `src/tools/` (below) |
| stays (59) | `ShareViewer.js`, `ifc/ShareIfc.js` (the registry of attached models; it loses its engine, §4.1), `debugPanels.js`, `hoverPick.js`, `motionAO.js`, `webglUnavailable.js`, `display/*` (7), `residency/MotionResidency.js`, `autoResidency.js`, `gpuFrameTimer.js`, and the rest of `three/` (43, the vendored `context/` among them) |

Two splits, both cut and paste:

- **`viewer/three/renderDemand.js`.** The asks (`requestPaint`,
  `requestOverlayPaint`, `requestBackgroundPaint`, `runPaint`, the
  `liveDemands` registry at `:167`, `USER_CAMERA_EVENT`) go to
  `utils/paintRequest.js`. The `RenderDemand` class stays and re-exports
  them, so no viewer caller changes. The model has to ask for a paint
  when it changes what is drawn (`ResidencyController`,
  `sceneGraphVisibility.js`); it must not import the scheduler that
  answers.
- **`viewer/ifc/ShareIfc.js:68–87`.** The six prototype assignments that
  install three-mesh-bvh (`computeBoundsTree`, `raycast`, …) go to
  `model/bvhPatch.js#installBvhPatches`, which returns a function that
  restores the originals. `ShareIfc.js` calls it at module load exactly
  as now. The model's builders call `geometry.computeBoundsTree()`, which
  today works only because a viewer module was imported first.
  **Nothing in the model or the session installs it on import.** It is
  installed by whoever composes the app: `ShareIfc.js` on the page, and
  the headless test for itself (§6). Jest mocks `ShareIfc` so that tests
  run on unpatched three on purpose (`ShareIfc.js:61–63`), and
  `deferredBatchedBvh.js:164` skips its work when the patch is absent. A
  session module that patched three's prototypes when imported would
  change what every later test in that Jest file exercises.

**`src/workspace/` (2 files today) and `src/viewer/edit/` (5, from #2346)**

| From | To | Files |
|---|---|---|
| `src/workspace/` | session, where it is (2) | `modelPath.ts`, `persistence.ts`. Not moved: a directory of its own in layer 4, beside `src/session/` (§5). Decided by the owner on 2026-11-24 |
| `src/viewer/edit/` | `src/session/edit/` (5) | `globalId.js`, `editRefs.js`, `editOps.js`, `editLog.js`, `editApply.js`, with their tests and the two fixtures (`edit.fixture.js`, `editBackend.fixture.js`). From #2346, merged 2026-11-24 (`87625ffb`); not in §3's counts, which are on `7cbc995d` |

**The edit layers** (agreed with the create-t300 session, 2026-11-24;
[model-edit.md](../../new/model-edit.md) §3):

- *model:* `batchedEdit.js` and `batchedInstanceTables.js`, with the
  other `batched*.js` (the viewer table above), and the L2 `EditBackend`
  adapter over `batchedEdit.js` (#1917) when it is written. They mutate a
  loaded batch, which is the model's.
- *session:* the op log and its applier, `session/edit/`: the log, its
  cursor, the refs it records, and the pure apply over an `EditBackend`.
  The session drives the backend; the model never sees the log.
- *UI:* `store/EditSlice.js` (#2346) becomes a projection of the bound
  session's log at 3a (§4.5).

**Their imports.** Read with `git grep` on `d8542e42`:
`workspace/persistence.ts` imports `./modelPath` and nothing else, and
`modelPath.ts` imports nothing. The importers are
`Containers/ProjectsDrawer.jsx`, `Containers/TopBar.jsx` and
`store/WorkspaceSlice.js`, all UI. Zoned in the session layer,
`src/workspace/` makes no upward import, so §3's counts and the
allowlist do not change. In `session/edit/`, read on main at
`87625ffb`, `editRefs.js` imports `viewer/visibilityRefs.js`, which M1
moves to the model, so downward; the other files import only each other.

**`viewer/tools/` is a UI surface.** Its 16 files are the assistant's
tool providers. Eight of them import the UI (the store, the
selection-hash writer, `Components/Camera`, `Components/Residency`,
`Components/Share`, Assist, `export/`): they drive the app, not the
renderer. They move whole to `src/tools/`, which
the `apps-t300` track ([design/tracks/apps-t300.md](../apps-t300.md))
already treats as one registry. The four pure measurement files
(`elementBounds.js`, `elementPieces.js`, `meshMeasure.js`,
`ifcQuantities.js`) can go down to the model later, when a headless tool
surface wants them; that is `apps-t300`'s call, not this redesign's.

### 2.3 The DOM

Layers 0–4 do not touch the DOM. The viewer is the one layer below the UI
that owns DOM objects: its canvas, its WebGL context, its window
listeners. Decision 8's "nothing below the UI layer touches the DOM" is
read here as "nothing below the viewer, and the viewer only its canvas":
a WebGL viewer cannot be DOM-free, and the sentence that follows it in the
decision ("the session layer should be DOM-free apart from its scene
root") says where the line is. The scene root is a three `Group`, which
is plain data until a renderer draws it.

What breaks that today, below the viewer:

| Where | What | Goes |
|---|---|---|
| `utils/location.js:9` | assigns `window.onhashchange` at import; `Loader.js` and `ShareIfcLoader.js` import the module | the loader stops importing it: the GitHub path parse and the camera-hash test come through the load context's `source` and the viewer (§4.3, §4.6) |
| `Loader.js:155` | `window.requestIdleCallback` for the idle GLB writer | already guarded (`typeof window`); falls back to `setTimeout` |
| `Loader.js:1884` | `window.location` for an upload's blob path | the load context's `source` |
| `loader/glbCompress.js:416–484` | Draco loaded by a `<script>` tag | stays; guarded, and only the export path reaches it |
| `Loader.js:427` → `utils/event.js:3` | an upload's load arms the page-reload guard (`window.addEventListener('beforeunload', …)`). It is also page-wide: a background session's load would arm it for the model on screen | the UI arms and disarms it for the bound session (the binder), from `LoadResult`; the loader stops calling it |
| `privacy/analytics.js:56` | `gtagEvent` reads `window.location` unguarded | one `typeof window` guard |
| `Containers/modelSession.js:306` | `window[name] = handler` for `ondblclick` / `onkeydown`; `useStore` (`:121–206`) | the binder binds and unbinds window handlers at attach and detach (§4.6); state is §4.5 |
| `engine/engineDevHook.js` | `window.__bldrsEngine` | moves to the UI |


## 3. The import graph today

**Method.** Every `import`, `export … from`, dynamic `import()`,
`require` and `new URL('…', import.meta.url)` in `src/**/*.{js,jsx,ts,tsx,mjs}`,
read with TypeScript's `preProcessFile` and resolved to a file. Tests,
specs, fixtures, mocks and `src/tests/` are left out on both ends: 634
production files, 1,878 production edges. An edge is one file importing
one file. Counted on `main` `7cbc995d`. Two kinds of specifier are not
edges here: imports of `package.json`, and one that names no source file
(`viewer/tools/assistRuntime.js`'s `./assist/runtime.js`, a URL relative
to the built bundle). Counting that one, as the review's own resolver
did, makes the first number 80.

**As the directories stand** (`src/viewer` counted as the viewer layer,
so the model inside it is not yet a layer, and `modelSession.js` counted
where it is, in the UI): **79 upward imports in 37 files.**

| From → to | Count | What |
|---|---|---|
| loader → viewer | 17 | `Loader.js` (6), `glbExport.js` (4), `glbBatchedSnapshot.js` (4), `glbBatchedExport.js`, `splats.js`, `stl.js`: the model representation, and `ShareIfcLoader#isEngineWorkerLoad` |
| viewer → ui | 24 | `tools/*` (20), `ShareViewer.js` → `Infrastructure/` (2), `IfcIsolator.js` → the store, `ShareIfcLoader.js` → `Components/Camera/hashState.js` |
| engine → loader | 5 | `engineHandler.js` → `glbEngineCapture.js`, `conwayOpen.js`; `engineModelLoad.js` → `loadProgress.js`, `unsupportedSchema.js`, `part21Formats.js` |
| engine → viewer | 5 | `pumpTestSeams.js` (2), `conwayDirectLog.js`, `conwayVector.js`, `legacyViewRules.js` |
| engine → ui | 1 | `engineHandler.js` → `Components/Properties/propertyTable.js` |
| loader → ui | 8 | the store (4: `Loader.js`, `loadProgress.js`, `glbArtifactPublish.js`, `bldrsElementProperties.js`), `export/glbGzip.js` (3), `connections/persistence.ts` |
| base → loader | 10 | `utils/dragAndDrop.js` (4), `utils/loader.js` (4), `OPFS/reportOpfsSourceCondition.js` (2) |
| base → ui | 9 | the eight app-level files of §2.1, and `privacy/analytics.js` → `quota/quota.js` |

The other half of the cycle, `viewer → loader` (12 edges), is downward in
this order and so is not in the table: five are `loadProgress.js`, three
are the Conway loader reaching its own siblings.

The survey this started from said `closeAllEngineSessions()` is called at
sign-out. It is called by Clear cache only
(`ProfileControl.jsx:416`, `clearLocalCacheReleasingEngines`).

**Measured after M1, on `afe16dd0`: 59 in 34 files**, the allowlist
`tools/lint/layerAllowlist.json` holds, and `bun run lint` with it emptied
reports the same 59. Four more than the 55 below, each from a file added
after `7cbc995d`: `privacy/consentChoice.js` → `index/ga.js` and
`store/useStore.js`, `privacy/localOnlyMode.js` →
`Components/Open/sampleModelRoster.js` (all #2051), and
`loader/uploadedFileName.js` → `connections/persistence.ts` (#2313). None
of them is in M2's list as written. M2 took the two privacy files, which
are app-level leaves like the eight (§2.1). `uploadedFileName.js` stays: it
is the loader's, and makes the import `Loader.js` does, so it is entry 20
below, and 3a's with entry 14.

**Measured after M2, on its branch (#2358): 20 in 16 files**: the 19 below and
entry 20. The slice table's counts (§7) run one above its column from M2
until 3a removes entry 20.

**Measured after R** (#2322), on its branch: `tools/lint/layerAllowlist.json`
holds 12 pairs, from 18 on `main` after V: entries 1–6 below are gone.

**Measured after 2a** (#2423), on its branch: 9 pairs, from 11 on `main`
after 1b and N (entry 7 went with 1a): entries 8 and 9 are gone.

**Measured after 2b** (#2324), on its branch: 8 pairs, from 9 on `main`
after 2a: entry 10 is gone.

**Measured after 3a** (#2442), on its branch: 1 pair, from 8 on `main`
after 2b: entries 11–16 and 20 are gone, and entry 19 is the allowlist.
`src/layerBoundary.test.js` also reads the source for any import of
`src/store/` from the engine, model, loader or session layer, and finds
none.

**After the mechanical move** (§7): **55 in 31 files** after M1, **19 in
15 files** after M2. The 19 are the allowlist the plan works off.
`src/workspace/` and #2346's `session/edit/` add nothing to either
count (§2.2). The
last column is the slice that deletes the entry. Entries 15 and 16 are
not among today's 79: moving `modelSession.js` into its layer is what
makes its store imports upward.

| # | From → to | Import | Removed by |
|---|---|---|---|
| 1 | engine → loader | `engineModelLoad.js` → `loadProgress.js` | R (removed, #2322) |
| 2 | model → loader | `bvhBuild.js` → `loadProgress.js` | R (removed, #2322) |
| 3 | model → loader | `deferredBatchedBvh.js` → `loadProgress.js` | R (removed, #2322) |
| 4 | base → loader | `OPFS/reportOpfsSourceCondition.js` → `loadProgress.js` | R (removed, #2322) |
| 5 | base → loader | `OPFS/reportOpfsSourceCondition.js` → `loadCaptureContext.js` | R (removed, #2322) |
| 6 | loader → ui | `loadProgress.js` → `store/useStore.js` | R (removed, #2322) |
| 7 | model → loader | `buildBatchedConwayModel.js` → `conwayDirectIfcLoader.js` | 1a |
| 8 | loader → viewer | `ProgressiveLoadSession.js` → `three/cameraLimits.js` | 2a (removed, #2423) |
| 9 | loader → ui | `ShareIfcLoader.js` → `Components/Camera/hashState.js` | 2a (removed, #2423) |
| 10 | viewer → ui | `three/IfcIsolator.js` → `store/useStore.js` | 2b (removed, #2324) |
| 11 | loader → ui | `Loader.js` → `store/useStore.js` | 3a (removed, #2442) |
| 12 | loader → ui | `glbArtifactPublish.js` → `store/useStore.js` | 3a (removed, #2442) |
| 13 | loader → ui | `bldrsElementProperties.js` → `store/useStore.js` | 3a (removed, #2442) |
| 14 | loader → ui | `Loader.js` → `connections/persistence.ts` | 3a (removed, #2442) |
| 15 | session → ui | `modelSession.js` → `store/useStore.js` | 3a (removed, #2442) |
| 16 | session → ui | `modelSession.js` → `store/IFCSlice.js` | 3a (removed, #2442) |
| 17 | viewer → ui | `ShareViewer.js` → `Infrastructure/IfcElementsStyleManager.js` | V (removed, #2318) |
| 18 | viewer → ui | `ShareViewer.js` → `Infrastructure/IfcCustomViewSettings.js` | V (removed, #2318) |
| 19 | base → ui | `privacy/analytics.js` → `quota/quota.js` | not this redesign: `getTier` for the GA `tier` param. Follow-up: pass the tier in |
| 20 | loader → ui | `uploadedFileName.js` → `connections/persistence.ts` (added after the count, #2313) | 3a (removed, #2442) |

Without M1's two splits (§2.2) and one moved helper (`sizeClass`, a pure
function `unsupportedSchema.js` takes from `reportLoadDiagnostics.js`)
the count after M2 is 24 in 19.

**What the count does not show.** Three violations are ownership, not
imports, and a static test pins each once it is fixed (§7, slice 1b):

- **The viewer owns engines.** `ShareIfc` constructs the page's `IfcAPI`
  (`ShareIfc.js:142`), tracks engine loads parsing into it (`:161`,
  `trackEngineLoad`), and its `dispose` (`:247`) closes every registered
  model's engine, aborts the tracked loads and calls `CloseModel`.
- **Two partial owners.** `spawnEngine.js:181` keeps `liveSessions`, a
  set used only by Clear cache. A `ModelSession` holds `session.engine`,
  bound only once a load has put its model in the store
  (`modelSession.js#bindEngine`), and only the top model's. Neither knows
  every engine.
- **Module-level per-load state**, which keeps loads one at a time:
  `loadProgress.js:80, 83` (`activeReporter`, `loadSerial`),
  `glbArtifactPublish.js:38` (`generation`), `Loader.js`'s
  `cacheWriteOwner` (`:126`), the streaming selection on the viewer's
  `scene.userData` (`streamingBatchPick.js:65, 154`), and
  `modelSession.js`'s `loadingUiOwner` and `pageHost` (`:55, 63`).
  Slice 3a removed the generation, `cacheWriteOwner`, `loadingUiOwner`
  and `pageHost` (§7 "3a", "As built"); what is left is the streaming
  selection and CadView's one-at-a-time load queue, 3b's.


## 4. The seams

### 4.1 `Engine`, its implementations, and `EngineHost`

Decided by the owner on 2026-11-24 (decision 10). A first version of
this section proposed `EngineConnection` for the renamed `EngineSession`
and gave the lease two fields, `connection` and `api`. Both are replaced.

**The interface.** `Engine` (`engine/Engine.js`, a typedef and the event
names) is one open model's engine, whatever the format and wherever it
runs:

```js
/** @typedef {object} Engine */
engine.open(source, {format, stream, sourceOverride}) → Promise<{windowed, modelInfo, entryPath}>
engine.pump(mode)                   // 'run' | 'throttle' | 'pause'
engine.abort()
engine.tree({mode, includeSolids}) → Promise<Node>
engine.properties(id, {recursive}) → Promise<object>
engine.propertiesMany(ids, opts) / propertySets(id, opts) / propertyTables(tables)
engine.itemsOfType(type, {verbose}) → Promise<Array<number>>
engine.typeName(code)               // synchronous: a static table
engine.capture({geometryExpressIds}) / spill(file) / stats()
engine.close() → Promise            // idempotent; resolves when the engine has let go of OPFS

// What a load needs and a reader does not:
engine.on(event, cb)                // progress, modelInfo, log, preview, indexed, batch, done, failed
engine.geometry                     // GeometrySource: the synchronous reads the batch builder makes
engine.capabilities                 // {openStream, openFromIndex, asyncPump, propertyTables, recapture}
```

- **It is today's `EngineSession` surface**
  (`engine/EngineSession.js:106–554`), which the session, the tools and
  the loader already use for a worker load. Nothing is added for its own
  sake. It is the owner's list (`open`, `tree`, `properties`,
  `propertiesMany`, `propertyTables`, `propertySets`, `itemsOfType`,
  `typeName`, `pump`, `capture`, `spill`, `stats`, `abort`, `close`) plus
  the three members a load cannot do without:
  - `on`: geometry, previews, progress and the `done` summary arrive as
    events (engine-worker.md §4);
  - `geometry`: the batch builder reads each new geometry synchronously
    (`GetGeometry`, `GetVertexArray`, `GetIndexArray`,
    `incrementalBatchedBuilder.js`). On a `WorkerEngine` those reads are
    served from the transferred payloads (`engineModelLoad.js#makeLoadReads`,
    today); on a `ConwayEngine`, from the wasm heap. The builder does not
    know which;
  - `capabilities`: how a caller varies what it does. A caller asks what
    an engine can do, never what kind it is.
- **One model per engine**, so no call takes a `modelID`. That retires
  the literal `0` at every read site (in-app-model-switch.md §7) as those
  sites move onto `Engine`.
- **A caller never branches on kind.** `lease.kind` is the host's
  bookkeeping, for the budget and the tiers.
- **The engine is read-only** (agreed with the create-t300 session,
  2026-11-24). No `Engine` call writes during a session: every read
  answers for the file as written (workspace-sessions.md §3). An edit
  mutates only the model, through `model/batchedEdit.js`
  ([model-edit.md](../../new/model-edit.md) §6.2), and the session keeps
  the log of it (§4.5). Exporting an edited model, through Conway's
  splice writer ([create-engine.md](../../new/create-engine.md) Part B),
  is a separate writer module beside the engine in `src/engine/`, not an
  `Engine` method. That keeps the read interface to what every
  implementation, `MeshEngine` included, can answer (§8, "`Engine` could
  grow").
- **A GlobalId lookup is a read, and not `SearchIndex`'s.** Since #2346
  (merged 2026-11-24, `87625ffb`), `g<GlobalId>` is the only IFC ref an
  op may carry, for a source element and for one the log created, and
  `e<expressID>` is refused in an op because a re-export renumbers it
  (model-edit.md §5; `viewer/edit/editRefs.js`, the module doc). A
  *source* `g` ref resolves GlobalId → expressID → instances on each
  load, so the model and engine read surface gains that lookup; its name
  is chosen when it is built. A *created* element's GlobalId is minted
  into its op (`viewer/edit/globalId.js#mintGlobalId`) and resolved from
  the log's own applied ops, not from the source, so the lookup and
  #2347 are for source refs only. `SearchIndex` is not exact: it
  lower-cases keys, puts description tokens into `eltsByGlobalId`, and
  returns the first element of a set (#2347). On a cache hit there is no
  engine, and today the artifact's spatial tree drops `GlobalId`
  (`loader/bldrsSpatialTree.js#serializeNode`), so the lookup finds
  nothing there. **Depends on #2347**, decided by the owner on
  2026-11-24: write `GlobalId` into the cached artifact's spatial tree
  and bump the artifact schema, so the lookup answers on a cache hit
  too. The create-t300 session implements #2347.

**The implementations.**

| Class | What | `kind` | Freed by |
|---|---|---|---|
| `WorkerEngine` | today's `EngineSession`, renamed: the client of the engine handler over a transport. By default the transport is a module worker (`Engine.worker.js`) | `worker` | `terminate()`, politely first when it holds a sync access handle (`close()`, ≤ `ENGINE_CLOSE_TIMEOUT_MS`, 1 s) |
| `WorkerEngine`, in-process transport | the same class, handler and protocol on the main thread: no module workers, or a worker failed to start on this page (`spawnEngine.js:121–165`) | `inProcess` | `handler.dispose()`, then garbage collection |
| `ConwayEngine` | Conway's `IfcAPI` on the page, IFC and STEP, adapted to `Engine`. It is today's raw main-thread path: `engineRoute.js#mainThreadEngineReason` (the rollback, the kill switch) | `mainThread` | `CloseModel` and dropping every reference, then garbage collection |
| `MeshEngine` | **future, not built.** The three.js-loaded formats (GLB, OBJ, STL, PLY, PDB, XYZ, …) answering the same reads from the parsed scene: a tree from node names, no properties | — | its scene |

**The rename.** `EngineSession` → **`WorkerEngine`**
(`engine/WorkerEngine.js`). The owner's reason: "bc it's on a Worker
thread". It supersedes the `ModelEngine` that
[workspace-sessions.md](../../new/workspace-sessions.md) §2 proposed.

- It touches 14 production files, 21 test files and 7 docs, 178 mentions.
  `spawnEngineSession` → `spawnWorkerEngine`; `SESSION_CLOSED` →
  `ENGINE_CLOSED`; the model handle's `ifcAPI.engineSession` becomes
  `model.engine`. The protocol's `epoch` and every message are unchanged,
  so a cached `Engine.worker.js` from before the rename still works.

**Session names** (owner, 2026-11-24, decision 11 of
in-app-model-switch.md §0). No class is a bare `Session`. Every session
class is qualified:

- **`ModelSession`**: one open model's load, lease, scene root and
  per-model state (§4.5). This doc's subject.
- **`WorkspaceSession`**: the user's document: its conversation, the
  model versions it pins, their placements, one op log per model, and
  its view ([workspace-sessions.md](../../new/workspace-sessions.md) §4).
  The owner's reason: "to highlight that it comes from a workspace with
  multiple projects". Not built. When it is, it sits in layer 4 with
  `src/workspace/` (§2.2).

In prose and in UI copy, a bare "session" means the user's document, the
`WorkspaceSession`, as workspace-sessions.md uses it. This doc was
written before that rule and says "session" for `ModelSession`
throughout, because the `WorkspaceSession` is outside its scope; read it
that way. New code comments, docs and UI copy follow the rule. The
"session layer" is layer 4, which holds both.

**The in-process fallback stays a `WorkerEngine`.** It is a worker engine
without the thread, and `kind: 'inProcess'` is what records where it
runs. The other choice was to make it a `ConwayEngine`. Three reasons
against that:

- **It is the worker's code.** The in-process transport runs
  `createEngineHandler`, the same handler the worker runs, behind the
  same protocol, and clones and transfers each message as a real worker
  boundary would (`transports.js:79–137`). That is why Jest drives it,
  and why a payload that could not cross to a worker fails there too.
- **It is the fallback for a worker that did not start**: a stale cached
  script, a protocol mismatch, an init timeout. The page then needs the
  same engine by other means, not another pipeline. A `ConwayEngine`
  would move those users onto the kill-switch path's code: geometry read
  from the heap in place of the batch columns, its own capture, no
  sidecar.
- **`ConwayEngine` stays one thing**: the raw `IfcAPI`, there so that a
  bug in the handler, the protocol or the stream encoding has a path
  that shares none of them.

The cost is a name that reads oddly for one case. The class is named for
the code it runs; `kind` says where.

**`ConwayEngine`, and what it costs.** Today the kill-switch path is not
behind any interface. `ShareIfcLoader#parse` forks on `engineLoad !==
null` in 16 places, and its main-thread arm calls
`parseIfcWithConway(buffer, ifcAPI, …)` (`conwayDirectIfcLoader.js:131–590`)
with callbacks, then reads the `IfcAPI` directly, some of it
synchronously: `GetAppliedCoordinationMatrix`, the statistics getters,
`GetLinearScalingFactor`, and `recapture()`, which re-streams every mesh
for the end-of-load fallbacks. Putting that behind an asynchronous
`Engine` is a real change on the path whose job is to be the safe one:

- `parseIfcWithConway`'s open and pump become `ConwayEngine#open` and
  `#pump`; what it handed to callbacks arrives as the same events a
  `WorkerEngine` sends. A `ConwayEngine` calls its listeners in the same
  tick, by reference, with no column encoding and no copy, so the parse
  does the work it does today in the order it does it. The contract for
  consumers is that an event may arrive in the same tick or a later one;
- the synchronous reads move into the `done` summary, as the worker's
  already are (engine-worker.md §4);
- `recapture` is a capability only a `ConwayEngine` has. The end-of-load
  fallbacks, the items-map parity probe and the instancing stats ask
  `engine.capabilities.recapture`, where today they ask `engineLoad ===
  null`;
- `ShareIfcLoader#parse` then has one path, which is the point: the
  forks are where the two engines drift apart.

It lands in slice 1a with its own contract test (§7).

**Conway's name is confined.** `IfcAPI` stays Conway's export:
`@bldrs-ai/conway/web-ifc` mirrors web-ifc, and Conway is not asked to
rename it. Share names it only inside the engine's adapters:
`ConwayEngine` and the worker's handler.

- **A lint rule holds the import.** `no-restricted-imports`, for every
  production file under `src` outside `src/engine`, on
  `@bldrs-ai/conway/web-ifc` and on the deep paths of the same surface
  (`@bldrs-ai/conway/src/compat/web-ifc/*`). Run on virtual files through
  the repo's eslint (§10): a viewer file importing `IfcAPI` is an error,
  a UI file importing a type code is an error, an engine file and a test
  are not, and neither is the loader's import of Conway's logger, which
  is not this surface.
- **The rule does not see a dynamic `import()`.** The two that exist are
  in `src/engine` (`Engine.worker.js:25`, `spawnEngine.js:124`). A static
  test greps for `import('@bldrs-ai/conway` outside it.
- **The constants need neither an allowlist nor a re-export**, because
  every importer outside `src/engine` today is leaving:

  | Importer today | What it imports | Where it goes |
  |---|---|---|
  | `viewer/ifc/ShareIfc.js:45` | `IfcAPI` | slice 1a: `ShareIfc` holds a `ConwayEngine` |
  | `Infrastructure/IfcElementsStyleManager.js:2`, `ViewRulesCompiler.js:3` | IFC type codes | deleted by slice V |
  | `loader/bldrsElementPropertiesCapture.js:77` | `IFCRELDEFINESBYPROPERTIES` | the file moves into `src/engine` in M1 (it is the capture job) |
  | `Components/Properties/propertyTable.js:36`, `viewer/ifc/pumpTestSeams.js:1`, `loader/stepFormat.js:6` | the compat surface by deep path | each moves into `src/engine` in M1 |

  So the rule lands in slice 1a with no exception. Later, UI code that
  needs an IFC type code gets it from a re-export in `src/engine`
  (`engine/ifcTypes.js`), never from an allowlist entry: a second place
  that names Conway's package is what the rule is there to prevent.
- **The identifier is a separate sweep.** The import rule does not
  rename `ifcAPI`, the parameter and property name that 250 production
  lines in 21 files carry (19 of the files outside `src/engine`): the
  model's builders take it as their geometry source, and
  `model.ifcManager.ifcAPI` is the read handle. Slice 1a adds
  `model.engine` and keeps the old handle as an alias; slice N renames
  the rest and adds a static guard (§7).

**The main-thread lease.** The decision's "a session can have no engine …
or the main-thread path, which has an `IfcAPI` and no worker" is read as:
on that path the session holds no *worker*. The engine still needs one
owner, and it cannot be the viewer (layer 5 owns no engines) or the
session alongside the host (two owners again). So a `ConwayEngine` is
leased like any other, with `kind: 'mainThread'`, never kept in the
background (engine-worker.md §8.1 item 7). The owner agreed on
2026-11-24.

A `mainThread` lease is outside the count and the byte budget: the host
can neither measure it nor free it. It exists so that there is one owner
and one release path. `host.acquireMainThread(owner)` is synchronous for
that reason, with no admission to wait for.

- **Until slice 2d** the viewer is built per open, and every viewer has
  one idle `IfcAPI`, on the worker route too. That object is load-bearing
  today: `Loader.js:213` probes it for `OpenModelStream`, and a mesh
  model's `ifcManager` shim is the viewer's (`:2261`). So until then
  there is one idle `ConwayEngine` per viewer build, which
  `Containers/viewer.js` acquires in `initViewer` and releases in
  `disposeViewer`: the same lifetime as today's `IfcAPI`. The probe
  reads `engine.capabilities.openStream`.
- **From slice 2d** the viewer lives for the page, and the load acquires
  the lease, only on the main-thread route. A worker-route page then has
  no `IfcAPI` object at all, which is engine-worker.md §5.1's aim. A mesh
  model gets a manager of its own, with no engine. Its own, because the
  shim today writes the model's `getSpatialStructure` onto the viewer's
  one shared manager (`Loader.js:2261–2264`); under one viewer a second
  mesh model's load would overwrite the first one's. `MeshEngine` is the
  better form of that shim, and the convergence follow-up: a mesh model's
  reads through `Engine`, from its own scene (§4.8). As built in 2d
  (#2325), under `singleViewer` only, so a viewer per open keeps its idle
  engine: §7 "2c–2e", "As built in 2d".

**Host ↔ engine.**

```js
// engine/spawnEngine.js: imported by EngineHost.js only (a static test)
spawnWorkerEngine({inProcess, makeWorker, loadIfcAPI, initTimeoutMs}) → Promise<WorkerEngine>

// What the host reads off an engine it made, beyond the Engine interface:
engine.kind                         // 'worker' | 'inProcess' | 'mainThread'
engine.lastWasmBytes                // kept from every event and reply that carries it (built, for a WorkerEngine)
engine.heldSourceBytes              // new: the whole-file buffer or held Blob copy, 0 once spilled
```

- **Spawn:** only the host calls `spawnWorkerEngine` or constructs a
  `ConwayEngine`. It keeps the worker-then-in-process fallback and the
  page's remembered worker failure.
- **Account:** the host subscribes to the engine it made. Every
  `progress`, `batch`, `log` and reply already carries `wasmBytes`; the
  worker adds `heldSourceBytes` to `open`, `spill`, `done` and `stats`,
  which needs no protocol bump (engine-worker.md §4). The estimate is
  engine-worker.md §5.2's. A `ConwayEngine` reports its wasm bytes the
  same way and is not budgeted.
- **Terminate:** `engine.close()`. Above the host, only a lease's
  `release()` reaches it.

### 4.2 The lease: `EngineHost` ↔ session

```js
// engine/EngineHost.js
const host = getEngineHost()                    // one per page

host.acquire({
  owner,          // opaque id of the holder (a model session's id). Leases are grouped by owner
  entryHint,      // the OPFS path prefix the load is about to open, or null (§4.7)
  modelKey,       // one engine per model per owner: an earlier lease with the same owner
                  //   and modelKey is released by this call (not awaited)
  format,         // 'ifc' | 'step': the estimate's per-format allowance. Data, not a branch
  sourceBytes,    // the estimate, and windowed-for-budget
  purpose,        // 'load' | 'retry' | 'rehydrate'
  isForeground,   // at acquire; later through lease.update
  signal,         // gives up while waiting for admission or for the spawn
}) → Promise<EngineLease>

lease.id, lease.owner
lease.engine                     // the Engine (§4.1): a WorkerEngine or a ConwayEngine. The only way in
lease.kind                       // 'worker' | 'inProcess' | 'mainThread': the host's bookkeeping
                                 //   for the budget and the tiers. A caller does not branch on it
lease.sourceOverride             // {windowed: true} when admission chose windowed for the budget; else null
lease.state                      // 'live' | 'paused' | 'evicted' | 'released'
lease.update({isForeground, phase, hasArtifact, queuedBytes})
                                 // phase: 'loading' | 'capturing' | 'ready'
lease.onEvict(cb)                // cb({reason: 'count' | 'bytes' | 'restage', tier}), after the engine is gone
lease.onPause(cb) / lease.onResume(cb)          // backpressure (engine-worker.md §5.2)
lease.release() → Promise<void>  // idempotent; settles when the engine has let go of its OPFS entry

host.acquireMainThread(owner) → EngineLease     // synchronous; kind 'mainThread' (§4.1)
host.mayKeepInBackground(owner) → boolean       // what a switch does to the owner's engines
host.whenEntryFree(entryKey) → Promise<void>    // §4.7
host.closeAll() → Promise<number>               // Clear cache
host.limits()                    // {maxLiveOwners, maxScenes, budgetBytes, mode}; maxScenes is for the session host (§4.5)
host.snapshot()                  // live and paused leases: [{leaseId, owner, kind, state, phase, estimate, lastForegroundAt}]
```

**What `meta` is for.** Everything the host needs to choose a victim, and
nothing that would let it call up:

| The host needs | From |
|---|---|
| is the holder the one on screen | `isForeground`, at acquire and through `update` |
| when it was last on screen | the host stamps `lastForegroundAt` when `isForeground` turns true |
| does a GLB artifact back it | `update({hasArtifact})` |
| is a load or a capture running in it | `update({phase})` |
| bytes queued main-side, unassembled | `update({queuedBytes})` |
| which OPFS entry it holds open | `meta.entryHint` from the moment of acquire, narrowed to the engine's `open` reply (`entryPath`, `engineSources.js#openSourceStore`): the entry the worker actually opened |

**Rules of ownership and lifetime.**

- **The host owns the engine. A lease is the only thing a session
  holds.** A model's read handle keeps `lease.engine` to answer reads;
  after an eviction those reject with `ENGINE_CLOSED` and the session
  has already swapped its read model (engine-worker.md §5.5).
- **A lease ends once**, by `release()` (the holder is done) or by
  eviction (the host needs the memory). Both are final. `onEvict` runs
  after the terminate. A session that wants an engine again acquires a
  new lease.
- **An ended lease holds nothing.** `release()` and eviction null
  `lease.engine` and take the lease out of the host's
  table once its close has settled; until then the host keeps only the
  closing promise and the entry key. `snapshot()` lists live and paused
  leases. This matters for the main-thread engine, which is freed only by
  being unreachable: `modelSwitchMemory.spec.ts:102–106` holds a `WeakRef`
  to `model.ifcManager.ifcAPI`, and a host that remembered released
  leases would keep it alive.
- **A session holds a set of leases, usually zero or one.**
  - Zero: a mesh format, a GLB cache hit, an evicted session.
  - One: an IFC or a STEP.
  - More: a `.bld` assembly, whose children each parse in their own
    engine (`BLDLoader.js:53` calls `load()` per child). Today only the
    viewer's dispose finds those engines.
- **Count and tiers are per owner; bytes are per lease.** "One live
  model" at cap 1 means one owner, however many engines its `.bld` holds.
  An owner is evicted as a unit.
- **Several engines in one session's life**, each a new `acquire`:

  | Event | What happens |
  |---|---|
  | Out-of-memory retry (`engineModelLoad.js#parse`, engine-worker.md §5.6) | the loader releases the failed lease (not awaited, as today), then acquires with `purpose: 'retry'`; admission answers `sourceOverride: {windowed: true}` |
  | Eviction | the host terminates and calls `onEvict`; the session drops the lease and keeps everything else |
  | Rehydrate | `session.ensureEngine()` acquires with `purpose: 'rehydrate'` and opens index-only from the sidecar (engine-worker.md §5.3). A rehydrating lease is not evicted until its first `update({phase: 'ready'})` |
  | Sidecar reopen | an ordinary `load` acquire; the worker finds the sidecar itself (`engineSidecars.js`) |

- **What an eviction or a close interrupts.**

  | In flight | What happens |
  |---|---|
  | `acquire`, waiting for admission or the spawn, and its `signal` aborts | it rejects with `LoadAbortedError`. A spawn that lands afterwards is closed by the host, as `engineModelLoad.js` does today for a spawn that outlives its abort |
  | a background load, evicted (tier 4) | the run ends as *paused*, not failed and not aborted: no alert, no Sentry, one GA `engine_evicted {tier: 'loading'}` (engine-worker.md §5.5). `LoadState` gains `paused` in slice 4 |
  | a GLB capture, evicted (tier 3) | the capture rejects and no artifact is written, as a failed capture today (engine-worker.md §7 step 5) |
  | a read (`properties`, `propertyTables`, `tree`), evicted | it rejects with `ENGINE_CLOSED`. The session's read facade retries it once on the read model it swapped to in `onEvict`, so the panel sees an answer or the artifact's gap, never the rejection |
  | a rehydrate | not evicted until its first `update({phase: 'ready'})` |
  | `session.close()` while its lease's polite close is still running | `close()` returns at once; the host keeps the closing lease until it settles, and `whenEntryFree` (§4.7) is what waits for it |

- **`acquire` waits for admission, and for no close.** Today nothing
  that starts an engine awaits the previous one's close: a switch
  terminates the left engine and spawns the next, and the out-of-memory
  retry closes the failed engine and respawns (`engineModelLoad.js:405,
  427`). Read-only sync access handles on one entry coexist. Awaiting a
  polite close would add up to 1 s (`ENGINE_CLOSE_TIMEOUT_MS`) to every
  such step when the engine is busy in a long wasm call. So `acquire`
  awaits no close.
- **A new run supersedes the last one's engine, and says so in two
  places.** Until slice 2c a theme change rebuilds the viewer and reloads
  the model into the *same* session (`CadView.jsx:338–352`,
  `modelSession.js:390–393`), and so does the authed retry. Today the old
  run's engine is freed by the old viewer's dispose (`ShareIfc.js:247–258`),
  which slice 1b takes away. So:
  1. `ModelSession#beginLoad` releases every lease of the previous run
     before the new run starts;
  2. the host is the net under it: an `acquire` for an owner and
     `modelKey` that already has a lease releases that lease itself (it
     does not wait for someone to). Without one of these the old engine
     would leak for as long as the session lived.

  A `.bld` child acquires under its own key (`ctx.child({root,
  modelKey})`), so siblings do not supersede each other. What must never
  overlap a handle is an OPFS *write*, and that is §4.7.
- **The cap is asked, not read.** The session layer calls
  `host.mayKeepInBackground(owner)`: false when
  `utils/backgroundSessionsMode.js` says single model
  (engine-worker.md §5.2), or when any of the owner's leases is
  `inProcess` or `mainThread` (the host reading its own `kind`). `host.limits()` is derived from the same
  predicate, so the two cannot disagree. A session with no lease is kept
  or closed by the predicate alone.

### 4.3 The load context

```js
// loader/Loader.js
load(source, ctx) → Promise<LoadResult>

/**
 * @typedef {object} LoadContext
 * @property {AbortSignal} [signal]   the run was given up (utils/loadAbort.js)
 * @property {LoadReporter} report    this run's own reporter (§4.4)
 * @property {EnginePort} engine      acquire and release leases for this session
 * @property {Group} root             everything the load adds to a scene goes under it
 * @property {StateWriter} state      set(partial) into this session's per-model state
 * @property {LoadEnv} env            what the page provides: OPFS availability, the recents ledger
 * @property {object} [hooks]         {onIndexed(handle), onFirstMesh()}
 */

/** @typedef {object} EnginePort
 * @property {function({format, sourceBytes, purpose}): Promise<EngineLease>} acquire
 * @property {function(EngineLease): Promise<void>} release */

/** @typedef {object} StateWriter
 * @property {function(object): boolean} set   false, and nothing written, once the run is not current
 * @property {function(string): *} get */
```

- **`source`** is what to open, already resolved by the UI from the
  route: `{url, kind, displayName, accessToken, isUploadedRoute,
  githubPath}`. Auth (the Auth0 token, the Drive download, the authed
  retry) stays in the UI, which calls `session.load(source)` again with a
  token. The loader no longer parses `window.location`.
- **`LoadResult`** is `{model, format, capabilities, sourceBytes,
  entryKey, hasArtifact, rehydrateSource}`. `model` is the object under
  `ctx.root`. The last three are what a session needs for eviction and
  rehydrate (engine-worker.md §5.2); they replace reading the model's
  internals afterwards.
- **Errors** are today's classes, unchanged: `LoadAbortedError`,
  `NotFoundError`, `UnsupportedSchemaError`, `UploadNotInBrowserError`,
  `EvictedOpfsSourceError`, `ZipArchiveError`, and an out-of-memory
  failure marked by `utils/oom.js#markIfOutOfMemory`. A load that rejects
  has removed what it added under `ctx.root` and released every lease it
  acquired.
- **Abort** is `ctx.signal`, with today's contract
  (in-app-model-switch.md §4.5a): the load rejects with
  `LoadAbortedError` at its next await; work it cannot stop (a mesh
  parse) runs on and its result is dropped. The state writer and the
  reporter go quiet on their own, because the run is no longer current.
- **Who holds the leases.** The engine port is the session's. It records
  each lease on the session as it is acquired, so `session.close()`
  releases them all whatever the load was doing. The loader releases a
  lease itself only where it knows the engine is finished: a failed open,
  the retry.
- **A nested load** (`.bld`) gets `ctx.child({root: group, modelKey})`:
  the same signal and reporter, its own sub-root, an engine port that
  acquires under the child's own key, and a state writer that drops
  everything. That replaces `isNestedLoad` and the
  `NESTED_LOAD_GENERATION` sentinel (`glbArtifactPublish.js`).

**What the loader no longer gets, and what stands in.**

| Today, through `viewer` or the store | Where (`Loader.js` unless named) | Instead |
|---|---|---|
| `viewer.context.getScene()` to add previews and models | `:231, 1158, 1259` | `ctx.root` |
| `viewer.IFC.addIfcModel`, `…ifcManager.state.models.push` | `:1206, 1207` | nothing: the viewer registers a root's models at attach (§4.6) |
| `viewer.ifcLoader`, `new BLDLoader(viewer)`, `viewer.IFC.type` | `findLoader`, `swapToGlbLoader` (`:2598–2989`) | the loader constructs its own `ShareIfcLoader`; the format is `LoadResult.format` |
| `viewer.IFC.loader.ifcManager.ifcAPI` for the store-open probe and the main-thread capture | `:213, 1330` | `engine.capabilities.openStream` and `engine.capture()`: the same two calls on either engine |
| `viewer.IFC.ifcLastError` | `:2471` | the parse's own rejection |
| the camera, camera-controls and `RenderDemand` for the load's follow, and the `#c:` test | `ShareIfcLoader.js:452–472` → `ProgressiveLoadSession` | events on `ctx.root`; the viewer follows (§4.6) |
| `viewer.context.getRenderer()` for the renderer-limits report and the splat renderer | `:1220`, `splats.js:155` | the binder reports limits at attach; a format's view resources attach through `root.userData.view` (§4.6) |
| `useStore`: `isCacheWriteInFlight`, `glbArtifact`, the alert, the report lines | `:134, 147`, `glbArtifactPublish.js:61, 92`, `bldrsElementProperties.js:121`, `loadProgress.js` (6 calls) | `ctx.state.set`, `ctx.report` |
| `setOpfsFile`, `onProgress` | arguments | `ctx.state.set({opfsFile})`, `ctx.report.progress` |
| `connections/persistence` for recents | `:615, 1864` | `ctx.env.recents` |

**Getting there without a rewrite.** `Loader.js` keeps its body.

1. **The adapter (in slice 1b).** `load()` builds a `ctx` from its present
   arguments on its first line (`legacyLoadContext(viewer, onProgress,
   setOpfsFile, options)`), and the body reads `ctx.*` from then on: the
   33 lines that use `viewer` and the store calls become about eight
   accessors.
   Neutral by construction: each accessor returns what the expression it
   replaces returned.
2. **One field per slice.** Slice 1b supplies `ctx.engine` for real. R
   supplies `ctx.report`. 2a supplies `ctx.root`. 3a supplies `ctx.state`
   and `ctx.env`. Until its slice, a field is the adapter's.
3. **The signature flips last** (in 3a), when nothing reads the legacy
   arguments: a rename of the parameter list and its call sites, three in
   `CadView.jsx` and one in `BLDLoader.js`.

### 4.4 The reporter

One `LoadReporter` per load run, made by the session and passed as
`ctx.report`. It replaces the module's `activeReporter` and `loadSerial`
(`loadProgress.js:80, 83`) and the two dozen module-level functions that
write to whichever reporter is active (the name appears 60 times in the
file).

```js
// loader/loadProgress.js (as built in slice R)
new LoadReporter({fileInfo, onStall, sink, isForeground})
// sink: the state writer of §4.3, {set(partial) → boolean, get(key)}; the
// run's LoadJob is it, so a run that is not current writes nothing.
// The session makes it through ModelSessionHost's injected `makeReport`
// (useModelSessionHost.js): the class reaches Sentry's React SDK, which
// sessionImports.test.js keeps out of the session layer (§6).

report.progress(evt)                 report.line(text)        // source, engine and renderer lines
report.engineVersion(text)           report.engineLog(msg)
report.modelInfo(info)               report.geometryStats(stats)
report.cacheHit(isHit)               report.firstMesh()
report.summary(text)                 report.framingExclusion(bounds)
report.bvhDepthCap(capped)           report.lateBvhDepthCap(capped)
report.onDepthCap / onLateDepthCap   // the same two, bound, for the model's builders
report.pauseWatchdog() / resumeWatchdog()
report.failureInfo() / captureContext() / attachFailureContext() / stallCaptureTags()
report.captureDiagnostics(…) / completedStats() / completedOutcome()
report.end(error, {isAborted})       report.dispose()         // LoadJob#leave quiets a replaced run's
```

- **Below the loader it is a plain object of callbacks.** The engine
  takes `createEngineModelLoad({format, acquire, report})`; the model's
  BVH builders take `{onDepthCap}`. Neither imports `loadProgress.js`.
  There are ten production importers today (§3), so this is threaded by
  hand, not shimmed.
- **Its output is per-model state.** `loadReportLines`,
  `currentLoadLine` and `loadResult` are already in the per-model list
  (in-app-model-switch.md §4.3). The reporter writes them through its
  sink into the session, and the binder shows the bound session's. A
  background load's report is there when the user returns.
- **Three things stay page-wide, and say so:**
  - *The console tee and the defect proxy* over conway's static `Logger`
    capture the page's console for one load. One reporter holds them at a
    time, the foreground job's (`hasConsoleTee`). A background load still
    gets its engine's own log, which arrives per engine (`Ev.LOG` →
    `report.engineLog`); it loses page-side lines (`[glb]`, the builder's
    warnings) from its diagnostics count. Only worker engines load in the
    background, so the engine's diagnostics are never the ones lost.
    Accepted by the owner on 2026-11-24 (§9, item 6) as a known gap, to be
    closed by the console cleanup that is coming anyway, not here.

    The tee needs **one owner for the page**, not a reporter's own saved
    originals. Each reporter saves `console.warn` and `console.error` when
    it installs (`loadProgress.js:260–261`) and writes them back when it
    ends (`:408–415`). That is safe today only because
    `beginLoadProgress` disposes the previous reporter before the next
    installs (`:1231–1240`). With a reporter per run, a left run that ends
    late (a mesh parse that could not be stopped, a remount) would write
    back the originals and strip the next load's tee: its warnings line
    and its diagnostics count would go missing with no error. So slice R
    adds `consoleTee.js`: it patches the console once, holds the true
    originals, and routes captured lines to whichever reporter currently
    holds it. A reporter takes it at its start and gives it up at its
    end; giving it up when another reporter has since taken it does
    nothing.
  - *Sentry's scope.* `applySentryLoadState` (`loadProgress.js:783`)
    stamps the `load.phase` tag and a `load` context on the global scope,
    for whatever is captured next. Only the foreground job's reporter
    does that. A background load's own captures carry its tags per event
    (`sentryLoadState()`, as `loadFailureCaptureContext` already does),
    so a background failure cannot carry the foreground model's phase, and
    a foreground failure cannot carry a background one's.
  - *The stall watchdog* is per reporter. A pump paused by backpressure
    is not a stall: `lease.onPause` calls `report.pauseWatchdog()`.
- **`OPFS/reportOpfsSourceCondition.js`** moves to the loader, with the
  two constants `OPFS/utils.js` takes from it moved to
  `OPFS/messages.js`.

### 4.5 Session state, and the store as its projection

```js
// session/modelState.js
class ModelState {
  constructor(defaults)             // every per-model field, from the slices' declarations
  get(key) / all()
  set(partial)                      // synchronous; notifies subscribers once per call
  subscribe(cb) → unsubscribe       // cb(partial)
}

// session/ModelSession.js
session.id, session.modelKey, session.path, session.loadState
session.state                       // ModelState: the truth for this model's fields
session.root                        // Group
session.viewState                   // {camera, planes} or null; written at detach
session.leases                      // Set<EngineLease>
session.job                         // the current LoadJob, or null
session.load(source) → Promise      // one run: makes the LoadJob, the reporter and the ctx; calls loader.load
session.ensureEngine() → Promise<EngineLease>     // rehydrate, engine-worker.md §5.3
session.on(event, cb)               // 'indexed' | 'firstMesh' | 'ready' | 'failed' | 'engineEvicted' | 'engineRehydrated' | 'closing' | 'closed'
session.dropScene()                 // dormant: emit 'closing'; abort; release every lease; dispose the root; keep the state
session.reload({keepState}) → Promise   // dropScene() then load(source) on the same session (§4.6)
session.edits                       // the edit log: appliedOps, cursor, inconsistent (below; from 3a)
session.close()                     // emit 'closing'; abort; release every lease; dispose the root; drop everything

// session/ModelSessionHost.js: one for the page
getModelSessionHost()
host.open(modelKey, {path}) → ModelSession   // the same model → the active session; else leave the active one,
                                    //   then hold the scene count (below) before the new load starts.
                                    //   path: the in-app route it was opened from, recorded on a new
                                    //   session as session.path (§4.5a); null for a headless open
host.active
host.leave(session)                 // close, or keep in the background (EngineHost#mayKeepInBackground)

// What the ProjectsDrawer consumes (3b; slice 4 adds the dormant and paused states)
host.sessions() → [{modelKey, path, loadState}]   // read-only; path is session.path, given to open()
host.subscribe(cb) → unsubscribe                  // cb() when the list or a loadState changes
host.open(modelKey, {path}) / host.close(modelKey) / host.foreground(modelKey)
```

- **The session's state is the truth.** A `LoadJob`'s `set(partial)`
  writes `session.state` when the job is its session's current run and
  was not aborted. It no longer asks whether the session is active: a
  background session's load writes its own state, which is the point of
  cap N. At cap 1 a left session is closed, so its job is not current, as
  in #2247.
- **The per-model field declarations move down.** #2247's
  `ifcModelState()`, `navTreeModelState()` and `browserModelState()` go to
  `session/modelStateFields.js`; the slices import them and spread them
  into their initial state, as now. `store/modelState.js#modelStateDefaults`
  becomes a re-export.
- **One projection** (`store/modelProjection.js`, UI layer):
  - a zustand middleware around the store's writes. A partial that names
    per-model keys is written to the bound session's `state` and to the
    store in the same call, so subscribers see one update. No slice setter
    changes. It has to wrap both ways in: the `set` handed to the slices
    *and* `api.setState`. zustand 4.0.0's `create((set, get) => …)`
    (`store/useStore.js:27`) gives a middleware the first only if it asks,
    and 21 production call sites write through `useStore.setState`, many
    with per-model keys (`IfcIsolator.js:816, 1340`,
    `SelectElementsEventHandler.js:50`, `modelSession.js:121`). The
    middleware replaces `api.setState` with the wrapped setter and keeps
    the original as the raw one;
  - the middleware mirrors into one pointer, `bound`: the session whose
    state a per-model write also reaches, or null;
  - `bindSession(session)`, in this order: unsubscribe from the session
    bound before and clear `bound`; point `bound` at the new session;
    write `session.state.all()` to the store **with the raw setter**;
    subscribe, so what a load writes into the bound session appears in
    the store;
  - `unbindSession()`, in this order: unsubscribe and clear `bound`; then
    write `modelStateDefaults()` to the store **with the raw setter**.

  **Every write the projection makes itself is raw, and the left
  session is unbound before it.** `store.setState` is the wrapped setter
  (above). A reset or a bind that went through it while the left session
  was still `bound` would mirror the defaults, or the next model's
  fields, into the session being left. At cap 1 nobody would see it: a
  left session is closed. Under cap N it would wipe the selection,
  isolation, display overrides and load state that a return has to
  restore (found by review on #2244, which read the two bullets above as
  they first stood, with `store.setState` and no order). Either rule
  alone prevents it. Both are stated so that neither depends on the
  other being remembered, and 3a's tests are on the outcome: the left
  session's state after an unbind and after the next bind.

  `bound` points at the new session *before* its fields are written, so
  that a store subscriber which reacts to the bind synchronously and
  writes a per-model key writes the session and the store together. One
  consequence: code that resets per-model state when the model changes
  would now reset the *returned* model's state. After 3a the only reset
  is a new session's own defaults; 3b's restore E2E is what catches one
  that was missed.

  Two details keep it from looping. The projection's own writes are raw,
  as above. And `ModelState#set` notifies only for keys whose value
  changed (`Object.is`). A functional `set((state) => partial)` is
  resolved first, then split.

  The selection, isolation, display overrides and the rest of
  in-app-model-switch.md §4.3's inventory become per-model keys the same
  way, which is the selection restore #2019 still owes. #2247's static
  test widens: outside `modelProjection.js` nothing calls
  `useStore.setState` with a per-model key from a load path.
- **One op log per `ModelSession`** (agreed with the create-t300
  session, 2026-11-24). From slice 3a the session owns its model's edit
  log, in `session/edit/` (§2.2): `appliedOps`, the cursor and the
  inconsistent flag that the applier's fail-stop sets
  ([model-edit.md](../../new/model-edit.md) L1). `store/EditSlice.js`
  becomes a projection of `session.edits`, the way the per-model fields
  are projected above, so a background session keeps its log. Since
  #2624 the session also owns the log's lifecycle: `ModelSession#editing`
  (`session/edit/modelEditing.js`) makes and installs the edit context
  when its model is ready, replays the saved log and saves it, from its own
  state; the log's actions (`session/edit/editLogActions.js`) run over the
  store in EditSlice and over the session's state in the replay. The
  context's maker is injected (`ModelSessionHost#configure`'s
  `editContextFor`): the batched backend reaches Sentry's SDK. The
  `WorkspaceSession` persists that log as `ops/<model-key>.jsonl`
  (workspace-sessions.md §4); the engine never sees it (§4.1).
- **The drawer's surface** (agreed with the Conversational CAD session,
  2026-11-24; it owns the drawer UI). The API block above: a read-only
  list of the model sessions with their key, the in-app path each was
  opened from, and its load state, a subscription to that list, and
  `open`, `close` and `foreground` by key.
  - The label is the drawer's: `labelForModelPath(path)`
    (`utils/modelDisplayName.js`, `src/app/` after M2), which is UI, so
    the list carries the path and not a label. The path is the one the
    session was opened with, never rebuilt from the key (§4.5a).
  - **The path comes in at creation.** Since nothing maps a key back to
    a path, `open` takes both: `host.open(modelKey, {path})`. CadView
    passes the route it is opening,
    `modelPathFromPathname(location.pathname)`, the value the drawer
    and the TopBar already compute (`ProjectsDrawer.jsx:159–161`,
    `TopBar.jsx:75`). A new session records it as `session.path`. An
    `open` that finds the session already held keeps the path it has:
    the element segments are stripped, so a selection does not change
    it.
  - `open(modelKey, {path})` is `ModelSessionHost#open`: it finds a
    session the host holds, or makes one. A model the drawer has only
    as a stored path opens by route, as today, and the route gives the
    key and the path.
  - Once background sessions land (3b), the drawer's `workspaceCapture`
    workaround (`workspace/persistence.ts#loadWorkspaceCapture`, a
    localStorage entry with a 10-minute TTL, kept there so that an armed
    capture survives a page reload) can retire.
- **The session host is the page's, not CadView's.** #2247 keeps a
  `ModelSessionHost` per CadView and closes its session at unmount. A
  background session has to outlive a CadView: an in-app open across
  route families (`/v/u`, `/v/g` ↔ `/v/p`) remounts it
  (in-app-model-switch.md §4.9). With one host for the page:
  - `pageHost` goes: the next view binds the same host;
  - `loadingUiOwner` goes: `isModelLoading` and `snackMessage` are the
    bound session's state;
  - a left load's unwind writes its own session's state and reporter. It
    has nothing of the next model's to reach.

  `useModelSessionHost` becomes a binding: on unmount, a microtask later
  and only if no view has bound since, it calls `host.leave(active)`.
- **The scene count is the session host's. Engine eviction is the engine
  host's.** They are two bounds with two owners:

  | | Engine eviction | The scene count |
  |---|---|---|
  | Bounds | engine bytes, and owners holding an engine | sessions holding or building a scene |
  | Limit | `budgetBytes`, `maxLiveOwners` | `maxScenes` (= `maxLiveOwners`, #2011 decision 7) |
  | Decided by | `EngineHost`, at every `acquire` and estimate change | `ModelSessionHost`, in `open()` |
  | It sees | leases | sessions |
  | It does | terminates the engine, then `lease.onEvict` | slice 3b: `session.close()`. From slice 4: `session.dropScene()` |
  | What is left, from slice 4 | the scene and the state | the state |

  The engine host cannot hold the second bound, for three reasons. It
  never sees a session. A mesh session holds a scene and no lease, so
  nothing can evict it. And a session evicted for bytes keeps its scene
  while it frees an engine slot: with A evicted, opening B, C and D
  gives three engines and four scenes, and no count eviction ever fires.
  So no eviction, of either reason, drops a scene, and
  `lease.onEvict` never calls `dropScene()`.

  `ModelSessionHost#open(modelKey)` holds it, after leaving the active
  session and before the new session's load starts, so before its
  `acquire`:

  1. count the sessions that are neither closed nor dormant, with the
     one being opened;
  2. while that is over `engineHost.limits().maxScenes`, choose a
     background session by least loss: admission's four tiers
     (engine-worker.md §5.2: ready with an artifact, ready without one,
     capturing, still loading), read from the session's own `loadState`
     and artifact flag, then least recently foregrounded. Never the
     active session, and never the one being opened;
  3. slice 3b closes it (`session.close()`). From slice 4 it goes
     dormant instead: `session.dropScene()` emits `closing` (a binder
     detaches, §4.6), aborts a run still loading, releases every lease,
     then disposes the root (`disposeModelRoot`). It keeps `state`,
     `viewState` and its key, and its `loadState` reads `dormant`.

  Going first matters. Releasing the chosen session's leases is what
  makes room, so the engine host's own count admission then finds a free
  slot and chooses no second owner. While the two limits are equal, the
  engine count therefore never bites before the scene count does. The
  engine host keeps it because the limits are meant to part (keeping
  more scenes than engines waits for the scene's bytes to be measured,
  engine-worker.md §5.2), and a count eviction is then an engine
  eviction like a byte one: the scene stays.

  A return to a dormant session is `open(modelKey)` finding it: the
  same count, then `session.load(source)`, which is a GLB cache-hit
  open where an artifact exists, and its kept state restores the
  selection from refs. At cap 1 the count is 1 and `host.leave` has
  already closed the left session, so the step does nothing.
  `limits()` is `engine/engineBudget.js`'s, where the two numbers sit
  side by side; the engine host does nothing with `maxScenes`.

### 4.5a The model key

How a model is named in code. Agreed with the Conversational CAD session
on 2026-11-24; its verified call sites are on #2315
([comment](https://github.com/bldrs-ai/Share/issues/2315#issuecomment-7146446811),
and the owner's resolution in
[the next](https://github.com/bldrs-ai/Share/issues/2315#issuecomment-7146780137)).
Where that comment and this section differ, this section was checked
against the code on `d8542e42`.

- **The key.** `ModelSession.modelKey` is
  `routes/modelIdentity.ts#modelIdentity(modelPath, installPrefix)`.
  CadView opens a session with it: `sessionHost.open(modelIdentity(modelPath,
  installPrefix))` (`CadView.jsx:2598`). From 3a the call also passes the
  in-app path, `open(modelKey, {path})` (§4.5), because the key cannot
  give it back. A top-level load passes the same string to
  `EngineHost#acquire` as its `modelKey` (§4.2).
- **One way only.** The in-app path is parsed (`routes/routes.ts#handleRoute`,
  `routes/github.ts`), then `modelIdentity` gives the key. **Nothing goes
  from a key back to a path.** The drawer keeps its in-app
  `WorkspaceModelRef.path` (`workspace/persistence.ts:15`) as the record
  and derives the key from it when it needs one.
- **Which field gives the key:** the first that is set of `downloadUrl`,
  `srcUrl`, `gitpath`, and `${installPrefix}${filepath}`
  (`modelIdentity.ts:21–24`). Every parsed route sets `downloadUrl`, so the
  last three serve a bare `{filepath}` model path. Run on `d8542e42`:
  - *GitHub:* `https://github.com/<org>/<repo>/<branch>/<file>`
    (`github.ts:24`), not a `raw.githubusercontent.com` URL. It names the
    ref, so one file on two branches is two keys, on purpose: the two
    refs can hold two different files.
  - *Hosted file and local upload:* `processFile` resolves the file
    against the page's origin (`routes.ts:103`). For an upload,
    `/share/v/local-only/<uuid>.ifc`, the key is
    `<origin>/<uuid>.ifc`: the upload's OPFS storage id. It comes from
    `downloadUrl`, not from the `filepath` fallback.
  - *Drive:* built from the file id. *A generic `/u` URL:* the URL.
  - *Bare `{filepath}`:* `${installPrefix}${filepath}`, with nothing
    stripped. It is the one branch that keeps element segments if a
    caller leaves them on: `{filepath: '/index.ifc/81/621'}` keys as
    `/share/index.ifc/81/621`. The parsed branches split them off into
    `eltPath` at the extension.
- **The key is internal.** It is never a label: the drawer and the
  TopBar label a model with `app/modelDisplayName.js#labelForModelPath`.
  It is never sent to telemetry unless the model is public, because a
  GitHub key names the org, repo, branch and path, and an upload's names
  the device's storage id (CLAUDE.md's privacy rule). The precedent is
  `feedback/feedbackView.js:67`, which sends `modelIdentity(route)` as
  `ref` only when `isPublic`.
- **Not the document's key.** workspace-sessions.md §4's `key` is short
  and local to one `WorkspaceSession` (`A`, `B`). It names a model in
  that document's refs and op-log file names, and maps to a model and a
  pinned version, never to this URL.
- **The tripwire** lands with 3a (#2326), which keys the page-level
  session host by it, and 3b's drawer surface (#2327) relies on it.
  `routes/modelIdentity.test.ts` gains:

  ```js
  modelIdentity(parse('/share/v/gh/o/r/main/file.ifc'))
    === modelIdentity(parse(modelPathFromPathname('/share/v/gh/o/r/main/file.ifc/88/111/199961')))
  ```

  and the same for `/share/v/local-only/<uuid>.ifc` and for a bare
  `{filepath}`. `parse` is the app's route parse (`processGithubParams`
  and `processFile`, as the file's existing tests call them). It stops a
  selection's element segments from minting a phantom model, the
  drawer bug that `workspace/modelPath.ts`'s comment describes. The three
  legs pass today. Break-it: the bare-`filepath` leg goes red with
  `modelPathFromPathname` left out; the two parsed legs go red with the
  `eltPath` split removed from `processFile` or `processGithubParams`.

### 4.6 Session ↔ viewer

The viewer takes a root, not a session. The binder (UI) makes the calls.

```js
// viewer/ShareViewer.js
viewer.attach(root, {viewState, statePort, isFirstAttach})
viewer.detach(root) → viewState          // {camera: {position, target, zoom, projection}, planes: […]}
viewer.attached                          // the root, or null
viewer.setBackground(color) / applyLook(look)     // a theme change, in place
viewer.dispose()                         // the page's things only; never a root

// model/disposeRoot.js
disposeModelRoot(root)                   // geometries (their BVHs, a deferred build cancelled),
                                         //   materials, textures, then root.userData.view?.dispose()
```

- **As built in 2b** (#2324): `viewer/rootAttachment.js#RootAttachment`
  does both sides; `ShareViewer#attach` / `#detach` / `attached` hold one.
  The binder is `Containers/rootBinding.js#RootBinding`, made by CadView
  at each run's start (`bindRoot`), unbound by the session's `closing` and
  before a viewer rebuild. Three things differ from the sketch above:
  - `viewState` also carries `visibility`, the isolator's hides and
    isolation as plain data (`viewer/three/visibilityState.js`, the
    assistant's undo snapshot, moved down from `tools/`). The state port's
    `hiddenElements` and `hiddenOccurrenceKeys` name a STEP occurrence by
    its key, which does not resolve back to its instances without the
    tree, so restoring from the port alone is not exact; the snapshot is.
    The selection is restored from the port.
  - There is no `isFirstAttach`. In 2b every production attach is of an
    empty root at a load's start, which the load's follow and CadView's
    placement frame; 2d decides what a first attach of a filled root does.
  - Attach does not yet start the residency motion driver or reapply the
    look: both still run at the load's end as before, and 2d moves them.
- **As built in 2c** (#2325, slice 2c of three): under `singleViewer`
  (`utils/singleViewerMode.js`) CadView's theme listener calls
  `Containers/viewerTheme.js#applyThemeInPlace` on the live viewer, and
  nothing is built, bound, aborted or reloaded. Three things differ from
  the sketch above:
  - A theme change does not call `applyLook`: the look is the profile
    menu's (`model/looks.js`), not the theme's, so it is kept as it is,
    environment map, post processor and AO included. What the theme does
    own is two colours, and each has its setter: `setBackground(color)`
    for `primary.sceneBackground`, and `setHighlightColor(color)` for
    `primary.sceneHighlight`, which the selection and hover materials
    carry (CadView puts new ones on `IFC.selector` at each load's start;
    a theme change sets the colour on the ones already given out, which
    the subset paths draw with). A selection or hover already painted on a
    batched model keeps its colour until it is painted again: the batched
    paints copy the colour into per-instance colours. Both palettes share
    one highlight today, so nothing shows it; when they differ, the setter
    re-applies the shown selection.
  - `setBackground` sets the scene's own `Color` rather than replacing
    it, drops the hover overlay's cached frame (it holds the old colour),
    syncs the Render panel's background swatch (`LightingGui#syncBackground`;
    a rebuilt viewer built a new panel that read it afresh), and asks for
    a paint.
  - With no live viewer to set them on (WebGL was unavailable), a theme
    change still runs the rebuild path, which is what retries the build.
- **As built in 2d** (#2325, slice 2d of three): under `singleViewer` a
  switch keeps the viewer (`Containers/viewer.js#keptViewer`): the
  [modelPath] effect's `sessionHost.open(B)` closes A, whose `closing`
  detaches its root and whose close frees it, and CadView starts B's load
  into the same viewer, whose run binds B's root at its start as before.
  A CadView remounted across route families (`/v/u`) gets the same
  viewer, its canvas moved into the new container (`ShareViewer#moveTo`).
  What differs from the sketch, and what 2d found:
  - Attach still binds an empty root at a load's start; a filled-root
    attach (slice 4's reload, 3b's return) now applies the look too
    (`RootAttachment#bindModel_`). The residency motion driver is not
    moved: it belongs to `ResidencyControl`, which is remounted per model
    object and follows the store's model, the attached root's at cap 1.
    3b, which attaches roots that are not the store's model, moves it. (#2613 moved it to the model's
    `session/display/modelDisplay.js`.)
  - Detach needed nothing new: 2b's steps already let go of everything
    §8 lists. What held A once the viewer outlived it was elsewhere, each
    shown by a heap snapshot's retainer path and each with its fix:
    `OrbitControl#fitModelToFrame` was `async` and awaited a camera
    transition that never rests on an idle on-demand viewer, keeping its
    argument, the model (now returns the promise and holds only the
    sphere); the cut-plane menu's MUI `Menu` kept its first render's
    closures, and with them the model (its `Menu` remounted per model,
    `Components/remountKey.js`, shared with `ResidencyControl`). The
    renderer's counts (`renderer.info.memory`) showed one more: a deleted
    plane's arrow left its geometries and material on the GPU
    (`CutPlaneArrowHelper#dispose`). And the store's isolation flags were
    never per-model state (`IfcIsolatorSlice#isolatorModelState`), so an
    isolation made in A showed in B's UI.
  - Review (#2437) found two more, both of a kind: what a load or a render
    leaves on the page-lived viewer. A PDB load wrote its properties
    reader onto the viewer (now the molecule's `getItemProperties`;
    `loader/loadersWriteNoViewer.test.js` keeps the loader layer from
    writing to a viewer at all). And closures made in the CadView render
    that runs the switch, which still reads the model left (a mesh model's
    tree root is the model): the attachment's `isCameraPinned`, the
    registered theme listener, and the next load's own window handlers.
    The first is module-level (`isCameraPinnedByLink`), the second a stable
    listener over a ref (`themeListenerOver`) registered for the view's life
    in an effect of its own, and a kept viewer's next load starts from the
    `[viewer]` effect in the following render (`keptViewerRun`), as after a
    viewer build; a remount's own first run, aborted by the kept branch,
    replays once it unwinds (`isViewerReloadPendingRef`).
  - The per-load highlight materials are one pair per viewer
    (`viewerTheme.js#applySelectionMaterials` keeps the pair it made);
    `IfcIsolator#setModel` reads the spatial structure afresh per model.
- **Attach** adds the root to the scene, registers its models for
  picking (`context.items.ifcModels`, which the loader fills today),
  binds the isolator, highlighter and clipper to it, restores `viewState`
  or, with none, puts the camera home (unless a `#c:` link pins it) and
  fits on a first attach, refits the ground plane, applies the look if
  the root's differs, starts its residency motion driver, and asks for a
  paint. **Detach** is the inverse and disposes nothing.
  engine-worker.md §5.2a has the table of what each side owns.
- **`statePort`** is `{get(), set(partial), subscribe(cb)}` over the
  session's state. It is what `IfcIsolator` uses instead of its 20
  `useStore` calls (hidden, isolated and selected sets), so the isolator
  reads the attached model's state by construction.
- **The loader tells the viewer about a load through the root.** A root
  is an `Object3D`, so it dispatches events (`model/loadEvents.js`):

  | Event on the root | From | The viewer does |
  |---|---|---|
  | `loadbounds` `{load, box, elements, reframe}` | `ProgressiveLoadSession`, as previews and batches arrive, and when the preview's frame is stamped (`reframe`) | the camera follow, unless a `#c:` pose pins the camera or the user took it (`cameraLimits.js`, `USER_CAMERA_EVENT`); a background paint after the first mesh |
  | `firstmesh` `{load}` | the same, after the first geometry's `loadbounds` | paints at once |
  | `loadstart` / `loadend` `{load}` | the same, at its start and once at its finish or abort | `RenderDemand#begin` and its `end`: the load's frame budget |

  `load` names the load that sent the event. A root outlives its runs (a
  theme change, the authed retry), and a run given up can still be
  unwinding after the next one started, so a viewer takes `loadbounds`,
  `firstmesh` and `loadend` only from the load whose `loadstart` it is
  following. 2b's attach and detach keep that rule. The streaming
  selection on the root is owned the same way: a load ends only the
  selection it began (`streamingBatchPick.js#LOAD_SELECTION_OWNER_KEY`).

  `elements` are the load's per-element box stores (`robustBounds.js`
  `ElementBoxes`), which the follow frames by the same robust criterion
  as the end-of-load fit; the load owns them and the follow only reads
  them. As built in 2a (#2423): `viewer/loadFollow.js#LoadFollower`, one
  per shown root, bound at attach and disposed at detach since 2b; the
  `#c:` test is the UI's, handed in as `isCameraPinned`.

  A fifth event, added in 2b, hands the finished model over: `modeladd`
  `{model}`, sent by `model/loadEvents.js#addModelToRoot`, which every
  loader calls instead of registering the model with the viewer (IFC and
  STEP in `ShareIfcLoader#parse`, every mesh format and a GLB cache hit in
  `Loader.js#load`). The root records its models (`modelsOfRoot`), so an
  attach registers what is already there and the shown root's `modeladd`
  registers what arrives: `ShareIfc`'s registry is the attached root's
  models by construction.

  A detached root has no listener, so a background or headless load
  follows no camera and paints nothing. That is why the load context
  needs no view port.
- **A format's view resources** hang off its root:
  `root.userData.view = {attach(viewer), detach(viewer), dispose()}`.
  Splats add their `SparkRenderer` and ask to keep painting at attach
  (today `splats.js:139–169`, at load); a volume registers its
  `Data3DTexture` for dispose.
- **Window handlers** (`ondblclick`, `onkeydown`) are bound by the binder
  at attach and removed at detach, not recorded on the session.
- **A root is never disposed while attached, and the session never calls
  the viewer to make that so.** `session.close()` and `dropScene()` emit
  `closing` synchronously before anything else. The binder listens while
  a session is bound, and detaches there. Then the session disposes the
  root. `disposeModelRoot` begins with `root.removeFromParent()`, a three
  call that needs no viewer, as the net for a root some other code left
  in a scene. A load that cannot be stopped (a mesh parse) and returns
  after the close finds its run not current, adds nothing, and disposes
  what it built (§4.3).
- **`session.reload({keepState})` rebuilds a scene without a page
  reload** (agreed with the create-t300 session, 2026-11-24). It is
  `dropScene()` followed by `load(source)` on the same session: emit
  `closing` (the binder detaches), abort, release every lease, dispose
  the root's content; then acquire a new lease and load again from the
  same immutable source into the same root, and the binder attaches it
  on `ready`. The session, its key and, with `keepState`, its `state`
  and `viewState` stay; without it the state goes back to its defaults.
  Its first user is create's replay (model-edit.md L3, #1918): when the
  edit log fail-stops, the scene is rebuilt from the source and
  `appliedOps` replayed over it. Without `reload` that recovery is a full
  page reload. 2b builds the viewer half (detach, `disposeModelRoot`,
  attach of a refilled root); slice 4 builds the method, on `dropScene()`.

### 4.7 `whenEntryFree`: the OPFS ordering contract

An engine reading its model through a sync access handle locks that OPFS
entry against removal and rewriting (engine-worker.md §7 step 4). The
rule: **every OPFS write, remove or re-stage of an entry first waits
until every engine holding that entry has closed.**

It spans three layers, and no layer imports upward to keep it:

```js
// OPFS/entryGate.js (base)
setEntryGate(fn)                 // fn(entryKey) → Promise<void>
entryFree(entryKey) → Promise    // resolves at once when no gate is set (tests, Node)

// engine/EngineHost.js: at construction
setEntryGate((key) => this.whenEntryFree(key))
```

- **Enforced in one place:** the mutators of `OPFS/utils.js`
  (`downloadToOPFS` and `downloadModel`, whose worker flows rename and
  remove entries, `OPFS.worker.js:887–912, 1845–1928`;
  `writeSavedGithubModelOPFS`, `writeBase64Model`, `deleteFileFromOPFS`,
  `deleteUploadFromOPFS`, `clearOPFSCache`) each await `entryFree(key)`
  before they post to the OPFS worker. A static test lists the module's
  exports and fails on a mutator that does not. Their callers (the loader, `connections/pruneLocalRecents`,
  drag and drop, Clear cache) do not change.
- **`entryKey` is a path prefix** under the OPFS root. The engine knows
  the exact path of the entry it opened (`engineSources.js#locateOpfsEntry`'s
  `path`, which `engineSidecars.js` already keys sidecars by). A mutator
  knows the owner, repo, branch and file it is about to touch, but not
  always the commit-stamped name the OPFS worker chose. So the gate
  matches every lease whose entry path starts with the key; the empty key
  is every entry (Clear cache). Waiting for one engine too many costs at
  most its close.
- **`host.whenEntryFree(key)`** does two things, in order:
  1. a lease still *live* on a matching entry is evicted (reason
     `restage`): its source is about to be replaced under it. At cap 1
     there is none, because a session releases its leases before its next
     run stages anything. Under cap N it is a background session, which
     keeps its scene and re-parses on its next rehydrate, since its
     sidecar no longer matches the file (engine-worker.md §5.3). The
     foreground owner's own lease is never evicted this way: its load is
     the one doing the staging, and it released its previous run's leases
     first;
  2. it settles when every matching lease has finished closing or timed
     out (`ENGINE_CLOSE_TIMEOUT_MS`).
- **A lease that is still opening is matched too.** The exact path comes
  back only with the `open` reply, and the window before it is exactly
  when the handle is being taken. So the load passes `entryHint` at
  `acquire`: the prefix it is about to open, which the loader knows, since
  it staged the file. The gate matches on the hint until the reply narrows
  it. A lease with no hint and no reply yet (a `File` the worker has to
  look up, `locateOpfsEntry`) matches every key. An opening lease caught
  this way is terminated rather than closed politely, and its lock goes a
  little after; `clearLocalCacheReleasingEngines` keeps its one retry for
  that (`ProfileControl.jsx:415`).
- **Reads do not wait.** Read-only handles on one entry coexist
  (`engineSources.js:359–362`), so a reopen of the same model never
  queues behind its previous engine.

### 4.8 IFC, STEP and the mesh formats: one path

| Step | IFC | STEP | Mesh (GLB, OBJ, STL, PLY, PDB, XYZ, USD, 3DM, ADF, FBX, splats, volumes) | GLB cache hit of an IFC or STEP |
|---|---|---|---|---|
| `load(source, ctx)` | the same call | the same | the same | the same |
| `ctx.engine.acquire` | yes, `format: 'ifc'` | yes, `format: 'step'` | never | never |
| the lease's engine | a `WorkerEngine` or a `ConwayEngine`, by `engineRoute.js`; the loader does not ask which | the same | — | — |
| under `ctx.root` | `BatchedMesh`es and the preview group | the same | the loaded object | the hydrated batches |
| reads | `Engine` | `Engine` | the scene graph (through a `MeshEngine`, later) | the artifact's readers; `session.ensureEngine()` for what they lack |
| refs | `e` | `o` (occurrence paths) | `n` | `e` / `o`, from the artifact's tables |
| `LoadResult.rehydrateSource` | the OPFS `File` or the in-memory upload | the same | null | the same as its format |

The differences between IFC and STEP are two values: the estimate's
allowance (0.6 against 3.0 of JS heap per source byte, engine-worker.md
§5.2) and the ref kind. Both are data the session passes down. A mesh
session is a session with an empty lease set; eviction passes it by, and
the scene tier treats it like any other.

**What is left to converge: `MeshEngine`.** `Engine` is format-neutral
so that the mesh formats can stand behind it too: `tree` from the scene
graph's node names, `properties` answering nothing, `itemsOfType` empty,
no `open` to pump. Today those reads are a shim written onto a manager
(`Loader.js:2261–2264`, `convertToShareModel`). A `MeshEngine` would
replace the shim and let the panels and the tools read every model one
way. It is not built here and no slice needs it. It would not be the
host's to lease: it holds no memory a terminate returns, and it reads
its session's own scene. Named as the follow-up, with `apps-t300`'s
headless tool surface as the first thing that would want it.

### 4.9 Who frees what, and when

| Event | Engine | Scene root | Per-model state | Viewer |
|---|---|---|---|---|
| Switch at cap 1 | every lease released (`session.close()`) | detached, then `disposeModelRoot` | dropped with the session; the store goes to defaults at unbind | kept (slice 2d); rebuilt before it |
| Switch at cap N | kept; `update({isForeground: false})` | detached, kept | kept in the session | kept |
| Engine eviction (the engine host: over the byte budget, or over the engine count) | the host terminates; `onEvict` | kept, from slice 4. In 3b `onEvict` closes the session | kept, from slice 4; the read model swaps to the artifact's | untouched |
| Over the scene count (the session host, in `open()`; §4.5) | every lease released first | from slice 4: `session.dropScene()`. In 3b: disposed by `session.close()` | from slice 4: kept (dormant). In 3b: dropped | untouched; a background session is not attached |
| Close (the drawer) | released | disposed | dropped | untouched |
| Theme change, from slice 2c | untouched | untouched | untouched | background and look set in place |
| Theme change, before 2c (a reload into the same session) | `beginLoad` releases the previous run's leases; the new run acquires | the previous run's root content is disposed, the new run fills it | as today (`beginLoad`) | rebuilt, as today |
| Authed retry (a second run of the same session) | as the row above | as above | as above | untouched |
| CadView unmount, another view mounts | untouched | re-attached by the next view's bind | untouched | kept |
| CadView unmount, none follows | `host.leave(active)`: closed at cap 1, kept at cap N | as the row for that cap | as that row | disposed |
| StrictMode's effect replay | untouched | not detached: the unbind is deferred a microtask and cancelled by the rebind | untouched | not rebuilt (ref-counted the same way) |
| WebGL context lost and restored | untouched | kept; three re-uploads on the next paint | untouched | the context's own things rebuilt (§8) |
| Reload (`session.reload`, from slice 4) | every lease released, then a new one for the same source | detached, content disposed, refilled, re-attached | kept with `keepState`; else defaults | untouched |
| Out-of-memory retry | the failed lease released, then a new one | cleared by the loader, kept | kept | untouched |
| Load aborted | the loader releases what it acquired; `session.close()` releases the rest | what the run added is removed | the run's writes stop | untouched |
| Clear cache | `host.closeAll()`, then the page reloads | — | — | — |
| Tab closed | the browser | — | — | — |


## 5. The lint rule

`import/no-restricted-paths` is already on, with two zones (the
pro-module fence and the Assist fence, `.eslintrc.cjs`). The layers are
more zones of the same rule.

**The table** (`tools/lint/layers.cjs`):

```js
// Low to high. A layer may import itself and anything listed before it.
const LAYERS = [
  ['base', ['utils', 'privacy', 'routes', 'net', 'OPFS', 'search', 'FeatureFlags.js', 'Filetype.js']],
  ['engine', ['engine']],
  ['model', ['model']],
  ['loader', ['loader']],
  ['session', ['session', 'workspace']],
  ['viewer', ['viewer']],
]
```

`layerZones()` emits one zone per lower-layer target. It bans all of
`./src` and excepts the layers at or below the target:

```js
{target: './src/engine', from: './src',
  except: ['./utils', './privacy', './routes', './net', './OPFS', './search',
    './FeatureFlags.js', './Filetype.js', './engine'],
  message: 'layering (design/tracks/open-t200/layering.md): engine may import only base, engine'}
```

**`src/workspace/` is a second session directory** (§2.2). Listing it
under `session` gives it the session zone, and lets `src/session/` and
`src/workspace/` import each other. It needs no allowlist entry: its one
import is its own `./modelPath`, and its importers are UI. Without it in
the table, `src/workspace/` would count as UI, and the first
`src/session/` file to import it (the `WorkspaceSession`, or the drawer's
surface reading a stored path) would be an upward import with an entry
it should not need. `session/edit/` is under `src/session/` and needs no
line of its own.

The UI is never listed. It is whatever is left, so a directory nobody
thought of (`src/app/`, a new feature folder, a root `.jsx`) is banned
from below by default. A first version of this design enumerated the UI
directories as `from`s, and an unlisted one would have passed.

**Where it goes in the config.** An override replaces a rule's options
(the comment at `.eslintrc.cjs:136` says why the two fences share one
rule). So the layer zones are a second override, after the fences',
matching production files only and repeating the fences' zones:

```js
{
  files: ['src/**/*.js', 'src/**/*.jsx', 'src/**/*.ts', 'src/**/*.tsx'],
  excludedFiles: ['src/export/pro/**', '**/*.test.*', '**/*.spec.*', '**/*.fixture.*',
    '**/__mocks__/**', 'src/tests/**'],
  rules: {'import/no-restricted-paths': ['error', {zones: [...fenceZones, ...layerZones()]}]},
}
```

Tests are left out: a test of a lower layer may reach up for a harness
(the store, a mock viewer). The fences still cover them through the first
override.

**The allowlist** (`tools/lint/layerAllowlist.json`) is a map from a
file to the upward imports it may still make:

```json
{
  "src/engine/engineModelLoad.js": ["src/loader/loadProgress.js"],
  "src/model/bvhBuild.js": ["src/loader/loadProgress.js"]
}
```

For each key, `layerOverrides()` emits one more override, `files:
[thatFile]`, whose zone adds exactly those files to its `except`. The
exception is a pair: that file, that import. A second file importing
`loadProgress.js`, or the same file importing something else from above,
fails.

**The ratchet.** Three checks, so the list can only shrink:

1. **A stale entry fails.** `src/layerBoundary.test.js` reads the
   allowlist and asserts every pair is still an import in the source. A
   slice that removes an import must delete its entry in the same PR.
2. **A new entry fails CI.** `tools/lint/checkLayerAllowlist.mjs`, a step
   of `main.yml`'s `build` job on pull requests (decided 2026-11-24, §9
   item 5: in `build`, though drafts skip that job), compares the file with
   the base branch tip's (on a PR, Actions checks out the merge into the
   base, so the tip is the PR's own change) and fails on any pair that
   was not there. Pairs are keyed by path, so moving an allowlisted file
   or its target without removing the import also fails: a move fixes the
   import or keeps the path. It prints
   the pair and this doc's section. A new upward import therefore fails
   `bun run lint` locally, and cannot be bought with an allowlist edit.
3. **The rule is proven to fire.** The same test lints virtual files
   through the repo's real config, as `src/assist/importBoundary.test.js`
   does for the Assist fence: an engine file importing the loader is one
   error with the layering message; a model file importing the viewer is
   one; a `src/workspace/` file importing the store is one; a
   `src/session/` file importing `src/workspace/` is none; a loader file
   importing the model is none; an allowlisted pair is
   none; the same file importing a second upward module is one. A rule
   that silently stopped firing would otherwise look like a codebase that
   obeys it.

**Run on the repo** (§10), as a prototype on today's directories at
`7cbc995d`, where the graph has 79 upward imports in 37 files:

| Run | Result |
|---|---|
| all of `src` (1,334 files), with the 79 pairs allowlisted | 0 errors |
| the same, with an empty allowlist | 79 errors in 37 files, the graph's count exactly |
| an allowlisted pair, linted alone | 0 |
| the same file with a second upward import | 1, on that line |
| another file making the allowlisted import | 1 |
| a downward import; a test file reaching up | 0; 0 |
| the Assist fence, after the layer override | still 1 |
| `eslint src`, wall clock, shared machine (first prototype, at `dfc342b9`) | 81 s without the zones, 86 s with them and the 37 per-file overrides |

**What it does not check:** a dynamic `import()` whose path is built at
run time (none below the UI today), a global reached without an import
(`window`, §6), and a call up through an injected callback, which is how
the seams are meant to work.


## 6. Headless

**How far.** The session layer, and everything below it, can be shown to
open an IFC and a STEP model under Node: index, spatial tree, a property
read, and geometry assembled into `session.root`, with no `window` and no
`document`. That is the claim worth a test, because it is the one the
"document session" needs
([reviews/2026-11-18-mvc-core-review-followup.md](../../new/reviews/2026-11-18-mvc-core-review-followup.md)).

**The test** (`src/session/headless.test.js`, `@jest-environment node`):

- it imports `src/session/index.js` and nothing from the UI;
- it opens `public/index.ifc` and `public/index.step` through
  `getModelSessionHost().open(key)` and `session.load(source)`. The
  source is a `File` held in memory, the path a browser without OPFS
  already takes (`inMemoryUploads.js`, `Loader.js:416–438`), so there is
  no fetch and no OPFS. The engine is in process: the in-process
  transport over real Conway, as `engine/engineCapture.test.js` already
  runs it on `index.ifc`;
- it asserts, for both files: the session reaches `ready`;
  `session.state.get('rootElement')` names the file's root; one property
  read of a known element answers with that element's record (an IFC
  element's `GlobalId`; a STEP product's name, since AP214 has no
  `GlobalId`); a ref resolves (`e<id>` on the IFC, an `o` occurrence path
  on the STEP); `session.root` holds at least one `BatchedMesh` with more
  than zero instances; `session.close()` releases the lease
  (`host.snapshot()` is empty);
- it asserts `typeof window` and `typeof document` are `'undefined'` at
  the start and at the end, so a module that defines them to get by fails
  it;
- it installs the BVH patches in `beforeAll` and restores them in
  `afterAll` (`installBvhPatches`, §2.2), as `batchedModel.fixture.js:104–119`
  patches and restores per test.

It can fail: importing `utils/location.js` anywhere in the graph throws
at import (`window.onhashchange`, `:9`), and `utils/event.js`'s reload
guard and a `gtagEvent` on the load path throw at call. Those are
today's three known offenders (§2.3).

**The static guard**, from the slice that creates `src/session/`
(before the run can pass): the esbuild metafile of `src/session/index.js`,
as `engine/engineWorkerImports.test.js` does for the worker, contains no
`src/store/`, `src/Components/`, `src/Containers/`, `src/viewer/`, no
`.jsx`, and no `react`, `react-dom`, `@mui` or `zustand`. For what is
still in the graph and should not be (the store through
`modelSession.js`, `utils/location.js`, `utils/event.js`), it asserts the
**exact set**: `expect(offenders).toEqual([...])`. A new offender fails
it, and so does an entry that has gone, so the slice that removes one
must delete it from the list. A guard that only printed the list could
not fail.

**As built in M1** (`src/session/sessionImports.test.js`): it walks the
metafile out from `session/index.js` and names each edge that crosses into
the UI, the viewer, React, MUI, zustand or a DOM-at-import module, so the
exact set is of edges, not files. On M1 it is the two store imports of
`modelSession.js`; `utils/location.js` is reached only through the store, so
it is not its own entry until something below the UI imports it. The run
itself (`headless.test.js`) is not committed: `session.load(source)` and
`getModelSessionHost()` do not exist until 3a, so a skipped test would name
an API nobody has written.

**When.** The guard lands with M1. The run goes green with 3a, the slice
that takes the store and `utils/location.js` out of the loader. Until
then it is committed skipped, naming #2031 on the line above (STYLE.md
§"Assertions must be able to fail", item 2).

**As built in 3a** (#2442): `src/session/headless.test.js` runs, green,
and the guard's exact set is empty. It differs from the sketch above in
four ways. It imports `src/session/index.js` for the host and
`LoadState`, and also the loader's `load`, the engine host and the model's
ref and batch helpers, which it hands the host (`configure({load,
engineHost})`): the session layer cannot import the loader's entry point
statically, because `Loader.js` reaches Sentry's React SDK through the
reporter, which `sessionImports.test.js` forbids, so a caller above
injects it, as CadView does. The engine is whatever `EngineHost` gives a
streamed load with no `Worker`: `spawnWorkerEngine`'s in-process fallback
over real Conway. The IFC leg resolves an `e` ref through
`model/batchedHighlight.js#resolveBatchedHighlight` and the STEP leg an
`o` ref through the batch's occurrence-path index; the IFC property read
checks `GlobalId`, the STEP one a product's name. And the three known
offenders were two: `utils/location.js` (guarded at import) and
`utils/event.js`'s reload guard (guarded at call); no `gtagEvent` is on
the path an in-memory upload takes. `constructUploadedBlobPath` reads the
origin off the route's own URL rather than `window.location`, the same
value in the page. About 6 s of Jest on this machine.

**What it costs.** About 15 s of Jest (a real engine init and two small
parses) and one rule for the lower layers: no DOM at module scope, and
call-time DOM use behind `typeof window`.

**What is not promised:**

- *Mesh formats under Node.* OBJ, STL, PDB and XYZ parse without a DOM.
  `GLTFLoader` needs one for textures and for Draco's script loader,
  splats need WebGL, and a GLB cache hit goes through `GLTFLoader`. The
  test covers the Conway path, which is the document.
- *The worker transport under Node.* The test runs in process.
- *A CLI or an MCP.* Not built here.

**Document session and view session.** The split stays open because the
session layer never needs a view to do its work: a `ModelSession` loaded
with no listener on its root is already the document half (engine,
state, refs, reads). A later split is `session.root` and `viewState`
moving to a view-session object; nothing below depends on a session
having a root except the loader's `ctx.root`, which a document-only load
can leave as a detached `Group` or skip by not pumping geometry
(`open` index-only, as a rehydrate does).


## 7. The slice plan

Thirteen slices. Each is green alone. Each is behaviour-neutral or
behind a flag with a kill switch and a static prod rollback, except two
that have no flag and say what they change: V and 1a. E2Es are
`describeMobileAndDesktop`, Chromium, and assert what was terminated or
collected, never a heap number: a worker's Playwright `close` event, and
a `WeakRef` cleared after `HeapProfiler.collectGarbage`
(`utils/gc.fixture.js`). Each new test is shown red in its PR's break-it
table.

| Slice | What | Allowlist | Neutral or flag | Size |
|---|---|---|---|---|
| M1 | move the model, the engine helpers and the Conway loader; `viewer/edit/` to the session; the lint rule | 79 → 55 | neutral | 63 files moved (68 with #2346's `viewer/edit/`), no logic lines |
| M2 | `viewer/tools/` → `src/tools/`; the eight app-level leaf files | 55 → 19 (measured 59 → 20, §3) | neutral | 28 production files moved (51 with tests) |
| V | delete the `?view=` rules stack | 19 → 17 (measured 20 → 18, #2318) | **no flag; three stated changes** (below) | about −500 lines, tests included |
| 1a | the `Engine` interface; `EngineSession` → `WorkerEngine`; `ConwayEngine`; one parse path; the Conway import rule | 17 → 16 | **no flag; the kill-switch path changes** (below) | ~1,200 + the rename |
| 1b | `EngineHost` at cap 1; the lease; the load-context adapter | — (three ownership guards) | neutral | ~900 |
| N | the `ifcAPI` identifier out of everything but `src/engine` | — | neutral | 250 lines in 21 files, mechanical |
| R | a reporter per load | 16 → 10 | neutral | ~500 |
| 2a | session roots; the load adds under `ctx.root`; root events | 10 → 8 | neutral | ~700 |
| 2b | `attach` / `detach`, view state, `disposeModelRoot`, the isolator's state port | 8 → 7 | neutral | ~800 |
| 2c–2e | theme in place; one viewer across switches; on by default | — | `singleViewer` / `disableSingleViewer` | ~600 |
| 3a | session state, the projection, `load(source, ctx)`; the headless run | 7 → 1 | neutral | ~900 |
| 3b | cap N under `workspace` | — | `workspace` + `disableBackgroundSessions` | ~900 |
| 4 | eviction that keeps the session; rehydrate | — | `disableSessionEviction` | ~800 |

Slices 5 (the ProjectsDrawer shows the states) and 6 (budget tuning) are
engine-worker.md §7 step 8's, unchanged.

**Order.** M1 → M2 → V → 1a → 1b → 2a → 2b → 2c–2e → 3a → 3b → 4. R
needs only M1 and can go beside 1a. N needs 1a and can go at any point
after it. The allowlist counts in the table assume the order of its
rows; R removes six entries wherever it lands, and the counts of the
slices around it shift by six if it lands earlier.

### M1. The mechanical move, and the lint rule

- **Builds:** `src/model/` (39 files from `viewer/`, one from
  `loader/`); 17 files into `src/engine/` (11 from `loader/`, 5 from
  `viewer/`, and `Components/Properties/propertyTable.js`); the three
  Conway load files and `export/glbGzip.js` into `src/loader/`;
  `loader/glbLog.js` to `utils/`; `Containers/modelSession.js` to
  `src/session/`; `viewer/edit/` (#2346's op log and applier, on main) to
  `src/session/edit/`; the two splits of §2.2 and `sizeClass` to `utils/`;
  `tools/lint/layers.cjs`, the allowlist, `checkLayerAllowlist.mjs`,
  `src/layerBoundary.test.js`; the headless static guard (§6).
- **Removes:** 26 of today's 79, and exposes 2 (`modelSession.js`'s
  store imports, upward once it is in its layer): 79 → 55. On `afe16dd0`
  the allowlist is 59, the four more coming from files added since (§3).
- **API changes:** none. Import paths only.
- **Proof it is neutral:** a script in the PR body: for every file that
  is not a pure rename, each changed line matches an import, an
  `export … from`, a `jest.mock(` path, a doc path, or a path string in
  one of the files that name source files by path. Those are listed in
  the PR: the static guards (`engineWorkerImports.test.js`,
  `renderOnDemandSources.test.js`, `batchedEditGuard.test.js`,
  `modelState.test.js`), the Jest setup and log-capture helpers under
  `tools/jest/`, `tools/esbuild/` (`build.js`, `vars.*.js`),
  `tools/glb/byteBudget.mjs`, and for M2 `tools/esbuild/assistEntry.js`
  and `netlify/functions/ai-chat.js`. The three splits are listed with
  the lines cut and the lines pasted. Every test passes with only its
  paths changed; no assertion changes. `bun run build-prod` and the
  Playwright suite run before the flip to ready, as for any PR.
- **`batchedEditGuard.test.js` names files by path** (model-edit.md
  §6.2). Its `ALLOWED` map lists `src/viewer/ifc/batchedEdit.js`,
  `batchedInstanceTables.js`, `batchedGeometryCapacity.js`, the builders
  and `buildBatchedConwayModel.js`, which M1 moves to `src/model/`; a
  path left behind makes the guard flag the moved file as a mutator
  outside the API. `viewer/display/colorMode.js` and
  `viewer/three/renderDemandHooks.js` stay where they are.
  `decorateBatchMeshes` (`buildBatchedConwayModel.js`) moves whole and
  unchanged: the guard allowlists its file as the one place that installs
  the side tables, and `batchedEdit.test.js` imports it.
- **One docstring:** `modelSession.js:221` calls the key "routes/modelIdentity.js's
  key"; the module is `modelIdentity.ts`. M1 moves the file and fixes
  the line, which this docs PR left alone so as not to start the full CI.
- **Tests:** `layerBoundary.test.js` (§5). Break-it: empty the allowlist
  and `bun run lint` reports the 55; add an import of the viewer to a
  model file and it reports one.
- **Rollback:** revert. It conflicts with every open PR that touches
  `viewer/` or `loader/`, so it lands when few are in flight; git follows
  the renames in most merges.
- **Size:** 63 production files and their tests renamed; import lines
  rewritten in their importers.

### M2. The UI-level files

- **Decided (owner, 2026-11-24):** `src/tools/` and `src/app/` as new
  top-level directories.
- **Builds:** `viewer/tools/` → `src/tools/`; `utils/dragAndDrop.js`,
  `utils/loader.js`, `utils/navigate.js`, `utils/shortcutKeys.js`,
  `utils/modelDisplayName.js` → `src/app/`; `privacy/modelActionTracking.js`,
  `privacy/subscriptionTracking.js` → `src/app/`; `OPFS/uploadLedger.js`
  → `src/connections/`; `engine/engineDevHook.js` and
  `useLegacyViewRulesNotice.js` to the UI.
- **Removes:** viewer → ui 20, base → loader 8, base → ui 8: 55 → 19.
  Measured: 59 → 20, with the two privacy leaves of §2.1 (3 more) moved
  too, and `uploadedFileName.js` left for 3a (§3, entry 20).
- **Proof, tests, rollback:** as M1. Split from M1 only for size:
  `navigate.js` has many importers.

### V. Delete the `?view=` rules stack

**Status: done (#2318).** The allowlist went 20 → 18 (entries 17 and 18).
Beyond the list below, the slice also took what the stack left dead:
`ShareIfcManager#parser` (an empty object only the views manager wrote),
`engineModelLoad.js#isWorkerEngineModel` and `LEGACY_VIEW_RULES_MESSAGE`
(the notice's), `hasLegacyViewRules`, `mainThreadEngineReason`'s `search`
argument, ShareViewer's module-scope `viewParameter`, and the store's
`customViewSettings` and its setter. And `navigate.js#isViewChange`, which
loaded the page for a link with another `?view=` because ShareViewer read
`view` at module load: with nothing reading `view`, such a link opens
in-app like any other. That is a fourth visible change beyond the three
above, folded in at the owner's call (#2360).

Decided on 2026-11-03 (engine-worker.md §8 item 7), and done in this slice.
Confirmed on 2026-11-24 (§9, item 3): delete it, with no replacement and
no flag. The owner: "it was old client work that never went anywhere".
The Widget API's `ChangeViewSettings` keeps answering success.

- **Builds:** removes `IfcViewsManager`
  (`Infrastructure/IfcElementsStyleManager.js`), `ViewRulesCompiler.js`,
  `IfcColor.js`, `ColorHelperFunctions.js`, `IfcCustomViewSettings.js`,
  `engine/legacyViewRules.js`, `useLegacyViewRulesNotice.js`,
  `MainThreadReason.VIEW_RULES`, `ShareViewer#setCustomViewSettings` and
  its `viewsManager`, and CadView's `[modelPath, customViewSettings]`
  reload.
- **Why before 2c:** `ShareViewer` builds it over
  `this.IFC.loader.ifcManager.parser` at construction (`ShareViewer.js:365`),
  which ties a page-lived viewer to an `IfcAPI` (2d). And 2c's "a
  view-settings change is applied in place" needs something to apply.
  Slices 1a and 1b do not need it, but 1a's import rule needs its two
  Conway imports gone (§4.1).
- **Not neutral, and not flagged.** It removes a feature that does
  nothing, and three things a user or a report can see change with it:
  1. a `?view=` link loads in the engine worker, not on the main-thread
     engine (`engineRoute.js`, `MainThreadReason.VIEW_RULES`);
  2. the load report loses its line `Engine: main thread (?view= rules
     need the main-thread engine)` (`REASON_TEXT`), and the snackbar
     notice from `useLegacyViewRulesNotice.js` goes;
  3. a Widget API `ChangeViewSettings` no longer reloads the model.

  The PR's Reported Conditions says so. Rollback is a revert.
- **Why it does nothing today:** that `parser` is an empty object
  (`ShareIfcManager.js:70–77`: "The mutations don't affect parse
  behaviour"). `IfcElementsStyleManager` does nothing but set four fields
  on it, and no file outside `src/Infrastructure/` reads `_rules`,
  `_overrideStyles` or the two functions it replaces. Both engines parse
  through Conway directly, the main-thread one too (`parseIfcWithConway`).
  So a `?view=` link and the Widget API's `ChangeViewSettings` already
  colour nothing, on either engine, though engine-worker.md §7.2 item 2
  routes `?view=` loads to the main thread so the manager can read them.
  Read from code and confirmed by the review; not run (§10).
- **Tests:** the Widget API handler still answers success;
  the `engineRoute` tests lose the `viewRules` reason; an E2E that a
  `?view=ch.sia380-1.heatmap` link loads in a worker.
- **Rollback:** revert.

### 1a. The `Engine` interface, `WorkerEngine`, `ConwayEngine`

One interface over both engines, before anything changes hands (§4.1).

**Status: built in #2373.** As planned, with one change from review: a
main-thread load parses into an engine of its own,
`ConwayEngine#forLoad` (a fresh engine of the viewer's make), not into
the viewer's. `close()` is terminal on every `Engine`, and a failed load
closes its engine, so parsing into the viewer's left it closed for the
next parse into that viewer (CadView's re-run after a failure, the Drive
auth retry). The viewer's `ConwayEngine` stays idle (the store-open probe,
the manager a GLB cache hit and a mesh model share), which is the shape
1b's lease and 2d assume. The allowlist went 18 → 17 (entry 7). The PSB
kill-switch numbers are in the PR.

- **Builds:**
  - the rename `EngineSession` → `WorkerEngine`, as its own commit;
  - `engine/Engine.js`: the interface as a typedef, and the event names;
  - `engine/ConwayEngine.js`: Conway's `IfcAPI` behind `Engine`. It takes
    over the open and the pump of `parseIfcWithConway`
    (`conwayDirectIfcLoader.js:131–590`), `captureWholeModel` and
    `makeRecapture` (`:593–780`), and the engine log level. It emits the
    worker stream's events, in the same tick and by reference;
  - `ShareIfcLoader#parse` on one path: its 16 `engineLoad !== null`
    forks go, and the three main-thread-only extras ask
    `engine.capabilities.recapture`;
  - the model half of `conwayDirectIfcLoader.js`
    (`decorateConwayDirectIfcModel`, `makeConwayDirectIfcManager`,
    `attachConwayDirectModelMethods`, `makeIndexedModelHandle`) written
    over `Engine` and moved to the model, with `model.engine` as the read
    handle and `model.ifcManager.ifcAPI` kept as an alias for slice N;
  - `ShareIfc` constructs a `ConwayEngine` where it constructed an
    `IfcAPI` (`:142`). It is still the viewer's until 1b;
  - the `no-restricted-imports` rule on `@bldrs-ai/conway/web-ifc`
    outside `src/engine`, with no exception, and the static grep for a
    dynamic import.
- **Removes:** entry 7. And the viewer, the loader and the model stop
  importing Conway's compat surface.
- **API changes:** `Engine`; `EngineSession` is `WorkerEngine`;
  `parseIfcWithConway` is no longer exported.
- **Not neutral on the kill-switch path, and not flagged.** The default
  path changes by a rename and by losing forks it never took. The
  kill-switch path (`?feature=disableEngineWorker`, the
  `disableEngineWorker` rollback) is rebuilt behind an interface, and it
  is the rollback for the worker, so it has no rollback of its own but a
  revert. What must hold, and is tested:
  - the model it builds, the tree and the properties are the worker
    path's;
  - the GLB artifact is byte-identical to the worker path's, as
    engine-worker.md §7.1 established for the two engines;
  - the report keeps its `Engine: main thread (…)` line;
  - an abort stops the pump at its next batch and lets the open run to
    its end (in-app-model-switch.md §4.5a);
  - the `IfcAPI` is still collected after a switch.
- **Tests:**
  - *Contract, `engineContract.test.js`* (node environment, real Conway):
    one suite, run against a `ConwayEngine` and against a `WorkerEngine`
    on the in-process transport, on `public/index.ifc` and
    `public/index.step`. For each of the four: `indexed` comes before the
    first `batch` and `done` comes last; `tree`, `properties` of a known
    element, `propertySets` and `itemsOfType` are deep-equal between the
    two engines; a STEP batch carries its occurrence paths on both;
    `close()` twice closes once. Red when one engine drops a field the
    other sends (shown by removing `occurrencePath` from `ConwayEngine`'s
    batch).
  - *Artifact identity:* the GLB artifact of `index.ifc` and of
    `index.step` through each engine has one SHA-256. Today that was
    checked by hand on PSB (engine-worker.md §7.1).
  - *Static:* `ShareIfcLoader.js` has no `engineLoad` fork and names no
    `IfcAPI`; the two guards of §4.1 (the lint rule on virtual files, the
    dynamic-import grep).
  - *E2E, the kill switch on both form factors, unchanged:*
    `engineRoute.spec.ts`, the `disableEngineWorker` legs of
    `modelSwitchMemory.spec.ts` (the `IfcAPI` collected),
    `engineModelLoad.spec.ts`, `navTreeAtIndex.spec.ts` and
    `stepPreviewPick.spec.ts`, and the mid-load abort. On the default
    path, every spec unchanged but for the renamed property
    (`ifcAPI.engineSession`, `modelSwitchMemory.spec.ts:182`).
  - *Measured, in the PR:* the PSB kill-switch load before and after
    (Geometry and Total, n=3), since the events add a call per batch.
- **Rollback:** revert.

### 1b. `EngineHost` at cap 1, and the lease

**Status: built in #2320's PR.** As planned, with these readings, each
settled by this section or §4.2:

- **No count eviction at cap 1 (owner, 2026-12-01).** At cap 1 a new
  `acquire` leaves another owner's lease alone. §4.2's net is the
  same-owner, same-model supersede; "a session evicted at cap 1 closes
  itself" needs the session's `onEvict` handling, so count eviction moves
  to 3b with it (engine-worker.md §8.1 item 14). The session host's close
  before the next load acquires is what keeps one live owner, as in
  Phase 1a.
- **The route is the host's.** `acquire` takes `isStreamed` (the load
  feeds a streamed build) and asks `engineRoute.js`, so the loader passes
  data and never a kind. A main-thread load gets a `ConwayEngine` the host
  makes per load, with the page's wasm path (`host.setWasmPath`); 1a's
  `ConwayEngine#forLoad` folded into that.
- **`closeAll` closes the counted engines only.** A main-thread engine
  holds no sync handle, so the viewer build's idle lease stays, as
  `closeAllEngineSessions` left the viewer's engine.
- **The open reply carries `entryPath`** (additive, no protocol bump), and
  a `WorkerEngine` keeps it, so `whenEntryFree` narrows a lease from its
  hint to the entry the engine opened.
- **`heldSourceBytes` waits for 3b.** At cap 1 there is no budget, so the
  snapshot's estimate is wasm plus the allowances only.

- **Builds:**
  - `engine/EngineHost.js` (`acquire`, `whenEntryFree`, `closeAll`,
    `limits`, `snapshot`, `mayKeepInBackground`), `engineBudget.js`
    (constants only),
    `utils/backgroundSessionsMode.js` with `disableBackgroundSessions`
    declared and nothing widening the cap;
  - `OPFS/entryGate.js`, awaited by `OPFS/utils.js`'s mutators;
  - `ModelSession#leases` and its engine port; `beginLoad` releases the
    previous run's leases (§4.2: the theme reload and the authed retry
    run again in the same session);
  - the load-context adapter in `Loader.js` (§4.3), with `ctx.engine`
    real: `ShareIfcLoader#parse` → `createEngineModelLoad({format,
    acquire})`, whose out-of-memory retry releases and re-acquires;
  - `ShareIfc` loses `engineLoads`, `trackEngineLoad`, and the engine
    half of `dispose`. Its `ConwayEngine` is a `mainThread` lease that
    `Containers/viewer.js#initViewer` acquires and `disposeViewer`
    releases: the same lifetime as today, one per viewer build, owned by
    the host;
  - `ProfileControl.jsx`'s Clear cache calls `host.closeAll()`;
  - the dev hooks, outside production builds:
    `window.__bldrsEngineHost.snapshot()`, and `engineDevHook.js`, which
    spawns an engine of its own today (`:38`, used by
    `engine/engineSession.spec.ts`). It acquires through the host as
    owner `devHook` with `isUncounted: true`, a test-only flag that keeps
    it out of the count and the budget, so a spec's extra engine does not
    close the model on screen at cap 1.
- **Removes:** the three ownership violations of §3. No allowlist entry.
- **API changes:** `spawnWorkerEngine` is the host's alone and
  `closeAllEngineSessions` is gone; `createEngineModelLoad` takes
  `acquire` for `spawn`; `Loader.load` gains `options.engine`.
- **Neutral, with one stated difference:** an OPFS write of an entry now
  waits for an engine holding it to close. Today it meets the lock and
  the load falls back to the network (engine-worker.md §7 step 4). The
  difference is a wait of at most 1 s where there was a fallback. Nothing
  that starts an engine waits for a close, as today (§4.2).
- **Tests:**
  - *Unit, `EngineHost.test.js`* (a fake `Engine`): a lease released
    twice closes its engine once; `closeAll` resolves after every
    polite close; `whenEntryFree` waits for a sync-handle close and gives
    up at `ENGINE_CLOSE_TIMEOUT_MS` (red with the await dropped), and
    matches a lease that has an `entryHint` and no `open` reply yet (red
    with the hint ignored); `acquire` for an owner and `modelKey` that
    already hold a lease releases that lease and does not await its
    close, and leaves another owner's alone (red if it waits: the fake
    engine's close never settles; red if it releases the other
    owner's); a released lease has no `engine` and is not in
    `snapshot()`; the predicate's reasons and their order, the static
    rollback beating `?feature=workspace`.
  - *Unit, session:* a second `beginLoad` releases the first run's lease
    (red with that line removed: `snapshot()` shows two). A nested load
    of two engine-backed children holds two leases and `close()` releases
    both, over `Loader.bldNested.test.js`'s mocked assembly with a fake
    engine port (red with the port recording only the first lease, which
    is what `bindEngine` does today).
  - *Static guards:* `viewer/ifc/ShareIfc.js` constructs no engine and
    closes none; only `EngineHost.js` imports `spawnEngine.js` or
    constructs a `ConwayEngine`; no production file outside `src/engine`
    reads a lease's or an engine's `kind`.
  - *E2E:* `modelSwitchMemory.spec.ts` and the step-A mid-load cases,
    unchanged; a new leg A → B → C with exactly one
    `worker` lease in `snapshot()` (the viewer build's idle `mainThread`
    lease is the other row) and one live engine worker after each open,
    and A's and B's model `WeakRef`s cleared; **a theme toggle after a
    finished load**: one engine worker `close` event, then exactly one
    live worker and one `worker` lease, and the model drawn again (red
    without `beginLoad`'s release: two leases). No `.bld` E2E: the repo
    has no `.bld` fixture with engine-backed children, and the unit test
    above covers the ownership; one is worth adding with a fixture when
    `.bld` is next touched.
- **Rollback:** revert. The Phase 1a rollback (`disableSpaModelNav`)
  covers a regression in it.

### N. The `ifcAPI` name, out of everything but the engine

The import rule of 1a stops a file naming Conway's package. It does not
rename what Share calls the thing.

**Status: built in #2416.** As planned, with these choices. The
builders take `geometry`, the `GeometrySource` typedef in `engine/Engine.js`
(the three calls they make and no others). A load reads its engine through
`engineLoad.reads` (`engineModelLoad.js#makeLoadReads`, the old alias
renamed), which is itself a `GeometrySource`; no model keeps it.
`ifcManager.ifcAPI` is gone from a live model: `assembleBatchedModel`,
`decorateConwayDirectIfcModel` and `makeIndexedModelHandle` lost their alias
parameter, and what a reader took from the alias it now takes from
`model.engine` (`propertiesApi`, `release`, `summary`, which
`engineModelLoad` sets from the `done` packet). The viewer's shared
`ShareIfcManager` (a cache hit's and a mesh model's) is made by
`ConwayEngine#makeManager`, so `ShareIfc` no longer holds Conway's object.
The static test is in `engine/conwayImportBoundary.test.js`, over production
code (tests and fixtures, which still build `ConwayEngine({ifcAPI})` stubs,
are outside it).

- **Builds:** the model's builders take `geometry` (a `GeometrySource`)
  where they took `ifcAPI` (`incrementalBatchedBuilder.js`, the three
  `flatMeshTo*.js`, `buildBatchedConwayModel.js`, `IfcInstanceMap.js`,
  `IfcItemsMap.js`); readers use `model.engine`; the
  `model.ifcManager.ifcAPI` alias goes; a static test fails on an
  `ifcAPI` or `IfcAPI` identifier in code outside `src/engine` (a comment
  may still cite Conway's class).
- **Size:** `ifcAPI` is on 250 production lines in 21 files, 19 of them
  outside `src/engine`.
- **Neutral:** a rename, proven as M1 is.
- **Not in it:** the wider `Ifc*` naming of things that are no longer
  IFC-only (`ShareIfc`, `IfcIsolator`, `viewer.IFC`, `ifcManager`: 134
  lines in 24 files for the last alone). §8.
- **Rollback:** revert.

### R. A reporter per load

- **Builds:** `LoadReporter` instances owned by `LoadJob`; `ctx.report`;
  the engine and the model take callbacks; `activeReporter`,
  `loadSerial`, and the module-level `report*` functions are deleted;
  the reporter's store writes go through its sink; `consoleTee.js`, the
  page's one console patch (§4.4);
  `reportOpfsSourceCondition.js` moves to the loader.
- **Removes:** entries 1–6.
- **Neutral:** the report text and the Sentry and GA output (fingerprints,
  levels, tags) are unchanged, apart from a background reporter carrying
  its own `load.phase` on its own captures (§4.4). #2247's remount fix
  holds by construction instead of by an `=== activeReporter` check.
  `tests/e2e/loadReport.test.js` is unchanged. `loadProgress.test.js`
  changed its call shape and nothing it asserts: it was written against
  the module-level functions this slice deletes, so "unchanged" could not
  hold beside "deleted". Decided on 2026-11-25 (the coordinator, telling
  the owner, who may overrule it): the bar is the output, and the test's
  "unchanged" was only a device for proving it. Its expected values and
  mock assertions, extracted from main's file and the slice's, are the
  same multiset except in the tests that pinned the singleton itself
  (`loadReportToken`, `currentLoadSerial`, `getLoadFailureInfo`'s serial,
  "no active load"), which are rewritten per reporter and are part of the
  slice's evidence. The slice's PR shows the extraction and how to rerun it.
- **Tests:** two reporters at once keep their lines apart, each ending
  only itself (red with a shared instance); a left reporter that ends
  after the next has begun leaves the next one's console tee in place, so
  a `console.warn` after it still lands in the next report's warnings
  (red with each reporter restoring its own saved originals, as
  `restoreConsole` does today); the hang watchdog of a paused reporter
  does not fire; a background reporter's Sentry capture carries its own
  `load.phase` and not the foreground's.
- **Rollback:** revert.

### 2a. Session roots

- **Builds:** `session.root`; `ctx.root`, with everything a load adds
  going under it (the preview group, the streaming batches, the model);
  the streaming selection on `root.userData`; `model/loadEvents.js` and
  the viewer's follow (`viewer/loadFollow.js`), which takes the camera
  work and the `#c:` test out of `ProgressiveLoadSession` and
  `ShareIfcLoader`. The viewer is still
  built per open, and the root is added to its scene at the start of the
  load. Three things have to change with it, or the rule does not hold:
  - **`ShareIfc#addIfcModel` stops adding to the scene.** It pushes to
    the two registries and does `getScene().add(ifcMesh)`
    (`ShareIfc.js:204–208`), which would re-parent a model out of its
    root. In 2a it registers only; the model is already under the root.
    (Registering at attach, not at load, is 2b.)
  - **Every camera fit names its target.** `fitModelToFrame()` and
    `fitCameraLimitsToModel()` with no argument frame the last scene
    child (`orbit-control.js:67`, `context.js:251`), and the root, added
    at load start, is no longer last once the isolator's subsets and the
    clipper's arrows are appended (`IfcIsolator.js:379`,
    `MeshClipper.js:152`; the `TODO(#1561)` at `orbit-control.js:64` says
    as much). The load's own fits already pass the model
    (`modelPlacement.js`). The no-argument default becomes the viewer's
    current root; `ViewCube.jsx:201` is the one production caller.
  - **A splat's `SparkRenderer` stays where it is until 2b.** It is added
    straight to the scene (`splats.js:160–163`) and is a renderer helper,
    not model content. The test below allows it by name.
- **Removes:** entries 8 and 9.
- **Neutral.** What users see is unchanged.
- **Tests:**
  - *Unit:* after a load of an IFC, a STEP and a GLB, the scene's
    children are the viewer's own and exactly one root (red if the
    preview group goes to the scene; red with `addIfcModel` still adding
    to the scene); a root with no listener gets no camera call and no
    paint request (a counter on a fake `RenderDemand`); the no-argument
    fit frames the root with a subset appended after it (red on the
    last-child default).
  - *E2E, unchanged:* `modelSwitchMemory.spec.ts`,
    `markerModelSwitch.spec.ts`, `openPerOpen.spec.ts`,
    `windowedPreview.spec.ts`, `stepPreviewPick.spec.ts`, the camera-follow
    and `#c:` permalink specs.
- **Rollback:** revert.

### 2b. Attach and detach

- **Builds:** `viewer.attach` / `detach` with `viewState`;
  `disposeModelRoot` and `root.userData.view` (the splat renderer moves
  onto it); the isolator's `statePort`; `ShareIfc`'s registry filled at
  attach; window handlers bound by the caller at attach. A switch still
  builds a new viewer, then attaches the new session's root.
- **For `ModelSession#reload`** (§4.6), which slice 4 builds: detach,
  `disposeModelRoot` of the root's content, and an attach of the same
  root once it is refilled, with no viewer rebuilt between them.
- **Removes:** entry 10.
- **Neutral.**
- **Tests:**
  - *Unit:* `disposeModelRoot` disposes every geometry, material and
    texture under a root and nothing outside it (a second root's stay);
    detach then attach restores the camera, planes, hidden and selected
    sets exactly; a splat root's `view.attach` runs once per attach;
    detaching a root, disposing its content, refilling it and attaching
    it again leaves one root in the scene and the camera where it was
    (the viewer half of `reload`).
  - *E2E, unchanged:* the memory, marker, cut-plane, isolation and
    splat specs.
- **Rollback:** revert.
- **As built** (#2324): §4.6 "As built in 2b" has what differs from the
  sketch. The root's content is freed by its session
  (`ModelSession#close`, and `ModelSession#dropScene()` at each run's
  start, which slice 4 grows into the dormant drop above by releasing the
  leases too), after `closing` lets the binder detach it; a
  viewer's dispose detaches what it shows and frees only its own things
  (`IfcContext#dispose` no longer disposes the registered models). The
  window handlers moved from `ModelSession` to the binder, so the session
  layer writes nothing to `window`. There is no splat Playwright spec; the
  splat view's lifecycle is pinned by `loader/splats.test.js` and
  `viewer/rootAttachment.test.js`.

### 2c–2e. One viewer for the page

As engine-worker.md §5.2a's 2b–2d, renumbered, with two changes:

- **The main-thread engine route uses the one viewer too** (decided,
  owner, 2026-11-24, §9 item 2). #2244 kept a
  viewer per open there so the `IfcAPI` could stay in the viewer. It is
  now a leased `ConwayEngine` (1b), and 2d moves its acquire from the viewer build
  to the load (§4.1), so nothing ties it to a viewer. It stays cap 1: an
  in-process engine is closed on every switch.
- **`viewer/singleViewerMode.js` is `utils/singleViewerMode.js`**, a flag
  predicate like `utils/spaModelNavMode.js`, so the cap predicate can
  read it from below the viewer.

2c: a theme change sets the background and the look in place, under
`singleViewer`. 2d: one viewer across switches. 2e: on by default, with
`disableSingleViewer` the kill switch and the static rollback. Their
E2Es are §5.2a's, plus: StrictMode's double mount builds one viewer and
attaches once (a counter in the dev hook); `renderer.info.memory` after
A → B equals a fresh page's B.

- **As built in 2c** (#2325): `utils/singleViewerMode.js#viewerPerOpenReason`
  (rollback, flag off, kill switch, in that order) with `singleViewer` and
  `disableSingleViewer` in `FeatureFlags.js`; `backgroundSessionsMode.js`
  returns `NO_SINGLE_VIEWER` after `PAGE_LOADS`, so either form of
  `disableSingleViewer`, and the flag being off, forces cap 1. Until 2d
  the flag changes only what a theme change does: a switch still builds a
  viewer, and with the flag on and `workspace` the cap predicate says
  `on`, which nothing reads as more than one model until 3b (which
  removed the `IS_CAP_N_BUILT` constant this said waited for it: the cap
  is now `EngineHost#limits().maxLiveOwners`). §4.6 "As built in 2c" has the viewer side. The E2E is
  `Containers/themeInPlace.spec.ts`; it adds a mid-load leg, with and
  without `disableSpaModelNav`: with a viewer per theme change and that
  kill switch, a theme change mid-load left the load streaming into the
  disposed viewer, where `placeModelInScene` threw and the model never
  came up (recorded on #2315). One viewer removes that path; the flag-off
  path is unchanged.
- **As built in 2d** (#2325): §4.6 "As built in 2d" has the viewer side.
  The main-thread lease moved as §4.1 says, under the flag only:
  `initViewer` acquires no idle engine (so a worker-route page has no
  `IfcAPI`), `Loader.js#canOpenFromStore` asks the host for the build's
  `openStream` (`EngineHost#opensStream`), a mesh model or GLB cache hit
  gets a manager of its own (`ShareIfcManager.js#makeMeshModelManager`),
  and a pick on a non-batched mesh asks the picked model's manager. The
  main-thread engine route keeps the one viewer: `modelSwitchMemory.spec.ts`'s
  `disableEngineWorker` leg passes unchanged with `singleViewer` on, as do
  its `/v/u` remount and mid-load legs. The E2E is
  `Containers/singleViewer.spec.ts` (A → B → C after a cut plane, and
  after an isolation, in A; context loss), and `viewerInit.spec.ts`
  counts one build and one attach per page load under StrictMode
  (`viewer/viewerCounts.js`, `window.__bldrsViewerCounts`). WebGL context
  loss: three's restore brings everything back in place (the scene draws
  and picks after `WEBGL_lose_context`'s restore), so the §8 fallback was
  not built; a context still lost at the next open is given up there and
  that open builds a viewer (`keptViewer`), as a viewer per open did.
- **As built in 2e** (#2325): `singleViewer` is `isActive: true` in
  `FeatureFlags.js`. `?feature=disableSingleViewer` is the session's kill
  switch and `disableSingleViewer: true` the prod rollback, read first and
  from the static flag alone, so no link that still names `singleViewer`
  keeps one viewer; either one builds a viewer per open and per theme
  change, and forces cap 1 (`off:noSingleViewer`). `singleViewerMode.js#viewerMode`
  gives the mode as a closed string, and every load sets the Sentry scope
  tag `model_viewer` beside `model_open` and `model_nav`
  (`utils/reportModelOpen.js`): `kept` when the load's viewer had shown an
  earlier open's root (`ShareViewer#isKeptFor`, which holds the first root
  weakly), `built` when it had not, `per-open:<reason>` otherwise. The
  burn-in ran the whole Playwright suite and Jest on the default. Specs
  that named `?feature=singleViewer` dropped it; specs of a viewer per open
  or per theme change (the theme-rebuild legs of `themeInPlace.spec.ts`,
  `openPerOpen.spec.ts` and `modelSwitchMemory.spec.ts`, `markerRebind.spec.ts`,
  `viewerInit.spec.ts`'s second leg, the viewer-per-open legs of
  `modelSwitchMemory.spec.ts`) now name `disableSingleViewer`, so the
  rollback stays covered. It found three bugs a viewer per open had hidden,
  each something keyed on the viewer that meant "this open":
  - `Containers/SelectionHashWriter.jsx` keyed "the model this viewer
    became ready at" on the viewer, so with a kept viewer it kept the
    page's first model file and wrote no `#sel:` for any model opened
    after it; a multi-selection there fell back to the path's one row at
    the next hash write (`exportGlb.spec.ts`'s assembly test, which opens a
    STEP after `index.ifc`). It is keyed on the store's model now, held
    weakly.
  - `Components/Camera/CameraControl.jsx` started the live camera link per
    camera-controls, with the open it was started for as its write guard,
    so with kept controls the link stayed the first open's and refused
    every `#c:` write after a switch (`spaModelHistory.spec.ts`). It starts
    over per open (`modelPath`) now, as a new viewer's controls made it.
  - `Components/ElementsControl.jsx` showed Isolate, Hide and Clear when
    the selected element's properties were not `null`. A mesh model's
    element has none: the viewer's idle engine answered `undefined` for it,
    which passed; with no idle engine the answer is `null`, and a selected
    ADF tooth had no Isolate (`loader/adf.spec.ts`). The buttons follow the
    selection's ids now, and Isolate and Hide also wait for `isModelReady`:
    a pick on a load's preview selects before the isolator has a model.
    `IfcIsolator#isolateElementsById`, `#isolateOccurrences` and
    `#hideSelectedElements` now do nothing with no model, which also covers
    the I and H keys while the next model loads into the kept viewer (a
    viewer per open was disposed then, which stopped them; review of
    #2438).
  After it landed, the owner found a fourth (Samples in order, then Back to
  the jet engine: seen from below and behind, its cutaway turned away):
  the camera. `OrbitControl#fitModelToFrame` and the load's follow keep the
  camera's direction and only dolly it, so a model's view direction is the
  camera's at attach, which a new viewer's home pose had always set; a kept
  viewer framed each open from wherever the last model, or a `#c:` link,
  left it. Attach with no view state now puts the camera home
  (`IfcCamera#goHome`: pose, zoom, dolly range, clip planes) unless a `#c:`
  link pins it (`viewer/rootAttachment.js`); `viewer/openFraming.spec.ts`
  checks Back to a STEP and to an IFC after the other was left at a link's
  pose.
  The E2E
  for the way back is `singleViewer.spec.ts`'s last describe: the kill
  switch, and the rollback set in the page (`window.__bldrsStaticFlags`,
  test builds only) over a `?feature=singleViewer` link, each build a
  viewer at the next switch, dispose the old one, and report cap 1.

### 3a. Session state, the projection, `load(source, ctx)`

- **Builds:** `session/modelState.js`, `modelStateFields.js`; the
  page-level `ModelSessionHost`; `LoadJob#set` writing session state;
  `store/modelProjection.js` (the middleware and `bindSession`);
  `ctx.state` and `ctx.env`; the store out of `Loader.js`,
  `glbArtifactPublish.js` (its `generation` goes: a run that is not
  current writes nothing) and `bldrsElementProperties.js` (its alert
  becomes a `report` call the UI shows); `cacheWriteOwner`,
  `loadingUiOwner` and `pageHost` go; the signature flip; the headless
  run un-skipped; `session.edits`, the session's edit log (`appliedOps`,
  the cursor, the inconsistent flag; §4.5), with `store/EditSlice.js` as
  its projection.
- **Removes:** entries 11–16. The allowlist is then entry 19 alone.
- **Notes, agreed with the Conversational CAD session (2026-11-24):**
  - *The per-model guard is opt-in.* Slices declare their per-model
    fields (`store/modelState.js` composes `ifcModelState()`,
    `navTreeModelState()` and `browserModelState()`), and only declared
    fields are projected and reset. `WorkspaceSlice`'s fields (the
    projects, the ungrouped models, the drawer's width and expanded
    rows, `workspaceCapture`) are per workspace, not per model: they stay
    out of `modelStateDefaults()` and survive a switch.
  - *#1704 deletes fields.* It removes `selectedAnchorIds` and
    `setSelectedAnchorIds` from `NavTreeSlice`, folding the anchor set
    back into `selectedElements`
    ([#1704 comment](https://github.com/bldrs-ai/Share/issues/1704#issuecomment-7146454729)).
    3a does not migrate them into per-model state. If #1704 has not
    landed when 3a starts, 3a leaves them where they are.
  - *The key* is `modelIdentity` (§4.5a), and 3a adds its tripwire.
  - *The path* comes in with the key: `ModelSessionHost#open(modelKey,
    {path})`, and CadView's call (`CadView.jsx:2598`) passes
    `modelPathFromPathname(location.pathname)`. 3b's drawer list reads
    it as `session.path`.
- **Neutral at cap 1.** The store holds what it held, written through
  one more function.
- **Tests:**
  - *Unit:* a store `set` of a per-model key lands in the bound session's
    state and the store in one notification; with no session bound it is
    a plain `set`; `bindSession(B)` after A shows B's fields and none of
    A's (every key of `modelStateDefaults()` is checked, so a key added
    later is covered); a background session's `job.set` reaches its state
    and not the store (red with the middleware writing through);
  - *Unit, the left session keeps its state (§4.5):* with A bound and
    every key of `modelStateDefaults()` set to a value that is not its
    default, `unbindSession()` leaves `A.state.all()` equal to a copy
    taken before, and so does `bindSession(B)` straight after A; the
    store shows the defaults, then B's fields (red with the reset or
    the bind written through `store.setState` while A is still `bound`,
    which is how the first draft read). After `unbindSession()`, a
    `useStore.setState` of a per-model key changes the store and not A
    (red with `bound` left set).
  - *Static:* no file under `src/loader`, `src/session`, `src/model` or
    `src/engine` imports `src/store` (that is the lint rule with the
    entries gone).
  - *Unit, the key (§4.5a):* the tripwire in
    `routes/modelIdentity.test.ts`, three legs (GitHub, `local-only`
    upload, bare `filepath`).
  - *Unit, the path:* `open(key, {path})` records `session.path`; a
    second `open` of the same key from the same route with element
    segments keeps it (red with `path` not passed through: `null`).
  - *Unit, the edit log:* an op applied in A, then a bind of B, then a
    bind of A again shows A's `appliedOps` and cursor in `EditSlice`,
    and B's log is empty (red with the log left in the store).
  - *Headless:* §6's run.
  - *E2E, unchanged:* everything. The remount legs of
    `modelSwitchMemory.spec.ts` (`/v/u` ↔ `/v/p`) are the ones that
    exercise the page-level host.
- **Rollback:** revert.
- **As built** (#2442). What the spec named is built as written:
  `session/modelState.js` (`ModelState`: `get`, `all`, `has`, `set` →
  the changed keys, notifying once with only those, `subscribe`),
  `session/modelStateFields.js`, `store/modelProjection.js`
  (`withModelProjection`, `bindSession`, `unbindSession`), the page's
  `getModelSessionHost()` with `bindView`/`leaveIfBound` for CadView,
  `LoadJob#set`/`get` as `ctx.state`, `ctx.env` (`isOpfsAvailable`, the
  recents ledger), `session.load(source)`, `session.path`,
  `session.edits`, and `load(source, ctx)` with `loader/loadContext.js`
  making the context. Where the spec was silent or the code disagreed,
  decided by the section's intent:
  - *`isModelLoading` and `snackMessage` are per-model fields*
    (`loadingModelState()`), which is what "`loadingUiOwner` goes"
    needs. A new session starts with its overlay up (§4.5's `loadState`
    starts at `loading` too), so a switch whose left run must unwind
    before the next begins is covered by the overlay, as the left run's
    page-wide one covered it before. One visible difference: a snackbar
    line that is not a load's (a copy confirmation, say) up at the
    moment of a switch is cleared by the bind.
  - *A forget resets what a load brings up, not the loading UI or the
    edit log* (`loadedModelState()`), as `resetModelState` did before:
    `modelStateDefaults()` is that plus `loadingModelState()` and
    `editModelState()`, and the projection's unbind writes all of it.
  - *The edit log's backend fields are per-model too*: `editContext` and
    `editLogBackend` with `editLog`, `isEditInconsistent` and
    `editInconsistency`, so EditSlice's same-backend rule holds per
    session.
  - *The forget reads the left model off the left session.* The bind
    happens before `onForget`, so the store shows the new session by
    then; `onForget({isSwitch, left})` hands the view the left session,
    whose state says whether its tree was up at its index (CadView's
    selection funnel needs it).
  - *The kill switch keeps its store.* Under `disableSpaModelNav` a bind
    makes the new session take the store's present per-model fields and
    a leave writes no defaults (`storeProjection`), so a switch there
    changes only what CadView's partial forget did before (§4.5a of
    in-app-model-switch.md).
  - *`isCacheWriteInFlight` goes down at the start of the next run of
    the same session* (`ModelSession#beginLoad`), in place of
    `cacheWriteOwner`: the previous run's writer can no longer clear it,
    since its run's state writer drops the write.
  - *`ctx.hooks.onProgress`* is a field the spec did not list. A nested
    load's progress is dropped, as it was, and the tests that read
    progress events pass one; the page's loads report through
    `ctx.report`.
  - *`ctx.viewer` stays* as a legacy field, until the loader builds its
    own loaders (§4.3's table): the IFC loader the viewer holds, the
    mesh-model manager, `ifcLastError`, the renderer's limits. With none
    (headless) the loader makes its own `ShareIfcLoader`.
  - *The session layer is given `load`.* It cannot import `Loader.js`
    statically: the reporter reaches Sentry's React SDK, which the
    session guard forbids. `ModelSessionHost#configure({load})`, set by
    `useModelSessionHost` and by the headless test.
  - *A `.bld` assembly's objects keep OPFS on.* `ctx.child` keeps the
    parent's signal, reporter and recents, and sets `isOpfsAvailable`
    true. Before 3a BLDLoader passed `() => {}` in that position, which
    is truthy, so an assembly opened without OPFS (an external URL, an
    upload) has always had its objects use OPFS. Kept for neutrality and
    noted as a finding: whether an object should take the assembly's
    value is a decision of its own.
  - *`constructUploadedBlobPath`* reads the origin off the route's own
    URL, which `processFile` resolved against the page's origin, rather
    than `window.location` (§4.3: the loader no longer parses
    `window.location`; §6). A path that is already a `blob:` URL (a
    signed-in Drive file, CadView's object URL) is returned as it is: the
    page's origin used to hide that `new URL` gives it no hostname (codex
    on #2442).
  - *A session is reused only under the view that opened it.* A remount
    across route families binds the next view, whose first open is of the
    store's model key, the left model's, before the route's own lands.
    Taking the left view's session over would run it again while the
    store still showed its model, so `ModelSessionHost#open` makes a new
    session there, as each view's own host did before 3a. And since the
    left session is now closed inside that commit, by CadView's effect,
    `ResidencyControl` (the model's `session/display/modelDisplay.js`
    since #2613, which never measures a freed scene) built its controller
    only for the model the store showed when its effect ran: its render's model can be the one just
    freed, and measuring those batches threw out of the commit and took
    the tree down (found on #2442 by the signed-in Drive E2E,
    `GoogleDriveConnect.spec.ts`, which now loads a picked file to ready).
    For the same reason CadView replays a load superseded mid-flight only
    while it is mounted: an unmounted view replaying its own model through
    the page's host would close the session the next view opened (round 2
    of review on #2442).

  Tests as specified: `store/modelProjection.test.js` (the unit legs and
  the edit log), `session/modelSession.test.js` (a background session's
  `job.set`, the path, the page host's bind and leave),
  `routes/modelIdentity.test.ts` (the tripwire's three legs, each on the
  route with its segments and on what `modelPathFromPathname` gives),
  `layerBoundary.test.js` (the static leg, read off the source), and
  `session/headless.test.js` (§6, "As built in 3a"). The loader's tests
  call `load(source, ctx)` through `loader/load.fixture.js#loadForTest`,
  which maps the positional shape they were written in, so each call
  site still says only what its test varies.

### 3b. Cap N under `workspace`

As engine-worker.md §7 step 8's item 3, on the lease API. It also owns
count eviction, with the session's `onEvict` handling, at every cap
including 1: slice 1b builds none (owner, 2026-12-01; engine-worker.md
§8.1 item 14). Its
prerequisites are now earlier slices: per-load module state (R, 2a, 3a),
the session's own state (3a), one viewer on by default (2e).

One addition, from render-on-demand. Two page-wide things would make a
background session paint the foreground viewer, and a paint of a large
foreground model is over 33 ms (`EXPENSIVE_PAINT_MS`):

- `installSceneHooks` (`renderDemandHooks.js:72`) patches three's
  prototypes: every `Object3D#add` and every `BatchedMesh` mutator asks
  for a background paint, whichever scene the object is in;
- the model asks directly: `requestPaint()` reaches every live
  `RenderDemand` (`renderDemand.js:167, 181–185`), and
  `ResidencyController.js:658` and `sceneGraphVisibility.js:158` call it.

So the session does all work on a detached root (assembling its batches,
a residency or visibility change an assistant tool makes to a background
model) inside `utils/paintRequest.js#withoutPaintRequests(fn)`. It is a
synchronous scope with its own counter, checked by all three asks.
`runPaint`'s `paintDepth` is not enough: it silences
`requestBackgroundPaint` only (`renderDemand.js:209–215`).

A second addition: the scene count (§4.5, "The scene count is the
session host's"). `ModelSessionHost#open` counts the sessions holding or
building a scene and, past `limits().maxScenes`, closes the least-loss
background one before the new load acquires. Without it a mesh model,
which holds no lease, is closed by nothing, and ten switches between
GLBs keep ten scenes.

A third: the drawer's surface (§4.5, "The drawer's surface"):
`ModelSessionHost#sessions()` and `#subscribe`, and `open`, `close` and
`foreground` by key, which the Conversational CAD session's drawer
stories consume. It is built here because before cap N the list holds
one session; the drawer UI is theirs. With it, the drawer's
`workspaceCapture` workaround can retire.

- **Tests,** beside that slice's:
  - with A in the background and held at its pump, releasing it
    assembles its batches and the foreground `RenderDemand` records no
    paint request of any of the three kinds from them (red without the
    scope; red with the scope built on `paintDepth`, for a
    `requestPaint` from A's `ResidencyController`);
  - *restore:* a selection made in A, then in B, is A's again on return,
    with A's `#sel:` term; and the same walk with a hidden element and a
    display override in A (its `#d:` term), which B's bind and A's unbind
    must not have reset (red with §4.5's reset reaching the left
    session);
  - *Unit, the scene count (`ModelSessionHost.test.js`):* with
    `maxScenes: 2`, three mesh sessions opened in turn leave two
    sessions with a root, and the first closed with its root disposed
    (red without the count: three roots, because a session with no
    lease is never evicted); a ready session with an artifact is chosen
    before one still loading, whichever was foregrounded last; the
    active session is never chosen;
  - *Unit, the drawer's surface:* opening A then B lists both with the
    paths they were opened with and their load states, and a subscriber
    is called once per change; `close(A)` removes A and releases its
    leases; `foreground(A)` makes A active without a new load;
  - *E2E, scenes stay at N:* with the test override at 2, four models
    opened in turn, a GLB among them: after each open the dev hook's
    session snapshot lists at most two sessions with a scene, and the
    two closed models' `WeakRef`s clear.
- **Rollback:** `disableBackgroundSessions`, static first.
- **Owner, 2026-12-02** (in-app-model-switch.md §0, decision 12):
  - *Before workspaces, a switch is a close.* The model left loses its
    load, its engine and any GLB write that has not finished. Accepted as
    is: nothing in 3a or 3b changes it outside `workspace`.
  - *Under `workspace`, a backgrounded session finishes, then rests.* Its
    download, parse and GLB cache write complete in the background. Once
    its artifact is in OPFS and its source is released, its engine is
    terminated, and a return is a GLB cache hit with the engine
    rehydrated lazily (decision 7). The engine lease is handed to the GLB
    writer and given up only when the write is done. Eviction takes
    resting sessions first, and a still-finishing one only under real
    memory pressure; that session restarts when foregrounded, and the
    restart is reported. The states are loading → caching → cached
    (resting) → evicted, and the drawer's session list shows them. In the
    owner's words: "with workspaces, we'll want to allow for some
    hibernation steps to be taken when a session is backgrounded.. eg
    finishing up the glb write … i open a large model, then switch away
    while it's loading. i definitely want that to complete while i'm
    away. that's also good for memory usage, as the backgrounded engine
    can go into a more quiescent state when it's successfully reached its
    safely cached state".
  - *3b's A/B adds:* a background load and its write completing while the
    user is away; memory before and after a session rests; the time to
    foreground on a return from rest against a return to a live session.
  - *A GitHub-hosted model is fetched once.* After its first open nothing
    is fetched from GitHub again (no polling, no freshness re-checks);
    only the user's explicit writes go to GitHub. The fix is a separate
    PR, in progress (#2439 at the time of writing), not 3b's.

- **As built, 3b-i** (the PR after #2442). 3b ships in two PRs: this
  one is everything above but decision 12, which is 3b-ii's (finishing
  in the background needs the lease handed to the GLB writer, and the
  rest state, which are a change of their own). Built as specified: the
  paint scope, the cap on the lease API with count eviction and the
  session's `onEvict` at every cap including 1, the scene count, the
  drawer's surface, the rollback (`disableBackgroundSessions`, through
  `backgroundSessionsMode`), and the tests named above. Where the spec
  was silent or the code disagreed:
  - *The scope reaches a load through its root.* `model/loadEvents.js`
    has `onRoot(root, fn)` (runs `fn` in `withoutPaintRequests` while
    the root has no parent, `isUnderDetachedRoot`) and
    `requestPaintOf(object)`, which `ResidencyController` and
    `sceneGraphVisibility` call in place of `requestPaint`; the engine
    load takes a `scope` (`createEngineModelLoad({scope})`, passed by
    `ShareIfcLoader` and `Loader.js`) that wraps each batch delivery.
    The hooks check the counter too (`renderDemandHooks.js`).
  - *The limits are the engine host's.* `EngineHost#limits()` is
    `engineBudget.js#budgetLimits` over the predicate and a device
    snapshot (desktop: 3 owners, half of `deviceMemory` capped at 4 GiB;
    phone: 2 owners, 1 GiB; outside `workspace`: 1, 1 scene, no budget),
    with `setLimitsOverride` for tests and the test build's
    `window.__bldrsEngineHost.setLimits`. Admission (`admit_`) runs at
    `acquire`, before the lease is in the table: count first, then bytes
    (the incoming estimate is the floor or its source's allowance). The
    victim is a whole owner, chosen by tier
    (`EvictTier`: artifact < no artifact < capturing < loading), then
    least recently on screen; never an owner with a lease in the
    foreground, and never the acquiring owner, so when nothing else is
    left the load goes ahead over the limit. `mainThread` and uncounted
    leases are outside both bounds. The evict callback gets
    `{reason, tier}`.
  - *The counts go through a first-party report, and its sender is
    injected.* Browser GA is off since #2354, so `gtagEvent` would reach
    nobody: `engine_evicted` (`reason`, `tier`, `format`, `size_class`,
    `live_engines` bucketed) and `model_session_restarted` (`reason`,
    `open_kind`) go through the cookieless `session-event` function
    (`app/sessionEvent.js`, `privacy/sessionEventReport.js`), which
    shares funnel-step's handler and parser (codex on #2445). The engine
    layer reaches no reporting module (and `EngineHost` importing one
    pulled Sentry into the session layer's graph,
    `sessionImports.test.js`), so `useModelSessionHost` sets
    `engineHost.setEvictionReporter(reportEngineEviction)`.
  - *An eviction is seen at once, not at `onEvict`.* The host calls
    `onEvict` only once the engine's close settles, up to its timeout
    later; the lease is marked evicted (with `endReason`) as it ends, and
    `ModelSession#evictionReason_` reads it, so a return in that window
    is a restart, never the model over a dead engine (codex on #2445).
  - *A kept model's interaction count is quiet in the background.* Its
    `trackModelInteraction` listener stays on the shared viewer for its
    return, counting only while its session is shown (codex on #2445).
  - *A session left while loading is closed in 3b-i.* `ModelSessionHost`
    keeps a left session only when it is resumable (ready, its engine
    not evicted) and `EngineHost#mayKeepInBackground` says so; anything
    else is closed as at cap 1. Finishing in the background is 3b-ii.
  - *A kept session whose engine is evicted is shown again by a new
    load.* `onEvict` on a ready background session records
    `evictedFor` and leaves the scene; a loading one gives its run up.
    A return to an evicted session closes it and opens a new one
    carrying `restartReason`, which CadView reports as
    `model_session_restarted`. Slice 4's
    rehydrate is what would spare the reload.
  - *The scene count runs once the left session is left,* in
    `ModelSessionHost#open` (`holdSceneCount_`), with the engine's
    tiers read off the session (`sceneTier`: its load state, its
    `isCacheWriteInFlight`, its `glbArtifact`), then least recently on
    screen. The incoming session is never chosen; at `maxScenes: 1` the
    left one is.
  - *Selection, hides and display are per model.* For a return to show
    A's, `selectionModelState()`, `hiddenModelState()` and
    `displayModelState()` (`modelStateFields.js`) join
    `modelStateDefaults` and leave `loadedModelState`, so a forget does
    not reset them and a new session starts from their defaults. One
    visible change outside `workspace` too: a display override no
    longer carries from one model to the next.
  - *A return is a resume, not a load.* `ModelSession#takeResume` tells
    CadView's `onViewer` to bind the kept job's root again with its
    `viewState` (`rootBinding`'s new option), rebuild the element lookup
    and search index, run the view-terms step below, and raise
    `isModelReady` again, which the `#sel:` writer waits for.
    `forgetLoadedModel({isReturn})` and `onModelPath` skip the store
    reset and the selection reset on a return.
  - *One view-terms step for a load and a return* (owner, review of
    #2445). `CadView#applyViewTerms` puts up the URL's terms over what the
    state and the kept view state hold, in the order a load always
    applied them: `?q=`, the element path, a preview pick, the state's
    hides, `#sel:`, `#d:`'s hides and isolation, and `#cp:`
    (`CutPlaneMenu#applyCutPlaneTerms`, which took the `#cp:` apply out of
    the menu's `[model]` effect). A load's end and `resumeSession` both
    call it; a return differs only by its inputs (`viewState`: its hides
    are on already, and its kept planes fill in a URL with no `#cp:`; no
    preview pick to paint). Nothing in it is gated on `workspace`, so a
    cold open of a shared link runs the same code (owner, on #1657).
    `Containers/viewTermsSeam.test.js` holds both callers to it and
    neither to a term of its own. Outside it, and the same for both: the
    camera's `#c:` (CameraControl as the URL changes; the attach's kept
    pose goes in before the root's first paint, unless the link pins it),
    `#d:`'s model axes (ResidencyControl as the store's model changes),
    and `#w:` (WalkSession as `isModelReady` rises). Round 3 of codex's
    review found the two terms the resume had patched alone: a return's
    kept planes reached the clipper but not the store, and a `?q=` on a
    return ran against the left model's index. `Clipper#setModel` keeps the
    planes of the model already bound, since the menu's effect, the
    attach and the step each bind it in no fixed order. Two more fields
    joined the per-model state, each one a load re-derived and a return
    did not: `isPropertiesEnabled` (`propertiesModelState`), which a
    return from a volume left off, and the NavTree's `transientTreeNodes`
    (`navTreeModelState`), whose left model's rows showed in the returned
    model's tree.
  - *Two fixes the restore E2E found.* `rootAttachment#bindModel_` put
    the visibility back through the isolator, which takes a hidden
    element out of the selection; it now keeps the selection across
    that. `LiveDisplayLink` keyed its liveness by the full path, which
    a `#sel:` element path changes, and its debounced write was dropped
    by the `#sel:` writer's history entry; it now keys by the model's
    path and writes a live term at once when the model becomes ready.
  - *Effects across a model switch* (coordinator's rule after codex
    rounds 4 and 5, `store/modelSwitch.js`). An effect or subscriber that
    reacts to the URL or the store acts only on a change within its own
    model; on a switch it does nothing and the view-terms step (with the
    attach for the camera) decides. A switch spans two commits: the URL
    becomes the next model's first, with the left model's session still
    shown (Share sets `modelPath` after CadView's effects), then CadView's
    `[modelPath]` effect binds the next session. `useModelSwitch` tells
    both from where the last commit ended (session and the URL's model
    route), recorded by CadView's last effect; CadView's `[searchParams]`
    and `[location, model, rootElement]` effects return first on one. The
    `[searchParams]` effect had cleared the left model's selection as it
    was left (round 5). Live terms take `modelScope()`, the session at
    schedule time: the left model's `#d:` term had written the kept
    display over a return link's `#d:` (round 4). A component below
    CadView runs its effects before CadView binds, so it takes the URL
    half, `isUrlSwitch`: CameraControl had applied the next model's `#c:`
    in the switch's first commit with the left model still attached, and
    the leave kept that pose as the left model's (round 6). The next
    model's `#c:` is now applied as its root is bound (`CadView#bindRoot`),
    after the leave, and CameraControl forgets the left model's synced
    token at the switch. The sweep of every other such effect, each fixed
    or safe and why, is in #2445's description.
  - *The next model's URL carries the page's query, not the model's*
    (#2453). An open built from a bare model path (the drawer's rows,
    the search bar's links, `homeModelPath`) carried the whole query
    forward for the page's flags, the model shown's `?q=` with it, so
    the restore step read A's search as B's link term. The carried
    query now drops the model's own terms (`routes/pageQuery.ts`,
    `MODEL_QUERY_TERMS`), and a path given with its own query is taken
    whole, so a link's own `?q=` still applies.
  - *`workspaceCapture` stays.* It is the armed "add the next model
    opened to project P", kept in `sessionStorage` across a reload; the
    session list holds what is open, not that intent, so it does not
    replace it.
  - *Test-build hook:* `window.__bldrsModelSessions()` returns
    `ModelSessionHost#snapshot()` (`modelKey`, `isActive`, `hasScene`).

  Tests: `utils/paintRequest.test.js`,
  `viewer/three/backgroundRootPaint.test.js` (the real engine load held
  at its pump), `engine/EngineHost.test.js` ("the cap"),
  `session/ModelSessionHost.test.js` (the scene count, the drawer's
  surface, `onEvict`), `viewer/rootAttachment.test.js`,
  `Components/Residency/LiveDisplayLink.test.jsx`,
  `store/modelSwitch.test.jsx`, `Containers/viewTermsSeam.test.js`, `CutPlaneMenu.test.jsx`
  (`applyCutPlaneTerms`), and the E2E `session/backgroundSessions.spec.ts`
  (desktop and mobile: the restore walk with `#sel:` and `#d:`; a return
  through a link's `#c:`, `#sel:` and `#d:`; a return through a link's
  `#d:` while the left model's display term is live; a search in B then
  A by a URL with no query, each coming back with its selection; leaving
  A through a link to B with its own `#c:`, B at the link's pose and A
  back at its own; a cut
  kept across a return,
  with the Section menu's toggle; a return through a link's `?q=` and
  `#cp:`; and scenes held at 2 over four opens, a GLB among them, with the
  closed models collected).

- **As built, 3b-ii** (the PR after 3b-i): decision 12 under
  `workspace`, as the coordinator chose for it (option D). *Rest drops
  the engine and the scene and keeps the session's state; a return is a
  GLB cache-hit run of the same session.* Reading the model back from
  the artifact without a run (decision 7's lazy rehydrate, "K") is slice
  4's. The tradeoff, measured on 3b-i's return A/B (Momentum, box → wall
  → box): a return to a live session is ready in about 0.1 s, a return
  from rest about 0.6 s, the same as a load outside `workspace`; on the
  PSB-class model a return from rest is a cache hit of about 4.5 s.
  - *Finish.* `ModelSessionHost#leave` keeps a session still loading
    when its run is current and its engine not evicted
    (`ModelSession#isRejoinable`), beside a ready one. CadView's
    `onViewer` races the run against `ModelSession#whenLeftView`, so
    the next model's load starts at once rather than behind it; a
    session closed at its leave (every switch outside `workspace`) is
    still waited on until its run unwinds. The run's own view code
    parks rather than unwinds at its checkpoints after the load
    (`LoadJob#whenShown`: in `loadModel` after `load` and after the
    isolator, and in `onViewerInternal` after the index's tree and
    after `onModel`), and goes on if the user comes back. Its reporter
    turns to the background at the leave (`LoadReporter#toBackground`:
    the console tee and Sentry scope are the next run's), and back on a
    return (`LoadJob#joinView` → `LoadReporter#toForeground`, review of
    #2446: the rejoined run's warnings reach its report, and its failure
    capture carries its own phase).
  - *Rest.* `LoadJob#markLoaded` (as `load` resolves) marks the run
    loaded; once the session is in the background, loaded, its GLB
    writer done (`isCacheWriteInFlight` down) with an artifact
    (`glbArtifact`), and no edit applied (an edited model writes no
    artifact of its edits), `ModelSession#rest_` runs once the model
    on screen is not loading and the page is idle
    (`ModelSessionHost#whenForegroundSettled_`, `requestIdleCallback`
    with a 2 s timeout; at the leave, its dispose cost the next model's
    ready ~150 ms on the A/B, as a close at the switch does), or at
    once when the scene count would otherwise close it:
    the run left (a parked view finish unwinds quietly,
    `endUnshownRun`), the leases released (a worker terminated), the
    scene freed, the closers run, and `loadedModelState()` reset. The
    selection, hides, display, edit log and `viewState` stay.
    `LoadState.CACHED`. The engine lease is the session's until then,
    so "handed to the GLB writer" needs no hand-off: the writer's run
    holds it.
  - *Return.* `ModelSessionHost#open` picks a `ReturnKind`
    (`returnKindOf`): `RESUME` for a ready session with its engine
    (3b-i's resume), `REJOIN` for one still loading or parked under the
    same view (CadView's `rejoinSession` binds the root with its
    `viewState`, then `LoadJob#joinView` lets the parked code go on),
    `RELOAD` for one at rest or evicted (a new run of the same session,
    `onViewerInternal(job, {isReturn})`). A RELOAD binds the root with
    the kept camera (unless a `#c:` link pins one) and skips the fit,
    builds the search index without `onSearchParams`' clear of the
    selection (a `?q=` of the URL still runs), and puts the kept
    selection back by its rows (a pick's exact instance ids are the
    last load's, `putBackKeptState`), then the hides, with a hidden
    selected element kept selected as `rootAttachment#attach` keeps it,
    then the display overrides on the new model. The URL's terms win
    over all of them, as on any load. A return under a
    view other than the one that left (a remount) is a new session, as
    in 3b-i.
  - *Evicted.* An engine evicted from a background session (count,
    bytes, restage) drops its scene and run too, `LoadState.EVICTED`;
    the return is a RELOAD from the source that reports
    `model_session_restarted` with the reason. A ready session whose
    eviction is not yet told (`evictionReason_`) is still closed and
    reopened, as in 3b-i.
  - *Failure in the background.* A run that fails, or unwinds before
    its model is loaded, while its session is kept is closed
    (`LoadJob#runView`, which every view run starts through, a rejoin's
    fallback included: review of #2446, round 2, with a static guard,
    `Containers/viewRunGuard.test.js`); the return is a new session whose load
    reports its failure as the shown model's. Nothing is reported for
    the background failure itself (one failure, one event).
  - *The scene count* skips sessions at rest or evicted
    (`hasSceneOrRun`), and counts a RELOAD return again before it
    builds its scene.
  - *The drawer's stages.* `sessions()` gains `stage`: loading →
    caching → cached → evicted, and ready or failed. A subscriber is
    told when the stage changes without a load state change (the run
    loaded, its writer started or ended: `ModelSession#noteStage_`). A run loaded in the
    background with no writer running reads `ready`, never `loading`
    again: a mesh model, a write that failed, or a write done just
    before the rest. A mesh model
    writes no artifact, so it never rests: kept ready, its returns
    are resumes.
  - *Lost at rest, kept by the link:* the isolation (part of
    `loadedModelState`) and the cut planes come back only through the
    live link's `#d:iso=` and `#cp:` terms.

  Tests: `session/ModelSessionHost.test.js` ("finish, cache, rest", the
  scene count with a session at rest), `loader/loadProgress.test.js`
  (`toBackground`), and the E2E `session/backgroundSessions.spec.ts`
  (desktop and mobile: rest and a cache-hit return with the state
  kept; a return through an entry with its own terms; a mesh model
  kept ready and resumed; a model left mid-load finishing in the
  background without holding the next load, then resting; a return
  to a model whose load resolved in the background, its GLB write
  held (`modelSwitch.ts#holdCacheWrite`, the writer's test hook in
  `Loader.js`), going on with its run and engine; a return to a model
  still loading joining its run; the scene count over three mesh
  models).

### 4. Eviction and rehydrate

As engine-worker.md §7 step 8's item 4. On the lease API:
`lease.onEvict` → the session swaps its read model and keeps its scene,
whatever the reason;
`session.ensureEngine()` → `host.acquire({purpose: 'rehydrate'})`; a
failed rehydrate is captured in `ModelSession#ensureEngine`, on the page.

The scene count stays where 3b put it, in `ModelSessionHost#open`
(§4.5), and its step changes from `session.close()` to
`session.dropScene()`: the over-count session goes dormant and keeps its
state. Eviction and dormancy are then two things with two triggers, and
the tests hold them apart:

- *Unit:* with `maxScenes: N`, N+1 opens leave N sessions with a scene
  and one dormant: its leases released, its root disposed, its
  `state.all()` equal to a copy taken before (red with `dropScene()` not
  called: N+1 roots; red with `close()` left in its place: the state is
  gone);
- *Unit, dormancy does not hang off eviction:* at `maxScenes: 3`, with A
  evicted for bytes (its root kept) and B and C live, opening D makes
  the least recently foregrounded session dormant although no engine
  slot is short (red if `dropScene()` is called from
  `onEvict({reason: 'count'})`: four roots); and an `onEvict` of either
  reason leaves the session's root in place;
- *E2E, dormant, on desktop and mobile:* with the test override at 2,
  select an element in A, then open B, then C. The session snapshot
  shows two scenes and A dormant; A's worker has closed and A's model
  `WeakRef` clears (what tells dormant from evicted, whose `WeakRef`
  does not, engine-worker.md §7 step 8 item 4). Back to A: a cache-hit
  open, A's selection and `#sel:` term restored, and the snapshot shows
  two scenes again, with B dormant.

With `?feature=disableSessionEviction` the over-count step is 3b's
close again.

Two more things land here:

- **`ModelSession#reload({keepState})`** (§4.6), on `dropScene()` and
  `load(source)`. Its first user is create's replay (L3, #1918). *Unit:*
  a reload of a ready IFC session leaves one lease, a refilled root and,
  with `keepState`, `state.all()` equal to a copy taken before (red with
  `close()` in place of `dropScene()`: the session is gone); the binder
  detaches before the dispose and attaches after `ready`.
- **The drawer's list gains `dormant` and `paused`** as load states, so
  the drawer can show a model that reopens from its cache hit and a
  background load that will resume.
- **As built, 4** (the PR after 3b-ii, under `workspace`;
  `?feature=disableSessionEviction`, `utils/backgroundSessionsMode.js#isSessionEvictionOn`,
  puts 3b-ii's close-over-count and evicted-drops-the-scene back, the
  prod rollback).
  - *One drop.* `ModelSession#dropScene()` is the one path that drops a
    scene and keeps the session: the run left, the leases released, a
    rehydrate in flight given up, the root disposed, the closers run,
    `loadedModelState()` reset. A rest (`rest_`, `CACHED`), the scene
    count (`goDormant_`, `DORMANT`), `reload` and the kill switch's
    eviction all take it; 3b-ii's private `dropEngineAndScene_` is
    gone, and CadView's WebGL-unavailable path calls it too.
  - *Eviction keeps the scene.* `onEvict` of any reason, from a session
    that is ready, swaps the model's read handle
    (`ModelSession#swapEvictedReads_`): `model.engine` and the reads
    `model/engineModelReads.js#attachEngineReads` hangs on it go over
    `session/rehydratingEngine.js#makeRehydratingEngine`, whose reads
    ask `ModelSession#ensureEngine()` first. A return to it is a
    `RESUME` (3b-i's resume with no engine; `isResumable` no longer
    turns an evicted session away). A session evicted while still
    loading gives up its run and keeps its scene: `PAUSED`, whose return
    is a `RELOAD` that reports `model_session_restarted` with the reason.
    The drawer's stage for a ready session whose engine is gone is still
    `evicted`, until a rehydrate.
  - *Rehydrate.* `ensureEngine()` shares one attempt across reads:
    `host.acquire({purpose: 'rehydrate', entryHint, format, sourceBytes})`
    and `engine.open({file}, {format})` without `stream`, which the
    worker opens from the index sidecar when the first load wrote one
    (`sourceMode.reason === 'indexReopen'`) and parses otherwise. The
    file is the one the first load's lease was given
    (`engineModelLoad.js` now passes the OPFS `File` as the acquire's
    `source`; `LoadJob#enginePort` records it for the current run).
    A rehydrate lease is not chosen as a victim until it reports
    `ready` (`EngineHost#isRehydrating`), so two rehydrates at the cap
    cannot evict each other forever; when it does, admission runs again
    with it as the incoming lease (`EngineHost#readmit_`), so a load let
    in over the limits while it was protected is evicted then, not at
    some later acquire; and once the reads it was opened for settle,
    `EngineHost#reconcile()` (the same pass, nothing incoming, only the
    foreground spared) evicts down to the limits again, the rehydrate of
    a background session's read included. A read whose engine goes under it, or whose
    rehydrate is given up, is retried once. A failure is stored, so the
    reads after it fail the same way without a second attempt or a
    second report. The entry gate (`whenEntryFree`, §4.7) still evicts a
    rehydrate that is opening and is not held for it: the write is the
    foreground's staging, and the File the rehydrate opens is the entry
    about to be replaced. A restage, of a live lease or of a rehydrate,
    ends the source: the reads after it are unavailable
    (`engine_rehydrate_unavailable {why: 'entryGone'}`), never a second
    open of the replaced File. A read from a rehydrating read model made
    for a scene since dropped is given up (`LoadAbortedError`), neither
    rehydrated nor counted. The Properties panel skips its own Sentry
    report for all three (`app/reportRehydrateFailure.js#isReportedRehydrateFailure`).
  - *Over the count, dormant.* `ModelSessionHost#holdSceneCount_`'s
    step is `goDormant_()`: the least-losing background session's scene
    and leases go, its state stays, `DORMANT`, and a return is a
    `RELOAD` (a GLB cache hit when it had written one). 3b-ii's "rest
    first, then close" loop runs only under the kill switch: with
    dormancy on, a session waiting to rest is simply the least-losing
    victim (tier `artifact`).
  - *`reload({keepState = true})`* rejects on a closed session or one
    with no `source` recorded by `ModelSession#load` (CadView's runs call
    the loader directly, so a view-loaded session has none yet; its
    first user, create's replay, loads through the session); otherwise
    `dropScene()`, `state.set(modelStateDefaults())` and
    `viewState = null` without `keepState`, then `load(this.source)`.
  - *A rest waits for the next load too.* A session that may rest when
    it is left asks for its idle slot from inside `leave`, before the
    next session is active, so 3b-ii's deferral passed at once and the
    rest ran under the next model's load.
    `ModelSessionHost#whenForegroundSettled_` asks again once idle.
    Found by the dormant E2E, whose A otherwise rested before C's open
    could count it.
  - *The drawer's list:* `sessions()`'s `loadState` and `stage` gain
    `dormant` and `paused`; `EVICTED` is now the kill switch's only.
    No component renders the list yet.
  - *Reported.* GA (cookieless session events): `model_session_dormant`
    {tier, format, size_class} once per dormancy; `engine_rehydrated`
    {via: sidecar | reparse, format, size_class, ms_bucket};
    `engine_rehydrate_unavailable` {why: noSource | entryGone} for an
    eviction of a model with no OPFS source to reopen, or whose entry was
    replaced. Sentry, `error`:
    `app/reportRehydrateFailure.js`, fingerprint
    `['engine-rehydrate-failed', kind]`, injected into the session host
    (the session layer imports no Sentry).
  - *Differs from the spec, by its intent:* the dormant session's
    `state.all()` equals the copy taken before **except
    `loadedModelState()`'s fields**, which the drop resets, or the
    model's `WeakRef` could not clear (the E2E's very check); reads
    wait for the rehydrate rather than answering from the artifact's
    records (engine-worker.md §5.5, not built); no rehydrate of its own
    on a foreground return (one with a selection gets one at once anyway,
    from the Properties read); the dormant E2E's second dormant session is C,
    not B, because B is the load held mid-index (that is what keeps A
    from resting before C's open counts it); the new GA events are
    their own events, not a `scene` field on `engine_evicted`, because
    the report's parser takes an exact key set per event.

  Tests: `session/ModelSessionHost.test.js` ("dormant, not closed":
  N+1 opens, dormancy not hanging off eviction, `onEvict` of either
  reason keeping the root, one report; "onEvict": the scene kept and a
  resume, the first read rehydrating once index-only, a failed
  rehydrate captured once, no source → unavailable and no Sentry, a
  loading background session paused; "reload"; "the kill switch"),
  `engine/EngineHost.test.js` (a rehydrate not evicted before ready),
  and the E2E `session/backgroundSessions.spec.ts` (desktop and mobile:
  over the scene count a model goes dormant, its worker closed and its
  model collected, and its return is a cache hit with its selection and
  `#sel:`; an evicted model keeps its scene, a return shows the same
  model without a load, and its first engine read, the kept selection's
  properties, rehydrates one engine that a second read shares; the 3b
  close over three mesh models under the kill switch).

- **Trying it by hand** (3b-i, 3b-ii and 4 together; a deploy preview
  of the top of the stack, with `?feature=workspace`). A desktop keeps
  up to 3 models live and a phone 2, within a byte budget of half
  `navigator.deviceMemory` up to 4 GiB (`engine/engineBudget.js`).
  Switch through the drawer, the Open dialog's samples, links, and
  Back/Forward. The drawer navigates to the model's path with no hash,
  so a return through it takes the kept camera; a link with its own
  `#c:` pins the camera instead (3b-i, review round 2).
  1. *Resume (3b-i):* select and orbit A, open B, return to A: ready in
     about 0.1 s, same selection, camera and hides.
  2. *Finish then rest (3b-ii):* leave a large model mid-load for a
     small one; it finishes, writes its GLB and rests. Returning is a
     cache hit; returning while it still loads joins that load.
  3. *Dormant (4):* open 4 or 5 models in a row and return to the
     first: a cache-hit open with its selection, hides and camera.
  4. *Eviction keeps the scene (4):* fill the byte budget with large
     models and return to an early one: the same scene at once, and
     its first Properties or tree read rehydrates an engine.
  5. *Link terms win:* return through a link with `#c:`, `#sel:` or
     `#d:`; the link's terms are shown over the kept state.

  The rollbacks, one pass each: `disableSessionEviction` (3b's close
  over the count), `disableBackgroundSessions` (one live model under
  `workspace`), `disableSingleViewer`. The session and engine
  snapshots the E2Es read (`window.__bldrsModelSessions()`,
  `window.__bldrsEngineHost.snapshot()`) are installed in test builds
  only (`BaseRoutes.jsx`), not in a deploy preview; there, the load
  report's "i" dialog, the browser's task manager and its worker list
  show the same things. No component renders `dormant`, `paused` or
  `evicted` yet.

## 8. Risks and hard parts

- **`Loader.js` is 3,172 lines and stays one file.** The adapter keeps
  the diff per slice small, but it does not make the file smaller, and
  `load()` itself stays about 1,000 lines. Splitting it (download and
  staging, cache hit, parse, the writer) is worth doing and is not in
  this plan: it is a behaviour-neutral follow-up once the context is the
  only thing passed around, and #2250's CadView split is the model for
  it. The risk while it waits: a slice misses one of the 33 `viewer`
  lines. The adapter's accessors are the guard: after slice 1b, `viewer`
  appears in `Loader.js` only inside `legacyLoadContext`, and a static
  test says so.
- **`ConwayEngine`: rebuilding the kill-switch path.** It is the path
  with the least coverage and the most distinct lifetime: collected,
  never terminated. And it is the path people are sent to when the worker
  misbehaves. Slice 1a puts it behind `Engine`, which rewrites how it is
  driven (§4.1); 1b changes who constructs it; 2d changes when. Three
  things keep that honest:
  - the contract test runs one suite against both engines and both
    formats, so the two cannot drift without a red test;
  - the artifact's bytes are compared between the engines;
  - `modelSwitchMemory.spec.ts`'s `disableEngineWorker` leg, which
    asserts the `IfcAPI` is collected, stays green unchanged through all
    three. If 2d cannot keep it green, the main-thread lease stays
    acquired by `initViewer` and that route keeps a viewer per open, as
    #2244 had it.

  What is given up: the kill-switch path stops being code nobody has
  touched. It still shares nothing with the worker's handler, protocol or
  stream encoding, which is what it is a fallback from. It does share
  `ShareIfcLoader#parse` and the builder, as it already does today.
- **WebGL context loss under one viewer.** Today the next open builds a
  new viewer, which hides it. three restores a lost context in place
  (`WebGLRenderer.js#onContextRestore` re-initialises its state, and
  `renderDemandHooks.js:285` already paints on `webglcontextrestored`),
  and roots re-upload on the next paint. What is not known is whether
  everything Share adds comes back: the PMREM environment, the effect
  composer's targets, N8AO, the hover overlay's cached frame. Slice 2d
  finds out with `WEBGL_lose_context`: lose, restore, then a pixel probe
  and a pick. The fallback is to rebuild the viewer and re-attach, which
  is safe for kept roots because `renderer.dispose()` removes its
  `dispose` listeners from every tracked geometry and texture
  (three 0.187, `WebGLGeometries.js:188`, `WebGLTextures.js:391`); a unit
  test pins that, because an older three did not. *Found in 2d:* the
  restore brings everything back in place under SwiftShader, so the
  fallback is not built; a context still lost at the next open is given
  up there (§7 "As built in 2d").
- **The memory E2E gets harder.** A viewer that outlives its models
  turns every cached reference in it into a leak: the isolator's
  `ifcModel`, the highlighter's last ids, the hover overlay's pool, the
  clipper's `MeshClipper`, the ground fit, PlaceMark, the residency
  driver, `context.items.ifcModels`. #2189's retainer paths are the list.
  Detach must clear each, and the test for each is the `WeakRef` leg with
  that one clear reverted. Expect this to be where 2d spends its time.
- **Indirection on the hot paths.**
  - *Hover:* a pick runs once per frame against the attached root's
    models. Attach binds direct references, so the pick path gains no
    lookup. The state port is read on selection changes, not per frame.
  - *The projection:* one `Set` lookup per key of each store `set`.
  - *Render-on-demand:* the page-wide hooks see detached roots (slice
    3b, above).
  - Each of 2b, 2d and 3a reruns the hover-latency A/B
    (glb-export-premium.md §1.1d, "What a hover pick costs after it") and
    the PSB cache-hit load, and puts the numbers in its PR. A slice that
    moves either outside the run-to-run spread is not neutral.
- **StrictMode.** Effects run twice in development. Nothing page-lived
  may be built or freed in an effect body without a deferred, cancellable
  release: the viewer, the bind, the session host's leave. #2247's hook
  has the pattern (`queueMicrotask`, then check the mount). A dev-only
  counter in the dev hook lets an E2E assert one build and one attach.
- **The remount across route families** (codex on #2247). #2247 fixed
  its symptoms with two page-level owners (`loadingUiOwner`, `pageHost`).
  3a removes the cause. Between slice 1b and 3a those two stay, and any
  slice that touches `modelSession.js` must keep
  `modelSwitchMemory.spec.ts`'s `/v/u` remount leg green.
- **M1 conflicts with everything in flight.** 63 renames across the two
  busiest directories. It should merge within a day of opening, with the
  other open-205 PRs rebased after it rather than before.
- **The rename touches the protocol's vocabulary.** A cached
  `Engine.worker.js` from before the rename still speaks the same wire
  protocol (no message changes), so no version bump.
- **`Engine` could grow.** It is today's `EngineSession` surface and
  three members a load needs. The pressure will be to add what one
  caller wants (a raw handle, a sync read). The rule: a new member has to
  be answerable by every implementation, `MeshEngine` included, or it is
  a capability a caller asks for by name.
- **Not practical here, and named:**
  - `MeshEngine` (§4.8): the mesh formats behind `Engine`;
  - the wider `Ifc*` naming of things that are no longer IFC-only
    (`ShareIfc`, `IfcIsolator`, `IfcHighlighter`, `viewer.IFC`,
    `ifcManager`). Slice N removes `ifcAPI` only;
  - splitting `Loader.js` (above);
  - `privacy/analytics.js` → `quota/quota.js`, entry 19;
  - the pure measurement tools down to the model (`apps-t300`);
  - `connections/persistence.ts` as a leaf: the loader reaches it through
    `ctx.env` after 3a, but `OPFS/uploadLedger.js` and
    `utils/modelDisplayName.js` are moved up rather than untangled;
  - a module-scope flag read audit (§2.1);
  - `src/export`'s 21 imports of `src/loader` are downward and fine, but
    `export/` mixes format code with hooks; the MVC-core review §3.2 has
    the detail.


## 9. The owner's answers (2026-11-24)

The design pass asked six questions. The owner answered them on
2026-11-24: items 2–6 are decision 9 of in-app-model-switch.md §0, and
item 1, answered later that day, is decision 10.

All six are settled.

1. **The engine's name: `Engine`, `WorkerEngine`, `ConwayEngine`**
   (decision 10; §4.1). The main-thread engine is a lease the host owns,
   as designed. It is not called `IfcAPI`, which covers STEP too and
   which other mesh types will probably move under.
   - `Engine` is the one format-neutral interface. A lease exposes
     `lease.engine` and nothing else to reach an engine by; `lease.kind`
     is the host's bookkeeping and callers do not branch on it.
   - `WorkerEngine` is today's `EngineSession` ("bc it's on a Worker
     thread"). It replaces the `EngineConnection` this doc first
     proposed. The in-process fallback stays a `WorkerEngine` on an
     in-process transport, with `kind: 'inProcess'` recording where it
     runs (§4.1 has the reasons).
   - `ConwayEngine` is Conway's `IfcAPI` on the page behind `Engine`:
     today's kill-switch path. It lands in slice 1a with a contract test,
     and it is a real change to that path.
   - `MeshEngine` is the convergence follow-up, not built.
   - Conway's `IfcAPI` keeps its name in Conway. Share names it only
     inside `src/engine`; a `no-restricted-imports` rule holds the
     import, and slice N removes the identifier elsewhere.
2. **One viewer on the main-thread route too.** The viewer-per-open
   exception of the 2026-11-19 design is dropped (§7, 2c–2e). The
   fallback stays only for one case: if `modelSwitchMemory.spec.ts`'s
   `IfcAPI` collection check cannot be kept green under one viewer, that
   route goes back to a viewer per open (§8).
3. **Delete the `?view=` stack, with no replacement and no flag** (§7,
   slice V). "It was old client work that never went anywhere." The
   Widget API's `ChangeViewSettings` keeps answering success. No
   replacement is filed.
4. **`src/tools/` and `src/app/`** are new top-level directories (§7, M2).
5. **The check that the allowlist only shrinks runs in the `build` job**
   (§5, check 2), as designed. Drafts skip that job; the lint rule itself
   runs in the pre-commit hook, so a new upward import still fails
   locally at once.
6. **A background load's page-side console lines are not counted in its
   diagnostics** (§4.4). Accepted as a known gap. The owner expects a
   console cleanup soon; that work closes it, and this redesign does not
   tag log lines by session.

**Later the same day.** Decision 11 named the session classes (§4.1,
"Session names"): no bare `Session` class, `ModelSession` and
`WorkspaceSession`, and a bare "session" in prose and UI copy is the
user's document. The owner also put `src/workspace/` in the session
layer (§2.2, §5) and decided #2347 for the GlobalId lookup (§4.1).


## 10. Evidence status

**Counted** (§3): the import graph, with a script over TypeScript's
`preProcessFile`, on `7cbc995d`. The target-layer counts apply §2.2's
file list to that graph. The same script on `dfc342b9`, before #2247,
gave 78 in 37 as the directories stand and 17 in 14 after the move.

**Run:** the lint prototype of §5, on the repo's own eslint 8.22,
eslint-plugin-import 2.26 and `.eslintrc.cjs`, at `7cbc995d`, on today's
directories, in the default-deny shape §5 shows (and before that at
`dfc342b9` in a first shape that enumerated the UI's directories, with
the same counts for that commit). The zones for `src/model` and
`src/session` matched no file, since neither directory exists yet. The
prototype is not committed: the config belongs to M1, with the
directories it names.

**Reviewed:** one adversarial round by a fresh session, which rebuilt
the import graph for itself (636 production files and 1,884 edges by its
resolver) and found the same 19 after applying §2.2. Its 18 findings and
what each changed are in the PR (#2244).

**Run:** the `no-restricted-imports` rule of §4.1, on seven virtual
files through the repo's eslint: three importers of the compat surface
outside `src/engine` are one error each; an engine file, a test and the
loader's import of Conway's logger are none; a dynamic `import()` outside
`src/engine` is none, which is the gap the static grep covers.

**Read from code, at the cited lines:** every claim about `ShareIfc`,
`spawnEngine.js`, `Loader.js`, `loadProgress.js`, `modelSession.js`
(#2247), `renderDemand.js` and `renderDemandHooks.js`,
`ShareIfcManager.js`'s empty `parser`, three 0.187's `dispose` and
context-restore paths, `FeatureFlags.js:529`, `utils/location.js:9`,
`privacy/analytics.js:56`.

**Read from code, at `d8542e42`, for §2.2, §4.5a and M1:**
`src/workspace/`'s imports and importers (`git grep`); `modelIdentity.ts`,
`routes.ts#processFile`, `github.ts`; `CadView.jsx:2598`;
`feedback/feedbackView.js:67`; `store/modelState.js`;
`batchedEditGuard.test.js`'s allowlist. And `src/viewer/edit/`'s imports
and model-edit.md §5's ref contract on main at `87625ffb`, after #2346.

**Run:** `modelIdentity` on a GitHub route, a `local-only` upload and a
bare `filepath`, each with and without element segments (§4.5a's
values). The tripwire is written in 3a (`routes/modelIdentity.test.ts`).

**Not run, and a slice has to:**

- ~~that `ConwayEngine` can call its listeners in the same tick and keep
  the kill-switch load's timings, and that the contract test's
  deep-equality between the two engines holds on both fixtures~~. Run in
  slice 1a (#2373): `engine/engineContract.test.js` holds on `index.ifc`
  and `index.step` (events, placements, reads, the `done` summary, and one
  GLB SHA-256 through either engine), and the PSB kill-switch load was
  measured before and after (n=3, in the PR);
- ~~that the lease removes the three ownership faults without a viewer
  close~~. Run in slice 1b: `engine/EngineHost.test.js` (release, closeAll,
  supersede, whenEntryFree's wait, timeout and hint), the session tests
  (`beginLoad`'s release; a `.bld` assembly's two leases in
  `Loader.bldNested.test.js`), the static guards
  (`engine/EngineHost.guards.test.js`), and `engine/EngineHost.spec.ts`
  (A → B → C and the theme toggle, desktop and mobile), each shown red
  with its bug put back;
- that the `?view=` stack colours nothing (slice V's E2E). The owner's
  account agrees with the reading: old client work that never went
  anywhere (§9, item 3);
- ~~that the headless load passes once the store is out of the loader~~.
  Run in 3a: `session/headless.test.js` opens `index.ifc` and
  `index.step` under Node through the page's session host (§6, "As built
  in 3a");
- ~~what survives a WebGL context restore (2d)~~. Run in 2d:
  `Containers/singleViewer.spec.ts` loses and restores the context with
  `WEBGL_lose_context` on the page's one viewer, then the frame shows the
  model again and a double-click selects in it, desktop and mobile;
- that a second engine reopening an entry the first is still closing
  gets its handle: read-only handles share a file by the spec
  (`engineSources.js:359–362`), and Safari and Firefox have none, so a
  worker there reads through the Blob store and holds no lock (`:26`).
  Slice 1b's same-model reopen leg checks Chromium;
- the cost of the projection middleware and of attach on the hover and
  load numbers (2b, 2d, 3a).

**Not measured, as before:** engine-worker.md §10's list (two engines
loading at once, the main-side scene's bytes, any phone). Slice 6.
