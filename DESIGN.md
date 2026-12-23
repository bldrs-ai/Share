# Design

## Core Application Structure
This is a React-based CAD/BIM model viewer built with:
- **React 18** with React Router for navigation
- **Zustand** for state management (see `src/store/`)
- **Material-UI** for UI components and theming
- **ESBuild** for fast development and production builds
- **Conway/web-ifc-viewer** for IFC model rendering and processing

## Entry Points
- `src/index.jsx` - Main application entry with Auth0, Sentry, and MSW setup
- `src/subscribe/index.jsx` - Separate subscription page entry point
- `src/Share.jsx` - Main application component handling routing and model loading

## Key Directories

### `/src/Components/`
Reusable UI components organized by feature:
- `About/`, `Apps/`, `Auth/` - Feature-specific components
- `Camera/`, `CutPlane/`, `Markers/` - 3D viewer controls
- `NavTree/`, `Notes/`, `Properties/` - Model interaction panels
- `Open/`, `Share/`, `Versions/` - File and collaboration features
- `SideDrawer/` - Collapsible panel system
- Each component directory contains the main component, tests, fixtures, and hash state management

### `/src/Containers/`
High-level layout containers:
- `CadView.jsx` - Main viewer container with model loading logic
- `ViewerContainer.jsx` - 3D viewer wrapper
- `*Drawer.jsx` - Side panel containers for different feature groups
- `RootLandscape.jsx` - Top-level layout coordinator

### `/src/store/`
Zustand state management slices:
- `useStore.js` - Main store combining all slices
- Individual slices for: Apps, Browser, CutPlanes, IFC, NavTree, Notes, Open, Properties, Repository, Search, Share, UI, Versions
- Each slice manages specific application state domain

### `/src/Infrastructure/`
Core 3D viewer and model processing:
- `IfcViewerAPIExtended.js` - Extended IFC viewer with custom functionality
- `IfcHighlighter.js`, `IfcIsolator.js` - Element interaction features
- `CustomPostProcessor.js` - Custom rendering effects
- `PlaceMark.js` - 3D annotations system

### `/src/loader/`
Model file loading and format support:
- `Loader.js` - Main loader orchestration
- `BLDLoader.js` - Core model loading logic
- Format-specific loaders: `glb.js`, `obj.js`, `stl.js`, `pdb.js`, `xyz.js`
- `urls.js` - URL processing and validation

### `/src/OPFS/`
Origin Private File System caching layer for downloaded models:
- `OPFSService.js` - Singleton worker manager; `initializeWorker()` returns one shared Web Worker
- `OPFS.worker.js` - Worker that downloads, caches, and retrieves model files. Sends multiple
  sequential `postMessage` events for a single `downloadModel` request:
  1. `{completed: true, event: 'download', file}` — file fetched but not yet renamed
  2. `{completed: true, event: 'renamed', file, lastModifiedGithub}` — file renamed with commit hash,
     GitHub last-modified epoch ms now available
  - Or a single `{completed: true, event: 'exists', file, lastModifiedGithub}` when fully cached
- `utils.js` - `downloadModel()` wraps the worker with a Promise that resolves on the first
  completed message; an optional `onLastModifiedGithub` callback fires on whichever message
  carries the date (may arrive after the Promise resolves)
- `Cache.js` - HTTP Cache API wrapper; stores custom headers `CommitHash` and
  `LastModifiedGithub` alongside cached responses so they survive browser sessions

### `/src/net/github/`
GitHub API integration for model versioning and collaboration:
- Complete GitHub API wrapper with caching
- Support for repositories, commits, branches, issues, comments
- Authentication and proxy handling

## Build System
- **ESBuild** configuration in `tools/esbuild/`
- The main page is code-split (`tools/esbuild/pageBuilds.js`): a literal `import('pkg')` in `src/` becomes a
  file fetched when it runs, so use one for anything heavy that most visits don't need (Spark, for splats, is
  5 MB of JS). The build fails if a package on `pageBuilds.js`'s lazy-only list gets back into the first load. Chunks sit at
  the site root because code finds workers with `new URL('./X', import.meta.url)`. A chunk can be missing in a tab
  left open across a deploy; a load that hits that shows a Refresh dialog (`src/utils/lazyChunk.js`).
- Single engine: Conway (web-ifc-shaped API via `@bldrs-ai/conway/web-ifc`; the real-web-ifc comparison build was removed 2026-11-01, see design/new/adapter-removal.md)
- Environment-specific configs: dev, prod, cypress
- Multi-threading support with Conway engine
- Bundle analysis and optimization tools

## Testing Strategy
- **Jest** for unit tests with jsdom environment
  - Common base mock fixtures (MemoryRouter, ThemeProvider, etc.) are in `src/Share.fixture.jsx`
  - Prefer the wrappers in in `src/Share.fixture.jsx` as the React Testing Library `wrapper` when a component needs context providers: helmet, store, router, theme or combinations thereof. Pass them eg: `render(<Component/>, {wrapper: HelmetStoreRouteThemeCtx})` instead of recreating providers.
  - MSW is started globally in `tools/jest/setupTests.js`; do not call `initServer` or `server.listen()` inside individual test files.
