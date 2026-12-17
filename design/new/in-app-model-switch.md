# In-app model switching — open a model without a page reload (open-205)

**Status:** Phase 0 landed (#2026). Phase 1 re-planned 2026-11-02 (§4);
P1.0 measured (§4.1); Phase 1a step 0, the flagged switch and the first
memory E2E, built (§4.6, §6); step A, load ownership and abort under the
same flag, built (§4.5a); steps C (Back/Forward, every open surface, §4.6)
and D (per-open dedupe, §5) built; step F, the switch **on by default** with
the kill switch `?feature=disableSpaModelNav` and the `disableSpaModelNav`
prod rollback (§4.8). Phase 1b step 1, per-model sessions (#2019), built
with one live session and no change in behaviour (§4.9); the CadView split
plan (§4.10). Phase 2 planned. Per-step status lives on #2011 and its
sub-issues, not here.
**Epic:** `open-205` (#2011). Its two UX stories (reconciled 2026-11-23,
`design/reqs/open-205.md`): #2021 switch to another model without a page
reload (Phase 1a, done) and #2265 leave a model loading and come back to it
(Phase 1b). The technical work sits beneath them: under #2021 Phase 0 #2012
(tasks #2013–#2018, closed), #2028 (measure), #2020, #2022, #2017; under #2265
#2019 (sessions), #2031 (close and eviction), #2023 (memory E2E). Still
direct children of the epic, for the engine and rendering track:
#2029 (interactive at index), #2043, #2030 (no blocking calls), #2044,
#2042, #2053, #2055, #2250, and Phase 2 #2024. #2020 folded into #2019.
**Track:** `open-t200` (#2315, [snapshot](../tracks/open-t200/README.md))
holds the cross-epic technical work of Phase 1b: `EngineHost`, sessions,
one viewer and the layering, one sub-issue per slice.
**Related:** #1251 (`open-210`, multi-model overlay), #1657 (`open-200`,
workspace shell, `?feature=workspace`), #1906 / #1957 (the no-OPFS in-memory
open — the first in-app switch), #91 (the `modelID = 0` hack), #1776 (burned
model handles).

Opening a model has always been a full page load: `navigateToModel`
(`src/app/navigate.js:158`) ends in `window.location.assign`, "to free
memory". That kept the page and model lifecycles identical, so per-model
state never had to be reset — the page was. The workspace shell switches
models from the ProjectsDrawer and multi-model sessions keep several open;
neither fits a page load per open.

This doc records what the reload frees today, what goes stale without it,
and the phased plan to drop it. It is based on reading the code at
`7b6355f` with conway pinned at `1.1626.740-g64c84fc2`; §8 says which claims
were checked by reading and which are unmeasured.


## 0. Decision log

The owner's decisions, in order, moved here from the epic's description
(#2011) on 2026-11-23 so the issue can stay short. Decisions 1–4 are argued
in §4.0, §4.6, §5.1 and §7; 5–7 are recorded only here; 8–11 are
designed in [layering.md](../tracks/open-t200/layering.md); 12 is carried by
layering.md §7's slice 3b.

| Date | # | Decision |
|---|---|---|
| 2026-11-01 | 1 | **Returning to a model counts as a new open.** After an in-app A → B → A, the return to A is counted again. The direct-link meter is the quota metric (`record-load`'s rolling 7-day count of private-model loads, the same slots as free GLB export). Counting again costs no slot, because `record-load`'s ledger answers `alreadyCounted` for a key the user already holds. The per-page dedupe (`meteredKeysRef`) becomes per open (#2022). |
| 2026-11-01 | 2 | **Own flag.** The in-app switch uses `?feature=spaModelNav`, not `?feature=workspace` (#2021). |
| 2026-11-01 | 3 | **One engine per model**, now one worker per model. We ask Conway for a non-destructive `CloseModel` only if per-instance overhead turns out to matter (#2024). |
| 2026-11-02 | 4 | **Switching away is not closing.** A switch leaves the old model's load running in its own session. Only an explicit close, or eviction under memory pressure, cancels it (#2031). Models become interactive at the index (#2029). Blocking calls are avoided (#2030). Stale writes are solved by session-scoped state (#2019), which retires Phase 0's guards. |
| 2026-11-18 | 5 | **Switch first, then hunt leaks.** Phase 1a starts with the flagged in-app switch and a memory E2E (step 0), ahead of the fixes, so leaks show up early and set what the fixes must cover. Phase 1a is "switch = close, one model at a time", a stepping stone and not a reversal of decision 4. |
| 2026-11-19 | 6 | **Background sessions come with `?feature=workspace`.** Switching without closing (decision 4) is enabled only under `workspace`, because the ProjectsDrawer is the only surface that lets a user return to a model left in the background. Outside it a switch stays a close and `EngineHost` holds one live model. Background sessions get their own kill switch and prod rollback, `disableBackgroundSessions`, which forces the cap back to one even under `workspace`. This refines decision 2: `spaModelNav` (the switch) is now on by default. |
| 2026-11-19 | 7 | **`EngineHost` defaults and one viewer per page** (the owner accepted all seven recommendations on #2244). Phones under `workspace`: 2 live engines and at most 1 GiB, whatever `deviceMemory` reports. Desktop: 3 engines and ½ `deviceMemory`, up to 4 GiB, until the bench slice measures. Scenes are kept for only as many sessions as there are live engines; the rest go dormant and come back through their GLB cache hit. A background load cancelled by eviction resumes only when foregrounded. Rehydrate is lazy, on the first read the artifact can't answer, except eagerly on foreground for a session with no artifact. Background parses keep pumping, with idle-slice assembly and a per-session queue cap of 256 MiB on desktop and 64 MiB on phones. In-process engines are always closed on a switch, even under `workspace`. **One viewer for the page:** a viewer is built per open and per theme rebuild today and its dispose frees the model's scene (#2247), so a session cannot keep its scene in the background; a step between `EngineHost` slices 1 and 2 makes the viewer one per page, with each session's scene attached and detached. CadView is split into focused modules as part of this (#2250). |
| 2026-11-23 | 8 | **Six layers, each importing only from the layers below it.** (1) *engine*: the worker protocol, the per-worker connection, sources, sidecars, and `EngineHost`, the one owner of every engine. (2) *model*: the in-memory model (`ShareModel`, element subsets, the batched-mesh builders, the instance tables), moved out of `viewer/`. (3) *loader*: fetch, sniff, cache and convert into a model, given a load context (signal, its own reporter, an engine lease, a scene root, a state writer) instead of `(viewer, useStore)`. (4) *session*: `ModelSession`, outside the engine layer. It holds an engine lease from the host, can have none (mesh formats, a GLB cache hit, the main-thread path) and can go through several (an out-of-memory retry, a rehydrate, a sidecar reopen); eviction drops the lease and keeps the session. (5) *viewer*: one per page, `attach(root)` / `detach(root)`, owning no engines. (6) *UI*: React and the store, which becomes a projection of the active session written by one binder, landing with cap N. `EngineSession` is renamed to a per-worker connection name in slice 1 (named `WorkerEngine` by decision 10; slice 1a), so that "session" means `ModelSession` only. The boundaries are linted from the first slice (`import/no-restricted-paths`), with an allowlist that shrinks slice by slice and never grows. The cleanups ride in the `EngineHost` slices, plus one standalone mechanical move; there is no separate refactor pass. Nothing below the UI touches the DOM, with how far to prove it left open. Designed in [layering.md](../tracks/open-t200/layering.md): the layer map, the seams, the lint rule, the headless test and the slice plan. |
| 2026-11-24 | 9 | **Five answers to the layering design** (layering.md §9). **One viewer on the main-thread engine route too:** the viewer-per-open exception is dropped, and comes back only if the `IfcAPI` collection check (`modelSwitchMemory.spec.ts`) can't be kept green. **The `?view=` rules stack is deleted, with no replacement and no flag:** it was old client work that never went anywhere, and it colours nothing today; the Widget API's `ChangeViewSettings` keeps answering success. **`src/tools/` and `src/app/`** become top-level directories, for the assistant's tools and the app-level files that sit in leaf directories. **The check that the lint allowlist only shrinks runs in the `build` job**, though drafts skip it. **A background load's page-side console lines are not counted in its diagnostics**, a known gap left to the coming console cleanup. The main-thread engine is agreed to be a lease the host owns; its name is decision 10. |
| 2026-11-24 | 10 | **The engine's names: one `Engine` interface, `WorkerEngine` and `ConwayEngine`.** The main-thread engine is a lease the host owns, and it is not called `IfcAPI`, which covers STEP too and which other mesh types will probably move under. `Engine` is the format-neutral interface (`open`, `tree`, `properties`, `propertiesMany`, `propertyTables`, `propertySets`, `itemsOfType`, `typeName`, `pump`, `capture`, `spill`, `stats`, `abort`, `close`), kept as small as the session, the tools and the loader need. The design adds the three members a load cannot do without: `on` (events), `geometry` (the batch builder's synchronous reads) and `capabilities`. A lease exposes one field, `lease.engine`; `lease.kind` stays as the host's bookkeeping for the budget and the tiers, and callers must not branch on it; a caller that must vary asks `engine.capabilities`. **`WorkerEngine`** is today's `EngineSession` renamed ("bc it's on a Worker thread"), replacing the `EngineConnection` the design first proposed; the in-process fallback stays a `WorkerEngine` on an in-process transport, with `kind: 'inProcess'` recording where it runs. **`ConwayEngine`** is Conway's `IfcAPI` in process (IFC and STEP) adapted to `Engine`: today's raw main-thread path, and a real change on the kill-switch path, landing in slice 1a with its own test. **`MeshEngine`** (the three.js-loaded formats answering the same reads from the parsed scene) is the convergence follow-up, not built. `IfcAPI` stays Conway's export; Share names it only inside the engine's adapters, held by a `no-restricted-imports` rule on `@bldrs-ai/conway/web-ifc` outside `src/engine/`. Designed in [layering.md](../tracks/open-t200/layering.md) §4.1. |
| 2026-11-24 | 11 | **Session names, and `src/workspace/` in the session layer.** No class is a bare `Session`; every session class is qualified. **`ModelSession`** is one open model's load, lease, scene root and per-model state. **`WorkspaceSession`** is the user's document: its conversation, pinned model versions, placements, one op log per model, and view ("to highlight that it comes from a workspace with multiple projects"). A bare "session" in prose and UI copy means the user's document, as [workspace-sessions.md](workspace-sessions.md) uses it. This corrects decision 8's "so that 'session' means `ModelSession` only", and keeps decision 10's `WorkerEngine`, which supersedes workspace-sessions.md's `ModelEngine`. `src/workspace/` (the workspace's project and model list and its persistence) sits in layer 4, beside `src/session/`. The same day: #2347 writes `GlobalId` into the cached artifact's spatial tree and bumps the artifact schema, so a GlobalId lookup answers on a cache hit. Designed in [layering.md](../tracks/open-t200/layering.md) §2.2, §4.1 and §5. |
| 2026-12-02 | 12 | **What a backgrounded session does, and what a switch costs before it.** (a) **Before workspaces, a switch is a close.** The model the user leaves loses its load, its engine and any GLB cache write that has not finished; accepted as is. (b) **Under `workspace` (slice 3b), a backgrounded session finishes, then rests.** Its download, parse and GLB cache write complete in the background ("i open a large model, then switch away while it's loading. i definitely want that to complete while i'm away"). Once its artifact is in OPFS and its source is released, its engine is terminated ("the backgrounded engine can go into a more quiescent state when it's successfully reached its safely cached state"), and a return is a GLB cache hit with the engine rehydrated lazily (decision 7). The engine lease is handed to the GLB writer and given up only when the write is done. Eviction takes resting sessions first, and evicts a session still finishing only under real memory pressure; that session then restarts when foregrounded, and the restart is reported. A session's states are loading → caching → cached (resting) → evicted, and the drawer's session list shows them. Slice 3b's A/B adds three measurements: a background load and its write completing while the user is away, memory before and after resting, and the time to foreground on a return from rest against a return to a live session. (c) **A GitHub-hosted model is fetched once.** After its first open nothing is fetched from GitHub again: no polling and no freshness re-checks, and only the user's explicit writes go to GitHub. The fix is a separate PR, in progress (#2439 at the time of writing). Carried by [layering.md](../tracks/open-t200/layering.md) §7 "3b". |
| 2026-12-08 | 13 | **The model left just before is kept for a swap back** (Share#2451). An exception to 12(b) for comparing two models: "keep the model loaded as long as it's the last accessed, but on a third model let it go". Under `workspace`, the session most recently in the foreground before the active one does not rest once cached; it keeps its engine and scene, so A → B → A → B resumes each way with no load. Opening a third model moves the exception to the model just left, and the other one rests as 12(b) says. The scene count (slice 4) still applies, so on a phone (2 scenes) the kept model can still go dormant. `ModelSessionHost#isKeptForSwap` decides, from each session's `foregroundOrder`; `disableSwapKeep` (`?feature=` or the static flag) is the kill switch and prod rollback, and puts 12(b) back for every model. |


## 1. Conclusion first

For **one model at a time**, the engine needs no Conway change. Each viewer
already gets its own Conway WASM instance, and a dropped instance is
ordinary garbage. The work is in Share: give each model a session that owns
its engine, load and state, so switching away leaves a load running in its
own session instead of writing into the next model's, and free a session's
engine only when the model is closed or evicted (decided 2026-11-02, §4).

For **multi-model**, start with one engine per model (decided
2026-11-01, §7). That needs no Conway change; it costs one WASM baseline per
model. A shared engine would need Conway to close a model without killing
the engine, and we ask for that only if the per-instance overhead turns out
to matter.


## 2. What the reload frees today

### 2.1 The in-app path already exists

A route change sets `modelPath` (`src/Share.jsx`'s route effect, keyed by
`modelIdentity` since #2013), and CadView's `[modelPath]` effect runs
`onModelPath`, which builds a new viewer; `initViewer` disposes the previous
one first (`src/Containers/viewer.js`). CadView itself has no key and
survives every model change. Paths that take it without a page load:

- the no-OPFS in-memory open (`navigateToInMemoryModel`, #1906), whose File
  can't survive a page load;
- every theme toggle — `theme.addThemeChangeListener(initViewerCb)`
  re-creates the viewer and the `[viewer]` effect reloads the model into it;
- `navToDefault` (the alert's Reset), and the search bar's open of a
  non-GitHub URL (`/share/v/u/…`);
- Back/Forward between those;
- since step 0, every `navigateToModel` under `?feature=spaModelNav` (§4.6),
  and since step F every one by default (§4.8).

So the dispose path runs in production today; what's missing is everything
the page load was quietly covering.

### 2.2 One engine per model, in a worker

- **Default (the worker path).** Since #2083 (2026-11-07) each IFC or STEP
  load spawns its own engine session (`engine/spawnEngine.js`) in its own
  Web Worker; the model's `ifcManager.ifcAPI` is a facade over that session
  (`engineSession`). `terminate()` frees the whole WASM instance at once
  (engine-worker.md §3: PSB 2.25 GB → 0.9 MB).
- **Main-thread engine** (`?feature=disableEngineWorker`, the rollback;
  `engine/engineRoute.js`. A `?view=` rule set and the legacy
  `?feature=bot` used to route here too, until slice V (#2318) and #1675). `new
  ShareViewer` builds `new ShareIfc`, whose constructor creates `new
  IfcAPI()`, and the first parse `Init()`s a fresh Conway geometry module —
  a new `WebAssembly.Memory` — per `IfcAPI`. GLB cache hits never call it.
- Production is **single-threaded** inside each engine. Pthreads need
  `SharedArrayBuffer` (`pThreadsAllowed`), which needs cross-origin
  isolation, and `netlify.toml` sets COEP to `unsafe-none` (the Drive
  picker's CORP rules out `require-corp`). No pthread pool exists to leak.
  If COEP ever changes, each `Init` would start a worker pool that nothing
  terminates — revisit then.

### 2.3 `CloseModel` frees almost nothing

**On the worker path this no longer matters:** `ShareIfc.dispose` closes
the engine session of every *registered* model, which terminates its
worker (checked by `modelSwitchMemory.spec.ts`, §6). A model registers only
when its parse returns (`ShareIfcLoader.js`, `ifc.addIfcModel`), so before
step A a worker superseded mid-parse was not closed by the dispose (#2031).
Under the in-app switch (on by default since step F) it now is: the load is aborted, and the
dispose also aborts every engine load still parsing into the viewer
(§4.5a). The rest of this section is the main-thread path.

`ShareViewer.dispose` (`:630`, async, **not awaited** by `disposeViewer`,
`viewer.js:103`) calls `ShareIfc.dispose` (`ShareIfc.js:225-241`), which
`CloseModel`s every open model and nulls `loader`, `selector`, `context`.
In the pinned conway, `CloseModel` (`compat/web-ifc/ifc_api.js:755-763`)
is:

```js
this.models.delete(modelID);
this.conwaywasm.destroy();   // → wasmModule.freeGeometryProcessor()
```

It frees no model-specific native memory — geometry, parse buffers and the
resident source copy stay in that instance's heap — and it tears down the
geometry processor for the whole `IfcAPI`, so the API is unusable after any
close. Conway's own `ifc_api.smoke.test.js` avoids closing for that reason.

The per-model frees that do exist run from the idle GLB writer, not from
dispose: `SpillModelSource` and `ReleaseModelGeometry` (`src/loader/Loader.js:1011-1029`,
cache-miss only, the latter gated on `demandGeometry`).

### 2.4 What keeps the old model reachable

On the worker path the engine's memory goes with `terminate()`, whatever
still references the model. What stays is the JS side: the model's scene
graph and geometry, its tree and its IfcAPI facade. On the main-thread path
the model also pins the whole `IfcAPI`, so its WASM heap comes back only
when every JS reference to the model is gone.

Measured 2026-11-18 (step 0's leak hunt, #2023, and the follow-up on
#2019): after an in-app switch from a finished A to B, a `WeakRef` to A's
model stayed set after a forced GC, on both engines and both form factors.
Heap-snapshot retainer paths (CDP `HeapProfiler.takeHeapSnapshot`, an
unminified Playwright build, shortest path from the GC roots with weak and
ephemeron edges excluded) were cut one at a time. **All are cut now**, and
`modelSwitchMemory.spec.ts` asserts A's model, and on the kill-switch path
A's `IfcAPI`, are collected:

- **PlaceMark** (#2017): the store's `placeMark`, created once for the first
  viewer, kept `[model]` in its `_objects` closure. Fixed by #2178 (PlaceMark
  rebinds per viewer and drops its refs on dispose).
- **The disposed viewer's isolator** kept `ifcModel`. Fixed in step 0
  (`IfcIsolator#dispose`).
- **Toolbar buttons:** MUI's `ButtonBase` keeps its first render's handlers
  for life (`useEventCallback`), so a toolbar button's first `onClick` kept
  its control's render scope. Fixed in step 0 (`TooltipIconButton` hands it
  a stable handler).
- **ResidencyControl's Popover:** MUI's `useModal` memoizes `handleClose` and
  `isTopModal` over its first render's props (`children`, `onClose`), and
  so kept the render scope of the first model shown. Each new
  `ResidencyController` and `MotionResidency` was also made in a render
  whose scope held the one before, a chain back to the first model. The
  menu now remounts per model object (keyed through a `WeakMap`), which cuts
  both.
- **The disposed viewer's camera controls:** a `fitToSphere` transition
  still running at dispose never reaches `rest`, and camera-controls'
  `dispose()` removes only its DOM listeners, so its `rest` listener kept
  the suspended `OrbitControl#fitModelToFrame(model)`. `IfcCamera#dispose`
  now drops every listener.
- **The disposed viewer's IFC loader** (kill-switch path only): `ifcLoader`
  shares ShareIfc's `IfcAPI`, and `ShareIfc#dispose` dropped only its own
  manager. `ShareViewer#dispose` now drops `ifcLoader`.
- **The idle GLB writer** holds `model` and `viewer` until it has run
  (`Loader.js`); the spec waits for it, so it was not a retainer there.

**What is still reachable, and why it no longer matters.** The disposed
viewer itself: React keeps render scopes that hold it (a DOM node's stale
`__reactProps` → RootLandscape's `selectWithShiftClickEvents` → a CadView
render scope; CadView's theme-listener closure, `previousThemeChangeCbRef`).
These are replaced by the next switch, so at most one disposed viewer stays,
and since the three fixes above it reaches neither the model nor the engine.
Moving CadView's `initViewerCb` out of the render was tried and shown not to
change the result, so it was left for step A, which owns that code.

**The store's `model` during B's load** was A until B's `setModel`. Under
the flag step A now clears it when the user leaves (since #2019, with the
rest of the model's state when its session closes: `store/modelState.js`,
§4.9). The WeakRef checks held before
that landed too: renders in that window captured A, but nothing long-lived
keeps those renders any more, so A was collected once B was in. NotesControl's stable-deps `hashchange` listener was
such a holder whenever NotesControl mounted with a model in the store; it is
made outside the render now (unit test only: on the measured path
NotesControl mounts before the first model).

## 3. Phase 0 — bugs the reload hides (#2012)

Six small fixes, one PR. "Latent" means reachable only once something
switches models in-app; "reachable" means a current flow hits it.

### 3.1 Model identity ignores Drive and URL routes — latent (#2013)

`Share.jsx:100-108` calls `setModelPath` only when `filepath`, `gitpath` or
`isUploadedFile` differ. Drive routes (`src/routes/google.ts:40-46`) and
URL routes carry neither path field, so Drive A → Drive B in-app never
loads B. Compare with `modelIdentity` (`src/routes/modelIdentity.ts`) —
which keys on `downloadUrl`, present on every route — keeping the
`isUploadedFile` check, which `modelIdentity` doesn't cover.

### 3.2 Cut-plane reset is a no-op — possibly reachable (#2014)

`CadView.jsx:1450` calls `resetCutPlaneState(location, viewer, …)`; the
function (`src/Components/CutPlane/CutPlaneMenu.jsx:229`) takes
`(viewer, setCutPlaneDirections, setIsCutPlaneActive)`. `location.clipper`
is undefined, the guard fails, nothing resets. Besides every model switch,
`deselectItems` (`CadView.jsx:1459`, ElementsControl's clear button) runs
it after deleting the clipper planes itself, which would leave the store
reporting an active cut plane — not yet reproduced in the UI.

### 3.3 `isViewerLoaded` is never cleared — latent (#2015)

Set at `CadView.jsx:614`, never reset. The auth/OPFS retry effect
(`:1911-1925`) is guarded by `!isViewerLoaded`, so after the first
successful model it never retries later ones. Clear it on model-identity
change only; same-model re-runs (theme, view settings) must keep today's
dedupe (`:183-192`).

### 3.4 `elementsById` is never cleared — latent (#2016)

`useState({})` at `CadView.jsx:268`, filled per load by
`setupLookupAndParentLinks` (`src/utils/TreeUtils.js:96`). A's ids resolve
in B, and A's tree stays reachable.

*Fixed (#2644):* there is no table to clear. `utils/TreeUtils.js#lookupFor`
derives it from the store's `rootElement`, memoised per tree object
(`Containers/elementLookup.js#currentElementLookup`), so each load, return or
edited tree has its own. Installers still call `linkParents`.

### 3.5 PlaceMark is bound to the first viewer — possibly reachable (#2017)

`MarkerControl.jsx:100-118` creates the store's `placeMark` once (`if
(placeMark) return`), with an empty cleanup. `PlaceMark`'s constructor
captures the context's DOM element, camera and scene
(`src/Infrastructure/PlaceMark.js:28-45`), and `onRender` reschedules itself
with `requestAnimationFrame` forever (`:304-311`); `MarkerControl.jsx:115`
starts a second chain. A theme toggle after Notes has opened would leave
markers on the disposed scene. Module-level `placeMarkGroupMap` /
`prevSynchSidebar` (`MarkerControl.jsx:457-458`) carry svgGroups across.

### 3.6 The Drive blob URL is never revoked — reachable (#2018)

`CadView.jsx:782` does `URL.createObjectURL(download.blob)` for every OAuth
Drive download and never revokes it. Each theme toggle on a Drive model
downloads and pins another copy. Before revoking, confirm nothing reads the
URL after `load` resolves.


## 4. Phase 1 — in-app switching, one model at a time

### 4.0 Decided 2026-11-02: switching away is not closing

The first Phase 1 plan cancelled the old load on every model change. That
is the wrong default: a user who opens a large model, starts an AI session
on it and moves to another model while the repo scripts run expects to come
back to a finished load, not a cancelled one. So:

- **Switch away → the load keeps running** in the background, in its own
  model's session.
- **Close, or eviction under memory pressure, → cancel.** This is the only
  cancel path (§4.5, #2031), and both are rare and explicit.
  With the engine in a per-model worker (engine-worker.md §5.2), eviction
  first terminates idle engines, which cancels nothing; it cancels a load
  only when no idle engine is left to evict.
- **Interactive at the index.** A model becomes usable — tree, properties,
  search, the assistant's `model.*` reads — once its index and spatial tree
  exist; geometry streams in after (§4.2, #2029).
- **Avoid blocking calls**, and make async the ones we need (§4.4, #2030).
- **Stale writes are solved by structure, not guards.** Each load writes
  into its own session's state, never the global store, so a load that
  finishes after the user moved on has nothing shared to corrupt (§4.3,
  #2019).
  This retires Phase 0's identity guard and replay-time clear
  (`forgetLoadedModel`, `CadView.jsx:394, 419`) rather than adding more.

**What sessions + close must cover** — the four problems a page load used to
solve for free, which the cancellation plan was meant to cover:

1. **Waiting behind the old load.** `onViewer`'s in-flight guard queues B
   and replays it only after A ends (`isViewerReloadPendingRef`,
   `CadView.jsx:367`). Sessions remove the queue: B's session starts at
   once, A's keeps going.
2. **Peak memory.** A running load holds its engine's whole WASM heap.
   Under sessions that's intended for an open model; close and eviction
   (§4.5) are what bound it.
3. **Stale writes.** `setModel`, `rootElement`, search, analytics and
   metering, alerts and Sentry, the GLB writer — the inventory on #2019.
   Session-scoped state makes each write land on its own model.
4. **Freeing the processor mid-parse.** Disposing a viewer calls
   `CloseModel`, which frees the geometry processor (§2.3) while a parse
   may still run against it (read from code, not reproduced). Under
   sessions a switch disposes nothing; close does, after aborting the load.

### 4.1 P1.0 Measured 2026-11-02 (#2028)

**Method.**
- **Engine:** a Node harness against the pinned conway (`1.1626.740`). Single-threaded WASM, as in prod, with a cold compile per process. It drives the calls `parseIfcWithConway` makes on the `demandGeometry` path, with the same open settings (`DEFER_GEOMETRY`, `GEOMETRY_BUDGET_MB: 64`, `STREAMING_CONSUMER`). It covers both source modes: buffered (`OpenModelStreamed`) and windowed (`OpenModelStream` over a Blob, which is what OPFS-staged loads use). A 1 ms heartbeat measures event-loop blocking. Each model ran 3 times; medians are shown.
- **Browser:** Share's own Playwright build of `c6006e7`, served locally. Each run used a fresh context, so there was no OPFS cache and no GLB cache hit. Each run recorded the load report, `rootElement` arrival, `PerformanceObserver('longtask')` and memory at `isModelReady`. CPU profiles were taken over CDP and resolved through the source map.
- **Where:** a 4-vCPU cloud container with no GPU. Deployed Share (prod and deploy previews) was blocked by the environment's network policy.

**Environment-dependent; read the ratios, not the absolutes.** The container's Chromium renders through SwiftShader, a software WebGL that runs on the CPU, on the main thread. At full frame rate, the render loop dominated every browser number. SEESTRASSE took 21.3 s at full rate, 4.7 s with frames throttled to 1 Hz, and sp-231MB failed to finish in 900 s. Browser numbers below were taken with rendering removed. In that mode the browser's engine time matches Node to within about 20%. Real-GPU frame cost was not measured.

**Models:**

| Model | Size | Products | Tree nodes |
|---|---|---|---|
| `index.ifc` | 0.02 MB | 13 | 11 |
| Sculpture | 0.31 MB | 519 | 273 |
| Momentum | 5.6 MB | 80 | 69 |
| SEESTRASSE | 24.2 MB | 2,794 | 2,442 |
| sp-231MB (`bldrs-ai/test-models`) | 231 MB | 38,683 | 4,432 |

**The tree is ready well before the geometry** (Node, windowed path, median of 3). "Index" means open plus `getSpatialStructure` called right after the deferred open, before any geometry is extracted.

| Model | Index | All geometry | Ratio |
|---|---|---|---|
| Momentum | 0.25 s | 0.65 s | 2.6× |
| SEESTRASSE | 0.85 s | 2.7 s | 3.1× |
| sp-231MB | 6.7 s | 27.4 s | 4.1× |

- At that point the tree is complete: it has the same node count as after geometry.
- `getItemProperties` answers before geometry in 0.3–0.7 ms, and mid-stream as well (about 10 ms windowed on sp-231MB).
- In the browser today the tree waits for `load()`. For sp-231MB with rendering removed, Conway's parsing ended at +7.6 s from "Opening model", but `rootElement` arrived only at +42.5 s.
- The first mesh already arrives early (+0.6–1.0 s) through the progressive preview.

**Main-thread blocking.**
- **Conway yields during the open,** in 50–130 ms slices on large files. The exception is one stretch at its end: `prepareDemandExtraction` → `prepareExtractionMaps_` → `populateStyledItemsMap` (73%) and `populateRelVoidsMap`. On 231 MB it takes about 1.0 s in Node and 0.6–0.7 s in the browser; on 24 MB about 130 ms. Conway's own comments mark this stretch as deliberately synchronous.
- **The 'names' tree** is one synchronous call of about 200 ms at 231 MB on a buffered open. On a windowed open it pages and yields.
- **Geometry-pump batches** block for at most about 250 ms at batch size 8.
- **Share's own code blocks longer.** These are long tasks in the browser on sp-231MB, with rendering removed, source-mapped:

| Long task | Duration | Where |
|---|---|---|
| GLB cache writer, main-thread part | **6.0 s**, one task | `Loader.js:1033` idle work → `exportAndCacheGlb` → `exportBatchedModelAsInstancedGlb`: `collectInstanceGroups`, `bakeCollapsedBin`, `glbSlim`, gltf-transform `writeBinary` |
| End-of-load assembly | **2.2–2.4 s** | `ShareIfcLoader.parse` → `assembleBatchedModel` → `decorateBatchMeshes`: three-mesh-bvh `computeBatchedBoundsTree` (45%), `robustBoundsFor` (16%), `computeBoundingSphere` |
| Tree build | 0.8–1.0 s | `getSpatialStructure` → `getChildren`, about 99% GC |
| Conway `prepareDemandExtraction` | 0.6–0.7 s | `populateStyledItemsMap` |

**Memory** is the WASM `Memory` plus the JS heap at `isModelReady`, minus the pre-load heap. It covers Share's whole pipeline: the BatchedMesh, BVH and GLB-writer state.

| Model | Memory at ready | ÷ file size |
|---|---|---|
| ≤ 0.3 MB | about 65 MB | — |
| Momentum, 5.6 MB | about 125 MB | 22× |
| SEESTRASSE, 24 MB | 350–390 MB | 15× |
| sp-231MB | 1.25–1.4 GB (WASM 515 MB) | 5.4–6× |

- **WASM `Memory` never shrinks.** After `ReleaseModelGeometry` the linear memory stays the same size (144 MB stays 144 MB in Node). That's expected of WASM: freed blocks go back to the instance's allocator, not to the browser. Whether the release lets the *same* instance reuse those pages (the intent documented at `src/loader/Loader.js:1015-1019`) was not measured; it would need allocator-usage numbers, not `byteLength`.
- **Each new `IfcAPI` pays a cold instantiate** of 190–550 ms.
- **Browser WASM `Memory` is 2–3.5× Node's** for the same model (515 MB vs 144 MB). This is not explained yet.

**Not measured:**
- deployed Share, because the network policy blocks it;
- real-GPU frame cost and GPU memory;
- a warm compile for a second `IfcAPI` in a live page;
- two concurrent loads in one page;
- memory after the GLB writer and the source spill settle.

### 4.2 Interactive at the index (#2029)

Today `onModel` asks for the spatial structure only after the whole load
resolves (`await onModel(...)`, `CadView.jsx:639`, after
`loadModelWithAuthRetry` at `:507`). Ask for it as soon as the engine has
the index, and enable the NavTree, properties, search and the assistant's
reads then; geometry keeps streaming through `ProgressiveLoadSession`. This
helps with or without the page reload, so it can land before sessions.

**P1.0 says it's feasible and worth it.**
- The engine returns the full tree right after the deferred open, and `getItemProperties` answers before and during streaming (§4.1).
- On the windowed path the index is ready about 3–4× sooner than all the geometry: 0.85 s vs 2.7 s on 24 MB, and 6.7 s vs 27.4 s on 231 MB.
- In the browser, sp-231MB's tree is ready to fetch at about +7.6 s but arrives at +42.5 s, so about 35 s of waiting is pure ordering.

Mid-stream property reads worked in the Node harness. Concurrent reads against Share's own batch pump in the browser still need a test as part of this work.

**How it's built.**
- **The seam is the deferred open's return,** inside `parseIfcWithConway` (`loader/conwayDirectIfcLoader.js`), between the open and the first pump batch. IFC and STEP both take it, since both go through `ShareIfcLoader#parse`. Its `onIndexed(modelID)` is started there and **not awaited**: the pump starts at once and the tree walk runs beside it, and a throw there only costs the early tree. It was awaited at first. PSB (860 MB, windowed) showed why that fails: conway's `getSpatialStructure(modelID, 'names')` awaits `ensureLine` for every relationship and every node, one at a time, and each miss pages in a source window. That was ~86 s of serial I/O, which held the pump back and showed up as Parsing (89.7 s against prod's 15.4 s). Prod pays the same walk after the load resolves, outside Total. conway#753 (pinned from 1.1632) walks the tree once, in file order, which takes it from 81 s to 4 s in Node. The walk still awaits window reads, so it stays started-not-awaited. Classic opens, GLB cache hits and non-Conway formats don't call it; they bring the tree up at the end, as before.
- **What CadView gets is the model at its index** (`makeIndexedModelHandle`): the finished model's property and spatial surface, with no geometry. It goes in the store as `indexedModel`, not `model`, because scene consumers (clipper, isolator, ViewCube) take `model` to be the object in the scene. The tree, Properties, TopBar, search and the assistant's read-only `model.*` tools and context read through `selectReadModel`, which prefers it; `view.*` still waits for the finished model. Three things clear it:
  - the load's own `setModel`, which only clears the handle that load set;
  - a failure, which also takes the tree down;
  - the user leaving the model (its session closes, `forgetLoadedModel`), which takes the tree down too. `installModelTree` re-checks that its load job is current after its one await and writes the tree with one `job.set`, so a load the user left never republishes its tree (§4.9).
- **The tree is walked and installed once.** The end-of-load path waits for the index's delivery, which can finish after the geometry, and `onModel` reuses its tree instead of reading the finished model again. A walk that settles after the user has left, or after the load has failed, installs nothing. The model is not ready until its tree is, as in prod.
- **The loading overlay lifts at the index;** it swallowed every click. Since #2043 it lifts earlier still, at the first preview mesh (§4.2a), and the index matters for it only on a model too small to preview.
- **Selections made while geometry streams are kept and painted at the end.** The logical selection, Properties and the URL path work at once. The scene highlight finds nothing to paint until the geometry is in, so `reapplySelectionToGeometry` re-runs the selection through the usual funnel once the model is installed. That includes STEP occurrence rows, whose instances only exist then.
- **Hide and isolate wait for the finished model.** The isolator gets its model at the load's end, so the tree's eye icons appear then. Making them work on streamed geometry is a session concern (§4.3).
- **For sessions (§4.3),** the stages map onto a session's lifecycle: *indexed* (`onIndexed`; tree and properties live), *streaming* (the pump; previews and durable batches), *ready* (`setModel`, isolator, link state). `indexedModel` is the first piece of state a session would own.

### 4.2a Interactive at first mesh (#2043)

On a large model, geometry is on screen well before the index: conway's
parse-time preview channel (`ON_PREVIEW_MESH`) streams render-only meshes
while the parse runs, and on PSB the parse alone is 15–25 s. #2043 makes the
canvas usable from the first of them: the camera, and a double-click that
selects an element. Tree, properties and search still need the index
(§4.2).

- **The overlay lifts at the load's first mesh** (`isFirstMeshShown`, set by
  CadView from the session's `onFirstMesh` and cleared when the load ends;
  `LoadingBackdrop`). Only while the load is the one shown (a `job.set`,
  §4.9): a load the user has left can still put a mesh into its disposed
  viewer, and that must not lift the overlay over the next model (codex
  review on #2052). The snackbar's live load line stays up as the non-blocking
  progress indicator.
- **Preview meshes say which element they are.** `parsePreviewMesh` keeps the
  payload's `expressID` (the product the scene walk reached the placement
  through, the same id the durable batch records in `instanceParents`) as
  `userData.previewExpressID`. AABB imposters (spatial plates, off anyway)
  carry none. `ProgressiveLoadSession` marks its group
  (`userData.isLoadPreview`) so the pick finds it without a scene walk.
- **The pick** (`CadView#canvasDoubleClickHandler`, installed when the load
  starts, not at its end) raycasts only the preview while one is in the
  scene, and takes the nearest hit that names an element
  (`model/previewSelection.js`). The durable batches streaming beside it get
  their pick tables only at the load's end
  (`incrementalBatchedBuilder#finalize`), so they are not raycast: a spot
  only they cover selects nothing until the model is in. That is the main gap
  left, and matters only where the preview's unit and byte caps left
  geometry out of it.
- **Before the index the pick is pending.** The bare id is selected
  (`selectItemsInScene([id], false)`: no URL path, which can't be resolved
  yet), the preview paints it (`ShareViewer#setPreviewSelection` swaps the
  element's preview meshes to the selection material; the pooled originals
  are kept on the mesh and are what teardown disposes), and Properties
  waits: the engine is still parsing, so the selection effect does not ask
  it. When the tree installs at the index, `resolvePendingPreviewPick`
  re-runs the pick through `elementSelection` — the finished model's own
  funnel — which writes the URL path, expands the tree to the row and so
  re-runs the selection effect, which reads properties from the model at its
  index. A pick something else has since replaced is dropped, and that
  selection re-run instead. Shift is a plain pick before the index: a toggle
  needs the rows it would toggle. After the index a preview pick is
  `elementSelection` directly.
- **Hand-off.** The preview is torn down when the durable model installs, and
  the end of the load repaints the selection on it — the #2029 path,
  `reapplySelectionToGeometry`, now also taken when the load had a preview
  pick and no index tree. A preview pick in a load the user leaves, or that
  fails, is cleared like a selection made at the index.
- **Camera follow — chosen for #2043 (2026-11-03): the user's first touch
  hands them the camera for the rest of the load.** A drag (`controlstart`) or a wheel zoom
  (`control`; camera-controls sends no `controlstart` for a wheel, and before
  this a zoom left the follow running) stops `ProgressiveLoadSession`'s
  follow, as before, and so does a camera UI of ours — a ViewCube drag,
  snap, orbit or fit, a `#c:` pose — which sends no control event and calls
  `renderDemand.js#noteUserCamera` at the moment of input instead (codex
  review on #2052, closed at the round cap: with the follow stopped before
  the UI queues its move, no refit can flush or overwrite it). A touch before
  the first mesh counts too: the follow, which attaches its listeners only
  when it starts, reads the load's `RenderDemand#isUserDriving`, set from
  CadView's load-long scope, and never starts. It now also
  **skips the end-of-load auto-fit**
  (`CadView#watchCameraTakenDuringLoad`); the camera limits are still sized to
  the model. A user who has orbited during a 60 s load is looking at
  something, and a fit at the end would yank it away; one who hasn't gets
  the follow and the fit as before. No resume-follow: the ViewCube's fit
  reframes on request, and a follow that came back after a fit would undo
  the next touch. An untouched load keeps the fit; a `#c:` link keeps its
  pose.
- **On-demand painting while the model streams in**
  (`viewer/three/renderDemand.js`, DESIGN.md §"Render loop & perf
  monitor"). Lifting the overlay during the parse means frames paint while
  loading on every device — they always did under the overlay, but nobody
  could use them. On software WebGL each frame competes with the parse and
  the pump for the main thread and costs more as the scene grows
  (browser-load-measurement.md §Confounders). So for the length of the load
  (from CadView's load start, through the download and OPFS staging, to the
  session's finish as the durable model goes in) the loop paints only when
  asked: at once for the user (camera
  moves, selection, resize) and for the first geometry, within a budget for
  the load (geometry, the follow's refits, a 1 s heartbeat; at least 100 ms
  apart and four times the last paint's cost, so background painting takes
  about a fifth of the time). After the load every frame paints, as before,
  so nothing outside the load has to ask. Scopes nest: CadView holds one for
  the load and the session one for the parse, so an aborted first attempt
  that CadView retries leaves the retry on demand. A camera move paints at
  once unless the follow made it. A ViewCube snap or a fit moves the camera
  with no control event and is the user's; the follow's own fits are snaps,
  made synchronously inside `RenderDemand#runFollowMove`, which attributes
  exactly the updates made in the call (codex review on #2052: a time window
  after each fit, the first cut, swallowed a ViewCube snap inside it).
  On-demand painting starts at CadView's load start, not the session's,
  because the empty scene's paints during the download and OPFS staging cost
  as much: at native rate they put PSB's `Opening
  model` 48 s after navigation, against 12 s with them gone (13 s with the
  loop frozen).
  The cost is measured from a paint to the next frame, not around the draw
  call. A first cut timed `composer.render()`: ~27 ms a paint on
  SwiftShader, while the paints behind it kept sp-231MB loading past
  15 minutes at native frame rate. With painting switched off and the loop
  still ticking, the same build loaded it in 53 s, the frozen-loop time: the
  ticks are free, and the GPU-process work behind each paint, which holds
  back the next frame, is the whole cost. The gap has no upper bound: a 2 s
  cap, meant to keep streaming geometry visibly moving on a slow GPU, took
  sp-231MB's Geometry from 42 s back to 624 s, its paints costing more than
  two seconds each. The load's first geometry paints at once, whatever the
  budget, so first pixels never wait on it.

**Measured 2026-11-03** (same container and build method as §4.1:
playwright builds of `main` and of this change, served locally, fresh
context per run, persistent profile for PSB's windowed open; interleaved
main/new pairs; times in seconds from the `Opening model` line).

| RAF | model | build | n | camera (overlay lifts) | pick possible | first geometry painted | ready | Parsing | Geometry | Total | paints before ready |
|---|---|---|---|---|---|---|---|---|---|---|---|
| frozen | PSB | main | 3 | 26.9 (26.3–27.4) | 83.5 (80.1–86.1) | — | 83.4 (80.0–86.0) | 27.3 (26.6–27.8) | 47.3 (45.1–50.1) | 93.7 (89.0–95.7) | 0 |
| frozen | PSB | new | 3 | 0.6 (0.4–0.6) | 0.6 (0.4–0.6) | — | 79.6 (79.1–84.5) | 26.2 (25.5–26.3) | 46.0 (46.0–49.8) | 88.8 (88.3–94.1) | 0 |
| frozen | SEESTRASSE | main | 3 | 1.2 (1.2–1.3) | 5.2 (5.1–5.6) | — | 5.1 (5.0–5.5) | 1.2 (1.2–1.3) | 3.1 (3.0–3.4) | 5.9 (5.6–6.1) | 0 |
| frozen | SEESTRASSE | new | 3 | 0.3 (0.3–0.4) | 0.3 (0.3–0.4) | — | 5.0 (4.8–5.2) | 1.3 (1.2–1.4) | 3.0 (2.9–3.2) | 5.7 (5.5–5.8) | 0 |
| frozen | sp-231MB | main | 3 | 9.2 (9.1–9.5) | 51.0 (45.7–51.8) | — | 50.9 (45.5–51.7) | 10.5 (10.4–10.6) | 37.1 (31.7–38.0) | 57.6 (53.1–59.4) | 0 |
| frozen | sp-231MB | new | 3 | 0.3 (0.2–0.3) | 0.3 (0.2–0.3) | — | 43.8 (42.4–50.8) | 9.8 (9.5–10.6) | 30.3 (29.7–36.8) | 50.8 (49.9–58.5) | 0 |
| native | PSB | new | 1 | 0.5 | 0.5 | 0.5 | 97.1 | 26.5 | 64.0 | 105.7 | 61.0 |
| native | SEESTRASSE | main | 2 | 6.9 (6.7–7.1) | 32.4 (29.0–35.8) | 1.4 (1.3–1.4) | 31.2 (27.8–34.5) | 6.8 (6.6–7.1) | 23.3 (19.9–26.8) | 34.6 (31.4–37.7) | 142.5 (140.0–145.0) |
| native | SEESTRASSE | new | 2 | 0.4 (0.4–0.4) | 0.4 (0.4–0.4) | 0.4 (0.4–0.4) | 6.4 (6.3–6.4) | 1.5 (1.5–1.5) | 4.2 (4.1–4.2) | 7.1 (7.0–7.2) | 7.0 (7.0–7.0) |
| native | sp-231MB | main | 1 (1 timed out) | 121.6 | > 875 | — | > 875 | 132.2 | > 875 | > 875 | 1626.0 |
| native | sp-231MB | new | 2 | 0.3 (0.3–0.3) | 0.3 (0.3–0.3) | 0.3 (0.3–0.3) | 57.5 (53.9–61.0) | 11.4 (11.1–11.7) | 43.3 (40.3–46.4) | 64.4 (60.9–67.9) | 35.0 (34.0–36.0) |
| native + orbit | PSB | new | 1 | 0.5 | 0.5 | 0.5 | 267.2 | 125.6 | 135.7 | 275.9 | 1805.0 |
| native + orbit | SEESTRASSE | new | 2 | 0.4 (0.4–0.4) | 0.4 (0.4–0.4) | 0.4 (0.4–0.4) | 8.1 (7.8–8.3) | 3.8 (3.8–3.8) | 3.6 (3.4–3.8) | 9.0 (8.7–9.3) | 29.0 (28.0–30.0) |
| native + orbit | sp-231MB | new | 1 | 0.3 | 0.3 | 0.4 | 215.5 | 71.9 | 140.6 | 224.5 | 694.0 |

Medians, with the range when n > 1. *frozen* = `RAF_THROTTLE_MS=3600000` (no frames at all: the load-time comparison); *native* = Chromium's own frame rate; *native + orbit* = the camera kept turning from the overlay lift to ready (in-page: one `controlstart`, then `rotate` every 33 ms), the worst case of a user interacting. *camera* = the overlay lifts; *pick* = a double-click can select (`main` installs the handler at the load's end); *first geometry painted* = the first paint with model geometry in the scene (not measurable with the loop frozen). "paints before ready" counts render-closure calls that did work. `main` was not run at native rate on PSB: it does not finish sp-231MB in 900 s.

- **First interaction possible**, loop frozen: the camera from 1.2 / 9.2 / 26.9 s to 0.3 / 0.3 / 0.6 s (SEESTRASSE / sp-231MB / PSB), a pick from 5.2 / 51 / 83.5 s to the same 0.3–0.6 s. The stages themselves are unchanged within the run-to-run spread.
- **On-demand painting** is what lets a native-rate load on software GL come near the frozen-loop one: SEESTRASSE 34.6 → 7.1 s total, sp-231MB from not finishing in 900 s to 64 s, PSB 106 s against 89 s frozen.
- **Interacting costs what its frames cost.** Orbiting non-stop paints every frame: on SwiftShader that took sp-231MB from 64 to 225 s and PSB from 106 to 276 s. A real GPU's paint is far cheaper; not measurable here.

**Not covered:** picking durable batches mid-stream (above); a pick's
properties before the index; shift multi-select before the index; real-GPU
frame cost, which on-demand painting only bounds from above.

### 4.3 Per-model sessions (#2019)

Each open model gets a session that owns:

- its engine (`IfcAPI`) and loaded scene object;
- its load job — download, parse, `ProgressiveLoadSession`, the idle GLB
  writer bound to *this* session's `ifcAPI` rather than read from
  `viewer?.IFC?.loader?.ifcManager` at run time (`Loader.js:994`);
- its per-model state — the inventory from the earlier `resetModelState()`
  plan (#2020, now folded in here): `model`, `rootElement`, `elementTypesMap`,
  `searchIndex`, `preselectedElementIds`, NavTree expansion, isolation
  (incl. `isTempIsolationModeOn`), `displayOverrides`, notes/markers and
  their selection ids, `versions`/`activeVersion`, `opfsFile`,
  `isCacheWriteInFlight`, `elementsById`, hidden elements (already keyed per
  model by `claimHiddenElementsForModel`);
- its load status, so a background load can't overwrite the active model's:
  `isModelLoading`, `loadReportLines` / `currentLoadLine` / `loadResult`,
  `isModelReady`, `glbArtifact` and `loadedFileInfo`
  (`src/store/IFCSlice.js:16, 24, 30, 43, 47, 88, 94`). The status bar,
  load report and export controls read the active session's;
- its selection, so returning to a model restores what was selected there:
  `selectedElement`, `selectedElements`, `selectedAnchorIds`,
  `selectedInstanceIds`, `selectedOccurrencePath` and
  `selectedSolidExpressId` (`src/store/NavTreeSlice.js:33, 36, 43, 56, 63,
  73`). The `#sel:` / element-path permalink is written from the active
  session's selection on rebind;
- its window-handler bindings (`window.ondblclick`, `setKeydownListeners`).

The view binds to the active session; switching rebinds the view, it does
not reset or dispose the session. Viewer rebinding includes PlaceMark
(#2017). This pulls Phase 2's per-model store shape (§7) forward. Each
slice owns its session-scoped fields, so a new per-model field gets one by
construction.

**Status (2026-11-19).** The list above is the target. Decision 6 (#2011)
splits it: step 1 (§4.9) builds the session with one live session, so a
switch still closes the old one, and moves the load job, its abort, the
engine handle, the GLB writer's engine binding, the window handlers and
the load-written store fields under it. The selection, the inventory's
other fields (isolation, `displayOverrides`, notes, versions,
`preselectedElementIds`) and the load status the status bar reads stay
where they are reset today, because only a session that outlives a switch
needs them saved and restored: that is step 2 (#2031), under
`?feature=workspace`.

### 4.4 No blocking calls (#2030)

*Written before the engine worker.* Since #2083 each model's engine runs
in its own worker, so a background parse no longer shares the page's
thread (item 4, done by #2053); item 1's preparation moved into the GLB
writer worker in #2035. What is left on the page is Share's own work: batch
assembly, the scene, and the GLB writer's main-side half. The list below is
P1.0's, kept for its measurements.

The suspect was a long synchronous initial parse, and P1.0 cleared it: Conway already yields (§4.1). The long blocks are mostly Share's own. In priority order:

1. **The GLB cache writer's main-thread preparation: a single 6.0 s task on 231 MB.**
   - Path: `exportBatchedModelAsInstancedGlb`, `src/loader/glbBatchedExport.js:264` → `collectInstanceGroups` `:111`, `bakeCollapsedBin` (`src/loader/glbCollapse.js:227`), `glbSlim` (`collectBufferViewHolders`, `src/loader/glbSlim.js:157`).
   - It is scheduled as idle work (`Loader.js:1033`), but one idle callback runs it all at once.
   - It already blocks every large cold load today, and it would land in the middle of the foreground model's interaction when a background load finishes.
   - Fix: chunk it, or move the preparation into the existing GLB writer worker.
2. **End-of-load assembly: 2.2–2.4 s.**
   - Path: `assembleBatchedModel` (`src/model/buildBatchedConwayModel.js:165`) → `decorateBatchMeshes` `:81` → `computeBoundsTree` per batch (`:140`, three-mesh-bvh `computeBatchedBoundsTree`).
   - `robustBoundsFor` (`src/model/robustBounds.js:204`) shows up in the same task.
   - Fix: slice it across batches, or build the BVH lazily.
3. **Conway's `prepareDemandExtraction` → `populateStyledItemsMap`: about 1 s on 231 MB in Node, 0.6–0.7 s in the browser.** It needs a Conway issue asking for it to be sliced.
4. **A worker for the engine: deferred.**
   - Even after 1–3, every 50–130 ms parse slice is a long task, so a background parse still drops some foreground frames.
   - A worker is needed only if background loads must not drop foreground frames at all.
   - Decide once there are two-concurrent-load numbers and real-GPU frame numbers; neither was measurable in the container.

Items 1 and 2 are worth doing even before in-app switching: they are main-thread blocks of several seconds on every large cold load.

### 4.5 Close and eviction — the only cancel path (#2031)

On an explicit close, or an LRU eviction when the memory budget is
exceeded (phones first).

**Budget, from P1.0 (§4.1).**
- Count about 6× file size per open large model, with a floor of 100–150 MB per open model, measured as WASM plus JS heap at ready. That's 1.25–1.4 GB for 231 MB, 350–390 MB for 24 MB, and about 65–125 MB for small models.
- These figures exclude GPU memory, and they were measured in software WebGL.
- On phones, a single 231 MB model already exceeds typical tab limits. The practical mobile policy is one large model resident.

**On the worker path, eviction and close are `terminate()`** (engine-worker.md §5.2–§5.5), which frees the instance whatever still references the model. On the main-thread path: **WASM `Memory` never shrinks**, so memory goes back to the browser only when the whole instance is collected: eviction must drop the session's `IfcAPI`. `ReleaseModelGeometry` returns nothing to the browser. It may let the same instance reuse those pages, but that doesn't help here, because a new model gets a new instance (§4.3). The steps:

1. abort the download and the parse — an `AbortSignal` through
   `Loader.load` to `ProgressiveLoadSession.abort()`
   (`src/loader/ProgressiveLoadSession.js:298`) and the batch pump;
2. drop or cancel the session's idle GLB writer;
3. release every reference to the session's `IfcAPI` so the whole
   instance is collectable (§2.4), then `CloseModel` — never before the
   parse has stopped. `ReleaseModelGeometry` alone returns nothing to the
   browser (§4.1).

An evicted model reopens like any other (its GLB cache hit makes that
cheap where one exists).

### 4.5a Phase 1a step A, as built: the switch aborts the load it leaves

Phase 1a is "switch = close", one model at a time (#2011), so until
sessions (§4.3) the close path above is what a switch takes, and it is
built for that case only: no `EngineHost`, budget, LRU or rehydrate. All
of it is under the in-app switch (`spaModelNav`, on by default since step
F, §4.8); with the kill switch or the rollback on, nothing is aborted and a
switch mid-load still waits behind the load.

- **Who owns a load.** Each CadView `onViewer` run gets an
  `AbortController`, since #2019 its model session's load job's (§4.9).
  Leaving the model aborts it before `initViewer` disposes the viewer the
  load streams into: on a model change, by closing the session, and on a
  viewer re-created for the same model (a theme or view-settings change),
  in `initViewerCb`, which `onViewer` then reloads into the new viewer. The aborted run unwinds at its next await
  and the next model's load starts then. Loads stay one at a time, which
  the per-load module state (the load reporter, the artifact generation,
  the streaming selection) still assumes; what changed is that "the end of
  the load in flight" is now its next await, not its end.
- **What the signal reaches** (`utils/loadAbort.js`). `Loader.js#load`
  races its download, OPFS staging and parse against it, quiets its
  `onProgress` and `setOpfsFile` for the work it cannot stop, never falls
  back to a direct fetch for an abort, and skips the idle GLB writer of a
  model left before it ran. `ShareIfcLoader#parse` (IFC and STEP alike)
  terminates the engine worker (`engineModelLoad.js#abort`: the open, the
  pump and every pending request reject; a spawn still starting is closed
  when it lands), or, on the main-thread engine, stops the pump at its next
  batch; the open there is one wasm call and runs to its end. Either way
  nothing is registered with the viewer and the parse rejects with a
  `LoadAbortedError`, not null. The mesh loaders (GLB, OBJ, STL, …) have no
  engine and cannot be stopped: their parse runs on and its model is
  dropped, never registered.
- **The close path for a model that never registered** (#2031's).
  `ShareIfc` tracks each engine load parsing into it (`trackEngineLoad`),
  and its `dispose` aborts them, beside closing the registered models.
- **Nothing of the left model is written after the abort.** Since #2019 a
  write goes through the run's load job, which is not current once aborted
  or once its session is closed (§4.9), so after A → B → A a run given up
  for its viewer is not "current" again: the return is a new session. The run's
  catch takes an abort as an abort: no alert, no `load_failed`, no Sentry;
  one GA `model_load_aborted` (`phase`, `format`, real opens only). The load
  report is cleared, not frozen with a "Load failed" line
  (`LoadReporter#end(…, {isAborted})`).
- **The store's per-model state goes when the user leaves**
  (`CadView#forgetLoadedModel`, through `store/modelState.js` since #2019,
  §4.9): `model`, `isModelReady`, the tree, search, `loadedFileInfo`, the
  export artifact, `opfsFile` and the load report, so the page reads as a
  fresh page load does before the model arrives. Before, `model` stayed A
  until B's `setModel` (§2.4).
- **With the kill switch on** (`?feature=disableSpaModelNav`, §4.8; before
  step F, off the flag) a theme change mid-load still lets the load run
  into the disposed viewer, which then fails at `addIfcModel` with "Cannot
  read properties of null (reading 'items')" (an alert, and a Sentry
  capture), and the model is not reloaded. Seen in a probe on index.ifc
  held at its index; fixed under the switch, so for everyone since step F.

Verified by `modelSwitchMemory.spec.ts` (§6) and unit tests beside each
piece.

### 4.6 `navigateToModel` in-app, behind a flag (#2021)

`navigate()` instead of `location.assign`, keeping `withCurrentSearch`;
`navigateToInMemoryModel` folds in.

**Decided 2026-11-01: its own flag, `?feature=spaModelNav`, not
`?feature=workspace`.** That way the switch can burn in and roll back
without touching the workspace shell.

**Built (Phase 1a step 0).** Under the flag `navigateToModel` calls the
caller's react-router `navigate()` (every caller passes one; without one it
still loads the page), after the same `withCurrentSearch` and upload-guard
disarm as the page-load path. Flag off, it is the page load it was.
`navigateToInMemoryModel` stays always in-app and now disarms the guard
too; before, an in-memory upload left it armed for the next model.

**Built (step C, #2021): every surface, and Back/Forward.**

- *Each open surface,* desktop and mobile, in
  `src/utils/spaModelNavSurfaces.spec.ts`: Samples (Caffeine, whose fixture is
  a small PDB; the Momentum route serves stub bytes), the Open dialog's
  GitHub browser and Local tab, drag-and-drop with OPFS and without (the
  in-memory path), the Versions panel, Save to GitHub, and the ProjectsDrawer
  (under `?feature=workspace`, the only place it renders). Each asserts the
  same document, the new model shown at the surface's URL, and the flag kept.
  The search bar's link open is `spaModelNav.spec.ts`'s. Not covered: My
  Exports, which no surface mounts today (SaveModelControl leaves it out,
  glb-export-premium.md §4.5; `ExportsList.test.jsx` pins its call), and the
  Drive tab, which needs Google's Picker.
- *Back and Forward,* `src/utils/spaModelHistory.spec.ts`: A (a link with an
  element path, a `#c:` camera and a `#cp:` cut plane) → B → C in-app, then
  Back, Back, Forward, Forward. Each lands on its own model (title, NavTree
  root, a new model object), A with its selection, camera and cut plane, each
  entry's URL as the user left it, no page load and no history entry added.
  Back steps past a model's panel entries (opening the search bar pushes
  `s:` entries, `useHashState`), so the walk presses Back until the path
  changes.

What the walk found, and fixed:

- *A selection token written into the next model's URL.*
  `SelectionHashWriter` re-runs on a path change, and an in-app open or a
  Back changes the path a few renders before the left model's viewer,
  selection and `isModelReady` are replaced: it wrote the left model's
  `#sel:` into the next model's URL as a history entry, then removed it in
  another once the selection was reset. It now writes only into a URL with
  the model file (or, for a Drive route, the file id) it became ready at.
- *Forward lost after a Back.* `useHashState` brought the hash in line with a
  panel's state with a push on every location change. On a Back to an entry
  whose panel token the state no longer held, that push dropped every
  entry ahead, so Forward went nowhere; an in-app open with a panel open put
  the token back as an entry of its own. A rewrite after a location-only
  change is now in place (`replaceHashParams` / `removeHashParamsInPlace`);
  a state change is still its own entry.
- *A streamed write landing in another entry.* The live view link's terms
  (the camera, a dragged cut plane, the display: `Share/viewLink.js`) write
  after a 250 ms debounce, into whatever URL is the page's then. A write
  scheduled before a Back or an in-app open now lands only in the entry it
  was made in (`createLiveTerm` over `utils/debounce.js#debounceInHistoryEntry`,
  keyed by react-router's `history.state.key`), and the camera link writes
  only while the store's route result is the one its viewer was built for
  (CameraControl), since the old viewer's camera goes on moving until it is
  disposed. The window is a few renders, too short to hit in an E2E, so the
  unit tests pin these.
- *Versions panel links had no slash between the commit and the file*
  (`…/<sha>ifc/misc/box.ifc`), with or without the flag: a GitHub route
  result's `filepath` has no leading slash.

Test infra the surfaces needed: the GitHub mock's blob sha is per fixture
path (`__mocks__/fixtureBlobSha.ts`; one shared sha let the OPFS cache serve
box.ifc's bytes for another file in `ifc/misc/`), and every cypresstester file
downloads `index.ifc` from the test server (window.ifc's raw.githubusercontent
download never reached its `page.route`, part of #1269).

Left for Phase 1b: the ProjectsDrawer capture's reload-shaped reasoning
(`src/store/WorkspaceSlice.js:165-170`, `src/workspace/persistence.ts:140-143`,
`src/Containers/ProjectsDrawer.jsx:197-203`), harmless in-app.

### 4.7 Open risks

- **Main-thread contention between concurrent loads (§4.4).**
  - Conway yields in 50–130 ms slices, so every slice is a long task, and a background parse will drop some foreground frames.
  - Share's 2.3 s assembly task is the big block left on the page; the 6 s writer task moved to the GLB writer worker (#2035).
  - Two concurrent loads have not been measured.
- **Memory is the sum of the open models,** one WASM instance each, at about 6× file size for large models (§4.1). The budget and eviction (§4.5) are what keep phones alive.
- **Each new `IfcAPI` pays a cold instantiate of 190–550 ms.** Whether a second instance in a live page compiles warm is unmeasured. It affects reopen cost after eviction.
- **Unexplained: browser WASM `Memory` is 2–3.5× Node's** for the same model.
- **Resolved by P1.0:** the initial parse is *not* one long synchronous call; it yields, except for `populateStyledItemsMap` (§4.4 item 3).


### 4.8 Default-on and rollback (step F)

**On by default.** `spaModelNav` is `isActive: true`. Whether an open is an
in-app switch or a page load is one predicate,
`utils/spaModelNavMode.js#modelPageLoadReason`, read by everything that
behaves differently for a switch, so none of them can disagree:
`navigateToModel` (switch or `location.assign`), CadView's load ownership
(the load job's abort, the store reset, the viewer-replaced reload; §4.5a,
§4.9) and `ShareIfc#dispose` (the in-flight engine aborts). It is read
from the URL at each call; the query rides from one open to the next
(`withCurrentSearch`), so a page and the opens it makes agree.
`?feature=spaModelNav` is harmless: on is on.

**Rolling back.** The same shape as the engine worker's (engine-worker.md
§7.2) and render-on-demand's (DESIGN.md §"Render loop & perf monitor"):
- *Prod-wide:* set `disableSpaModelNav` to `isActive: true` in
  `FeatureFlags.js` and deploy. The predicate reads that static value before
  any URL flag, so every open from a surface is a page load again, including
  links that still carry `?feature=spaModelNav`; step A's abort and store
  reset go with it. What stays in-app is what was in-app before step 0: the
  no-OPFS in-memory open (a page load would end its `File`), a theme or
  view-settings rebuild, the alert's Reset, and a `/v/u` search.
- *Not* `spaModelNav: false`. `isFeatureEnabled` ORs a static flag with the
  URL, so every `?feature=spaModelNav` link (burn-in links, specs, shared
  previews) would stay in-app, and `withCurrentSearch` would carry it to
  every open after.
- *One session:* `?feature=disableSpaModelNav`, the first thing to try on a
  report that looks like the previous model's state left behind (a wrong
  tree, markers or selection, a stale panel, memory growing per switch): if
  it is right with the switch off and wrong with it on, it is a switch bug.
  The switch is read when an open is made, from the page's URL, so it takes
  effect from the page that carries it: paste it into the current URL and
  reload, then open models as usual (it rides into each page it loads).
  A link whose own query names it loads the page from any page
  (`navigate.js#namesKillSwitch`): the destination reads the mode from its
  own URL, so an in-app open there would be neither mode (codex on #2222).
- *To confirm which mode a page is in:* every Sentry event carries
  `model_nav` (`in-app` or `page-load:<reason>`) and `model_open` (`page`
  for the page's first open, `in_app` for one switched to in the same
  document), set at the start of each load (`utils/reportModelOpen.js`).
  GA's `real_model_open`, `load_failed` and `model_load_aborted` carry the
  same `open_kind`, so the failure rate of in-app opens can be read against
  first opens (`load_failed` ÷ (`real_model_open` + `load_failed`) per
  `open_kind`): a regression of the switch shows as `in_app` failing more
  than `page`.

**Burn-in.** Before the flip, the whole Playwright suite (both form
factors) ran on a build with the switch on by default; results and what it
found are in the step F PR. Tests that pinned "flag off = page load" now
pin the kill switch (`spaModelNav.spec.ts`: a page load per open and per
Back, the switch riding into the loaded page; `openPerOpen.spec.ts`: a
theme toggle is one open with the switch off too; `navigate.test.js`,
`CadView.test.jsx`, `ShareIfc.dispose.test.js`), and every spec that named
`?feature=spaModelNav` (the memory, marker, history, surfaces and per-open
specs) runs on a plain link, so on the default path.

### 4.9 Phase 1b step 1, as built: per-model sessions (#2019)

Decision 6 (#2011) orders Phase 1b: this step, then `EngineHost` (#2031),
then the ProjectsDrawer, then #2030. This step introduces the session as
the unit that owns a model, **with one live session and no change in
behaviour**: a switch still closes the old model, as in Phase 1a. Background
sessions (a left load runs on and a return restores it) are step 2's, under
`?feature=workspace`.

**The shape** (`session/modelSession.js`):

```
ModelSessionHost            one per CadView (a ref, like previousThemeChangeCbRef)
  active ──► ModelSession   {id, modelKey, loadState, job, engine, windowHandlers}
               job ──► LoadJob   {controller (abortable under the switch), isCurrent(),
                                  set(partial), ifCurrent(fn), throwIfLeft()}
host.open(key)     same key → the active session (theme / view-settings rebuild, auth re-run);
                   else close the active one, make a new one active, onForget({isSwitch: true})
session.beginLoad  a new run; the previous is aborted and stops being current; one given up
                   before its model was on screen is forgotten (onForget({isSwitch: false}))
session.close()    abort the run, unbind its window handlers, close its EngineSession, drop it
host.closeActive() CadView unmounting: close without forgetting (the next CadView forgets)
```

- **Writes are session-scoped.** A load writes the model's state only
  through its job: a store field with `job.set`, anything else (the scene,
  the viewer, a window handler, an analytics send, an alert) after
  `job.isCurrent()` or `job.throwIfLeft()`. A job is current while its
  session is the active one, it is the session's latest run, and it was not
  aborted. A load the user has left belongs to a closed session, so
  whatever it does next writes nothing, whether or not its work could be
  stopped (a mesh parse can't) and whether or not it had a signal (the kill
  switch has none). This is decision 4's "retire Phase 0's guards rather
  than add more".
- **What moved under the session:** the run's `AbortController` (was
  `loadAbortRef`); the engine its model was parsed into (`session.engine`,
  the model's `EngineSession`, closed with the session); the window
  handlers (`window.ondblclick`, `window.onkeydown`, unbound at close); and
  every load-written store field: `model`, `indexedModel`, `rootElement`,
  `elementTypesMap`, `isModelReady`, `isFirstMeshShown`, `loadedFileInfo`,
  `opfsFile` (the Loader's `setOpfsFile` is the job's), the tree's install
  (one `job.set`, so the panels see the tree and its model together), the
  failure path's alert and reports, the open's analytics, the meter and the
  end-of-load scene and link work.
- **The store's per-model state is declared by its slices.**
  `IFCSlice#ifcModelState`, `NavTreeSlice#navTreeModelState` and
  `BrowserSlice#browserModelState` are spread into each slice's initial
  state, and `store/modelState.js#resetModelState` resets them all (plus the
  search index, cleared in place). That replaced `forgetLoadedModelState`'s
  field list. A static test (`modelState.test.js`) fails if CadView calls a
  load-written field's setter itself rather than through its job.
- **The idle GLB writer is bound to its own load** (`Loader.js`): its engine
  (the worker's `EngineSession`, or the viewer's IFC manager) is read when
  the load ends, not off `viewer.IFC.loader.ifcManager` when the browser is
  idle, and only the writer that raised `isCacheWriteInFlight` clears it, so
  a left model's writer ending can't take the next model's down.

**Out of CadView** (#2247, at the owner's ask; §4.10 has the rest): the
failure path's alert, reports and analytics (`Containers/loadFailure.js`),
the open's analytics, engagement and no-geometry alert
(`modelOpenEvents.js`), the scene placement and the hidden-element
reapply (`modelPlacement.js`), the session host and its unmount close
(`useModelSessionHost.js`), and the store half of the forget
(`store/modelState.js#forgetModelState`).

**A load owns its report and its loading UI** (codex on #2247). An in-app
open across route families (`/v/u`, `/v/g` ↔ `/v/p`) remounts CadView, and
each CadView has its own host and load queue. So the left view's load can
still be unwinding after the next view's load has begun, as a mesh parse
can't be stopped. Before, that unwind ended the next load's report
(`endLoadProgress` acted on whichever reporter was active), took its overlay
and snackbar down, and wrote its late progress into the next report. That
was already on main since #2222. Now:

- **The report.** A load holds its own reporter. Until open-t200's slice R
  it was the module's one reporter, and its `onProgress` and end were
  no-ops once that reporter was not the active one. Since R each load job
  makes its own (`LoadJob#beginReport`), which writes the store only
  through the job, so only while the run is current: the fix holds by
  construction (design/tracks/open-t200/layering.md §4.4).
- **The overlay and the "Loading …" snackbar.** They belong to the load job
  that put them up (`LoadJob#showLoading`, a page-wide owner), and only that
  job takes them down. A job given up with no load after it still takes its
  own down, so nothing is left stuck.
- **The window before the unmount close.** The left view's session is
  closed a microtask after it unmounts (useModelSessionHost.js), and the
  next view can open its own first. A session is current only while its
  host is the one that opened a session last (`pageHost`), so the left one
  stops writing the moment the next view opens.
- **What a switch inside one view does.** It leaves the left load's overlay
  up until that load unwinds, as before. The overlay is not in the
  per-model reset.

 (`isLoadSuperseded` over
`dedupeModelKeyRef`), the replay-time `forgetLoadedModel` and its alert
restore (`alertAtLoadStartRef`; a left run's alert never lands now), and
`forgetLoadedModelState`'s list. What stays in CadView is sequencing, not a
guard: loads still run one at a time (`onViewer`'s in-flight queue), because
of the module-level per-load state below.

**What changed, and only with the kill switch on**
(`?feature=disableSpaModelNav`). There a left load is not aborted and runs
to its end before the next starts. Before, its tail still wrote the left
model into the store under the new URL, rebound the window handlers to the
disposed viewer, metered it, and reported its failure (an alert the replay
then cleared, a Sentry capture, a `load_failed`). Now it writes none of
that and ends as `model_load_aborted`, as the default path already did. The
store reset on a switch stays the pre-step-A one there (the first mesh and
an indexed tree), as §4.5a decided.

**Left for step 2 (#2031, `EngineHost`).**
- Background-finish (A finishes in the background and its session holds
  its result), the selection restore on return, and the return-to-A E2E.
  Step 1's job writes straight into the store or nowhere; step 2 gives a
  background session its own copy of `modelStateDefaults()` to write into,
  pushed to the store when the view rebinds.
- **Module-level per-load state**, which keeps loads one at a time:
  the load reporter (`loader/loadProgress.js`: the report lines, the stall
  watchdog, `currentLoadSerial`), the artifact generation
  (`loader/glbArtifactPublish.js`'s `generation`), the streaming selection
  (`model/streamingBatchPick.js`, one per scene, on the viewer's
  `scene.userData`), and the GLB writer's in-flight owner
  added here (`Loader.js#cacheWriteOwner`). Cap N (slice 3b of
  [layering.md](../tracks/open-t200/layering.md) §7) needs each per session. The reporter has ownership already (below),
  but there is still one active reporter for the page: the loader's own
  reports (`reportModelInfo`, `reportEngineLog`, `reportCacheHit`, …) still
  go to whichever one is active.
- **The scene is the viewer's, not the session's.** A viewer is built per
  open (and per theme rebuild) and its dispose frees the model's scene, so
  a session can't yet detach its scene root and re-attach it to a view.
  engine-worker.md §5.2 assumes it can; that is a viewer change (one viewer
  for the page, models attached to it) for step 2 to scope. *Since built:*
  slices 2a–2e of [layering.md](../tracks/open-t200/layering.md) §7, on by
  default since 2e, with `?feature=disableSingleViewer` the kill switch and
  the static `disableSingleViewer` the prod rollback (engine-worker.md §5.2a).
- **Against engine-worker.md §5.2's table:** `id`, `engine` (the
  `EngineSession` or null), `loadState` (`loading` | `ready` | `failed` |
  `closed`, `LoadState`) and `close()` (abort, then drop) match. `close()`
  is synchronous and nothing here drops or cancels a writer already running
  (it is skipped if it has not run, by the abort); there is no host to
  `await` yet. The rest of the assumed interface
  (`entryKey`, `format`, `sourceBytes`, `hasArtifact`, `isCapturing`,
  `rehydrateSource`, the eviction callbacks, `dropScene`) is not built;
  step 1 has no host to serve.

**Tests.** `modelSession.test.js` (a left session's writes and side effects
are dropped, with and without a signal; a return is a new session; a run
given up mid-load is forgotten before the replay, a finished one isn't;
close unbinds and closes the engine; an unmount closes without forgetting),
`modelState.test.js` (the defaults match the store's initial state, cover
step A's list, reset, and the static guard), `Loader.writerBinding.test.js`,
and three in `CadView.test.jsx` ("#2019"): a load that comes back with its
model as the user leaves, and, with the kill switch, a left load that
finishes or fails, write nothing of A into B's state, alert or analytics.
The two kill-switch ones fail on the code before this step; all three fail
with `LoadJob#isCurrent` forced true. Every Phase 1a test and E2E passes
unchanged.

**Since open-t200 slice 3a** ([layering.md](../tracks/open-t200/layering.md)
§7 "3a", "As built"). The host is the page's (`getModelSessionHost()`), and
CadView binds to it (`useModelSessionHost.js`: `bindView`, and on unmount a
microtask later `leaveIfBound`), so the left view's session is left when
the next view opens its own, not when its own host is no longer the last to
open; `pageHost` is gone. Each session holds its per-model fields in
`session.state` (`session/modelState.js`), declared in
`session/modelStateFields.js`, and the store is a projection of the active
session's (`store/modelProjection.js`). The overlay and the snackbar's line
are per-model fields now, so a left load writes its own session's and never
the next model's: the page-wide `loadingUiOwner` is gone. A new session
starts with its overlay up, so a switch whose left run must unwind first is
covered as before. `isCacheWriteInFlight` and `glbArtifact` are the load's
session state (`ctx.state`), written only while its run is current: the
writer's `cacheWriteOwner` and the artifact `generation` are gone. The
edit log is per session (`session.edits`), with `EditSlice` its
projection. The loads still run one at a time in CadView's queue; what that
queue and the streaming selection still hold per page is 3b's.

### 4.10 CadView split plan

> **Superseded as the current plan** by bldrs-ai/Share#2642 (twelve themed
> steps, each with a home and an owner, the order and the constraints on
> effect order). This section is kept for the history of #2247 and the
> original responsibilities list. Step 1 (#2643) moved the page-lifetime
> effects and dev hooks to `app/PageConnectors.jsx`.

`Containers/CadView.jsx` was 3,362 lines on main at `0af98b3e`. #2247 moved
the session code and four load-end blocks out of it (`loadFailure.js`,
`modelOpenEvents.js`, `modelPlacement.js`, `useModelSessionHost.js`,
`store/modelState.js#forgetModelState`), which leaves 2,936. The rest is
planned here and tracked on its own issue (the "CadView: split into
focused modules (plan)" sub-issue of #2011). It has grown back since: 3,724
lines on main at `5c9a54c5` (2026-12-15). The standing directive is
DESIGN.md §"CadView is a composition scope": every change leaves it the
same size or smaller, and pure logic it touches moves out. The goal is the one the owner
set on #2247: CadView keeps the sequencing and the wiring, and each
responsibility lives in a module with its own tests.

**What it does today** (line counts after #2247, rounded):

| Responsibility | Where in CadView | Lines |
|---|---|---|
| Store selectors, refs, the session host | top of the component | ~330 |
| Viewer construction and theme rebuild: `initViewer`, the theme listener, `viewerBuiltForRef`, the no-WebGL notice, `abortLoadInFlight` | `onModelPath`, the `[modelPath]` effect | ~110 |
| Load orchestration: the one-at-a-time queue, the auth wait and authed retry, the index and first-mesh callbacks, the Loader call, the end-of-load tail | `onViewer`, `onViewerInternal`, `loadModelWithAuthRetry`, `loadModel`, `endAbortedLoad` | ~740 |
| Tree install: read, install, take down, search index | `onModel`, `readModelTree`, `installModelTree`, `forgetIndexed*`, `initSearch`, `onSearchParams`, `reportTreeReadFailure` | ~290 |
| Selection funnel and picking: scene, tree, search, keyboard and URL selections, preview and streaming picks, STEP root-level instances, transient rows | `selectItemsInScene`, `canvasDoubleClickHandler`, `selectFromInstancePick`, `selectElementBasedOnFilepath`, `selectFromSelectionHash`, `reapplySelectionToGeometry`, the `rootLevel*` helpers, `resetState`, `deselectItems` | ~1,090 |
| Effects (location and hash selection, preselection, the dev hooks, render-on-demand settle) and the JSX | the end of the component | ~390 |

**Proposed modules, in extraction order:**

1. **`useViewerLifecycle` (hook).** It builds, applies the look to and
   disposes the viewer, owns the theme listener, `viewerBuiltForRef` and the
   no-WebGL state, and returns `{viewer, isWebglUnavailable,
   rebuildForTheme}`. **Phase 1b's single-viewer step wants this first.**
   That step sits between `EngineHost` at cap 1 (slice 1b) and cap N
   (slice 3b), as slices 2a–2e (#2244): one viewer for
   the page, with each session's scene root attached and detached instead
   of a viewer per open. This hook is that seam: the per-open `initViewer`
   in `onModelPath` becomes "attach the active session's scene", and a theme
   change becomes a material and look update, not a rebuild and reload.
   `modelPlacement.js#placeModelInScene` is where the attach goes.
   *Tests:* a hook test over a mocked `initViewer` (one viewer per
   `modelPath` (`[modelPath, customViewSettings]` until slice V), StrictMode's repeat builds none,
   a theme change rebuilds and aborts the active session's load, the
   listener is removed on rebuild), plus `viewerInit.spec.ts` and
   `modelSwitchMemory.spec.ts`'s collection legs unchanged.
2. **`modelLoadRun.js`: one load run of a session.** It is
   `onViewerInternal` + `loadModel` as a function of `(job, route, view)`
   that returns the model or throws. The auth retry moves beside
   `authLoadGate.js`. CadView keeps the queue. Cap N (slice 3b) needs
   this second, because two runs at once must not share CadView's closure
   or refs: `previewPickedRef`, `pendingPreviewPickRef`,
   `isCameraTakenDuringLoadRef` and `driveDownloadRef` move onto the job.
   *Tests:* unit tests over a fake job and a mocked Loader (success, each
   failure class into `loadFailure.js`, abort at each await, the
   auth-retry branches). These move the matching `CadView.test.jsx` cases
   down a layer and leave one integration case per path.
3. **`modelTree.js`: read and install a tree into a job.** That is
   `readModelTree`, `installModelTree`, the take-down and the search index.
   It is per session for cap N (slice 3b): a background session's tree goes into the
   session's own copy of the state, not the store. *Tests:* the harness
   model's tree installs once, a stale job installs nothing, and a walk
   failure is reported once (today's "interactive at the index" cases).
4. **`useSceneSelection` + `canvasPicks.js`: the selection funnel and the
   pick handlers.** It has the biggest line count, but the fewest Phase 1b
   dependencies, until the selection restore on return (step 2), which then
   reads and writes the session's selection through it. *Tests:* the
   funnel over a mocked viewer (selected and anchor ids, instances,
   occurrence path, URL) and the pick resolution cases, which are in
   `CadView.test.jsx` today; `navTree*.spec.ts`, `SynchronizedView.spec.ts`
   and `sceneHighlightPermalink.spec.ts` unchanged.
5. **`useLocationSelection`: the location and hash effects.** *Tests:*
   `spaModelHistory.spec.ts` and the permalink specs unchanged, plus a hook
   test for the multi-selection Back case.

After these, CadView holds the store wiring, the queue, the session host
and the JSX: about 500 lines. Each step is behaviour-neutral and lands
with every existing test unchanged. A test that reached into a moved
internal is repointed, and its break-it check is rerun.

## 5. "Once per page load" needs a per-open answer (#2022)

### 5.1 Decided 2026-11-01: a return to A is a new open

In-app A → B → A counts the return to A as a **new open**, for the quota
meter and for analytics alike.

- **The direct-link meter *is* the quota metric.** `useDirectLinkQuota`
  calls `record-load`. That is the rolling 7-day count of private-model
  loads, and it shares its slots with free GLB exports (`quotas.md`
  §"Direct links: soft gate", §"Exports use the same slots").
- **Counting again costs no slot.** `record-load`'s ledger dedupes by key,
  so a key the user already holds comes back `alreadyCounted`
  (`netlify/functions/record-load.js`).
- **What it does cost:** one extra `record-load` call per return, and
  `quota_soft_limit_exceeded` (with its `model_share {gate: 'soft'}`) again
  on each revisit while the user is over the limit.

### 5.2 What an open is (built, step D)

**An open is one route result from `Share.jsx`** (`routes/modelOpen.ts`,
`modelOpenId`). The route effect is the only writer of the store's
`modelPath`, and it sets a new one only when the route names another model.
So in-app A → B → A is three opens, while a theme toggle, a Widget API
view-settings change, an auth-state re-run and StrictMode's double effect
reload the same open, and selecting an element keeps it. On a page load
the page and its first open coincide, so with the kill switch on
(`?feature=disableSpaModelNav`, §4.8), where every open from a surface is a
page load, per open is per page.

**With step A and the marker reset.** The open changes exactly where
Share.jsx's route effect sets a new route result, which is also where it
calls `NotesSlice#forgetModelMarkers` (#2189; not on the first route, which
starts with that state fresh) and, through CadView's `[modelPath]` effect,
where the model session changes and its state is forgotten (§4.5a, §4.9). So the
three agree on what a switch is. A load the user leaves is aborted before
it reaches the open events or the meter (both sit after the model is on
screen), so a left mid-load open sends nothing, as a page left mid-load
sent nothing; the return to it is a new open and sends them once.

**Decided: a theme rebuild is not an open.** It is the same model, reloaded
into a new viewer for the user's look. Until now `real_model_open` and
`model_view` fired again on every theme toggle; they no longer do. That is
the one change that also holds with the kill switch on, and it is in GA's numbers (see the
inventory).

### 5.3 Inventory

| What | Where | Was | Now | Why |
|---|---|---|---|---|
| Direct-link meter (`record-load`) and its soft-gate events | `useDirectLinkQuota.js` `meteredOpensRef` | Per page: a set of keys | **Per open** | Decision 1. Keyed by open and key, so A → an unmetered model → A records A again too |
| `real_model_open`, `model_view`, load diagnostics (Sentry, for the chip) | `CadView#sendOpenEvents`, `reportedOpenRef` | Every load, theme toggles included | **Per open** | A theme rebuild is not an open (§5.2); one failure, one event for the diagnostics |
| Engagement count (`engaged_use`, `return_visit`) | `engagementTracking.js` `lastCountedOpenKey` | Per model, which skipped A → demo → A | **Per open** | Decision 1, and the under-count goes |
| Drive export visibility | `driveExportVisibility.js` | One lookup per file per page | **Per open** | An in-app return asks again, as a page load did; the file's sharing may have changed |
| `?view=` | `ShareViewer.js` `viewParameter`, read at module load (deleted with the rules in slice V, #2318) | Read once | **Not read** since slice V: a link asking for another view opens in-app like any other (`navigate.js#isViewChange`, which loaded the page for it, went with the rules, #2360) | Nothing to keep per open |
| `load_failed`, schema refusals, the no-geometry alert, upload-not-in-browser | `CadView` `reportedLoadFailureRef`, `reportedRefusalRef` | Cleared on each model identity change | Unchanged: already per open | A → B → A changes the identity twice, so the return counts again |
| `model_engagement` window | `CadView` `startModelEngagement` | Restarted per load | Unchanged | The user is still on the model through a theme toggle |
| `renderer_fallback`, load-report lines (first mesh, Health) | `reportRendererLimits.js`, `loadProgress.js` | Per load | Unchanged | They describe a load, and a theme rebuild is one |
| Fresh-claims refresh | `BaseRoutes.jsx` `freshClaimsRequestedRef` | Per page | Unchanged: per session | Claims go stale with time, not with opens; record-load and pro-module decide server-side; a refresh per open would put an `/oauth/token` round trip back on every open |
| `render_mode` GA event | `reportRenderMode.js` | Per page | Unchanged | The mode is constant for the page |
| `?feature=perf` / `look` panel at startup | `PerfMonitor.js`, module load | Read once | Unchanged | Dev flags; `?feature=` itself rides every open |
| Sentry noise filter, `reported_condition` shadow | `index/sentry.js` | Per page session | Unchanged | Coarse per-session counts by design |
| `subscription_*_client`, `login` | `subscriptionTracking.js`, `useLoginTracking.js` | Per transition, per sign-in | Unchanged | Not about models |
| First-visit About / onboarding | `privacy/firstTime` cookie | Per browser | Unchanged | Not about models |
| Pro module memo | `proModuleLoader.js` | Per page, Pro only | Unchanged | Entitlement, not a model; a free delivery is never memoised |
| Workspace capture | `workspace/persistence.ts` | Persisted to survive the reload | Unchanged | Harmless in-app; revisit with the ProjectsDrawer in Phase 1b |

Tests: `useDirectLinkQuota.test.js` (A → B → A records A twice; a re-init of
one open once; A → unmetered → A; one count per page when every open is a
page load), `engagementTracking.test.js`, `driveExportVisibility.test.js`,
`modelOpen.test.ts`, `navigate.test.js` (`?view=` opens in-app), and
`src/Containers/openPerOpen.spec.ts` (a theme toggle sends no second open,
by default and with the kill switch; in-app, a Back and Forward to a model
sends it again).


## 6. Verification (#2023)

A heap-size number can't fail reliably, so the test asserts **collection**:

- A dev/test-only hook registers each `IfcAPI` (or its `WebAssembly.Memory`)
  in a `FinalizationRegistry` and exposes the live count.
- A `describeMobileAndDesktop` Playwright spec opens A → B → C in-app, forces
  GC over CDP (`HeapProfiler.collectGarbage`), waits for the registry
  callbacks, and asserts **three** live engines: switching neither closes
  nor evicts (§4.0), so A and B are retained as background sessions.
- It then closes A and B, forces GC again, and asserts each of their engines
  was collected, leaving exactly one (C's).
- An eviction case lowers the budget (a test-only override of §4.5's
  figure) so that opening C must evict the least-recently-used session, and
  asserts that session's engine is collected and the other two stay live.
- A mid-load case switches while A is still parsing, then closes A, and
  asserts A's engine is collected once its parse has stopped.
- Shown red with one close/eviction step reverted (e.g. the store or the
  idle GLB writer still holding the closed session's model).

**As built in step A** (same spec, §4.5a): a switch while A is held at its
index (the conway loaders' `__bldrsTestHoldGeometryPump` seam, so A is
mid-load on any runner) terminates A's worker, loads B in the same
document, raises no alert and logs no failure, and leaves nothing of A in
B's store, NavTree root, title or load report, also once A's hold is let
go. IFC and STEP in the worker, IFC on the main-thread engine. With B held
instead, after A finished, the store's `model` is not A's while B loads.
A theme change while A is held reloads A into the new viewer and
terminates the first worker.

**As built in step 0 and its follow-up** (`src/Containers/modelSwitchMemory.spec.ts`,
one model at a time, switch = close): load A, let it and its GLB writer
finish, open B in-app, and assert, in the same document, that A's engine
worker was terminated (Playwright's `Worker` 'close') while B's runs; that a
`WeakRef` to A's model is cleared after a forced GC; and on the kill-switch
path (`?feature=disableEngineWorker`) that A's model and its main-thread
`IfcAPI` both are. `src/Components/Markers/markerModelSwitch.spec.ts` checks
that B's scene shows B's note markers only, and that A's marker and note
selection don't follow (`NotesSlice#forgetModelMarkers`, called by Share.jsx
when the model path's identity changes).

Chromium-only (CDP); the mobile project is a Chromium viewport, so both form
factors are covered. Today's coverage: `noOpfsUpload.spec.ts` loads twice
in one page but asserts only URL/title/no alert, and `viewer.test.js` checks
dispose calls against a mocked ShareViewer.


## 7. Phase 2 — multi-model (#2024) and open questions

- **Model id 0 is hard-coded.** `CadView.jsx:837` pins `modelID = 0`; its
  #91 comment's cause is stale — the counter is per `IfcAPI`
  (`ifc_api.js:87`) and only exceeds 0 within one, via burned handles
  (#1776, `Loader.js:125-136`) or `.bld` children. Literal-0 call sites:
  CadView `:1039, 1041, 1062, 1086-1088, 1827, 1967, 2028, 2050, 2075`;
  ShareViewer `:726, 756` and `_modelById` (`:1600`); IfcIsolator
  `:340, 342, 544, 1009, 1117, 1128, 1300, 1304, 1458`.
- **Engine: one `IfcAPI` per model first (decided 2026-11-01).** This works
  today: dropping a model means dropping its instance, at the cost of one
  WASM baseline each. A shared engine would need Conway to close a model
  in a way that frees its native geometry, parse buffers and source copy
  *without* calling `freeGeometryProcessor()`. We ask Conway for that only
  if measurement shows the per-instance overhead matters. It does not
  block anything.
- **Store shape.** Selection, isolation, NavTree, properties and display
  overrides are single-model. Their per-model shape moves to Phase 1's
  sessions (§4.3, decided 2026-11-02); what remains here is showing more
  than one session at once — keyed per model, or one active model with
  read-only overlays, which may be enough for #1251's first cut.


## 8. Evidence status

**Checked by reading the code** (at the cited lines): §2.2–2.4, every
Phase 0 defect, the Phase 1 inventories, the writer's run-time `ifcManager`
read, the literal-0 sites, `CloseModel`'s body and the smoke test's note,
COEP and `pThreadsAllowed`.

**Decisions** (from the user): 2026-11-01 — §4.6 flag, §5.1
return-is-a-new-open, §7 engine per model; 2026-11-02 — §4.0 switching away
is not closing (background loads, sessions, interactive at index, cancel
only on close/eviction).

**Measured (P1.0, 2026-11-02, §4.1):**
- stage times, index vs all geometry;
- main-thread blocking, with the long tasks attributed;
- per-model memory, and the fact that WASM `Memory` never shrinks, even after `ReleaseModelGeometry` (whether that call enables reuse within the same instance was not measured).

**Measured (#2043, 2026-11-03, §4.2a):** first-interaction times on three models, frozen and native frame rate, interleaved pairs; the cost of painting during a load, and of orbiting through it.

These were measured in a cloud container with software WebGL, so the absolute browser times are environment-dependent; the ratios and the attributions carry over.

**Not measured or reproduced:** real-GPU frame cost and GPU memory; two concurrent loads; a warm second `IfcAPI` compile; memory after the GLB writer and source spill settle; why browser WASM `Memory` is 2–3.5× Node's; that an unreferenced single-threaded
Emscripten instance's memory is reclaimed promptly in practice (§6 is how
we find out); the UI repro of §3.2 via the clear button and of §3.5 via a
theme toggle; the per-instance WASM baseline (§7).

**Plausible, unverified, not filed:** `loadProgress`'s `console.warn` tee
(`src/loader/loadProgress.js:227, 320`) and the GLB writer's warning
silencer (`src/loader/glbExport.js:154-166`) each save and restore
`console.warn`; a writer spanning the next load's begin/end could restore
them out of order. Lower priority, page-bounded: the GLB writer worker is
never terminated (`terminateGlbWriterWorker`, `src/loader/GlbWriterService.js:134`,
has no production caller despite its doc), and `inMemoryUploads` holds every
no-OPFS upload for the page's life by design.

**Unrelated, noticed in passing:** `setBranches` writes `issues`
(`src/store/RepositorySlice.js:44`).
