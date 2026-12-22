export const flags = [
  {
    name: 'authentication', isActive: process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test',
  },
  {name: 'googleOAuth2', isActive: true},
  {name: 'googleDrive', isActive: true},
  // Opt-in production GA on a Netlify deploy preview for manual analytics
  // smoke tests. Branch deploys and local builds remain excluded, and
  // navigator.webdriver still suppresses automated traffic.
  {name: 'gaEnableInPreview', isActive: false},
  // Records main-thread long animation frames, long tasks, rAF cadence and
  // input delay from page start, with load milestones, for the render-worker
  // decision (open-205, design/new/offscreen-rendering.md §9.1). Adds a small
  // Mark / Summary / Download overlay; the trace stays on the page until the
  // user downloads it. Pairs with the replay page in tools/spikes/offscreen/.
  {name: 'mainThreadTrace', isActive: false},
  // Multi-user sharing UI: the visibility chip (share-130) and the people
  // panel (share-201). The provider scaffolding (`share-t100` PR1, #1505) ships
  // unconditionally; nothing reads this flag until the first of those
  // surfaces lands (`share-t100`, #2203). See design/new/multi-user-sharing.md.
  {name: 'sharing', isActive: false},
  // GitHub-as-Sources connection. The GitHubProvider, Netlify Functions and
  // /auth/gh/callback.html ship unconditionally; this flag gates what
  // identity-decoupling PR2 (#1508) added: GitHubTab's "Connect GitHub"
  // button, browse-via-connection and the Save dialog's "Saving as" footer.
  // It stays off until PR3 moves Save and model loads onto the connection's
  // token (`identity-t100`, #2202; post-MVP).
  // See design/new/identity-decoupling-decisions.md.
  {name: 'githubAsSource', isActive: false},
  // Workspace shell (conversational-CAD epic open-200, #1657): the
  // ProjectsDrawer (projects → models, localStorage-persisted) leftmost in
  // RootLandscape + the logo popup with marketing links. Flag-off layout
  // must stay byte-identical to today's — the merge into production chrome
  // is invisible until flipped.
  // See design/new/conversational-cad.md §2.
  {name: 'workspace', isActive: false},
  // The new app shell (epic interface-200, #2460): two bars of floating
  // capsules over the canvas, one panel host and a sessions drawer replace
  // RootLandscape's drawers and control groups. Its own flag, not
  // `workspace`, so it burns in and rolls back without moving what already
  // ships under `workspace`; it implies `workspace` (FEATURE_IMPLICATIONS
  // below), whose state its sessions drawer reads. Where the shell is
  // decided is ONE place, `utils/shell2Mode.js#shell2Reason`. Off while its
  // slices land; the default-on and its `disableShell2` kill switch are
  // rollout step 2 (design/new/interface-shell.md §5).
  {name: 'shell2', isActive: false},
  // Open a model in-app instead of with a page load (open-205 Phase 1a, #2011,
  // #2021): `navigateToModel` (app/navigate.js) routes through react-router's
  // `navigate()` rather than `window.location.assign`, and the load the user
  // leaves is aborted and its state dropped (CadView step A). Its own flag,
  // not `workspace`, so the switch burns in and rolls back without the shell
  // (decision 2 on #2011). What the reload used to free, and what an in-app
  // switch still leaks, is design/new/in-app-model-switch.md §2 and §6.
  // Default-ON since step F (§4.8). Where an open is decided is ONE place,
  // `utils/spaModelNavMode.js#modelPageLoadReason`.
  // Do NOT roll back by setting this to false: `?feature=spaModelNav` in a
  // URL would still turn it on for that link, and the query rides from one
  // open to the next. Roll back with `disableSpaModelNav` below.
  {name: 'spaModelNav', isActive: true},
  // OFF-switch for the in-app switch above, the same inverted shape as
  // `disableEngineWorker`: `?feature=` can only turn flags ON, so
  // `?feature=disableSpaModelNav` is the per-session way back to a page load
  // per open, for a bug that looks like the previous model's state left
  // behind. Setting it `isActive: true` here is the PROD ROLLBACK:
  // spaModelNavMode.js reads the static value before any URL flag, so no
  // link can opt back into the in-app switch (in-app-model-switch.md §4.8,
  // "Rolling back").
  {name: 'disableSpaModelNav', isActive: false},
  // The AI assistant (epic assist-310, #1659; design/new/ai-workspace.md §13,
  // D12). It shows the assistant panel (Components/Bot/, whose agent loop is
  // #1675) and installs the dev hook `window.__bldrsAssistTools` that drives
  // the viewer tool registry (src/tools/assistHost.js, #1674). The old
  // `?feature=bot` turns it on too (FEATURE_IMPLICATIONS below), until the
  // tray's rename in #1672. A `#bot:` permalink opens the panel only where
  // this flag is on (TabbedPanels.jsx, NotesAndPropertiesDrawer.jsx). The registry and tool providers ship
  // unconditionally — CadView registers the selection funnel they use either
  // way — and the AI SDK loads only when the assistant first sends.
  {name: 'assist', isActive: false},
  // Usage quotas. The quota lib (src/quota), the record-load Netlify
  // function, the useQuota hook and QuotaLimitDialog all ship
  // unconditionally; this flag gates ENFORCEMENT. When off, useQuota
  // reports unlimited capacity and record() is a no-op, so no load is
  // ever counted or blocked and the QuotaBadge stays hidden. ON since
  // Share#1970, which made the pricing page's limits the enforced ones
  // (local files unmetered, free accounts 2 private models per 30-day
  // metering period since 2026-11-25; a rolling 7 days before, 30 before
  // that). `?feature=` can only turn flags ON, so flipping this back to
  // false is the prod-wide off switch. It turns the anonymous remote-load
  // meter off too.
  // See design/new/quotas.md.
  {name: 'quotas', isActive: true},
  // Kill switch for the anonymous remote-load meter alone (2026-11-25,
  // design/new/quotas.md §"Anonymous metering"): a signed-out visitor's 2
  // remote models per period, the last-free notice and the sign-in gate.
  // `?feature=disableAnonymousMetering` turns it off for one session;
  // `isActive: true` is the prod rollback, leaving account quotas as they are.
  {name: 'disableAnonymousMetering', isActive: false},
  // Puts local files (`/v/local-only/`, legacy `/v/new/`) back in the quota
  // meter. Off: viewing a local file is free and unmetered (Share#1966, the
  // owner's 2026-10-22 decision, and what the pricing page promises). This
  // is the abuse switch, kept so the meter can come back without a code
  // change to the classifiers: `?feature=meterLocalFiles` turns it on for the
  // client only (anonymous counting is client-side, so that is enough for a
  // signed-out test); record-load honours this flag too, or the
  // METER_LOCAL_FILES=true env var for the function alone. Meaningless if
  // `quotas` is turned off. Flipping it on also contradicts the pricing copy.
  // See design/new/quotas.md §"Metering local files again".
  {name: 'meterLocalFiles', isActive: false},
  // Model export ("Download GLB" in the Save dialog's Export tab), sold as
  // a Pro feature. Gates ONLY the UI section: the pro-module pipeline (the
  // `pro-module` Netlify Function, `proModuleLoader`, the separately-built
  // module) ships unconditionally and is gated by the subscription check on
  // the server, not by this flag, so turning the UI on for everyone does not
  // hand the exporter to non-subscribers. Default ON as of the S4 rollout
  // (#1835); it was opt-in via `?feature=export` while the flow was
  // validated against real Auth0 tiers and a real Stripe subscription.
  // `?feature=` can only turn flags ON, so flipping this back to false is the
  // prod-wide kill switch (the dialog then has no tabs at all, as before).
  // See design/new/glb-export-premium.md.
  {name: 'export', isActive: true},
  // GLB runtime artifact pipeline (design/new/glb-model-sharing.md).
  // `glb` enables both the writer (post-IFC-parse cache warm-up) and the
  // reader (skip-IFC-when-GLB-cached fast path in Loader.js).
  // Default-on: cache-hit GLB loads
  // bypass wit-three entirely (spatial tree + properties + per-element
  // picking all round-trip through BLDRS_* glTF extensions).
  {name: 'glb', isActive: true},
  // DRACO compression for cached GLBs. Gates the WRITE only: the writer
  // pipes the GLTFExporter output through @gltf-transform's draco()
  // transform. The reader's GLTFLoader always carries the DRACO and
  // Meshopt decoders (`Loader.js#newGltfLoader`) since #1842, because it
  // also opens files the user brings — a compressed Share export, any
  // third-party GLB — and those don't wait for a flag.
  // The cached artifact's filename embeds a `-draco` schema suffix so
  // compressed and uncompressed caches don't collide. Three 0.135's
  // DRACO regression is resolved by the r184 upgrade (PR #1514).
  // Off-by-default because compression adds 100-300ms per cache write;
  // flip on via `?feature=glb,glbDraco` to size-compare on your models.
  // NOTE since `glbBatched` went default-on: this flag is inert until that
  // one is off. `activeArtifactSpec` gives the batched slot precedence with
  // mode null, so the reader never asks for compressed bytes — the
  // batched-native writer skips compression outright, and a merged-fallback
  // write still compresses but lands in a `-draco` slot nothing reads.
  // Compressing the instanced layout is a batched-v2 item, not a flag
  // combination that works today.
  {name: 'glbDraco', isActive: false},
  // Meshopt compression for cached GLBs. Mirror of `glbDraco` using
  // EXT_meshopt_compression via @gltf-transform's meshopt() transform.
  // Typically faster to decode than DRACO with comparable ratios.
  // When both `glbDraco` and `glbMeshopt` are on, DRACO wins
  // (deterministic; toggle the other off to compare). Same `glbBatched`
  // precedence caveat as `glbDraco` above.
  {name: 'glbMeshopt', isActive: false},
  // Verbose GLB writer/reader diagnostics (cache-key descriptor dump,
  // modelID, geometry size, chunk count). Top-level `[glb] writer/reader:`
  // milestone lines stay on whenever `glb` is on; this is the extra detail.
  {name: 'glbVerbose', isActive: false},
  // Post-parse parity check that runs the new IfcItemsMap populators
  // against the live model and logs the diff. Diagnostic only — no
  // behavior change. Phase-3 prep work for the viewer replacement
  // (design/new/viewer-replacement.md §3b). Flip on via
  // `?feature=ifcItemsMapParity` to compare the per-vertex and
  // Conway-direct populators on a real IFC.
  {name: 'ifcItemsMapParity', isActive: false},
  // Conway-direct IFC model build. When on:
  //   * The Conway-direct assembler builds a merged BufferGeometry +
  //     per-color material array from the captured FlatMesh stream,
  //     and that geometry REPLACES web-ifc-three's rendered output.
  //     The IFC manager (properties, spatial tree, typed search) is
  //     preserved; only the rendered triangles + picking source of
  //     truth change.
  //   * Picking is per-PlacedGeometry instance by default (matches
  //     what was clicked, not the whole IFC product). Shift-click
  //     expands to every instance of the parent. Hover preselection
  //     follows the same per-instance semantic.
  //   * With `glb` also on, per-vertex `instanceID` round-trips
  //     through the IFC→GLB→IFC cache automatically (GLTFExporter's
  //     `_INSTANCEID` rename + reader-side restore + capability
  //     inference + cache-hit IfcInstanceMap reconstruction).
  // Default-on. The Conway-direct
  // geometry assembler + per-instance picking are the production
  // rendering path; live IFC parses still run wit-three to drive the
  // FlatMesh stream (geometry is then replaced by the Conway-direct
  // build). Cache-hit GLB loads bypass wit-three entirely.
  // Implies (turns on) the StreamAllMeshes capture wrapper;
  // `ifcItemsMapParity` shares the same capture.
  // Design: design/new/viewer-replacement.md §3b.
  {name: 'conwayDirectIfc', isActive: true},
  // OFF-switch for the streamed columnar IFC open (conway epic #390).
  // By default the cache-miss IFC parse calls Conway's
  // `OpenModelStreamed` instead of `OpenModelAsync`: the model's record
  // index is columnar from birth (no per-record object phase — the
  // dominant JS-heap cost of parsing large models). Everything
  // downstream (mesh capture, properties, spatial tree, OPFS source
  // spill) is unchanged, and Conway falls back to the classic open
  // internally on any streamed-parse failure, so streaming can never
  // fail a load the classic path would survive.
  // Inverted semantics on purpose: `?feature=` can only turn flags ON,
  // so the runtime escape hatch for a default-on behavior must be an
  // off-flag — `?feature=disableStreamOpen` reverts one session (and
  // A/Bs the same build); flipping this to true is the prod-wide kill
  // switch.
  {name: 'disableStreamOpen', isActive: false},
  // Demand/tiled rendering (design/new/demand-tiled-rendering.md,
  // #1613): cache-miss IFC/STEP parses open with DEFER_GEOMETRY and
  // pump Conway's ExtractGeometryBatch — parse-time preview + the
  // durable model assembling incrementally on screen instead of one
  // 30s+ whole-model extraction. Default ON (shipped with the
  // milestone: PSB 77s -> 57s); `?feature=disableStreamOpen` remains
  // the classic-path escape hatch and this flag the demand kill switch.
  {name: 'demandGeometry', isActive: true},
  // Per-model engine worker (design/new/engine-worker.md, open-205 #2053):
  // each model's Conway engine runs in its own module Worker and is freed
  // by terminate(). An IFC or STEP load parses, pumps, answers property
  // reads and captures its GLB artifact in the worker
  // (engine/engineModelLoad.js); `window.__bldrsEngine` (engineDevHook.js)
  // drives sessions directly when the URL names this flag.
  // Default-ON since §7 step 9. Where a load's engine runs is decided in ONE
  // place, `engine/engineRoute.js#mainThreadEngineReason`: the main-thread
  // engine stays permanently (§8 item 6) for `disableEngineWorker` below
  // (the legacy `?view=` rules and `?feature=bot` eval read it directly
  // too, until slice V and #1675 deleted them). Where module workers
  // are missing, or a worker fails to start, the same handler runs in
  // process on this thread (spawnEngine.js).
  // Do NOT roll back by setting this to false: `?feature=engineWorker` in a
  // URL would still turn it on for that link. Roll back with
  // `disableEngineWorker` below.
  {name: 'engineWorker', isActive: true},
  // OFF-switch for the engine worker above, same inverted shape and reason as
  // `disableStreamOpen`: `?feature=` can only turn flags ON, so
  // `?feature=disableEngineWorker` is the per-session way back to the
  // main-thread engine (engine/ConwayEngine.js), for one A/B or one bad model.
  // Setting it `isActive: true` here is the PROD ROLLBACK: engineRoute.js
  // reads the static value before any URL flag, so no link can opt back into
  // the worker (engine-worker.md §7.2, "Rolling back").
  {name: 'disableEngineWorker', isActive: false},
  // OFF-switch for background model sessions (open-205 #2031 decision 6;
  // engine-worker.md §5.2 "The cap: one predicate"): under `?feature=workspace`
  // a switch will keep the left model's engine and scene alive (slice 3b of
  // design/tracks/open-t200/layering.md). `?feature=disableBackgroundSessions`
  // forces one live model again for this session, and `isActive: true` here is
  // the PROD ROLLBACK: utils/backgroundSessionsMode.js reads the static value
  // before any URL flag, so a `?feature=workspace` link cannot widen the cap.
  // Declared in slice 1b, before anything widens the cap.
  {name: 'disableBackgroundSessions', isActive: false},
  // OFF-switch for slice 4 of design/tracks/open-t200/layering.md (eviction
  // and rehydrate, under `workspace`): an engine evicted from a background
  // session keeps its scene and its reads rehydrate an engine on demand, and
  // a session over the scene count goes dormant (scene dropped, state kept)
  // rather than being closed. `?feature=disableSessionEviction` puts slice
  // 3b's behaviour back for this session (the over-count session closed, an
  // evicted one dropped and loaded again on its return), for a bug that looks
  // like an evicted model answering wrong; `isActive: true` here is the PROD
  // ROLLBACK, read before any URL flag (utils/backgroundSessionsMode.js
  // #isSessionEvictionOn).
  {name: 'disableSessionEviction', isActive: false},
  // OFF-switch for keeping the model left just before live (Share#2451):
  // under `workspace`, the background session most recently on screen does
  // not rest, so going back and forth between two models resumes each way
  // instead of reloading from the GLB cache; a third model lets it rest.
  // `?feature=disableSwapKeep` makes every left model rest as before, for a
  // memory complaint or a bug that looks like a kept model answering wrong;
  // `isActive: true` here is the PROD ROLLBACK, read before any URL flag
  // (utils/backgroundSessionsMode.js#isSwapKeepOn).
  {name: 'disableSwapKeep', isActive: false},
  // One viewer for the page (open-205 #2011 decisions 7 and 9; slices 2c–2e
  // of design/tracks/open-t200/layering.md, engine-worker.md §5.2a). 2c: a
  // theme change sets the background and the highlight in place instead of
  // rebuilding the viewer and reloading the model into it (CadView's theme
  // listener, Containers/viewerTheme.js). 2d: a switch detaches and closes
  // the left model and attaches the next into the same viewer. On by default
  // since 2e's burn-in of the whole suite; utils/singleViewerMode.js is the
  // one predicate. Do NOT roll back by setting this to false:
  // `?feature=singleViewer` in a URL would still turn it on for that link.
  // Roll back with `disableSingleViewer` below.
  {name: 'singleViewer', isActive: true},
  // OFF-switch for the single viewer above, the same inverted shape as
  // `disableSpaModelNav`: `?feature=disableSingleViewer` is the per-session
  // way back to a viewer per open and per theme change, and `isActive: true`
  // here is the PROD ROLLBACK, which singleViewerMode.js reads before any URL
  // flag, so no `?feature=singleViewer` link can keep one viewer. Either also
  // forces cap 1 (utils/backgroundSessionsMode.js): with a viewer per open no
  // scene outlives a switch. Sentry's `model_viewer` tag says which a failed
  // load had (utils/reportModelOpen.js).
  {name: 'disableSingleViewer', isActive: false},
  // Render on demand for the whole session (open-205 story #2055,
  // design/new/offscreen-rendering.md §7.1): between loads as well as during
  // them (#2043), the viewer paints only when something changed, so an idle
  // viewer paints nothing. On by default since the flip after #2096's
  // burn-in. src/viewer/three/renderDemand.js has the layers that ask for a
  // paint; DESIGN.md §"Render loop & perf monitor" the summary; and
  // viewer/three/renderOnDemandMode.js is the one predicate the viewer reads.
  // Do NOT roll back by setting this to false: `?feature=renderOnDemand` in a
  // URL would still turn it on for that link. Roll back with
  // `disableRenderOnDemand` below.
  {name: 'renderOnDemand', isActive: true},
  // OFF-switch for render-on-demand above, the same inverted shape as
  // `disableEngineWorker`: `?feature=` can only turn flags ON, so
  // `?feature=disableRenderOnDemand` is the per-session way back to painting
  // every frame between loads, for a stale-frame report or an A/B. Setting
  // it `isActive: true` here is the PROD ROLLBACK: renderOnDemandMode.js
  // reads the static value before any URL flag, so no link can opt back into
  // on-demand painting (DESIGN.md §"Render loop & perf monitor", "Rolling
  // back").
  {name: 'disableRenderOnDemand', isActive: false},
  // OFF-switch for the §6e render look (model/lookMode.js), on by default
  // since #2167. `?feature=disableLook` puts one session back on the pre-§6e
  // pipeline (Lambert materials, linear output, no IBL, no AO); setting this
  // `isActive: true` is the PROD ROLLBACK, which no URL can override. Not
  // `look: false`: `?feature=look` now only opens the tuning panels.
  {name: 'disableLook', isActive: false},
  // OFF-switch for the instance tree hover and click picks go through on a
  // batched model (model/batchedInstanceBvh.js): with it on, no tree is
  // built and every pick walks every instance, as before the tree. Same
  // inverted shape as the two above: `?feature=disableInstanceBvh` is the
  // per-session A/B (the before/after in that module's PR was measured with
  // it), and `isActive: true` here is the prod rollback.
  {name: 'disableInstanceBvh', isActive: false},
  // OFF-switch for the frame-aligned hover pick (viewer/hoverPick.js
  // #createFrameHoverPicker): with it on, hover picks in the mousemove
  // handler at most every 33 ms with a setTimeout trailing pick
  // (#createTimerHoverPicker), as #2127 shipped. Same inverted shape:
  // `?feature=disableFrameHover` is the per-session A/B for a hover-lag
  // report, and `isActive: true` here is the prod rollback.
  {name: 'disableFrameHover', isActive: false},
  // OFF-switch for the hover overlay (viewer/three/hoverOverlay.js), on by
  // default since #2129: on a batched model a hover change presents the last
  // full paint's colour + depth and draws only the hovered instance(s) on
  // top, instead of recolouring the batch and redrawing the whole model. Same
  // inverted shape as the switches above: `?feature=disableHoverOverlay` is
  // the per-session way back to the recolour (an A/B, or a hover that looks
  // wrong), and `isActive: true` here is the PROD ROLLBACK. The overlay only
  // runs while the viewer paints on demand; hoverOverlayMode.js is the one
  // predicate. DESIGN.md §"Render loop & perf monitor", "Overlay paints".
  {name: 'disableHoverOverlay', isActive: false},
  // The new shell's tree row preview (#2555, interface-shell.md Follow-up
  // Y) drawn as the scene's hover fill instead of the x-ray outline
  // (viewer/three/rowHoverLook.js), so the owner can compare the two looks.
  // Not a rollback: either look is the same preview through the same seam.
  {name: 'rowHoverFill', isActive: false},
  // OFF-switch for antialiasing (#2525; viewer/display/antialiasMode.js):
  // with it on, multisampling and edge smoothing are both off whatever the
  // device's setting, and the Display menu's Antialiasing controls are
  // disabled and say why. The frame is then drawn as before #2525. Same
  // inverted shape as the switches above: `?feature=disableAntialiasing` is
  // the per-session way back (an A/B, or edges that look wrong), and
  // `isActive: true` here is the PROD ROLLBACK, which no URL can override.
  {name: 'disableAntialiasing', isActive: false},
  // Kill switch for the engine worker's OPFS sync access handle
  // (engine-worker.md §7 step 4): read the source through the Blob store
  // instead, as on the main thread. `?feature=` can only turn flags on, so
  // this is phrased as the off switch.
  {name: 'disableEngineSyncHandle', isActive: false},
  // Kill switch for the engine worker's index sidecars (engine-worker.md
  // §7 step 8, §11; engine/engineSidecars.js): neither reopen a model from
  // its persisted sidecar nor write one, so every open parses.
  {name: 'disableEngineSidecar', isActive: false},
  // Kill switch for the Blob store's whole-file read (Share#2092;
  // engine/engineSources.js#makeBlobStore): where the engine reads its OPFS
  // source through the Blob store (Firefox and Safari, which have no
  // read-only sync access handles), read windows from the Blob for the
  // whole load instead of holding the file for it. Also the A/B for
  // measuring what the whole-file read buys.
  {name: 'disableEngineResidentSource', isActive: false},
  // Kill switch for the engine's source policy (engine/sourcePolicy.js,
  // Share#2139; engine-worker.md §"Source policy"): open every model the
  // worker can window windowed, as before the policy, instead of buffered
  // under the device's cap. `?feature=disableBufferedSource` reverts one
  // session (and A/Bs the same build). Setting it `isActive: true` here is
  // the PROD ROLLBACK: spawnEngine.js#engineFlagSnapshot reads the static
  // value first, as engineRoute.js does `disableEngineWorker`.
  {name: 'disableBufferedSource', isActive: false},
  // Kill switch for the native source hash (engine/engineHandler.js#openModel,
  // Share#2092; engine-worker.md §7.1): record the index sidecar's source digest
  // with the platform's SHA-256 over 4 MiB blocks (conway's
  // `SOURCE_HASH_ALGORITHM: 'sha256Blocks'`) instead of conway's per-byte FNV
  // loop in JavaScript. `?feature=disableNativeSourceHash` reverts one session
  // (and A/Bs the same build). Setting it `isActive: true` here is the PROD
  // ROLLBACK: spawnEngine.js#engineFlagSnapshot reads the static value first,
  // like `disableBufferedSource`. With it on, conway records FNV as before;
  // sidecars already written natively stay valid and verify natively on
  // reopen regardless, since a sidecar names its own algorithm.
  {name: 'disableNativeSourceHash', isActive: false},
  // BatchedMesh render path: render the Conway-direct geometry as a
  // THREE.BatchedMesh (one geometry per shared shape + per-instance
  // transforms) instead of the merged BufferGeometry — the ~60% vertex-
  // memory win measured in §3b.iv, at ~1 draw call. Picking is native
  // (`batchId`). Off by default as a deploy-preview *validation gate*
  // (render/pick can't be exercised headlessly); once confirmed in a
  // preview this flips to always-on within the Conway-direct path. 3D
  // selection-outline / isolate / GLB-cache for the batched path are
  // follow-ups. Flip on via `?feature=batchedMesh`.
  // Design: design/new/viewer-replacement.md §3b.iv.
  {name: 'batchedMesh', isActive: false},
  // Synthetic per-part coloring for STEP/CAD models that carry no
  // presentation data. When a batched model comes back entirely
  // default-grey (no COLOUR_RGB / STYLED_ITEM, e.g. the Jetenginestep
  // AP203 export), each part is repainted from a curated palette (colors
  // assigned by dense index over the sorted distinct parts, so ≤ palette
  // -size parts never collide) — Onshape-style, so a multi-part assembly is
  // legible instead of a grey blob. Strictly no-op the moment any real
  // color is present, so IFC and colored STEP are untouched. Default-on; it
  // only changes models that had zero color to begin with.
  // See src/model/productPalette.js.
  {name: 'autoColorParts', isActive: true},
  // Model display controls (view-140): additive Display-popover sections
  // beyond the always-on color toggle — shading (Shaded/Wireframe, S4) today,
  // scoped application (S5) next. The S2 color toggle is NOT behind this flag
  // — it makes existing default-on auto-coloring discoverable, so it ships on
  // regardless.
  // Default-ON as of the S7 permalink landing. What flipping means: the
  // Display popover shows its Shading section to every user, and a `#d:wire=1`
  // link applies for a recipient who didn't opt in — which is the point, since
  // a shared wireframe view that silently arrives shaded is a broken share.
  // Nothing else changes: the flag gates one popover section, and a model in
  // its default display still contributes no hash token.
  // Still a gate, not dead code — S5's scoped controls land behind it next,
  // and `ResidencyControl.test.jsx` pins the gate itself (flag off ⇒ no
  // Shading section) with a mocked flag, independent of this default.
  // Covered by src/tests/e2e/shading.spec.ts + displayPermalink.spec.ts,
  // both of which now run in the default configuration.
  // See design/new/model-display-controls.md §7.
  {name: 'displayControls', isActive: true},
  // Model editing (create-300, #1914; design/new/model-edit.md §6d): the
  // Edit menu in the bottom bar (Add box, Duplicate, Delete, Undo, Redo) and
  // its keys, over the op log. Gates the user-visible pieces only: the op
  // log, the applier, the backend and the store's EditSlice ship
  // unconditionally and nothing else calls them. The NavTree and Properties
  // follow the log (§6e). Edits are saved on the device and replayed when
  // the model is opened again, for a visitor with the flag only (§6f).
  // Default off.
  {name: 'edit', isActive: false},
  // AI-assisted part authoring on an exact B-rep kernel (create-320 Tier 2;
  // design/new/create-engine.md §"Tier 2: SMLib"): offers the assistant
  // `cad.buildPart`, which builds a part tree on SMLib in a worker and opens
  // the result as a new STEP model. Nothing loads the kernel without it; the
  // tool is not on the wire without it. Default off.
  {name: 'cad', isActive: false},
  // OFF-switch for adaptive residency during camera motion (B3 of
  // design/new/demand-tiled-rendering.md; viewer/residency/MotionResidency.js),
  // on by default since the owner's A/B on a real GPU (it was the opt-in
  // `motionResidency` flag until then): while the camera moves, the Display
  // menu's residency controller holds a smaller set — Auto (the default)
  // picks it from measured GPU frame time against the display's frame
  // budget, or a manual percent — and the camera coming to rest restores the
  // at-rest residency with a full-detail paint. Same inverted shape as the
  // switches above: `?feature=disableMotionResidency` is the per-session way
  // back (the menu's "While moving" section and the driver behind it are not
  // built, so the viewer is exactly as before: no camera listener, no timer),
  // and `isActive: true` here is the PROD ROLLBACK, which no URL can
  // override. A leftover `?feature=motionResidency` in a link is an unknown
  // name and changes nothing. viewer/display/motionResidencyMode.js
  // #isMotionResidencyOn is the one predicate.
  {name: 'disableMotionResidency', isActive: false},
  // Batched-native GLB cache artifact (view-140 S9 / viewer-replacement
  // §3b.v): the writer serializes the batched model via
  // EXT_mesh_gpu_instancing + BLDRS_instance_tables instead of the merged
  // bake, and the reader rebuilds a real BatchedMesh on cache hit — so
  // display controls (color/shading) and residency survive a cached
  // re-load, and the artifact keeps the instancing dedup. Source colors are
  // baked (not the display palette), fixing model-display-controls.md
  // §1.2's lossy-artifact problem.
  //
  // Default-ON as of the S7 landing. What flipping means, in order of how
  // much it matters:
  //  - It changes the STORED ARTIFACT FORMAT for every user. Safe by
  //    construction, not by luck: the batched layout has its own schema slot
  //    (glbCacheKey#BLDRS_GLB_BATCHED_SCHEMA_VERSION), and the slot is part
  //    of the OPFS FILENAME, so a reader can only ever open an artifact
  //    written for its own flag state. Neither direction can half-read the
  //    other. The READER derives its slot in one place
  //    (`glbCompress#activeArtifactSpec`); the WRITER keys off whether it
  //    actually produced batched tables (`glbExport`), NOT off flag state.
  //    That asymmetry is deliberate and is the stronger of the two: the
  //    written slot is a property of the BYTES, so batched bytes cannot
  //    land in a merged slot even if the flag changes between the load and
  //    the idle write that follows it. Worst case there is a wasted write,
  //    never a mis-slotted artifact.
  //  - Existing merged artifacts therefore read as MISS once, re-parse, and
  //    rewrite batched — the same one-time cost as any schema bump. The
  //    stranded merged artifacts are unreferenced but not deleted; OPFS has
  //    no GC pass yet.
  //  - A model the batched writer DECLINES (shear in an instance matrix,
  //    interleaved/missing attributes, or a load that never produced a
  //    BatchedMesh) still writes its merged artifact to the MERGED slot,
  //    which a flag-on reader never looks in — so that model re-parses on
  //    every load instead of hitting cache. A correctness-preserving perf
  //    regression confined to models the batched path can't represent; see
  //    glbExport's fallback branch, which logs it.
  // Reversible: `?feature=disableGlbBatched` (below) puts a session back on
  // the merged layout, and flipping THAT flag to true is the prod kill switch.
  // Acceptance: the round-trip risk checks are automated —
  // `glbCompress.test.js` (slot selection), `glbBatchedRoundTrip.test.js`
  // (writer → GLTFLoader → hydrate, in jest) and `batchedGlbCache.spec.ts`
  // (MISS → OPFS → HIT in a real browser, desktop + mobile). Third-party
  // appearance is pinned writer-side in `glbBatchedExport.test.js`; how the
  // artifact actually LOOKS in a generic glTF viewer stays a manual check.
  // See model-display-controls.md §1.2 / S9.
  {name: 'glbBatched', isActive: true},
  // OFF-switch for the batched-native artifact above, same inverted shape and
  // same reason as `disableStreamOpen`: `?feature=` can only turn flags ON, so
  // a default-on behavior needs an off-flag to stay reversible.
  // `?feature=disableGlbBatched` puts one session back on the merged slot for
  // both read and write (`glbCompress#isGlbBatchedActive` is the single seam);
  // flipping this to true is the prod-wide kill switch if the batched artifact
  // turns out bad in the field.
  // Load-bearing for tests, not just for operations: the merged cache-hit
  // reader is still the fallback layout for any model the batched writer
  // declines, and without this flag NOTHING could exercise it end-to-end once
  // `glbBatched` shipped on. `Containers/sceneHighlightPermalink.spec.ts` uses
  // it to keep the #1639 per-triangle alignment invariant — which exists only
  // on the merged layout — under test.
  {name: 'disableGlbBatched', isActive: false},
  // Collapse the batched-native artifact's single-placement nodes into one
  // merged primitive per source colour, addressed by per-element index
  // ranges in `BLDRS_instance_tables` v2 (share-140 #1871,
  // glb-export-premium.md §1.1d). ~7× off the JSON chunk on a DSA-shaped
  // model, ~6% on a Snowdon-shaped one; real-model numbers are on #1871.
  //
  // Default-ON (it shipped default-off first). It changes the OPFS artifact
  // every user gets and what Export downloads, and a misaligned range table
  // presents as the WRONG ELEMENT under a click rather than as a crash, so
  // the flip is safe only because of what refuses and what reverts:
  //  - The range canary refuses a misaligned table instead of hydrating it:
  //    exact on a lossless artifact, a lossy witness on a Draco one. A
  //    refused table falls back to the plain GLTFLoader model, never to a
  //    mis-addressed one.
  //  - Collapsed artifacts live in their own OPFS slot
  //    (glbCacheKey#BLDRS_GLB_COLLAPSED_SCHEMA_VERSION), so neither layout
  //    ever half-reads the other, and the un-collapsed artifacts are still
  //    on disk when collapse is turned off: rollback costs no re-parse.
  // Reversible: `?feature=disableGlbCollapse` (below) puts one session back
  // on the batched slot for read and write, and flipping THAT flag to true
  // is the prod kill switch. Users who had the batched artifact first
  // re-parse once into the collapsed slot, the same one-time cost as any
  // schema move.
  // The reader hydrates a collapsed table whatever this flag says: a user
  // may open a collapsed Export download in a session that has it off.
  // Only meaningful with `glbBatched` active (`glbCompress#isGlbCollapseActive`).
  {name: 'glbCollapse', isActive: true},
  // OFF-switch for `glbCollapse`, same inverted shape as `disableGlbBatched`
  // (`?feature=` can only turn flags ON, so a default-on behavior needs an
  // off-flag to stay reversible). Live now that `glbCollapse` is default-on:
  // `?feature=disableGlbCollapse` is the per-session escape hatch and
  // flipping this to true is the prod-wide kill switch. Load-bearing for
  // tests too: it is the only way to exercise the un-collapsed batched
  // layout end to end (`batchedGlbCache.spec.ts`), so a spec that means that
  // path names it rather than relying on the default.
  {name: 'disableGlbCollapse', isActive: false},
  // Diagnostic OFF-switch for the full-screen loading overlay
  // (Components/LoadingBackdrop.jsx). The overlay is a dimmer that sits
  // above the canvas, so it also swallows pointer events for the whole
  // load — which makes anything that goes wrong *during* a progressive
  // load unobservable: you cannot orbit or zoom out to tell "the model
  // shifted offscreen" apart from "the model isn't there".
  // `?feature=disableLoadOverlay` leaves the canvas live so a load can be
  // inspected while it streams.
  //
  // Since open-205 the overlay lifts by itself at the first mesh (#2043),
  // during the parse, so this only adds the stretch before it: download,
  // wasm init, and the parse of a model too small to preview.
  //
  // Note when using it: taking the camera (a drag's `controlstart`, a
  // wheel's `control`) stops ProgressiveLoadSession's camera follow
  // permanently, and skips the end-of-load fit (by design — the user
  // outranks the follow; design/new/in-app-model-switch.md §4.2a). So the
  // first interaction freezes the camera for the rest of the load. That is
  // what makes the flag useful for "where did it go", and also why the
  // follow's own framing can't be observed in the same run.
  //
  // Inverted semantics on purpose: `?feature=` can only turn flags ON,
  // so an off-switch for default-on behavior has to be an off-flag.
  {name: 'disableLoadOverlay', isActive: false},
  // The Earth under a model with a place on Earth (`view-310`, #2403; Track
  // `apps-t301`, design/tracks/apps-t301/earth.md): celestiary's Cesium guest
  // page in a cross-origin iframe, composed behind the model
  // (viewer/earth/earthLayer.js). v0 has no toggle or credits panel yet,
  // which is why it is off. viewer/earth/earthMode.js is the one predicate.
  {name: 'earth', isActive: false},
  // OFF-switch for the Earth above, the same inverted shape as
  // `disableSingleViewer`: `?feature=disableEarth` is the per-session way to
  // open a located model with no guest page, and `isActive: true` here is
  // the PROD ROLLBACK, which earthMode.js reads before any URL flag, so no
  // `?feature=earth` link can bring the Earth back. A failing guest is
  // reported to Sentry (earthLayer.js#reportGuestFailure): the signal to
  // reach for this.
  {name: 'disableEarth', isActive: false},
]