- **Playwright** for E2E testing
  - Test specs are defined alongside their corresponding component files in `src/Components/`, eg `src/Components/Bot/{BotChat.jsx,BotChat.spec.tsx}`.
- **React Cosmos** for component development and testing
- **MSW** for API mocking in tests is setup in `src/__mocks__/api-handlers.js`
- Separate test configs for source code and build tools

## State Management Architecture
- Zustand store with slice pattern for feature separation
- Hash-based state persistence for shareable URLs
- Real-time collaboration state synchronization
- Component-level state for UI interactions

## Controllers are not components

A feature's behaviour lives outside the components that draw it, with the
thing that owns its state. A button, menu item, chip or tree row is a
**view**: it reads state and calls an action. This section answers two
questions: what may not be in a view, and where it goes instead.

**Why.** The edit lifecycle (install the model's edit context, replay its
saved edits, save the log) lived in the old shell's Edit button
(`EditControl.jsx`). The new shell never drew that button, so it had no
context, and the assistant told users their STEP model was read-only
(#2606). Taking the logic out of the button fixed it (#2607). But "out of
the button" is half a rule: if every such fix ends in one more hook in
CadView, the logic has only moved from many controls into one container.
It still isn't a model. The other half is the owner: since #2624 the
model's session makes, installs and replays its edit context itself.

### Where code goes: pick the owner by lifetime

Every piece of state has one owner, chosen by how long it lives. Its
lifecycle and its truth live with that owner. These owners are the layers
of [layering.md](design/tracks/open-t200/layering.md) §2, seen from the UI:

| Lives as long as… | Owner | Holds | Where |
|---|---|---|---|
| the tab | **the page** | the viewer, sign-in and its refresh, the visitor id, the return after sign-in, the keys, which panels are open | `src/app/`, `src/viewer/` (layer 5), store slices that are not per-model, hooks mounted by `Share.jsx` |
| the user's document: a conversation, its models, their placements | **the workspace session** (`WorkspaceSession` in the design docs; not yet a class) | saved chats and their attach, projects, model refs | `src/workspace/`, `Components/Bot/assist*.js` |
| one open model | **its `ModelSession`** | the model's load, root, selection, display, cut planes, camera view, edit context and edit log | `src/session/`. Each field is declared in `session/modelStateFields.js`. The store is the session's projection (layering.md §4.5) |
| a model's view as a link carries it | **the one restore step** reads it; **the live link** writes it | `#c:`, `#cp:`, `#d:`, `#sel:` and every view term | model-display-controls.md §6.5; `src/Components/Share/viewLink.js#createLiveTerm` |
| one render of one control | **the view** | open/closed, hover, a menu's anchor | the component's own `useState` |

Then the UI layer adds three kinds of code around those owners. None of
them owns state:

| Kind | Does | Where | Examples |
|---|---|---|---|
| **Action** | Reads state, decides, calls the owner. Callable from a click, a key, the assistant's tools and a test, with no React | `*Actions.js` beside the feature | `src/Components/elementsActions.js`, `src/Components/Edit/editActions.js`, `src/Containers/Shell/editInChat.js`, `src/Components/Apps/appsActions.js` |
| **Condition** | A pure function of state: is this offered, and if not, why | `*State.js` | `elementToolsState`, `editToolsState`, `canEditInChat`, `src/Containers/Shell/viewToolsState.js`, `src/Components/Apps/appsListState.js` |
| **Connector** | A `use…` hook that binds an owner to React or the DOM: it subscribes, projects the owner's state into the store, or adds a listener. It makes no domain decisions (only wiring-level timing, such as waiting for a model to be shown) | its own file, mounted once, at the level of its owner's lifetime, by a headless component that renders `null` | `src/Containers/SelectionHashWriter.jsx`, `src/Components/Residency/LiveDisplayLink.jsx`, `src/Components/Edit/EditSession.jsx` (hands `?feature=edit` and the viewer to the sessions' editing), `src/app/PanelHashes.jsx` (the page's panel hashes, one table: `src/app/panelHashTable.js`), `src/Containers/ViewerLinks.jsx` (the camera's `#c:` link, `useCameraLink`, over the plain functions of `Camera/cameraActions.js`; and the viewer's PlaceMark, `usePlacemarks`; mounted once by CadView for either shell, #2614), `src/Components/Residency/useModelDisplaySession.js` (the page's viewer and grid colour to the sessions' display, called once by `Share.jsx`, #2613) |

### The rules

1. **Choose the owner first.** Before writing the code, say which row of
   the owner table the state belongs to. Per-model state is a
   `ModelSession` field, declared in `modelStateFields.js`. A view term in
   the URL goes through the restore step and the live link; the named
   interims below are the exceptions. Never add a
   store field that only a component or a hook keeps up to date.
2. **No lifecycle in a control.** If a `useEffect` in a button, menu,
   chip or panel subscribes, installs or replaces state, loads, saves,
   seeds from the URL or writes to it, it is in the wrong place. The test:
   *if this control were hidden, moved to another shell or drawn twice,
   would the feature break or run twice?* If yes, it goes to its owner.
3. **Connectors connect; owners decide.** A hook holds no domain
   decisions and no domain state. Wiring-level timing (wait until the
   model is shown, skip a browser back) and a ref for it are fine. Mount it once, at the level of its owner's
   lifetime: a page owner from `Share.jsx`, a model owner from CadView.
   Never mount it per control or per shell. Better still, a model owner
   runs its lifecycle itself, from its own state, and the connector only
   hands it what is the page's (see "The model-owned pattern" below).
4. **Actions are plain functions.** A handler is one call:
   `onClick={() => deleteSelected()}`. The decision (what is selected, is
   it allowed, what the user is told) is in the action, so the keys
   (`app/shortcutKeys.js`), the assistant (`src/tools/`) and a test get the
   same behaviour. Actions hold no state; they call the owner.
5. **Conditions are pure functions.** The component selects one with
   `useStore(fn)` and decides only how to draw it. A rule written in two
   views is a condition that hasn't been extracted yet.
6. **Every way in is a peer.** The old shell, the new shell, keys, the
   assistant and links all call the same actions over the same owner. None
   of them is where the state comes from. A new surface (a shell, a panel,
   a tool) needs nothing but views.
7. **Test the layers apart.** Owners and actions get unit tests with no
   DOM. A connector gets a render test of its headless component. A view
   gets a thin test that it calls its action, plus the desktop and mobile
   E2E of the user's own action in every shell that draws it.

**These rules bind new and touched code.** Existing code still breaks
them in places, and the #2610 audit files those (#2611–#2624). Each moves to its owner when that issue lands or when the file is next
changed for a reason of its own. Don't copy their pattern into new code,
and don't cite one as precedent.

**Named interims.** None are left. The two that had to move as wholes
have: the edit context (#2624, the model-owned pattern below) and the
display reader (#2613). `#d:`'s model axes are now read by the restore
step's term (`Residency/displayActions.js#applyDisplayTerms`,
model-display-controls.md §6.5), and the residency controller, the motion
driver and the grid are the model's (`session/display/modelDisplay.js`).
`modelDisplay.test.js` keeps a load and a return to a kept model giving
the same display, and `viewTermsSeam.test.js` holds that nothing else
reads the term.

**The model-owned pattern** (#2624, the edit context; #2612–#2614 follow
it, and #2613's display: `session/display/modelDisplay.js`, held as
`ModelSession#display`, its viewer code injected as `configure`'s
`display`). When per-model state has a lifecycle (make it when the model is
ready, replay, follow, take it out), the session runs it:

- **A class per feature on the session**, in `src/session/` (for editing,
  `session/edit/modelEditing.js`, held as `ModelSession#editing`). It
  imports no React, no store and nothing that reaches Sentry's SDK
  (`sessionImports.test.js`).
- **Derived from the session's own state.** It subscribes to
  `ModelSession#state`, computes what should be installed from the fields
  (`model`, `isModelReady`, …) and makes it so, writing through
  `ModelSession#writeState`. A load, a return to a kept model and a dropped
  scene are all state changes, so there is no per-path hook to forget.
  It acts a microtask after the write that woke it, never inside the
  state's listener, where a nested write races the store's projection.
- **The logic the store also runs is shared, over a port.** The log's
  actions are `session/edit/editLogActions.js`, run over `{get, set}`:
  the store's slice (`store/EditSlice.js`) and the session use the same
  functions.
- **What is the page's comes in from above.** A feature flag is a switch
  on the host (`ModelSessionHost#enableEditing`) held by a connector; a
  dependency the session layer may not import is injected through
  `ModelSessionHost#configure` (`Containers/useModelSessionHost.js`); the
  viewer stays with the connector (`Components/Edit/useModelEditSession.js`).
- **State in the session, viewer-bound work in a connector.** Cut planes
  (#2612) have no lifecycle class: `cutPlanes` is a per-model session field
  (`modelStateFields.js#cutPlaneModelState`, the store its projection),
  `Components/CutPlane/cutPlaneActions.js` changes it, and the clipper
  belongs to the viewer layer, which the session cannot import, so
  `useClipperBinding` (mounted once by CadView) binds it to the model.

**Review smells.**
- A `useEffect` that writes state, in a file named `*Control.jsx`,
  `*Button.jsx`, `*Menu.jsx`, `*Chip.jsx` or `*Dialog.jsx`.
- A feature that works in one shell and not the other.
- A store field set only while some control is mounted.
- An assistant tool refusing because a component isn't on screen.
- The same rule written in two views.
- A new `use…` hook added to CadView that decides something.

### CadView is a composition scope

`Containers/CadView.jsx` is the page's model container, and at 3,700+
lines it is far too big. Its job is to **compose**: wire the store, run
the load queue and the session host, mount the connectors, and render the
shell. It should not decide anything itself. The goal is in
[in-app-model-switch.md](design/new/in-app-model-switch.md) §4.10: about
500 lines of wiring, with every responsibility in a module that has its
own tests.

The directive, for every change that touches it:

- **CadView only gets smaller.** A change to CadView leaves it the same
  size or smaller. New logic goes in a module or a connector of its own,
  never inline.
- **Move what you touch.** Pure logic you edit in CadView (a computation,
  a resolver, a branch on state) moves out to a helper module with its own
  unit test. Behaviour with state goes to its owner, by the table above. A
  piece of JSX with conditions of its own becomes a component.
- **No new effect with a body.** A new `useEffect` in CadView is a call
  to a named hook from its own file, or it isn't added. Changing the body
  of one of CadView's existing inline effects counts as touching it: move
  it to a named hook in the same change.
- **The big pieces follow §4.10's order:** `useViewerLifecycle`,
  `modelLoadRun.js`, `modelTree.js`, `useSceneSelection` +
  `canvasPicks.js`, `useLocationSelection`. Each step is
  behaviour-neutral and lands with the existing tests unchanged.

## Model Processing Pipeline
1. URL parsing and model path resolution (`Share.jsx`, `src/utils/urlHelpers.js`)
2. File loading through format-specific loaders (`src/loader/`)
3. IFC processing with the Conway engine
4. 3D scene setup and rendering (`Infrastructure/`)
5. UI state synchronization and user interactions

## Render loop & perf monitor

The `requestAnimationFrame` loop is driven by the `web-ifc-viewer` fork.
Each frame the fork calls `renderer.update`, which we replace at startup
with our own closure via `ThreeContext.setRenderUpdate(fn)`
(`src/viewer/three/ThreeContext.js`). That closure is the **only**
per-frame render path we control — there is no second `composer.render()`
or `renderer.render()` callsite in our code.

Today the closure is built in `src/viewer/three/IfcHighlighter.js`
(it needs the `EffectComposer` to drive the outline effect). If/when a
future refactor pulls render-driving out of the highlighter — e.g. into
a dedicated `RenderLoop` module — `setRenderUpdate` is the seam that
moves with it.

**The canvas's size (#2521).** Every frame is drawn into the frame
composer's buffers (`CustomPostProcessor`, postprocessing's
`EffectComposer`) and from there onto the canvas, so both are sized
together, to the container's CSS size times the pixel ratio
(`renderer.js#viewerPixelRatio`: the window's `devicePixelRatio`, capped at
2): `IfcRenderer#adjustRendererSize` sets the renderer's ratio and size and
calls the composer's `setSize()`, which sizes its buffers and every pass
(AO, outline, the hover overlay's cache) from the drawing buffer, then asks
for a paint. `ShareViewer` hands the composer over through
`ThreeContext#setFrameComposer`. `IfcContext#setupWindowRescale` calls it
on a window `resize`, on the container's own size changing (a
`ResizeObserver`: a layout change, a phone's `vh` landing after the
window's resize, a container the canvas moves into) and on the ratio
changing (a media query re-armed per ratio: a window moved to another
display). A call that changes neither size nor ratio returns at once, so a
drag reallocates once per size and the observer reports at most once a
frame. Before #2521 the composer's buffers kept the size they were made
at, and the ratio was read once: with one viewer kept for the page
(open-t200 slice 2e) a window that grew, was zoomed or moved to a denser display
showed the frame stretched, pixelated, until the page was reloaded.
`src/viewer/three/canvasSize.spec.ts` checks the canvas and the composer
against the CSS size times the ratio after each change.

**Antialiasing (#2525).** The renderer's `antialias: true` only ever
applied to the canvas, and every frame is drawn into the composer's own
buffers, so before #2525 nothing smoothed an edge. Two methods now, each
Off, At rest or Always from the Display menu's Antialiasing section, set per
device (`viewer/display/antialiasMode.js`: a cookie beside the theme, never
`#d:`, so a link recipient sees their own; edge smoothing at rest and
multisampling off by default):
- *Multisampling* (`three/multisampleRenderPass.js`, the composer's scene
  pass, a `RenderPass` subclass): the scene drawn into a separate target of
  `min(4, MAX_SAMPLES)` samples, resolved by three after the draw (colour
  and depth), then blitted into the composer's input buffer. The composer's
  buffers stay single-sampled, so every reader of them works unchanged: the
  hover overlay's cache blits (which a multisampled input would turn off),
  the Earth pass and Cesium guest host (which refuse one), AO, the outlines
  and the feedback screenshot. A device under 2 samples gets the row
  disabled with its reason; a target whose framebuffer the driver won't
  complete (checked once, as the hover cache is) is given up for the
  viewer, the row disabled (at once if the Display menu is open: it
  follows `ViewerAntialiasing#onUnavailableChange`), and one Sentry
  warning sent (`antialiasing_failure: multisample-incomplete`).
- *Edge smoothing* (`CustomPostProcessor#setEdgeSmoothingActive`): SMAA
  (postprocessing's, its lookup tables are data URLs in the package, so no
  fetch) in an `EffectPass` kept last, after tone mapping and the outlines
  (`createOutlineEffect` inserts before it). The composer draws to the
  canvas from its last pass only and skips a disabled one, so while SMAA is
  off the pass before it draws the canvas, as before #2525.
At rest uses MotionAO's motion seam (`viewer/motionAO.js` calls
`ViewerAntialiasing#setAtRest`; a load counts as motion), with no timer of
its own. Each switch drops the hover cache and asks for a full paint. The
multisampled target and the SMAA pass are kept through a motion cycle
(measured: no GL object created over 10 cycles) and freed at Off, so Off is
the composer as it was. `?feature=disableAntialiasing`, or the
`disableAntialiasing` rollback in FeatureFlags.js, forces both off; Sentry's
`antialiasing` tag carries the setting. The Playwright build starts both off
unless a spec opts in (`ANTIALIASING_IS_OPT_IN`, `withAntialiasing`), as with
the look. `src/viewer/antialiasing.spec.ts` reads the blended pixels along a
diagonal edge.

**On-demand painting while a model streams in (open-205 #2043).** The
closure consults the viewer's `RenderDemand` (`src/viewer/three/renderDemand.js`,
one per `IfcContext`, `ThreeContext#getRenderDemand`). Outside a load it is
inert and every frame paints, as before. For the length of a load (CadView
opens a scope as the load starts and closes it when the load settles;
`ProgressiveLoadSession` holds a nested one for the parse) the loop keeps
ticking — camera-controls still updates in it — but paints
only when asked: on the next frame for camera moves (all but the load's
camera follow, which snaps inside `runFollowMove` so its updates are told
apart by call), a selection
change (`ShareViewer#setPreviewSelection`), a resize or the load's first
geometry; within a frame budget
(at least 100 ms apart and four times the last paint's cost, measured from
the paint to the next frame, because the draw call itself returns long
before the GPU work behind it is done) for arriving geometry, the camera
follow's refits and a one-second heartbeat. Anything
new that changes the picture *during* a load and must show at once calls
`getRenderDemand().invalidate()`; after the load nothing needs to (unless
the session paints on demand too; next paragraph). Why:
design/new/in-app-model-switch.md §4.2a.

**On-demand painting for the whole session (render-on-demand, story #2055,
on by default since the flip after #2096).** `IfcContext` calls
`RenderDemand#startSession` when `renderOnDemandMode.js#isRenderOnDemandOn`
says so, so between loads the loop still ticks but paints only when
something asks, with no heartbeat and no budget: an idle viewer paints
nothing. That predicate is the only reader of the flags; everything else
that behaves differently on demand reads `RenderDemand#isSession`. With it
off (the switches below) the loop paints every frame between loads, as
before #2055, and the hooks in layer 3 are not installed. A change that
never asks leaves a stale frame up, so asking is layered,
cheapest-to-forget last:

1. The camera: camera-controls `update` (input, damping, transitions:
   ViewCube, fit, permalink pose), a resize (window, container or pixel
   ratio; "The canvas's size" above). Between loads a
   `controlstart` alone doesn't paint (the move after it does), and the
   camera updates before the renderer in the frame rather than after it
   (`IfcContext#updateAllComponents`), so a frame shows this frame's pose.
   Both cut the first input from idle by a frame. Per-frame upkeep added
   with `ThreeContext#onFrame` runs in the same place, after the camera and
   before the paint decision: PlaceMark's sprite scale, and the hover pick
   (`viewer/hoverPick.js#createFrameHoverPicker`). The window's mousemove
   only marks the pointer, so the hover recolour, which asks through the
   `setColorAt` hook, paints in the frame of the move that caused it
   (glb-export-premium.md §1.1d "What a hover pick costs after it").
   `?feature=disableFrameHover` puts back the old timer-driven pick. While
   the last paint cost more than `EXPENSIVE_PAINT_MS` (33 ms,
   `RenderDemand#paintCostMs`), fast hover moves skip the pick, and a
   canvas pointermove opens no settle window (layer 5): what the pointer
   changes asks for itself, and a sweep shouldn't queue repaints of an
   unchanged picture on the GPU.
2. `requestPaint()` (`renderDemand.js`), callable from anywhere, for what
   three gives no signal for: `visible`, material colour, opacity and
   wireframe, outline selections (IfcHighlighter, the isolation outline),
   lights and look parameters, placemark colours, the cut-plane arrows.
   `renderOnDemandSources.test.js` lists every file that makes one of those
   mutations and fails on a new, unaudited one.
3. Hooks on three's own change signals, installed only when the session
   is on demand (`renderDemandHooks.js#installSceneHooks`): `Object3D#add`/`attach`/
   `remove`, the BatchedMesh mutators (`setColorAt`, `setVisibleAt`, …), and
   `needsUpdate` on materials, textures and attributes. They ask for a
   background paint (the next frame between loads, the budget during one),
   and ignore what three mutates while it draws (`runPaint`; BatchedMesh
   rebuilds its indirect texture in `onBeforeRender`).
4. A per-frame probe of what a paint reads that costs microseconds
   (`createSceneProbe`): camera pose and projection, drawing-buffer size and
   pixel ratio, cut planes, scene background/environment/root children,
   tone mapping. Snapshotted at each paint.
5. A settle window (`SETTLE_MS`, 200 ms of painting) after user input on
   the page (not a bare press), a pointer move over the canvas (only while
   paints are cheap; layer 1), and any store change
   (CadView subscribes): for the change a React effect applies a frame
   after the event. During a load these are background asks. While paints
   cost more than `EXPENSIVE_PAINT_MS`, the window paints once, after
   `EXPENSIVE_SETTLE_MS` (500 ms) with no input, instead of every frame
   (`RenderDemand#frameKind`), so not on a menu's opening frames: on PSB, toggling the
   cut-plane menu repainted the unchanged scene 4-5 times a second and the
   menu's animation ran at that rate. The probe (layer 4) still paints a
   change it sees at once.
6. `keepPainting()` for what changes on its own clock: a scene with Spark
   splats paints every frame, since the sort lands asynchronously.

Tests that a source does ask: `renderDemand.test.js`,
`renderDemandHooks.test.js` and the behavioural half of
`renderOnDemandSources.test.js` (hooks off, so only the source's own ask can
pass); `renderOnDemandMode.test.js` (the default, the kill switch, the
rollback beating a URL opt-in); `renderOnDemand.spec.ts` (desktop + mobile,
on the default URL) checks that an idle viewer stops painting, that a drag
(through its damping tail), a selection and a resize repaint, and that a
fresh parse in the engine worker and a GLB cache hit each end on a current
frame, with the last on-demand paint matching a forced fresh one; its
`?feature=disableRenderOnDemand` leg checks that an idle viewer keeps
painting. The E2E `captureRenderedFrame` asks for its own paint, so it works
either way.

**Overlay paints (the hover overlay, on by default since #2129; off with
`?feature=disableHoverOverlay`, prod rollback `disableHoverOverlay:
isActive: true`).** On a batched
model a hover change used to recolour the hovered instance in place
(`batchedHighlight.js`), which the hooks turn into a full paint: the whole
model redrawn for one element's colour. Measured on an M2 Air (a repaint
probe forcing 60 repaints of a still view; GPU time to a WebGL2 fence after
the draw): Momentum (72 k triangles) 9.2 ms GPU p50, of which ~9 ms is the
screen-size floor at DPR 2; Seestrasse (1.06 M) 21.7 ms; PSB (12.0 M)
47 ms, p95 106 ms, so on PSB the hover landed about three frames late.
`viewer/three/hoverOverlay.js` keeps a copy of the scene's
colour and depth as the RenderPass left them at every full paint, and a
hover change asks for a third kind of paint, `requestOverlayPaint()`
(`RenderDemand#frameKind` returns `PaintKind.OVERLAY`): the frame copies
that cache back into the composer's input buffer instead of running the
scene passes (RenderPass, the SSAO NormalPass when on, and the AO stages,
which run in place before the overlay so the cache holds the AO'd frame:
`viewer/three/inPlacePass.js`, #2167), draws only the
hovered instances on it with their own batch, material and program
(narrowed draw list, colour swapped for the draw and back), depth-tested
LEQUAL against the cached depth, then runs the post passes as any frame
does. A full paint draws the overlay too, so the hover looks the same on
either kind of frame; the one difference from the recolour is that where
another surface lies at the same 16-bit depth code, the hovered one wins.
Where the overlay can't draw a hover (a transparent or transmissive
batch, no per-instance colours) the hover recolours as before. The A/B
is in the PR that added it, and design/new/glb-export-premium.md §1.1d
"What a hover pick costs after it" has the summary.

*Controls drawn over everything* (the cut-plane arrows,
`hoverOverlay.js#isDrawnOverHover`) are kept out of the scene passes and
the cache: every frame the overlay draws them itself, after the hover
(#2171: drawn in the RenderPass, a hovered element nearer than an arrow
painted over it). So a change to how one looks, its hover colour or its
fade with distance from the pointer (`viewer/three/arrowFade.js`), asks
with `requestControlsPaint()` and is an overlay paint; a plane that moves
changes the clipping and is a full one.

*The invalidation rule:* a frame is an overlay frame only when the overlay's
ask is the ONLY thing pending in a session between loads. Anything else
makes it a full paint, which re-captures the cache: any `requestPaint()`
(visibility, material colour, outlines, lights, looks, a cut plane's drag,
residency), any hook (`add`/`attach`/`remove`, so model load and unload;
`setColorAt`, so selection and colour modes; `setVisibleAt`, so hide,
isolate and residency; `setMatrixAt` and the rest of `batchedEdit`;
`needsUpdate` on materials, textures and attributes), a camera `update`
(damping included), a resize, a probe change (pose, projection, canvas size
and DPR, cut planes, background, tone mapping), a settle window, a
`keepPainting` hold, a load scope and a restored context. On top of that
`HoverOverlay#canCompose` refuses (and a full paint is drawn) with no
capture yet, after a resize (`setSize` drops the cache) or a context loss,
from a multisampled buffer, or when the camera pose, projection or buffer
size differ from the capture's. `hoverOverlay.test.js` has one test per
source; `renderOnDemandSources.test.js` holds the overlay-only asks to the
one file allowed to make them. With the overlay on, a canvas `pointermove` no
longer opens a settle window (it would repaint in full for 200 ms after
every move, and the overlay would save nothing; #2128 already drops it while
paints are expensive); what a canvas pointer move
changes asks for itself instead (`ShareViewer#highlightIfcItem`, a full
`requestPaint` on every hover path but the overlay's, and
`MeshClipper#setArrowColor`). The overlay is off while the viewer paints
every frame (`hoverOverlayMode.js`), and off for a session with
`?feature=disableHoverOverlay`, the first thing to try on a hover that looks
wrong; `disableHoverOverlay: isActive: true` in FeatureFlags.js is the prod
rollback (a static `true` beats every URL). A throw in the overlay's render path
turns it off for the viewer's life (GA `hover_overlay_disabled {stage}`),
repaints in full and lets the hover recolour. The overlay's paints count as
paints for `RenderDemand#paintCostMs`, so once one has run, the hover
picker's fast-move gate (#2128, `EXPENSIVE_PAINT_MS`) sees a cheap paint and
picks on every frame again, on any model. The cache costs one colour +
depth target at drawing-buffer size, 6 bytes a pixel (RGBA8 + 16-bit depth):
~25 MB at 2560×1600, ~30 MB at 2940×1676.

**Paint observers.** `RenderDemand#observePaints({beforePaint, afterPaint})`
is told around every paint the render closure makes, on demand or not: the
closure calls `paintStarting(kind)` just before the draw and
`rendered(cost, kind)` just after, with the frame's `PaintKind`. It exists for what must bracket a frame's GL
commands — the motion-residency GPU timer places its timer query or fence
there (`viewer/residency/gpuFrameTimer.js`;
design/new/demand-tiled-rendering.md §B3), and skips overlay-only paints,
which say nothing about the scene's cost. An observer must not ask for a
paint.

**Rolling back.** Whether the session paints on demand is one decision,
`viewer/three/renderOnDemandMode.js#paintEveryFrameReason`, read when the
viewer is built (a theme change rebuilds it and reads it again).
- *Prod-wide:* set `disableRenderOnDemand` to `isActive: true` in
  `FeatureFlags.js` and deploy. The predicate reads that static value
  before any URL flag, so every viewer paints every frame between loads,
  including links that still carry `?feature=renderOnDemand`. Loads stay
  on demand (#2043), as they were before #2055.
- *Not* `renderOnDemand: false`. `isFeatureEnabled` ORs a static flag with
  the URL, so that would leave every `?feature=renderOnDemand` link (the
  burn-in links, older bug reports) on demand. The same trap as
  `engineWorker` (engine-worker.md §7.2, Codex review on #2083).
- *One session:* `?feature=disableRenderOnDemand`, the first thing to try
  on a stale-frame report: if the frame is right with it and wrong without,
  a change source isn't asking. Fix it at the source (`requestPaint()`, or
  a hook) and add it to `renderOnDemandSources.test.js`.
- *To confirm which mode a page is in:* `?feature=perf` reads 0 FPS on an
  idle on-demand viewer and the display rate otherwise; from devtools,
  `store.getState().viewer.context.getRenderDemand().isSession`.
  The mode is also on every Sentry event as the `render_mode` tag and
  counted in GA as the `render_mode` event (`reportRenderMode.js`, once per
  page load): `on-demand` or `every-frame:<reason>`.

Perf instrumentation attaches at that seam, not inside the closure:

```js
// IfcHighlighter constructor:
context.setRenderUpdate(withPerf(newUpdateFunction(context, getComposer)))
```

`withPerf` (in `src/utils/PerfMonitor.js`) always wraps the closure;
whether it samples is the panel's live state (`isPerfVisible`):

- **Hidden (default):** the wrapper calls `fn` after one boolean check and
  samples nothing. The Monitor (canvases, DOM, `window.perf`) isn't built
  until the panel is first shown.
- **Shown:** the wrapper brackets `fn()` with `monitor.begin()` /
  `monitor.end(painted)`. The render closure returns whether it painted,
  and only painted frames count toward FPS and MS, so a viewer painting on
  demand reads 0 FPS when idle.
- **What shows it:** `?feature=perf` (the overlay alone) or
  `?feature=look` (with the look panel) at startup, and in any session,
  prod included, the backtick key, which shows or hides Perf and the Render
  panel together (`src/viewer/debugPanels.js`, ignored while typing in a
  field). `window.perf.on()` / `off()` / `toggle()` /
  `fps()` exist once it has been shown.

The panel lives in the **debug dock** (`src/Components/DebugDock/DebugDock.jsx`,
rendered by `RootLandscape`).
- **Order:** Perf, then the Render panel (the look-tuning lil-gui,
  `LightingGui`), left to right, fixed and centred over the bottom bar's
  Elements control.
- **Minimise:** each panel minimises to its title bar.
  - Minimised, the bar sits on the window's bottom edge.
  - Expanded, the panel lifts to sit on top of the Elements control,
    measured from its box at runtime, so the control stays usable under it.
  - Perf's minimised title shows `fps/ms/MB`.
- **Theme:** both take the app theme. That's the drawers' translucent ground
  and blur, the theme's text and type, and the accent colour for the graphs
  and values; lil-gui is themed through its CSS variables, scoped to the
  dock.
- **Opening:** `src/viewer/debugPanels.js` holds Render's shown state and the
  backtick key; the Display menu's "Render..." opens Render alone.
- **No mobile gate:** the dock works on phones too, where there's no devtools
  console.

The dock follows Perf's live state with
`useSyncExternalStore(subscribePerf, isPerfVisible)`, the same source of
truth as `window.perf` and the backtick key. It docks the graphs with
`mountPerfPanel(el)` / `unmountPerfPanel()`, and shows the numbers from
`getPerfStats()` (`subscribePerfStats`, about once a second).

Expanded, Perf shows three graphs side by side and four counts:
- **Graphs:** FPS, frame time (ms), and JS heap MB (the last only where
  Chromium's `performance.memory` is available). The graph module is a
  minimal port of mrdoob's stats.js, the panel the three.js examples use.
- **Counts:** the renderer's geometries and textures resident on the GPU,
  plus the last painted frame's draw calls and triangles.
  - three resets `renderer.info.render` on every `renderer.render()`, and a
    composer frame is several of them.
  - So while Perf is shown, `withPerf` turns `info.autoReset` off, reads the
    totals after each painted frame and resets them itself.
  - It puts auto-reset back when hidden.
  - The counts therefore include the post passes' full-screen draws.

Offscreen renders (screenshots taken via
`ShareViewer.takeScreenshot()` -> `IfcRenderer.newScreenshot`) are
**not** instrumented; they take a different render path and would
distort steady-state FPS samples.

## Authentication & Collaboration
- Auth0 integration for user authentication
- GitHub integration for model versioning and storage
- Real-time notes and annotations system
- Public/private repository support

## Recent Files & `lastModifiedUtc`

Recent file entries are stored in `localStorage` via `src/connections/persistence.ts`.
Each entry has an `id` which for GitHub files is the **share path**:
`/share/v/gh/{org}/{repo}/{branch}/{filepath}` (with a leading `/` before filepath).

The `lastModifiedUtc` field (epoch ms of the latest commit) is back-filled after load via two paths:

1. **OPFS path** (primary, for OPFS-capable browsers): `Loader.js` passes an `onLastModifiedGithub`
   callback to `downloadModel`. The OPFS worker fetches the latest commit hash/date via
   `fetchLatestCommitHash`, stores it in the HTTP cache as the `LastModifiedGithub` header, and
   includes it in the worker's `postMessage`. The callback fires and calls
   `updateRecentFileLastModified(sharePath, epochMs)`.

2. **Hook path** (fallback): `useGithubLastModified` in `Share.jsx` calls `getCommitsForFile`
   directly and updates the entry.

### `filepath` format contract

`modelPath.filepath` (from the routes layer) has **no leading slash** — it is stripped by
`splitAroundExtensionRemoveFirstSlash`. Functions that build share paths must prepend `/`:

```js
// Correct
navigateBaseOnModelPath(org, repo, branch, `/${modelPath.filepath}`)

// Wrong — produces .../branchfilename with no separator
navigateBaseOnModelPath(org, repo, branch, modelPath.filepath)
```

`navigateBaseOnModelPath` simply concatenates: `` `/share/v/gh/${org}/${repo}/${branch}${filePath}` ``.
Always pass `filePath` with a leading `/`.

This application is a comprehensive CAD/BIM collaboration platform with advanced
3D rendering, real-time collaboration, and extensive model format support.
