# Model Display Controls — Design

Status: Draft v0.1 (2026-07-29)
Owner: Pablo (with Claude).
Epic: `view-140` (#1705; see roadmap §3.1).
Related: [`viewer-replacement.md`](viewer-replacement.md) §3b (batched path,
GLB cache shape), [`glb-model-sharing.md`](glb-model-sharing.md) (artifact +
view-state round-trip), [`demand-tiled-rendering.md`](demand-tiled-rendering.md)
§B2 (the residency control this generalizes),
[`step-occurrence-selection.md`](step-occurrence-selection.md) (the scope
vocabulary).

This doc plans five asks that arrived together as "model display control":

1. **Auto-coloring is invisible and irreversible.** PR #1626 repaints colorless
   STEP/CAD models from a palette. It's default-on, has no UI, and the user
   can't tell it happened or turn it off.
2. **Wireframe** as an alternative shading mode, in the same control area.
3. **Scoped application** — display settings applied to a selection: whole
   model, a NavTree sub-tree, a leaf part, an individual mesh.
4. **Residency for every format**, not just IFC+STEP. It's gated on the batched
   path today for memory reasons, but it's useful generally — notably on the
   cached GLB we build from IFC/STEP.
5. **Display state in permalinks**, so a shared link reproduces what the sender
   was looking at.

They are one feature. Each is "an appearance decision, applied to a scope,
that should survive a share." The doc's central claim is that building them as
one **display-override stack** is materially cheaper than building five
controls, and that two of the five (1 and 4) are blocked on data we currently
throw away.

**Assumptions taken** (flagged for reversal, not settled by discussion):
- New epic `view-140` rather than growing `view-130`/`view-200`.
- One hash token `#d:` carries display state *and* view-200's hidden-element
  list (#1250) — see §6.3.
- Ships behind `?feature=displayControls` (default off), with the
  auto-color toggle the one piece that goes default-on early (§7, S2) since it
  makes existing default-on behavior discoverable rather than adding behavior.
  **Superseded 2026-08-28:** `displayControls` (and `glbBatched`) are now
  default-on — see §7's flag-state note. The flags stay as gates for S5.


## 1. What's there today

| Piece | Where | Shape |
|---|---|---|
| Auto-color | `src/model/productPalette.js` | `applyProductPalette(batches)` at assemble time, gated on `autoColorParts` (default on) |
| Residency slider + priority metric | `src/Components/Residency/ResidencyControl.jsx`, `src/model/ResidencyController.js` | Popover on the "eyeball" button in `ElementsControl`; BatchedMesh-only |
| Hide / Isolate / Show-all | `src/Components/ElementsControl.jsx` + `IfcIsolator` | Store: `hiddenElements`, `isTempIsolationModeOn`; URL-persisted in `#d:` as `hide=`/`show=`/`iso=` (§6.3, #1250) |
| Selection scopes | `NavTreeSlice` | `selectedElement`, `selectedElements` (expressIDs), `selectedInstanceIds` (synthetic per-`PlacedGeometry`), occurrence paths for STEP |
| Subset construction | `batchedSubset.js`, `IfcInstanceMap`, `elementSubsets` | Three routes to "a `Mesh` covering these elements", one per model shape |
| Hash tokens | `src/Components/*/hashState.js` | `c` camera, `cp` cut planes, `i`/`ic` notes, `m` placemark, `n` nav-tree, `p` properties, `s` search — `d` is free |

Two findings change the shape of the work:

### 1.1 Auto-color is destructive

`applyProductPalette` writes the palette color into `batch.instanceColors[i]`
— the *restore table* `batchedHighlight` reads to un-highlight — and into the
live buffer via `setColorAt`. The source color is then gone from memory. A
"turn auto-color off" toggle has nothing to restore to.

Fix: keep the source colors. `instanceSourceColors` (a parallel table written
once at assemble time, before any override runs) becomes the base layer of the
override stack, and `instanceColors` becomes what's currently displayed. This
is small, but it is a **prerequisite for ask 1** and it is the first story.

### 1.2 The palette is baked into the GLB cache

`batchedToMergedMesh` colour-bins from `mesh.instanceColors` (line ~97) into
`geometry.groups[]` + materials, and that is what gets exported. So the cached
GLB carries the *palette*, not the source grey. On a cache hit, "auto-color:
off" is unimplementable — the grey no longer exists anywhere.

Two ways out:

- **(a) Carry source colors in the artifact.** A `BLDRS_source_colors`
  extension alongside `BLDRS_face_ids`. Costs a schema bump, artifact size, and
  a second color table to keep consistent.
- **(b) Don't bake the palette; re-derive it on read.** Export the *source*
  colors, and have the reader re-run the palette. The palette is a pure
  function of the distinct geometry-id set (`assignPartColors` is deterministic
  over sorted distinct keys), and the geometry ids already round-trip in
  `BLDRS_face_ids`. No schema bump, no size cost, and cache-hit and cache-miss
  produce the same two-layer state.

**Recommend (b).** It also fixes a latent bug: today a cache-hit model is
palette-colored even if the user later turns the flag off, because the flag
only guards the assemble-time call.

Cost of (b): the exported GLB of a colorless STEP is grey when opened in a
generic GLTF viewer. That is arguably correct — the palette is Share's display
decision, not the model's data — but it is a visible change to the artifact and
worth confirming before implementing.

**Decision (2026-07-29): (b) is deferred to the batched-native GLB, NOT done
in S1.** S1 as shipped makes the palette reversible *in memory* (the
`instanceSourceColors` snapshot) — enough for the live cache-miss path S2's
control runs on. It deliberately does **not** touch the export or the reader,
so today a cache-hit GLB still bakes the palette and reload comes back grey-
free but non-reversible, with no Display menu (the menu gates on the batched
tables a merged reload lacks — §5). Reason: (b)'s read half — re-derive the
palette onto the *merged* reload without regressing it to grey — needs the
same merged-mesh recolor primitive as a merged residency backend, and §5 flags
that primitive as a **bridge that the `EXT_mesh_gpu_instancing` batched-native
GLB cache (`viewer-replacement.md` §3b.v) deletes**. Rather than write throwaway
recolor code that also can't be exercised by a GLB round-trip in a flow test,
display-controls-on-reload (color *and* residency) is folded into the
batched-native GLB work under `view-130`: when reload returns a real
`BatchedMesh`, S1's snapshot + S2's control light up on it unchanged, and the
export just needs to bake source colors so the snapshot has something to hold.
Until then, cache-hit reload is display-control-less by design, not by bug.


## 2. The model: a display-override stack

```
DisplayOverride = {scope, appearance}

scope = {kind, ref}
  kind: 'model' | 'subtree' | 'element' | 'occurrence' | 'mesh'
  ref:  —              | occurrencePathKey | expressID | occurrencePathKey | mesh uuid/name

appearance = {
  color?:    'auto' | 'source' | '#rrggbb',
  shading?:  'shaded' | 'wireframe' | 'shadedEdges',
  opacity?:  0..1,
  hidden?:   boolean,
  residency?: {percent: 0..100, metric: 'occupancy'|'memory'|'distance'},
  motionResidency?: {mode: 'auto'|'manual', percent: 0..100,
                     metric: 'occupancy'|'memory'|'distance'},
}
```

`residency` is the **at-rest** setting; `motionResidency` (B3 of
demand-tiled-rendering.md, on by default; `?feature=disableMotionResidency`
turns it off) is what holds
while the camera moves — a subset of the at-rest set, restored when the
camera stops. Under `mode: 'auto'` the percent is inert and the frame
budget picks the fraction. Defaults: `{percent: 100, metric: 'occupancy'}`
at rest and `{mode: 'auto', metric: 'occupancy'}` in motion. Neither is
serialized at its default. The `#d:` terms are `res=` and `mres=`
(`mres=25`, `mres=auto.memory`).

Resolution is **last-writer-wins by specificity**: `model` < `subtree` (longer
occurrence path wins over shorter) < `element` / `occurrence` < `mesh`. Every
axis resolves independently — setting wireframe on a sub-tree doesn't reset the
model-level color choice.

Lives in a new `DisplaySlice` (store) + `src/viewer/display/DisplayController.js`.
The controller owns *when* to re-apply (selection change, model swap, override
push/pop) and delegates *how* to a per-model-shape backend (§5).

Why a stack rather than per-object mutation: it's the only structure that makes
ask 5 tractable. A permalink has to serialize a *decision*, not a scene diff —
"wireframe on this sub-tree" is 20 characters, the resulting per-instance state
is 28,674 booleans. It also makes reset trivial (pop to base) and gives the
conversational-CAD agent (`apps-t300` tool surface) a sane thing to call.

**Non-goal:** this is not a materials editor. `color: '#rrggbb'` is in the
schema because scoped solid-color is the obvious next ask and reserving the
slot is free, but no picker ships in this epic.


## 3. Color axis (ask 1)

Three values, one control:

- `auto` — the `productPalette` result. Default when the model is colorless
  (i.e. when `applyProductPalette` would have returned `true`).
- `source` — whatever the file said. For a colorless STEP that's the grey blob;
  for IFC/colored STEP it's identical to `auto`, and the control is a no-op the
  user can still see.
- `#rrggbb` — reserved (§2).

The control shows **which one is active**, which is the actual ask: today a
user seeing a rainbow jet engine has no way to learn that Share made that up.
Copy should say so — "Auto (Share-assigned)" beats "Auto".

Implementation once §1.1 lands: `color: 'source'` copies `instanceSourceColors`
→ `instanceColors` + `setColorAt`; `color: 'auto'` re-runs `assignPartColors`
over the scope's key set and writes that. Both go through the same
`batchedHighlight`-compatible path, so selection/hover restore correctly under
either.

**Scoped auto-color has a wrinkle worth naming:** the palette assigns by dense
index over the *sorted distinct parts of the set it's given*. Run it over a
sub-tree and that sub-tree's parts get colors 0..n — different colors than the
same parts had under whole-model auto-color. Two options: (i) always compute
the palette over the whole model and let a scope select a subset of that
assignment (stable, recommended), or (ii) compute per scope (more separation
within a small sub-tree, colors jump when scope changes). Recommend (i);
stability across scope changes is worth more than local contrast.


## 4. Shading axis (ask 2)

`wireframe` is not a per-instance property. `THREE.Material.wireframe` is
per-material, and a `BatchedMesh` draws all its instances with one material.
So there are two backends and the scope decides which:

- **Whole-model scope → material flag.** Set `wireframe = true` on each batch
  material. One line, exact, free. Covers the common case.
- **Sub-model scope → subset overlay.** Build a subset `Mesh` for the scope
  through the existing machinery (`batchedSubset.createSubsetMesh*` on the
  batched path, `IfcInstanceMap.createSubsetMeshByInstance` on the merged
  path), render it with a wireframe material, and **evict the shaded instances
  for that scope** (`setVisibleAt(false)` — the exact primitive the residency
  controller already uses). Eviction is what avoids z-fighting the opaque
  original; the same reason `batchedHighlight` recolors in place rather than
  overlaying (see `batchedSubset.js` header).

This is the reason ask 2 and ask 3 are one story-cluster and not two: scoped
wireframe *is* subset-construction plus eviction, and both already exist.

`shadedEdges` (solid + `EdgesGeometry` line overlay) is the mode most CAD users
actually mean when they say wireframe, and the overlay path above gives it for
the cost of a different material. Proposed as a third option in the same radio
group, not a separate story.


## 5. Residency for every format (ask 4)

`ResidencyController` requires `isBatchedMesh` + readable batch buffers
(`getGeometryRangeAt` / `getBoundingSphereAt`, see `batchedInstanceGeometry`) +
`setVisibleAt`, so it renders nothing outside `?feature=batchedMesh` IFC/STEP.
`ResidencyControl` self-gates on `instanceCount > 0`, which is the right shape
— it just needs more ways to count.

Extract a backend interface:

```
ResidencyBackend {
  units: [{center, radius, bytes, ref, visible}]   // ref = whatever setVisible needs
  setVisible(unit, boolean)
  commit()                                          // for backends that batch work
}
```

Three implementations:

| Backend | Covers | Eviction primitive | Cost |
|---|---|---|---|
| `BatchedResidencyBackend` | Conway-direct batched (today's path) | `setVisibleAt` | O(1), free — ships already |
| `SceneGraphResidencyBackend` | Multi-node GLB, OBJ groups, BLD, STL/PDB/XYZ scenes | `Object3D.visible = false` | O(1) per node; trivial |
| `MergedResidencyBackend` | **Cache-hit GLB from our IFC/STEP export** — one merged `Mesh` | index-buffer compaction over `IfcInstanceMap.instanceIdToTriangleIndices` | O(triangles) per apply — needs care |

NavTree hide / isolate on scene-graph models already uses this primitive:
`src/model/sceneGraphVisibility.js`, driven by `IfcIsolator` when a
model has no batches, no `createSubset` and no per-vertex element IDs (ADF,
OBJ, FBX, STL, third-party GLB). It sets each element's own `visible`, keeps
the containers of an isolated element shown, and turns a hidden object's
`raycast` off, since three's Raycaster ignores `visible`. A
`SceneGraphResidencyBackend` should share that ownership rather than write
`visible` blind; this is the same two-owners problem the batched path solves
with its `setVisibleAt` mask. The reveal-hidden ghost has no scene-graph form
yet: it is a `createSubset` in the hidden material, so it stays off there.

The merged backend is the one that matters for ask 4 and the one with a real
cost problem. `IfcInstanceMap` already stores per-instance triangle ranges
(contiguous in emission order, materialized as index lists), so the data is
there; hiding a set of instances means rewriting the index buffer to exclude
their triangles. At PSB scale that's not a per-slider-tick operation.

Mitigation: split the slider into **drag** and **commit**. During drag, show
the count and a cheap proxy (the merged backend can do nothing, or fall back to
a coarse `setDrawRange` on the tail); on `onChangeCommitted`, do the one real
compaction. The batched and scene-graph backends ignore the distinction and
stay live. `ResidencyControl` needs a `backend.isLive` flag to decide whether
to show a "release to apply" affordance.

**The strategic answer makes the merged backend obsolete.** viewer-replacement
§3b.v already plans an `EXT_mesh_gpu_instancing` batched-native GLB cache: if a
cache hit restores a `BatchedMesh` instead of a merged `Mesh`, the batched
backend covers it for free and the artifact shrinks. The merged backend is a
bridge. Worth building the bridge anyway — it also covers third-party GLBs
that happen to carry `_EXPRESSID`, and it's the only way ask 4 lands before
§3b.v — but the story should be written knowing it has a sunset.

Also: once residency is an axis of `appearance` (§2), the whole-model slider is
just `{scope: model, residency: {...}}`, and per-sub-tree residency ("keep this
wing resident, evict the rest") falls out. That's a genuinely new capability,
not a refactor artifact, and it's the thing that makes residency a *display*
control rather than a memory knob.


## 6. Permalink (ask 5)

### 6.1 Token

New prefix `d` (free — see §1 table), following the `cp:` convention
(`utils/location` `addHashParams`/`getHashParams`, keyed `k=v` pairs joined by
`,`, tokens joined by `;`).

```
#d:<term>[,<term>]*

term      := global | scoped
global    := color=auto|src | wire=0|1|edges | res=<pct>[.<metric>]
           | grid=0|1             (off is the default since #2535: grid=1 is written)
           | hide=<refs> | show=<refs> | iso=<refs>
refs      := scopeRef[+scopeRef]*
scoped    := <scopeRef>=<flags>
scopeRef  := e<expressID> | o<occurrencePathKey> | n<namePath> | m<meshIndex>
flags     := compact letters: c=a|s, w=0|1|e, r=<pct>, h=1
```

Example: `#c:-136,37,62,-43,15,-4;d:color=src,wire=1,o3.7.2=w0`
— whole model in source colors and wireframe, one sub-tree back to shaded.

Only non-default terms serialize; a model in its default state contributes no
token at all. That keeps the common share link exactly as short as it is today.

### 6.2 Size cap

A per-element override list is unbounded and URLs are not. Cap the token
(proposal: ~1.5 kB / ≲32 scoped terms). Past the cap, the model-scope terms
still serialize, scoped terms are dropped, and the user gets a snackbar saying
the link carries the overall look but not the per-part edits.

The durable home for a large view state already exists in the plan:
glb-model-sharing §"Round-trippable Notes & Versions" — named view states
(camera + cut planes + visibility) in the artifact, `share-t101` Phase 4. Display
overrides are the same kind of object and should ride the same v0.1 view-state
schema. **This epic should define the display-override schema so `share-t101` Phase 4 can
embed it verbatim**, and the URL token is then the compact projection of it.

### 6.3 Hide and isolate (#1250) — landed

view-200's remaining slice was URL-encoding `hiddenExpressIDs[]`. Hidden is an
appearance axis on a scope, so it rides the same token with the same scope
vocabulary, rather than a parser of its own that would drift from this one the
first time STEP occurrence paths needed encoding. Implemented in
`src/model/visibilityRefs.js` (refs and the hidden-set diff) and
`src/Components/Residency/visibilityHash.js` (the terms):

```
#d:hide=e1234+e5678                  IFC: two elements hidden
#d:hide=o1020254.367733              STEP: one occurrence (a named body) hidden
#d:hide=nUpper%20Jaw/teeth/Tooth_07  ADF: one tooth hidden
#d:show=nUpper%20Jaw/facc            ADF: a default-hidden overlay shown
#d:iso=e1234                         isolating one element
#d:iso=o1020254.367733               isolating one STEP occurrence
#d:color=src,hide=e12,iso=e34        with the Display menu's terms
```

- **One ref vocabulary, three kinds.** `e<id>` for ids the file makes stable
  (IFC; STEP product hides; and the row of a top-level STEP product with
  geometry of its own, for that geometry, which has no occurrence path: a
  whole product hidden is `hide=e7+o12+o13`, its children by path,
  step-occurrence-selection.md "The whole product as rows", #1924);
  `o<id>.<id>…` for a STEP occurrence — the ids the
  selection permalink already writes for it (`occurrenceElementPathIds` minus
  the root) and resolves back through the same `resolveElementPathOccurrence`;
  `n<seg>/<seg>…` for scene-graph formats (ADF, OBJ, GLB, …), whose ids are
  serials `convertToShareModel` hands out in traversal order. A name path is
  the NavTree labels below the model root, each `encodeURIComponent`-escaped
  (and `~`), with `~k` numbering same-named siblings (`Mesh`, `Mesh~2`) and
  unnamed ones (`~1`). Lists join with `+`.
- **`hide` and `show` are the user's rules, cascading down the tree.** Since
  #2546 (§6.3d) the isolator keeps hide and show rules on tree nodes, with
  the isolation a mask over them, and the link writes them as they are:
  `hide=` the hide rules, `show=` the show rules, beside `iso=`. A node follows its nearest ruled ancestor, so the eye
  hiding a tooth is one ref (its crown follows), "Show all" on an ADF is one
  `show` per overlay the loader hid, and the default state writes nothing.
  This reads the same as the hidden-set diff it replaced (`diffHidden`, which
  wrote a ref only where a node departed from what its parent predicted), so
  every older link opens as before. The loader's defaults
  (`IfcIsolator#loadHiddenRoots`, ADF's overlays) are hide rules the model
  starts with; empty for IFC and STEP.
- **STEP occurrence hides, shows and isolation are listed as they are**:
  they are rules on NavTree nodes keyed by occurrence path, not by id. `IfcIsolator` keeps
  the path each was resolved from (`hiddenOccurrencePaths`), since instance
  ids are per load.
- **Writing and reading.** The terms are written by the display term of the
  live view link (§6.4): `Residency/LiveDisplayLink.jsx`, mounted by
  `CadView`, rewrites the whole `#d:` token on every `displayOverrides` /
  `hiddenElements` / `isolatedElements` / `isTempIsolationModeOn` change,
  once the user has changed the display themselves. `CadView#onViewer`
  applies a link's terms after its in-place hidden-state reapply. A link with
  none of these terms leaves visibility alone, so a re-init keeps the user's
  state. Refs that don't resolve are
  skipped and warned about. Every `#d:` writer goes through
  `displayHash.mergeDisplayTerms`, which sets or drops only its own keys, so the
  Display menu and the isolator don't clobber each other.
- **Size cap.** Past 1500 characters of visibility terms the link carries none
  of them, and the Share dialog says so, rather than a partial state that looks
  complete.
- **Not in the link:** reveal mode (R), and a type-group eye in the
  element-types tree (its members are written individually).


### 6.3a A volume's window and opacity — the `volume` axis

A volume (a CT or MR stacked from DICOM, `loader/nrrd.js`) has one axis of
its own, `volume` (`viewer/display/volumeMode.js`): `{window: [low, high] |
null, opacity: percent}`, the window in the volume's units (HU for a CT) and
`null` meaning the volume's default ramp. It is in `APPEARANCE_AXES`, applied
by `applyDisplayOverrides`, shown as the Display menu's Volume section, and
written as `#d:vw=<low>_<high>,vo=<percent>` (`_` because the ends can be
negative or fractional). Details:
[adding-model-formats.md](adding-model-formats.md) §"A DICOM series becomes
one NRRD".

### 6.3b The model's grid — the `grid` axis (Share#2421)

An IFC model's `IfcGrid` axes, drawn as lines, behind the Display menu's
**Grid** switch. **Off by default** (the owner, #2535, 2026-12-07: "IfcGrid
should be off by default (when it's present)"). It was on from #2424's
preview until then, chosen because the grid is how a reader orients
themself in a structural model; it never moves the camera, since grids
don't feed framing. It is a model-scope boolean axis, `grid`
(`viewer/display/gridMode.js`), in `APPEARANCE_AXES`. Only the non-default
is written, `#d:grid=1` once the user turns it on. `grid=0`, which links
carried while on was the default, still reads, as off. **A link with no
grid term opens with the grid off**, so a link made while the grid was on
by default, which never wrote a term for it, now opens without the lines
its sender saw. The term is read by the one restore step (§6.5,
`displayActions.js#applyDisplayTerms`), and the lines are drawn by the
model session's display upkeep (`session/display/modelDisplay.js`), so a
cold link, a load and a return to a kept model get the same grid, with or
without a Display menu mounted; `modelDisplay.test.js` ("gives a load and a
return the same grid") and `viewTermsSeam.test.js` hold it.

- **Where the lines come from.** Conway's `IfcAPI.GetGridAxes` (conway#828),
  through the model's engine (`engine.gridAxes()`, an `Op.GRID_AXES` request
  on a worker; `capabilities.gridAxes`, no protocol bump). It is not part
  of the load's stream, so no mesh output (FlatMesh, picking BVH, GLB
  export, regression digests) ever carries a grid axis.
- **When it is read.** Every IFC load reads its axes once, the grid off or
  on: the read is what says whether the model has a grid, and so whether
  the Display menu offers its switch. The lines themselves are built only
  while the grid is on (`session/display/modelDisplay.js`, through `viewer/display/displayMachinery.js#showGrid`). The read waits until the model is ready (`isModelReady`)
  and the page is idle (`requestIdleCallback`, at most 2 s; a timeout
  without it). It can never hold up the model, and a slow or failed read
  only means the grid comes later or not at all. Opening the Display menu
  reads at once. Measured cost: about 20 ms on the D3D224 shard (17 grids,
  272 axes) and 2 ms on `bldrs-ai/test-models`
  `ifc/thatopen/ifcfiles/ISSUE_098_R8_F1_MAB_AR_M3_XX_XXX_MO_7000.IFC` at
  218d697 (10 grids, 30 axes, all drawn). That public model is the
  real-model grid check. At 73 MB it is too large for a Share fixture, so
  the E2E uses `grid-axes.ifc`. Conway answers each axis as a polyline in the
  model's *authored* world space. `gridMode.js` places it the way every
  authored point is placed (`model/appliedCoordination.js`):
  `rendered = (A * world) - coordinationOffset`. It composes in float64,
  then stores float32.
- **Where they go.** They are one `LineSegments` at the scene root, beside
  the model, never under it. Under the model they would be in everything
  that walks it: framing (`robustBoundsFor`), the GLB export, residency,
  the look, shading, and hide/isolate. At the root they are in none of
  those. Two more facts keep them out:
  - `raycast` is a no-op, because CadView's double-click casts at every
    scene child.
  - The camera frames the viewer's session root (`context.modelRoot`,
    #1561), which the grid is not in.

  The overlay stays outside the load's session root (#2423) on purpose.
  Under it, the grid would be in the root's framing (`robustBoundsFor(root)`)
  and in every walker of the root. The overlay doesn't need the root's
  teardown either: the Display menu remounts per model and removes and frees
  it in an effect cleanup. The same happens on a viewer change, so an in-app
  switch takes it out too (tested).
- **When the switch shows.** The switch shows only for a model whose engine
  has at least one axis to draw. It is the Display menu's first row (#2535;
  in the new shell's Display card the View cube switch is above it, so it
  is second there). While the read is out, the section holds
  its place with the switch disabled, so the open menu doesn't grow under
  the pointer.
- **A model with no grid** (a gridless IFC, any STEP) gets no switch once
  its read has answered. Nothing is drawn, and the axis resolves to its
  default whatever the stack says (`gridMode.js#modelOffersGrid`). It
  neither lights the Display button nor writes a term: a `#d:grid=1` link
  there is dropped at the next write.
- **GLB cache hit: no switch.** A cache hit has no engine (the
  artifact carries the tree and properties, not a grid), so there is
  nothing to read the axes from. The menu shows no switch rather than a
  disabled one: without the engine it can't tell whether the model has a
  grid at all, and a disabled switch on every cached IFC and STEP model
  would be noise. Nothing is drawn, and `resolvedAppearance` keeps `grid` at
  its default, so no term is written. A `grid=1` link opened on a cache hit
  draws no grid: the term is dropped at the next write. Carrying the axes
  in the artifact is #2426.
- **Appearance.** The lines use the theme's mid-grey (`palette.grey[500]`)
  at 0.8 opacity. They are kept out of tone mapping, so that grey is stable
  under every look. It reads on the Day and Night canvas alike and leaves
  cyan to selection.
- **Cut planes and isolation (v1).** Cut planes clip the grid like any
  geometry, through the renderer's global clipping planes. Isolation leaves
  the grid visible: a grid is a reference, not an element.
- **v1 scope.**
  - The lines are drawn without `AxisTag` labels. The tags come back with
    the lines and are a follow-up.
  - A grid axis can't be selected, and has no Properties.
  - Conway draws polylines, lines, point-trimmed lines and indexed
    polycurves without arcs. A radial grid's arcs are counted and skipped.
  - IFC2x3 and IFC4 are covered; IFC4X3 is a conway follow-up.

### 6.3c Antialiasing — a device preference, not an axis (#2525)

Antialiasing, the Display menu's section just above the look's Render section (Neutral/Flat and Render..., #2535), has two rows, Multisampling
and Edge smoothing, each Off, At rest or Always. It is **not** an appearance
axis: it isn't in the override stack, `APPEARANCE_AXES`, `#d:` or the restore
step (§6.5). How smooth edges are depends on this device's GPU and on what
the user is willing to spend on it, not on what is being shared. So it is
kept per device in a cookie beside the theme and the Neutral/Flat look
(`viewer/display/antialiasMode.js`, `privacy/preferences.js`), and in memory
for the page when cookies can't be written. A link recipient sees their own
setting, the default (edge smoothing at rest, multisampling off) unless
they changed it, whether signed in, signed out or in a workspace. Because
it applies to every model, the menu is now offered for every model a viewer
shows. How each method draws: DESIGN.md §"Render loop & perf monitor",
"Antialiasing".

### 6.3d Hide inside an isolation — the user's rules, and the isolation as a mask over them (#2546)

Before #2546 hide and isolate didn't compose: the tree's eyes were off while
an element was isolated (#2545), Hide and Show all were not offered, and the
isolator ignored both. The owner's rule (2026-12-14) makes them one model:
**the user's rules sit on tree nodes, `hide` or `show`, and an element is
drawn as the nearest ruled node at or above it says; with none, it is
drawn.** `src/model/visibilityRules.js` is the rule as pure functions, used
by every backend (batched mask, subsets, scene graph, STEP occurrences).

**The isolation is a mask over those rules, not rules of its own.** While
isolating, an element is drawn only if an isolated node is at or above it,
and then as the user's nearest rule between it and the *top-most* isolated
node above it says, that node's own rule included. Rules above the
isolation don't reach in.

It was first built as two more rules in the same space, `root: hide` and
`X: show`. Four review rounds each found a bug of one family there: any
`show` the user had made, for any reason, was nearer than the root's hide,
so it drew its element inside every later isolation (a part shown under a
hidden container leaked into an isolation of something else; a row shown
during one isolation stayed in the next), and a `show` per isolated part
beat a later hide on a container between them, which a reduction of the
isolated list to its top-most ids fixed for IFC only. As a mask the
isolation competes with no rule of the user's, and reading up to the
top-most isolated node makes the container's hide win by construction
(review of #2604, round 4).

| Action | What changes |
|---|---|
| Hide Y (eye, H, the Hide button, the selection chip) | adds `Y: hide` (replacing a `Y: show`) |
| Show Y inside the isolation, or with none (eye, H on a hidden selection) | removes `Y: hide`; adds `Y: show` if a hide above Y still hides it |
| Show Y outside the isolation | Y joins the isolation, and loses a hide of its own; no rule is added |
| Isolate X | the isolation is X (every id named, a container's parts included) |
| End isolation | the isolation goes, on or off; the user's rules stay |
| Show all | every rule goes, and the isolation, on or off |
| Switch the isolation off (#2609) | the isolation is kept, and not applied until it is switched on |
| Switch the hides off (#2609) | the user's rules are kept, and not read until they are switched on |

**A `show` exists only under a `hide`.** After any change to the rules, a
`show` whose nearest rule above it is not `hide` is dropped
(`visibilityRules.js#dropStaleShows`, called by the isolator after every
element rule change and after every occurrence Show): hide a container, show
a part, show the container again, and no rule is left.

Consequences, as built:

- **A hide inside an isolation survives its end**, and one made before it
  still counts inside it: a hidden window under an isolated storey stays
  hidden. A hide on the isolated element itself hides it (its eye shows
  crossed).
- **The eyes stay live during an isolation** (`HideToggleButton`), in the old
  NavTree and the `shell2` path dropdown tree. A row's eye shows whether the
  row is drawn now (`IfcIsolator#isRowHidden`), the isolation included; the
  isolated row keeps its glasses. A row outside the isolation reads hidden,
  and its eye adds it to the isolation: it gets glasses, the link's `iso=`
  names it, and it goes when the isolation ends.
- **A `show` the user made outside the isolation is not drawn during it**:
  a part shown under a hidden container, then something else isolated,
  draws only the isolated element; ending the isolation draws the part again.
- **Hide and Show all are offered during an isolation** in both shells: the
  old shell's Hide and Show all buttons (`ElementsControl`), the H key, the
  Vision menu and the selection chip (`shell2`), and the Hide tool chip.
  Show all ends the isolation too.
- **Isolating is refused exactly when it would draw nothing**: the isolator
  builds the state it would make and refuses, leaving the state as it was,
  if no element with geometry is drawn (IFC and scene-graph by id,
  `IfcIsolator#_drawsAnyElement`; STEP by instance). A link or a kept view
  state puts back such an isolation as the sender had it.
- **Hide puts one rule on the top-most element named**: a container
  selected in the tree arrives with every part under it
  (`Containers/selection.js`), and H puts one `hide` on the container, so
  the link stays short and showing the container brings its parts back. On
  STEP the same holds for an assembly selected with a part or body below it
  (`IfcIsolator#topMostOccurrences`). The isolation is not reduced: it keeps
  every id named, which the store's `isolatedElements`, the glasses and
  `iso=` read.
- **A whole STEP product outside an isolation** is not drawn because of the
  isolation, not a hide of its own, so H on it shows all of it, its child
  rows too, as its eye does (`unHideProduct`): its rows join the isolation.
  Only a product hidden by its own rule brings back just the rows hidden
  with it (review of #2604).
- **An element created during an isolation** (a replayed duplicate or
  extrusion, model-edit.md §6f) sits under the root (§6e), outside every
  isolated node: it is not drawn, and its eye reads hidden, until the user
  shows it (`IfcIsolator#_isElementUndrawn`, for ids the tree walk never
  saw; review of #2604).
- **STEP occurrences follow the same rule**, keyed by occurrence: an
  occurrence's ancestors are the occurrences shallower than it whose
  instances hold its own (`visibilityRules.js#coveredMembers` for the
  instances drawn, `#isDrawn` for a row's eye). The difference that stays
  is data: an occurrence is a set of instances and a depth, not a tree node.
- **The store keeps its meaning.** `hiddenElements` holds what the user's
  rules hide, the isolation left out, so Show all's offer and the tool chip
  read as before; the eyes ask the isolator.
- **The link carries the rules** (`hide=`, `show=`, `iso=` in one `#d:`
  term, §6.3), for IFC ids, STEP occurrence paths and scene-graph name
  paths, and a cold link, a load and a return put them back through one
  entry point (`IfcIsolator#applyVisibilityRules`, §6.5). A `show` on a STEP
  occurrence (`show=o10.11`) is new with #2546; links written before it
  never had one, and read as before. A `show=` outside the link's isolation
  with no `hide` above it (which only an earlier build of #2604 wrote) is
  dropped as any stale show is: the recipient draws the isolation alone.
  Seam test: `viewer/three/visibilityState.test.js` ("a hide inside an
  isolation, by link and by return": a container isolated with its parts,
  a storey hidden inside and a wall shown under it; a row shown into the
  isolation).
- **A loader's hides** (ADF's overlays, `IfcIsolator#loadHiddenRoots`) are
  hide rules the model starts with. Show all takes them away, and that is
  kept as their absence, never as a `show`: a `show` would sit under a hide
  the user made later (Show all, then the jaw hidden) and draw the overlay
  the sender didn't. The link writes a default hide taken away as a `show`
  only where no hide of the user's is above it, which the reader takes as
  removing the default (a `show` with no hide above it is dropped); under
  one, it writes nothing, and the reader's default hide draws the same set,
  as main's links did. The exception is a node the sender draws under such
  a hide, which an isolation at or below the hide does (the jaw hidden,
  then the overlay isolated): there the `show` is written
  (`IfcIsolator#isElementDrawn`), or the reader's default hide would sit
  inside the isolation and blank it. Under a hide of the user's the link
  says what is drawn, not that the default went, so its recipient differs
  from the sender once that hide or that isolation is taken away. A kept
  view state lists the defaults taken away apart (`removedDefaultHides`),
  so its rules are exact and a return after Show all still counts as
  holding a state. Tests: the ADF round trip in
  `Residency/visibilityHash.test.js` ("the loader's hides, by link and by
  return"; review of #2604, rounds 4 and 5).
- **A re-init of the model** (`modelPlacement.js#reapplyHiddenElements`, a
  theme change) puts back the rules that draw the store's hidden set
  (`diffHidden`) through `applyVisibilityRules`, so a part shown under its
  hidden container stays drawn. A hide nested under another hide draws
  nothing of its own and comes back as the one above it.
- **A walk's door** (street-view-walk.md) opened before an isolation and
  closed during it loses only the walk's own hide (`removeHideRules`), never
  gains a show rule.

**A layer switched off (#2609, `shell2`'s tool chips, interface-shell.md
Follow-up AM).** The isolation and the user's rules can each be switched
off without being forgotten: a flag beside each (`isolationOff` beside the
isolation, `rulesOff` beside the rules; `switchIsolation`,
`switchUserRules`), read in the one draw decision (`isDrawn`, `hasRules`,
`undrawnInTree`, `coveredMembers`). With the isolation off the mask is not
applied: the isolation is kept, and the user's rules are read as with no
isolation. With the user's rules off they are not read: with no isolation
everything is drawn, and inside one everything under an isolated node is.
Nothing is rewritten or removed to express off.

- **They compose.** With the isolation off a hide made inside it still
  hides; with the hides off the isolation still isolates; both off, all is
  drawn. A hide between two isolated nodes hides what is under it with
  the hides on, and nothing with them off.
- **A new action on a layer switches it on first.** Hide, Show, H, an eye:
  the hides come back on, then the change applies; H decides hide or show
  from what is drawn when it is pressed. Isolate while an isolation is off
  replaces it, on, and is refused only if the new isolation would draw
  nothing as drawn now (`_drawsAnyElement` on the candidate state, so with
  the hides off a hidden element can be isolated). Ending the isolation and
  Show all remove a layer on or off.
- **Show on a row outside an isolation that is off** reads the isolation as
  none, as the user sees it: the row is shown by the rules alone, and the
  kept isolation is neither joined nor switched on. Switched back on, the
  isolation draws as it was, so that row is drawn only if it is inside it.
- **A `show` stays tied to its `hide`, whatever is off.** `dropStaleShows`
  reads the rules as stored, so switching a layer off never drops a show,
  and it still runs after every change while the hides are off.
- **One refresh.** `IfcIsolator#setIsolationOn` / `#setHidesOn` go through
  the refresh and scene seams every rule change uses (`_refreshVisibility`,
  `_applyRulesToScene`, the isolation subset and its leaving), so the
  batched mask, the subsets, the scene graph and STEP occurrences follow
  with no per-format branch.
- **The store keeps its meaning.** `isTempIsolationModeOn` is an isolation
  drawn, `hiddenElements` what the user's rules hide now (none while they
  are off); `isIsolationOff` and `isHidingOff` say a layer is held off. The
  eyes, the selection chip and the Vision menu answer from what is drawn
  now.
- **The loader's hides are rules too**, so the hides off draw a model's
  default-hidden parts (ADF's overlays), and the link says so with a `show`
  on each.
- **The link carries what is drawn** (`visibilityRefs`): a layer that is
  off is left out, and the rules of the one that is on are written as the
  sender draws them now, so a recipient, who gets no switch, sees the
  sender's view. A loader's default taken away is written as a `show`
  where the sender draws it (`IfcIsolator#isElementDrawn` reads the
  switches): the jaw hidden, the overlay isolated, then the isolation
  switched off, the overlay is back under the hidden jaw and the link
  writes the jaw's hide alone (`visibilityHash.test.js`, ADF case (g)). A kept view state keeps the rules
  exact (`elementRules`, `removedDefaultHides`) and the layer off
  (`visibilityState.js`'s `off`, the `off` parameter of
  `applyVisibilityRules`): the one input in which a return differs from a
  link (§6.5). Seam test: `visibilityState.test.js` ("a layer switched off,
  by link and by return").
- **The selection on a return.** Switching a layer off never prunes the
  selection, so neither does the restore: its prune (what is hidden and
  not drawn leaves the selection) runs after the hides are put back off
  and before the isolation is. Seam test: `visibilityState.test.js` ("a
  return keeps the selection made with a layer off, or before it").
- **A re-init of the model** (a theme change without one viewer for the
  page) can't put back hides that are off: they are not in the store's
  hidden set. They are lost with the old viewer, and the Hidden chip goes.

Not changed: the assistant's `view.hide` tool still refuses during an
isolation (`tools/viewTools.js`).

### 6.4 The live view link — one rule for camera, cut planes and display

Every piece of view state the link carries follows one rule, set for the
camera in Share#2175 and generalized in `Share/viewLink.js`: a term is
dormant until the user's own first change of it; from then on the link
follows every change of it, whoever makes it, debounced
(`utils/debounce.js`) and written in place (`history.replaceState`: no history
entry, no `hashchange`), while the Share dialog's switch for it is on (store
`isCameraInUrl`, `isPlaneInUrl`, `isDisplayInUrl`, all default on, read when a
write is scheduled and when it fires). The address bar is then always a link
to what the user is looking at.

| Term | The user's change that starts it | Followed after that |
|---|---|---|
| Camera `#c:` | camera-controls input that moved the camera, a ViewCube move (`Camera/liveCameraLink.js`) | every camera `update` |
| Cut planes `#cp:` | a plane's drag (`useClipperBinding`'s `onPlaneMoved`, #2612) | each drag; turning a plane on or off stays its own history step |
| Display `#d:` (incl. `grid=`, §6.3b) | a Display menu choice, a hide or unhide, isolation (`viewLink.js#noteUserDisplayChange`, from `ResidencyControl`, `ElementsControl`, `HideToggleButton`, the H / U / I keys) | every change of the override stack and of hide / isolate (`LiveDisplayLink.jsx`) |

Why it waits for the user: until then every change is the page's (the load's
framing, a link's own terms applied on load, the Display menu seeding itself
from `#d:`, an Assist or widget-API tool). Writing those would put terms into a
plain model link nobody set up, or strip a link's terms before they were
applied. It replaced two writers that didn't wait: the Display menu's own
`#d:` writes, and `VisibilityHashWriter`, which wrote hide / isolate from
model-ready, as history entries, regardless of the switch.

The Share dialog still writes every switched-on term when it opens, so the
link it shows is complete even for terms that never went live.

Three details of the display term (`LiveDisplayLink.jsx`), from the review
of #2177:

- **Nothing before `isModelReady`.** CadView raises it only after applying
  the link's hide / isolate terms. On a big model the user can change the
  display while the tree is still being walked, and a write then would
  describe an isolator with nothing hidden yet, dropping the link's terms on
  arrival. A change made in that window is written once the model is ready.
- **Live per model route, for the session** (`livePaths`). A re-init of the
  same model (a theme toggle builds a new viewer) keeps following, so
  CadView's re-init reapply finds the terms current.
- **A model swap cancels a pending write** rather than flushing it. By then
  the page's location is the next model's.

The Share dialog's Cut planes switch removes `#cp:` from the page's location
(`CutPlane/hashState.js#removePlanesFromHashState`), not react-router's
`useLocation()` object. History freezes that object outside production, and
it lags the page after in-place writes.

### 6.5 Reading it back — one apply step for a link, a load and a return

§6.4 is the writing half. This section is the reading half. It is a
standing design rule (owner, 2026-12-03), not a note on one PR. Every
way a model's view reaches the screen goes through **one** "apply link
terms + restore per-model UI state" step:

- a **cold link open**, in any tab, signed in or not, with or without a
  workspace;
- a **load** from the Open dialog, a drop, or the drawer;
- a **return** to a kept session under `?feature=workspace`: a resume, a
  rejoin of a load still running, or a cache-hit return from rest or
  dormancy (Track `open-t200`, #2315).

The step covers every per-model term: camera `#c:`, selection `#sel:`,
display and hide / isolate `#d:`, cut planes `#cp:`, search `?q=`, and any
term added later. A term that one path restores and another doesn't is a
bug in the step, not a missing patch on that path. This rule was set after
the 3b review (#2445) found cut planes and `?q=` restored on a load but not
on a resume. Each had been patched into the resume path one feature at a
time.

**Hard requirement, with named exceptions.** The paths may differ only in
their inputs:

1. **Precedence.** A term the link names wins. A kept session's state
   fills in terms the link doesn't name. The model's own defaults (the
   load's fit, the Display menu's seed) fill in the rest. A drawer click
   carries no hash, so a return through the drawer takes the kept state.
   An incoming link to a kept model takes the link's terms.
2. **Work already held.** A resume skips what it already has: the parse,
   the index, a fit whose range it kept. The kept camera carries its
   dolly range and clip planes as well as its pose (#2448). Otherwise
   it comes back against the last model's range.

Each exception is a parameter of the one step, with its reason in a comment
beside it, the way an IFC/STEP difference is data (CLAUDE.md). The step
itself has no workspace-only branch. Only its caller is workspace-only. That
is what lets a link opened by someone with no workspace land on exactly what
the sender saw (the workspace's link-recipient direction,
[`../reqs/workspace.md`](../reqs/workspace.md) §"Decisions so far", 2026-12-03). A seam test runs the same
terms through a load and a resume and compares the result. A term added to
the load then cannot silently miss a return.

**A Back or Forward within a model is the URL speaking too** (#2479). The
page applies the entry it lands on: `?q=` (CadView's `[searchParams]`
effect), then the element path or `#sel:` (its location effect). The
selection link's writer (`SelectionHashWriter.jsx`), on a location the page
reached by a history step (react-router's POP), writes `#sel:` only once
CadView has applied it to the selection (store `selectionLocation`, set by
the location effect and by `applyViewTerms`). Until then the store holds the
selection of the entry left. The app's own navigations (PUSH, REPLACE) come
from the selection funnel after it set the store, so there the writer keeps
`#sel:` in step at once, as before; waiting there let the location effect
read a multi-selection's old `#sel:` back over a new pick. A trailing `#`
left by removing the last hash term is dropped in place
(`utils/location.js#removeHashParams`), so that removal is one entry, not
two. Before this
rule, a Forward from a search to a clicked hit wrote the search's hits
into the hit's entry as `#sel:`, and the hits came back from it. So a
landing never rewrites the entry it reached and never adds one, and it
shows what a cold open of that URL shows.

**`#d:`'s model axes are a term of the step** (#2613). Colour, shading,
residency, while moving, volume and the grid are read by the step's display
term, `Residency/displayActions.js#applyDisplayTerms`, which `applyViewTerms`
calls before `#sel:` and the hide / isolate terms, a load's and a return's
alike. The link's axes are merged over the state's, so a kept model's other
axes stay (precedence, above). What the axes build in the scene (the
residency controller and its motion driver, the grid's lines) is the model
session's own upkeep, `session/display/modelDisplay.js`, derived from the
session's override stack whenever the session is on screen, so a load and a
return build it the same way. None of it needs a Display menu mounted: the
menu (`ResidencyControl.jsx`, in either shell) only renders and calls
`displayActions.js`.

Until #2613 this was the step's named exception: `ResidencyControl`'s
effect on the store's model read the axes and built the controller, driver
and grid, so a link's display needed the old shell's button, or the new
shell's always-mounted host, to be applied at all. It moved as one piece,
with this section and the seam test.

The step runs before it raises `isModelReady`, and the Share dialog waits
for that before it writes `#d:` from the stack (`ShareDialog.jsx`), so an
open dialog never strips a link's token before the step read it. The grid's
term flipped with its default in #2535 (`grid=1` written, no term is off).
`viewTermsSeam.test.js` holds that the step applies the display term and
that nothing else reads the model axes; `modelDisplay.test.js` runs
`grid=1`, `grid=0` and no term through a load and a real return, compares
the grid drawn, and holds that a return's link wins over the kept state and
a return with none keeps it.


## 7. Epic + stories

**Epic `view-140`: Scoped display controls + shareable display state.**
Sub-issues, all sharing the epic name per CLAUDE.md §"UI work" / conversational-cad
§7.1, each needing a `describeMobileAndDesktop` happy-path E2E before it closes.

| # | Story | Content | Depends on |
|---|---|---|---|
| S1 | Source-color preservation (in memory) | `instanceSourceColors` snapshot at assemble time; palette reversible on the live batched path. No UI. **Shipped.** The export/reader half of §1.2b (bake source, re-derive on read) is NOT in S1 — see §1.2's 2026-07-29 decision; it moves to S9. | — |
| S9 | Display controls on cache reload | Bake source colors into the GLB and light up color + residency on reload — via the `EXT_mesh_gpu_instancing` batched-native cache (§3b.v) so reload returns a `BatchedMesh` and S1/S2/S6 all apply unchanged, rather than a throwaway merged recolor backend. **Landed behind `glbBatched`, default-on since 2026-08-28 (§7.1 has the stored-format safety argument and its two consequences):** S9a writer (`glbBatchedExport` + `BLDRS_instance_tables`, own schema slot, derived as `` `${BLDRS_GLB_SCHEMA_VERSION}-batched` `` so an engine-coupled bump retires it too), S9b reader (`instancedGlbToBatchedModel` + the shared `decorateBatchMeshes` core, so cache-hit behavior IS cache-miss behavior), S9c round-trip tests. Risk checks: 1 (schema gate) + 4 (third-party appearance) pinned in `glbCompress.test.js` / `glbBatchedExport.test.js`; 2 (parity) + 3 (determinism) in `glbBatchedRoundTrip.test.js`, which runs writer → real GLTFLoader → hydrate in jest. The MISS→HIT **E2E now runs** (`src/loader/batchedGlbCache.spec.ts`, desktop + mobile) — `OPFS_IS_ENABLED` was flipped true in the playwright build (Share#1783), so the OPFS hop is under CI too. It asserts parity keyed by instance IDENTITY (occurrence path), not by `batchId`: the writer groups instances by (geometry × source color) and the reader re-adds them group by group, so a HIT's batchIds run in artifact-node order where a MISS's run in Conway's emission order. Same instances, same colors, different indices — batchId is not a cross-cache identity and nothing addresses one. *(→ `view-130`; it's the batched-GLB perf item.)* | S2, §3b.v |
| S2 | Color control | Display section in the eyeball popover: Auto (Share-assigned) / Source. Model scope. **Default-on** — makes existing behavior discoverable. | S1 |
| S3 | Display-override stack | `DisplaySlice` + `DisplayController` + specificity resolution; S2's toggle re-homed onto it. Behind `displayControls` (default-on since 2026-08-28, §7.1). | S2 |
| S4 | Shading control | Shaded / Wireframe / Shaded+edges. Whole-model material fast-path only. | S3 |
| S5 | Scoped application | Sub-tree / element / occurrence / mesh scopes; subset-overlay wireframe backend (§4); NavTree row affordance + selection-scoped menu. | S4 |
| S6 | Residency backends | Backend interface; scene-graph + merged backends; ungate the control for GLB/OBJ/etc; drag-vs-commit. *(→ `view-130`, not `view-140` — it's the perf control.)* | S3 |
| S7 | Permalink | `#d:` token, round-trip, size cap + degrade; absorbs #1250. **Landed model-scope first** (color + shading, then residency) ahead of S5 — model-scope axes can round-trip now, it's pure serialization (no scene-interaction risk), and it makes S1–S4 shareable. Residency joining the token is what forced its state out of `ResidencyControl`'s local `useState` and into the override stack (`{percent, metric}` on the `residency` axis), so the whole Display menu is now stack-backed; see `viewer/display/residencyMode.js` for why the stack — not the scene — is the authority on that one axis. The token grammar is forward-compatible: scoped terms (`e<id>=`/`o<key>=`/`m<idx>=`) widen the same `d:` token when S5 lands, no grammar change for what's written today. The hidden list (#1250) has since landed in it as `hide=`/`show=`/`iso=` (§6.3), with its size cap + degrade. | (model-scope) S4; (scoped) S5 |
| S8 | Docs | This doc's decisions folded back; roadmap rows; wiki Design:URLs `#d:` entry. | S7 |

Sequencing note: S1 → S2 is worth landing on its own before the rest. It closes
ask 1 (the one with a user-visible correctness smell) in two small PRs, and S1
is a prerequisite no matter which way the rest of the design goes.


### 7.1 Flag state (2026-08-28): both flags default-on

`displayControls` and `glbBatched` were flipped to `isActive: true` once S7
landed. Neither flag is deleted — S5's scoped controls land behind
`displayControls`, and `glbBatched` remains the artifact-layout switch.

**`displayControls`.** The Shading section is now offered to every user, and
— the reason the flip is part of S7 rather than a later tidy-up — a `#d:wire=1`
link now reproduces the sender's view for *any* recipient. While the flag
shipped dark, a shared wireframe view silently arrived shaded for anyone who
hadn't opted in, which defeats the point of serializing it. Covered in the
default configuration by `tests/e2e/shading.spec.ts` and
`displayPermalink.spec.ts` (both now navigate with no `?feature=` at all);
`ResidencyControl.test.jsx` keeps the gate itself pinned in both positions
with a mocked flag.

**`glbBatched`.** This one changes the stored artifact format for every user,
so the safety argument is worth stating explicitly rather than assuming:

- Batched artifacts live in their own schema slot
  (`glbCacheKey#BLDRS_GLB_BATCHED_SCHEMA_VERSION`, derived as
  `` `${BLDRS_GLB_SCHEMA_VERSION}-batched` ``), and the slot is part of the
  OPFS **filename**. The reader derives it in one place
  (`glbCompress#activeArtifactSpec`, from `Loader#tryLoadCachedGlb`); the
  writer (`glbExport`) instead keys on whether it actually produced batched
  tables. That asymmetry is deliberate and is the stronger guarantee — the
  written slot is a property of the bytes rather than of flag state, so
  batched bytes cannot land in a merged slot even if the flag changes
  between a load and the idle write that follows it. So a reader can only
  ever open an artifact written in its own layout — no direction can
  half-read the other's bytes.
- The batched version is **derived from** the merged one rather than being
  its own literal, so an engine-coupled schema bump retires both layouts.
  With `glb`, `demandGeometry` and `glbBatched` all default-on the batched
  slot is what substantially every user reads; an independent literal would
  let the documented bump ritual retire only the slot nobody reads. See the
  comment on the constant for the full argument.
- Reader-side hydration is additionally *content*-gated
  (`model.userData.bldrsInstanceTables`, `Loader.js`), so even a merged
  artifact reaching a flag-on reader would degrade to a normal merged hit
  rather than a wrong one.
- Consequence 1 — a **one-time** cache invalidation. Every existing merged
  artifact reads as miss, re-parses once, and rewrites batched. Same cost as
  any schema bump. The stranded merged artifacts are unreferenced but not
  deleted; OPFS has no GC pass yet.
- Consequence 2 — an **asymmetry worth knowing**. When the batched writer
  declines (shear in an instance matrix, interleaved/missing attributes, or a
  load that never produced a `BatchedMesh`), the merged fallback artifact
  lands in the *merged* slot, which a flag-on reader never looks in. That
  model then re-parses on every load: uncached, never miscached. Narrow, and
  a perf regression only — `glbExport` logs the fallback so it's diagnosable
  rather than silent. Deliberately NOT mitigated by having the reader also
  probe the merged slot: that would make a stale merged artifact permanently
  preferred over the batched rewrite it should be getting.

**The flip needed an off-switch, and finding that out was the useful part.**
`?feature=` can only turn flags *on*, so once `glbBatched` defaults on there is
no way to reach the merged layout at runtime — no A/B, no production kill
switch, and (the way it surfaced) no way for a test to exercise the merged
cache-hit reader that is still the fallback for any model the batched writer
declines. `Containers/sceneHighlightPermalink.spec.ts`'s cache-hit leg failed
on the flip for exactly that reason: it asserts per-*triangle* `BLDRS_face_ids`
maps aligned with `geometry.index` (the #1639 invariant), a structure the
batched artifact doesn't have — so the assertion was reading 0 meshes, not a
broken cache. Fix, following the `disableStreamOpen` precedent: a
`disableGlbBatched` off-flag, honored at the single `isGlbBatchedActive` seam
both the reader and the writer go through. That spec's merged leg now carries
it, and a sibling test asserts the same permalink selection + highlight on the
default batched layout (which passes: one `BatchedMesh`, one highlighted
instance).

Risk-check coverage at flip time — automated: 1 (schema gate,
`glbCompress.test.js` + the E2E's MISS→HIT), 2 (round-trip parity) and 3
(re-derive determinism), both in `glbBatchedRoundTrip.test.js` (jest, in-memory)
and `batchedGlbCache.spec.ts` (real OPFS, desktop + mobile). Check 4
(third-party appearance) is automated only writer-side —
`glbBatchedExport.test.js` pins the linearized materials; how the artifact
actually *looks* opened in a generic glTF viewer remains a manual check.


## 8. Test plan

Following the residency-slider precedent (`src/tests/e2e/residencySlider.spec.ts`),
the E2E assertions read **scene state, not DOM state** — a control that lights
up but doesn't change pixels is the failure mode that matters here.

- Unit: palette reversibility (source → auto → source is identity, exactly);
  override-stack specificity resolution; token round-trip (parse ∘ serialize =
  identity) including the cap-and-degrade path.
- E2E per story, desktop + mobile: color toggle changes `instanceColors`;
  wireframe sets `material.wireframe` (model scope) / produces an overlay with
  the shaded instances evicted (sub-model scope); residency control *appears*
  on a GLB and an OBJ and actually reduces visible units; a permalink with a
  `#d:` token reproduces the scene state cold.
- Regression: with the flag off the bottom bar is unchanged (screenshot
  invariant, matching the `workspace` flag precedent). Moot for the shipped
  app since the 2026-08-28 flip (§7.1) — `?feature=` can only turn flags on —
  and pinned instead as a jsdom gate test in `ResidencyControl.test.jsx`.


## 9. Open questions

1. **GLB artifact color** (§1.2). Exporting source colors instead of the
   palette makes Share's cached GLB grey in third-party viewers. Correct, but
   confirm it's wanted before S1 implements it.
2. **Epic placement.** `view-140` assumed. The alternative is growing
   `view-200` (visibility → appearance), which has the merit that #1250 is
   already there.
3. **One token or two** (§6.3). Assumed one.
4. **Auto-color default when scoped.** Whole-model palette assignment with
   scope-as-filter (recommended) vs per-scope recompute (§3).
5. **Does residency belong in the same menu?** Screen 4 puts the slider under
   the eyeball. Adding color + shading there makes one popover with three
   sections. Plausible alternative: eyeball = "how much do I see", a new
   swatch/appearance button = "how does it look". Recommend one popover with
   sections until it's crowded — the mobile screenshot suggests it's already
   close to the limit.