/**
 * Implication graph: keyed by parent flag name (lower-case), value is
 * the list of sub-flag names whose presence in the URL also activates
 * the parent. Use this when a sub-option is meaningless without the
 * parent (e.g. `glbDraco` and `glbMeshopt` configure GLB-cache
 * compression — they have no effect when the GLB pipeline itself is
 * off). Lets users write `?feature=glbDraco` instead of having to
 * remember to add `glb` explicitly.
 *
 * Keep keys + values lower-cased; lookups go through the lowercased
 * caller-supplied name in `isFeatureEnabled`.
 */
export const FEATURE_IMPLICATIONS = {
  glb: ['glbdraco', 'glbmeshopt', 'glbverbose', 'glbbatched', 'glbcollapse'],
  // The old name of the assistant (ai-workspace.md §13, D12), kept so
  // `?feature=bot` links open the same panel during the port. Remove the
  // alias once the Bot components are renamed (#1672).
  // `shell2` too: the new shell's bottom bar holds bld (interface-shell.md
  // §5, D10, decided 2026-12-06). Only a URL `?feature=shell2` implies it:
  // when shell2 goes default-on through `isActive`, `assist` has to go with
  // it, as `workspace` does (D14). The bld chip and `/` still read
  // `assist`, not `shell2`.
  // Known gap, as for `workspace` below: `shell2` with `disableShell2`
  // renders the old shell but still gets `assist`, so the old shell's
  // assistant button and panel show. To be settled at rollout step 2.
  assist: ['bot', 'shell2'],
  // The new shell is the workspace's chrome (interface-shell.md §5). Only
  // a URL `?feature=shell2` implies it: when shell2 goes default-on through
  // `isActive`, `workspace` has to go with it (D14).
  // Known gap: a link carrying both `shell2` and `disableShell2` renders the
  // old shell (`utils/shell2Mode.js` decides that) but still gets `workspace`
  // through this implication. To be settled at rollout step 2 (spec §5).
  workspace: ['shell2'],
}


/**
 * Non-React feature-flag check. Mirrors `useExistInFeature` (in
 * src/hooks/useExistInFeature.js) but is usable from non-component modules
 * (loaders, services, etc.). A feature is enabled if its static flag has
 * `isActive: true` OR if the URL contains `?feature=<name>` (comma-separated
 * for multiple) OR if any sub-flag that implies it is in the URL (see
 * `FEATURE_IMPLICATIONS`).
 *
 * Reads `window.location.search` directly, so this is a snapshot at call
 * time. Components that need to react to URL changes should use
 * `useExistInFeature` instead.
 *
 * @param {string} name Flag name (case-insensitive)
 * @param {string} [search] A query string to read instead of
 *     `window.location.search`, for a caller that has the router's
 *     (`utils/shell2Mode.js` from `useSearchParams`, which a MemoryRouter
 *     keeps apart from the window's)
 * @return {boolean}
 */
export function isFeatureEnabled(name, search) {
  if (!name) {
    return false
  }
  const lowerName = name.toLowerCase()

  const staticFlag = flags.find((f) => f.name.toLowerCase() === lowerName)
  if (staticFlag?.isActive) {
    return true
  }

  if (search === undefined) {
    if (typeof window === 'undefined' || !window.location) {
      return false
    }
    search = window.location.search
  }
  const enabledFeatures = new URLSearchParams(search).get('feature')
  if (!enabledFeatures) {
    return false
  }
  const urlFlags = enabledFeatures.split(',').map((f) => f.trim().toLowerCase())
  if (urlFlags.includes(lowerName)) {
    return true
  }
  // Implication check: any sub-flag in the URL activates its parent.
  // `?feature=glbDraco` (compression sub-option) implies `?feature=glb`
  // (cache pipeline) — without this the sub-option is silently
  // ignored because the parent pipeline is gated separately.
  const impliers = FEATURE_IMPLICATIONS[lowerName]
  if (impliers && impliers.some((sub) => urlFlags.includes(sub))) {
    return true
  }
  return false
}
