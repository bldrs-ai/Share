# Model edit — the create-300 substrate (Track `create-t300`)

**Status:** L0 landed (#1915). L1 landed (#1916). GlobalId in the cached
tree landed (#2347). L2 in flight (#1917): the batched apply backend, §6c,
the edit menu and keys behind `?feature=edit`, §6d, and the tree and
Properties following the log, §6e; STEP models are edited by occurrence
(§6c, "STEP: an element is an occurrence"). L3 in flight (#1918): the log
saved on the device and replayed on load, §6f, bound to the source's bytes
when it names STEP occurrences (§5.2).
**Epics:** `create-300` (#1914), `create-310` (#1919), `create-320` (#1920).
**Related:** #1913 (evict + rematerialize; the memory half builds on L0), #1710
(S5 scoped application: the selection→ref wiring is shared),
[model-display-controls.md](model-display-controls.md) §2 and §6.3,
[create-engine.md](create-engine.md) (create-320 research, #1921).

This doc covers how Share edits a loaded model: delete, transform, duplicate,
create. It records the source-of-truth decision, the four layers that implement
it, and the rules every layer follows. The AI-facing write tools (`create-310`)
and generative creation (`create-320`) sit on top of it and get their own
sections below.


## 1. Decision: immutable source + an op log replayed on load

**An edited model is its immutable source file plus a serialized log of edit
ops, replayed on load.** The log is the document; the scene is derived from it.

This is the choice the display controls already made
([model-display-controls.md](model-display-controls.md) §2): *serialize a
decision, not a scene diff.* "Delete element e1234" is a few bytes and survives
a reload, a cache rebuild and a loader change. The resulting per-instance
scene state is neither small nor stable.

It also means Share's edit substrate does not wait for an engine write path.
Roadmap §7.2/§10 gated the AI editing loop (§7.4 AI.5) on Conway being able to
mutate and re-emit IFC/STEP, which it cannot do today
([create-engine.md](create-engine.md) §B1). With the op log, edits work now and
persist now. **IFC/STEP export of an edited model** is the one thing that still
waits for a Conway writer. Conway's own editing design already has the same
shape: an overlay of tombstones and appended records over immutable source bytes
(conway `design/new/streaming-federated-loader.md` §"Toward editing",
lines 1346-1382 @ `e1d1fbe`). When that writer exists, exporting is replaying
the log into it.


## 2. Naming: the Create verb group

A new verb group, **Create**, in the roadmap's 300 (Pro) band:

| Epic | Issue | Scope |
|---|---|---|
| `create-300` | #1914 | Model edit substrate: L0–L3 below. |
| `create-310` | #1919 | Agent write tools. Edit ops on the `apps-t300` tool surface; the agent writes ops, never scene code. |
| `create-320` | #1920 | Generative model creation: engine selection. Research story #1921, summarised in §8. |

All three belong to Track **`create-t300` (Model edit substrate)** in roadmap §3.2.


## 3. Layers

Each layer is one story of #1914, in dependency order.

| Layer | Story | What it adds |
|---|---|---|
| **L0** | #1915 | Mutation-safe batches. Consumers tolerate deleted and reused instance ids; side tables can grow; `addGeometry` works after load. No UI. §6. |
| **L1** | #1916 | The op log and undo/redo. Pure data, `{id, kind, targets, payload, layer}`, kinds `create` / `delete` / `transform` / `duplicate` / `setProperty` / `setGeometry`. Invertible ops; undo is a cursor over the log. The applier and resolver are pure, modelled on `src/viewer/display/overrideStack.js`. An `EditSlice` holds the log, cursor and `dirty`. §6b. |
| **L2** | #1917 | Apply backends (§6c). Delete → `deleteInstance`, transform → `setMatrixAt` (plus BVH and bounds refit), duplicate → `addInstance`, create primitive → `addGeometry` + `addInstance`, swap shape → `setGeometryIdAt`. Batched first, then the scene graph. Minimal UI behind the flag. |
| **L3** | #1918 | Persistence (§6f). The `document`-layer ops as a JSONL sidecar, replayed over the source on both cache-miss and cache-hit loads. The edited-model cache-key rule (§7). |


## 4. Two op layers: view and document

#1913 §"Keep two layers distinct" is a hard rule from L1 onward. Every op
carries a required `layer`:

- **`view`**: non-semantic. Eviction, residency, hide/isolate-style state. The
  document is unchanged. A view op never enters undo history and never sets
  `dirty`.
- **`document`**: semantic. Delete, paste, create, transform, property and
  geometry edits. The document changed, so the op is undoable and persisted.

Both layers drive the same primitives (`deleteInstance` is both "evict" and
"delete"), so the tag cannot be inferred from the mechanism. Conflating them
fails late and badly: an eviction shows up in undo history or dirties the
document, or a pasted part gets silently evicted and looks like data loss.


## 5. Stable refs

An op names its targets with refs that survive a reload and, where the format
allows it, a re-export of the source. The vocabulary is the one the
hide/isolate permalink uses (`src/model/visibilityRefs.js`,
[model-display-controls.md](model-display-controls.md) §6.3), narrowed for a
log that is persisted. `src/session/edit/editRefs.js` parses, formats and
validates it.

| Ref | Names | In an op? | Stable because |
|---|---|---|---|
| `g<GlobalId>` | an IFC element, **from the source or created by the log** | yes; the only IFC ref. Canonical form only: 22 characters, the first `0`–`3` | `IfcRoot.GlobalId` is what the file carries, and authoring tools keep it across re-exports. A created element's is minted when the op is created. |
| `o<id>.<id>…` | a STEP occurrence: NAUO path, plus the solid when a named body is meant | yes, **source-pinned** (§5.2) | only over the exact source bytes it was recorded against |
| `n<seg>/<seg>…` | a scene-graph node (ADF, OBJ, GLB, …) by NavTree names | yes | names are what the file carries |
| `e<expressID>` | an IFC element, or a STEP product row | **no**: permalinks and per-load resolution only | it is not: see below |

**`e<expressID>` is refused in an op** (#1916 thread). An expressID is a STEP
line number: local to one file, and reassigned by any re-export of the base
model. A log keyed on it silently re-targets the wrong elements the first time
the base is re-authored and re-uploaded. It stays correct in a permalink, which
names one file, and as a **per-load resolution cache**: a source `g` ref
resolves GlobalId → expressID → instances on each load, and only the GlobalId
is stored.

**A `g` ref must be a canonical compressed GlobalId.** Its first character
carries the GUID's top 2 bits, so it is `0`–`3`; anything past `3` encodes more
than 128 bits and is not a GlobalId (review of #2346). Some exporters write
such ids anyway. That element cannot be named by a `g` ref: the ref is
reported invalid rather than resolved. Assist's `tools/refs.js` keeps
its own looser grammar for reads.

Created elements get a **22-character IFC GlobalId** minted when the `create`
op is created (128 random bits, compressed to the IFC base64 alphabet;
[create-engine.md](create-engine.md) §B3; `src/session/edit/globalId.js`). A
`duplicate` mints one per copy the same way. The GlobalId is stored in the op,
so replay is deterministic and a later op can refer to an element an earlier op
created. It is also what an eventual IFC export writes as the element's
`GlobalId`. **Express ids are never stored in the log.** They are a
serialization detail, allocated at export from the model's highest express id.

**Never a `batchId` or any other per-load instance id.** Neither survives a
reload:

- Hydration reassigns batch ids. A cache-hit model's instances are added in
  artifact table-node order, which groups by (geometry × colour)
  (`glbBatchedExport.js#collectInstanceGroups`,
  `instancedGlbToBatchedModel.js#buildPartition`). That is a different order
  from the live parse's emission order.
- three reuses freed ids. `addInstance` takes the lowest freed id before
  appending (`node_modules/three/src/objects/BatchedMesh.js:580-591`, three
  r0.184), so after one delete and one paste, the same `batchId` names a
  different element.

The same holds for L0's minted occurrence and geometry ids (§6.2): they are
per-load, and the op log never sees them.

**Targets are a list.** An op carries `targets: [ref, …]` even for one
element. A scope is a set of node paths (#1710's scope algebra;
[scope-model.md](scope-model.md), **pending**, being drafted alongside #1704),
and a list lets an op carry that set later without a schema change. L1 gives
the list no meaning beyond "apply to each, or refuse them all if one does
not resolve" (§6b).

### 5.1 GlobalId on a cache-hit load: carried since schema 0.27.0 (#2347)

A cache-hit load reads its spatial tree from `BLDRS_spatial_tree`, not from
Conway. Until artifact schema 0.27.0 that tree dropped `GlobalId`, so on a
cache hit, which is the default reload path, every source `g` ref was
unresolved. Measured then against `public/index.ifc` (Conway parse in Jest,
then the GLB writer's own capture,
`engine/glbEngineCapture.js#captureEngineExtensions`): 11 of 11 nodes carried
a GlobalId on a fresh parse and 0 of 11 on a cache hit.

- **The fix (owner's decision, 2026-11-24).**
  `engine/bldrsSpatialTree.js#serializeNode` keeps each node's GlobalId as
  `{value}`, and `BLDRS_GLB_SCHEMA_VERSION` went to 0.27.0
  (`loader/glbCacheKey.js`), so an artifact without the field is no longer a
  hit. The alternative, a reverse map inflated from every
  `BLDRS_element_properties` block on the first edit, was turned down: that
  payload is keyed by expressID and inflated lazily one block at a time, and
  the map would undo that.
- **Why a bump for an additive field.** `ifcGlobalIdIndex` proves a miss
  absent only when every node of the tree carries a GlobalId (§6b). With the
  bump, that holds for every cached artifact, so a `create` under a fresh
  ref is allowed on a cache hit as on a fresh parse. Without it, an old
  artifact would answer unknown for as long as it lived. It is recorded as
  an exception to reading old artifacts in place in
  [glb-export-premium.md](glb-export-premium.md) §1.1a.
- **Cost.** Every cached artifact misses once and re-parses. In the
  artifact, the field measured 21.1 bytes per node gzipped on
  `public/index.ifc` (11 nodes) and 19.5 on `Momentum.ifc` (69 nodes): a
  GlobalId is 128 random bits and doesn't compress. That is about 20 KB per
  1,000 tree nodes.
- **What still answers unknown.** A tree in which some node lacks a valid
  GlobalId: a GLB an older build wrote and that is opened as a file (no
  cache key, so no schema check), or a source whose exporter wrote a
  malformed id. The index cannot see every source element there, so a miss
  proves nothing, and a `create` under a source element's GlobalId is
  refused rather than allowed to overwrite it.
- **STEP.** STEP has no GUID and its tree gains nothing. A STEP edit ref is
  the occurrence path the tree already carries (§5.2).
- **Assist.** `SearchIndex` is built from the same tree, so the assistant's
  `g` refs (`tools/refs.js`) resolve on a cache hit too.

Two more things about `SearchIndex` as a resolver:

- **It is not exact.** `indexElementByString` also files every key
  lower-cased, so a lower-cased GlobalId resolves to the element, and IFC's
  alphabet is case-sensitive. `indexElement` also puts description tokens
  into `eltsByGlobalId`. And `getExpressIdByGlobalId` answers with the
  first element of a set without saying that there were others.
- **What L1 uses instead.** Edit refs resolve through
  `editApply.js#ifcGlobalIdIndex`. It is exact and case-sensitive, and it
  reports a GlobalId that two elements share (a real exporter defect) rather
  than picking one.

Neither path indexes an IfcRoot that is not in the spatial tree, such as an
opening. L1 does not change that.

### 5.2 STEP: occurrence refs are source-pinned

A STEP occurrence path is NAUO express ids. A re-export renumbers them just as
it renumbers IFC express ids, and STEP has no GUID to fall back on. **No
portable STEP identity is safe yet, so none is adopted.** The rule instead:

- An `o` ref is accepted in an op, and `editRefs.js#isPortableEditRef` answers
  false for it.
- It is correct over the exact source bytes it was recorded against. A
  re-parse of the same bytes yields the same ids (engine-worker.md §5.5).
- **L3 (#1918) must bind a log holding a non-portable ref to the source's
  content key** (`src/loader/sourceCacheKey.js`). It must also refuse to
  replay such ops over any other source, and report each one as unresolved
  because the source changed. A re-authored STEP base then drops its `o` ops
  loudly, rather than re-targeting them silently.

**As built (2026-12).** The loader stamps the hash the GLB cache keys the
source by on the model root (`model/sourceHash.js`, `userData.bldrsSourceHash`):
the SHA the GitHub API gives for a GitHub model, a SHA-1 of the bytes for
any other, and the same value on a cache hit as on the parse it came from.
A saved log's header records it as `source`; a replay over other bytes, or
over a model whose bytes are unknown, skips every op that names an `o` ref
with `SOURCE_CHANGED_REASON` and tells the user how many were left out.
`g` and `n` ops replay as before. A log with an `o` op is not saved at all
when the model's bytes are unknown (no OPFS, a download unwrapped from an
archive, a failed cache lookup): it could never be replayed, and the user
is told the edits will not be kept (§6f). A GitHub model's hash follows its
commit, so a commit that does not touch the file can still leave its `o`
ops unapplied. That errs toward not re-targeting, as the GLB cache does.

The candidates considered, and why each is unsafe:

| Candidate | Fails when |
|---|---|
| Product-name path, like `n` | Names repeat: every instance of "Bolt M6" has the same one. Telling siblings apart needs ordinals, and those follow the file's NAUO order, so a re-export that reorders an assembly re-targets silently. It is the expressID failure, rarer but still silent. |
| The NAUO's own `id` string (`'NAUO12'`) | Exporters regenerate it. |
| A geometry content hash | It names the part, not the occurrence: every placement of a shared part collides. Any tessellation change also breaks it. |

This interacts with the shared-part question in §9 (edit one occurrence or the
part definition). Revisit both together.


## 6. L0: mutation-safe batches (#1915)

### 6.1 What three r0.184 does and doesn't promise

Verified against `node_modules/three/src/objects/BatchedMesh.js` (three
0.184.0):

1. **A deleted id throws.** `deleteInstance` only flips `active` and queues the
   id for reuse (:860-869). It frees no memory. Every per-instance accessor
   calls `validateInstanceId` first (:452-462), which throws on an inactive id:
   `setMatrixAt`/`getMatrixAt` (:1074, :1094), `setColorAt` (:1108),
   `setVisibleAt`/`getVisibleAt` (:1162, :1185), `getGeometryIdAt` (:1217).
2. **A freed id is reused.** `addInstance` takes the lowest freed id
   (:580-591), so a paste lands on the deleted instance's row of every
   Share side table, or one past their end.
3. **Growing the geometry buffers can hit the engine's spread limit.**
   `setGeometrySize` spreads one argument per active geometry into `Math.max`
   (:1328-1339). Past the engine's argument limit (about 125k on V8, 65k on
   JavaScriptCore; `incrementalBatchedBuilder.js#probeSpreadLimit`), it throws
   before resizing anything.

### 6.2 What landed

L0 went through four review rounds that each found one more cache keyed by
batch id that an edit left stale: residency's records, then the highlight
layers, then the same layers again when a paste kept its membership. Each
round fixed one consumer with its own lazy check. The fifth version replaces
those per-consumer checks with one mechanism, described here.

#### One mutation API: `src/model/batchedEdit.js`

Nothing in src changes what a loaded batch holds except through it:

| Op | three call | Event |
|---|---|---|
| `addBatchedInstance(mesh, geometryId, row, matrix)` | `addInstance` (+ `setInstanceCount` when full) | `addInstance` |
| `deleteBatchedInstance(mesh, batchId)` | `deleteInstance` | `deleteInstance`, with the retired row's `parent` / `occurrenceId` / `geometryId` |
| `setBatchedInstanceMatrix(mesh, batchId, matrix)` | `setMatrixAt` | `setMatrix` |
| `setBatchedInstanceGeometry(mesh, batchId, geometryId, sourceGeometryId)` | `setGeometryIdAt` | `setGeometry` |
| `addBatchedGeometry(mesh, geometry)` | `addGeometry` (after `batchedGeometryCapacity` growth) | `addGeometry` |

Every op bumps the batch's **one** revision (`batchEditRevision`) and then,
before it returns, calls every listener registered with
`onBatchEdit(mesh, listener)` with `{mesh, revision, events}`. `events` is an
ordered array, so a future bulk op can deliver one notification without
changing the contract. Instance ops also null three's whole-batch `boundingBox` /
`boundingSphere`, which three recomputes the next time it culls, sorts or
measures the batch. Keeping the load-time sphere would cull a paste placed
outside it.

Two rules govern the listeners:

- **A listener that throws is reported, not rethrown.** Every listener runs.
  Each error goes to `console.error` (`[batchedEdit] an edit listener failed;
  the edit stands`) and to Sentry, and the op returns normally. By then the
  edit has happened. Throwing would leave the editor without the batch id of
  an instance the batch already holds. For L1 it would also leave the op log
  and the batch disagreeing, since the log appends an op when the edit call
  returns.
- **A listener may not edit.** An op started while listeners are being
  notified throws `BatchEditReentryError` before it changes anything. A
  nested edit would hand the later listeners a change record that no longer
  matches the batch. In review, a listener that deleted each add left the
  highlight indexing a deleted id, and the next selection threw.

`batchedEditGuard.test.js` strips comments from every non-test file in src.
It then fails on two things outside an allowlist:

- **Any mention of a mutator's name.** That covers three's batch mutators
  (`addInstance`, `deleteInstance`, `setMatrixAt`, `setGeometryIdAt`,
  `addGeometry`, `setGeometryAt`, `deleteGeometry`, `optimize`,
  `setInstanceCount`, `setGeometrySize`) and the side tables' writers. It
  matches the name rather than a call shape, so destructuring, bracket
  access, aliases, optional calls and calls split over lines are all caught.
- **Any write to a side table.** That is an element store, a mutating
  Map/array method, or replacing the table.

The allowlist holds `batchedEdit.js`, the table owner, the load-time builders,
decoration, and the two display-colour writers (colour is display state, not
identity). Each entry is checked for still being used.

The per-geometry BVHs are the one thing built into a loaded batch afterwards:
`decorateBatchMeshes` hands them to `deferredBatchedBvh.js`, which builds them
in idle time once the model is on screen (Share#2101). It builds them
INDIRECT, keeping each tree's triangle order in a buffer of its own, so the
build never changes what the batch holds. A direct build sorts the index in
place, and done between the slices of a sliced reader (the GLB writer's
`snapshotBatchedModel`) that would be a change no revision announces.
`addBatchedGeometry` still builds its new id's tree directly, inside the op
and its revision bump.

`batchedInstanceTables.js` keeps the side tables: `isActive`,
`forEachActiveInstance`, `ensureInstanceCapacity`, and the row writers.

- All three builders write rows through `writeRow` / `clearRow`: one-shot,
  streaming and cache-hit hydration. `writeRow` writes every column, so a
  recycled id never inherits a stale row, and keeps
  `occurrencePathToBatchIds` in step.
- **Those two refuse a loaded `BatchedMesh` at run time**, so no code path
  can change a loaded row without the notification. `batchedEdit.js` uses
  their `editWriteRow` / `editClearRow` twins, which the guard confines to it.
- The module no longer has a revision of its own; the edit revision replaces
  it.

#### Consumers subscribe; state is right when the edit returns

| Consumer | Subscribes | On an edit |
|---|---|---|
| Highlight (`batchedHighlight.js`) | when its state is created; the subscription has the mesh's lifetime | A delete drops the id from both layers and both indices. An add joins the indices, and joins a layer if its product (or, for an occurrence layer, its occurrence) is one the layer was set with; if it does, it is painted at once. O(1) per event. |
| Residency (`ResidencyController`) | in the constructor; `dispose()` unsubscribes | Marks the batch's records stale. If the target is below 1 it re-applies now (one slider tick), so a paste made at target 0 is hidden before the edit returns. At target 1 nothing a record holds changes what is drawn, so the O(batch) remeasure waits for the next read. |
| Isolation mask (`IfcIsolator`) | when the mask is installed; release unsubscribes | A delete resets the id's `base`/`allow`, so a paste into it does not inherit the deleted instance's eviction. An add is ruled on by `mask.verdict`, the filter the last isolation pass applied, so a paste made while isolating shows or hides with its siblings. |
| Framing bounds (`robustBounds.js`) | does not subscribe | Its cache key includes the sum of the batches' edit revisions. Bounds are computed on demand anyway, so a key that moves with every edit is exact, and there is no listener to release per cached object. |

Residency and the mask both write an added instance's bit. Residency's write
goes through the mask's `setVisibleAt` wrapper into `base`; the isolator's goes
into `allow`. The result is `base AND allow` whichever listener runs first, and
a test covers both orders.

Removed: the per-consumer revision compares in highlight
(`reresolveLayers`) and residency (`sync_`), `repaintBatchedColors`'
catch-up step, the isolator's `addInstance` wrapper, and the highlight's
"skip a deleted id" guard in `paint` (a deleted id can no longer be in a
layer).

#### Ids for added instances

- `addBatchedInstance` requires `parent`, `occurrenceId` and the source
  `geometryId`, and throws `BatchEditIdError` if one is missing. The row
  writer used to default them to 0. Occurrence 0 is a real occurrence, so a
  paste without one erased its path from the cache-hit occurrence tables.
  Source geometry id 0 is a real dedup key, so two created shapes without
  one were read back as the same shape.
- **Minting rule.** Created content takes its ids from
  `mintOccurrenceId` and `mintGeometryId`.
  - **One mint per model.** It accepts the model root or any of its batches;
    all resolve to the same mint. `decorateBatchMeshes` links a model's
    batches (`batchedModel#linkBatchedModel` / `modelBatchesOf`), and the
    floor is taken over all of them. Occurrence and source-geometry ids are
    model-global, and a mint keyed by the batch it was called with handed the
    opaque batch an id the glass batch held.
  - **The floor is taken at the model's first edit of any kind,** before that
    edit changes a row, or at the first mint if that comes earlier. The floor
    is one past the largest id in any row. At that point the rows are what
    the load wrote, so a later delete cannot lower it. A floor taken over
    live rows after a delete re-minted the deleted maximum, and the paste
    carrying it inherited any selection that still named it. The floor is not
    taken at load, so an unedited model pays nothing.
  - **The counters only rise:** by minting, and by any explicit id an edit
    writes, so a caller-chosen id is never minted again either.
  - Ids are sequential, not a high fixed base, because STEP occurrence ids
    index dense arrays.
  - A paste of an existing shape keeps that shape's source geometry id and
    mints only an occurrence id.
  - These are per-load ids, like `batchId`. The op log never stores them
    (§5); a created element's stable ref is its `g<GlobalId>`.
- **Post-load geometry never dedupes as source geometry.**
  `batchedInstanceGeometry#sourceKey` keys a geometry that
  `addBatchedGeometry` added per mesh, as it already did for collapsed range
  ids. This holds even if a caller reuses a source id on the row.
- `setBatchedInstanceGeometry` requires the new source id and moves the row's
  `instanceGeometryIds` entry with it.

#### Other L0 changes

- **Every per-instance loop skips inactive ids:** highlight, colour mode and
  the palette, the isolator (`visualElementsIds`, the mask build, apply and
  release), residency (both precompute walks), the isolation subset, the
  merged conversion, and the occurrence tables. In the occurrence tables a
  cleared row read as occurrence 0 and overwrote that occurrence's path.
- **The batched export writes only live instances.** Before L0, one deleted id
  failed the whole batched export over to the merged slot.
- **An edited model is never cached.** That merged fallback was also the only
  thing keeping an edited model out of the source's OPFS slot. The writer
  (`glbExport.js#exportAndCacheGlb`) now skips any batched model with
  `modelHasPostLoadEdits`: a nonzero edit revision or an inactive instance.
  The writer runs at idle, after the model is on screen, so an edit can land
  before it does (§7).
- **Raycast** (not in #1915's list). three-mesh-bvh 0.9.10's batched raycast
  walks every issued id and calls `getVisibleAt(i)`
  (`node_modules/three-mesh-bvh/src/utils/ExtensionUtilities.js:110-116`), so
  after one delete every pick and hover on that batch threw.
  `batchedRaycast.js#raycastActiveInstances`, installed by `ShareIfc.js`,
  answers "not visible" for inactive ids for the duration of the call.
  The instance tree that picks now go through once it is built
  (`batchedInstanceBvh.js`, built after load by `deferredBatchedBvh.js`) runs
  the same per-instance raycast over just the ids a ray's box test names, and
  asks `isActive` before `getVisibleAt`, so a deleted id is skipped there too.
  It is an `onBatchEdit` listener: an id an edit adds, moves or reshapes is
  walked on every ray besides the tree's own candidates, and a revision the
  listener has not seen turns the tree off. `batchedInstanceBvh.test.js`
  compares its hits with the full walk's after each kind of edit.
- **The isolation mask grows.** IfcIsolator's `base`/`allow` masks are indexed
  by batch id and were sized once, so a paste past their end read as hidden.
  They now extend to the batch's id span.
- **`addGeometry` after load:** `src/model/batchedGeometryCapacity.js`.
  - No headroom is reserved at load. An unedited model keeps its exact-size
    buffers and its memory, and every byte of its output is unchanged.
  - The first edit that adds geometry grows the buffers by ×1.25, with a
    minimum step.
  - Growth calls three's own `setGeometrySize` with `_geometryInfo` swapped
    for an empty list, which makes the shrink check's spread zero arguments on
    every engine. For a grow that check is vacuous anyway, and three still
    does the reallocation and copy.
  - **Growth is all or nothing.** three disposes the old geometry and advances
    the max counts before it allocates the new arrays, and that allocation is
    what fails on a large model. On a throw, the geometry, both max counts,
    `_geometryInitialized` and every bounds tree's binding are restored, and
    the error is rethrown.
  - Bounds trees are rebound to the new buffer, and a new geometry id gets its
    own tree.

### 6.3 Collapsed cache-hit batches: supported, not refused

`batchedGeometryRanges.js` registers many geometry ids over one shared reserved
block. **Add and delete are supported on these batches.** The only operation
that breaks shared ranges is one that *moves* a block, which is `optimize()`
(BatchedMesh.js:878-970). Growing does not move anything:

- `setGeometrySize` reallocates and copies the old contents at the same offsets
  (:1346-1378), so every range still addresses its own triangles.
- `addGeometry` appends after the shared block.
- `deleteInstance` only flips a flag.

The earlier module note that also called `setGeometrySize` unsafe was
corrected: shrinking below the block's end still throws, as it should. The
collapsed-batch test grows a range batch, adds a shape, and checks that every
range is unchanged and every element still picks through the BVH.

Repacking a range batch (`optimize()`) stays unsupported. Nothing calls it
today. It belongs to #1913's memory half, which has to compact anyway and can
refuse or rebuild a batch flagged `bldrsHasGeometryRanges`.

### 6.4 Not in L0

Left to L2:

- **Re-issuing selection after a delete.** This is the selection *store*,
  e.g. a Properties panel still showing the deleted element. The batch's
  highlight layers already follow the edit (§6.2).
- **Product-level lists.** IfcIsolator's `visualElementsIds` is the product
  list hide-all and isolate work from. It is built at load, so a created
  *product* (not a paste of an existing one) has to be added to it by the
  `create` op.
- **Colour mode for an added instance.** The caller passes the instance's
  live and source colours. Under the auto palette, a create op has to pass
  the palette colour as the live one.
- **Bulk ops.** Each op notifies once. While residency's target is below 1,
  each notification costs one slider tick. A bulk paste should deliver one
  notification with many events; the listener contract already takes an
  event array, so that is an addition to `batchedEdit.js`, not a change for
  the consumers.
- **Moving an instance between the opaque and transparent batches** when an
  op crosses alpha 1.
- **The reveal-hidden ghost overlay.** IfcIsolator's `revealedElementsSubset`
  is baked from the batch when hidden elements are revealed, and it does not
  follow edits. It needs an edit listener, or a rebuild after the op, once an
  op can touch a hidden element.


## 6b. L1: the op log (#1916)

Numbered 6b so §7–§9, which other docs cite, keep their numbers. All of it is
pure data and pure functions, with no THREE and no model. It ships
unconditionally and nothing calls it until L2's UI. Tests run against the fake
backend in `editBackend.fixture.js`.

| File | Holds |
|---|---|
| `src/session/edit/globalId.js` | The IFC compressed-GUID codec and `mintGlobalId` (128 random bits; an injectable byte source for tests) |
| `src/session/edit/editRefs.js` | `g` / `o` / `n` parse, format, validate; `e` refused; `isPortableEditRef` (§5, §5.2) |
| `src/session/edit/editOps.js` | The op shape, `validateEditOp`, `makeEditOp` (mints) |
| `src/session/edit/editLog.js` | The log and its cursor: record, undo/redo steps, dirty, `appliedOps` |
| `src/session/edit/editApply.js` | `applyEditOp` / `revertEditOp`, the `EditBackend` and resolver contracts, `EditInconsistentError` (fail-stop), `ifcGlobalIdIndex` |
| `src/store/EditSlice.js` | The store's log, cursor, `isEditDirty`, `canUndoEdit` / `canRedoEdit`, `applyEdit` / `undoEdit` / `redoEdit` |

### The op

`{id, kind, targets, payload, layer}`, plain JSON. `validateEditOp` checks the
same rules whether an op was just made or came out of someone else's link
(L3's untrusted-log check, §7, starts from it). **Every schema is exact**: an
envelope or payload key it does not list is refused, so no per-load id
(§5) can ride an op into the persisted log.

- **`targets`** is a non-empty list of distinct edit refs (§5).
- **`layer`** is required, either `'view'` or `'document'`, and never
  defaulted (§4).
- **`id`** is 128 random bits in the same 22-character encoding as a
  GlobalId. It is not a ref.

The payload by kind:

| Kind | Targets | Payload |
|---|---|---|
| `create` | one `g` ref, minted by `makeEditOp` | what to build: **opaque** to L1 (L2; create-320's generators, §8), scanned for per-load keys |
| `delete` | the elements | `{}` |
| `transform` | the elements | `{matrix}`: 16 finite numbers, column-major, a delta pre-multiplied onto each target's placement |
| `duplicate` | the sources | `{copies, matrix?}`: one minted `g` ref per target, in order, disjoint from the targets; `matrix` places each copy, as a transform would |
| `setProperty` | the elements | `{key, value}`: `value` a string, finite number, boolean, or `null` to remove. `undefined` and `NaN` are refused because JSON drops or nulls them, and a persisted op would come back different. |
| `setGeometry` | the elements | `{geometry}`, an object: **opaque** to L1, scanned for per-load keys |

The two opaque values are what a generator builds from (an extrusion's
profile and psets, OpenSCAD's code and params; §8), and L1 cannot enumerate
them before L2 and create-320 fix their shapes. Until each gets an exact
schema, `editOps.js#PER_LOAD_KEYS` is refused at any depth inside them:
`batchId`, `instanceId`, `expressId`, `modelId`, `occurrenceId`,
`occurrencePath`, `geometryId`, `sourceGeometryId`. The match ignores case and
a plural `s`. `parent` is left out: it is the L0 row's expressID column, but
also an ordinary word a payload may use for a ref.

**An op is plain JSON, checked on its canonical copy.**
`editOps.js#canonicalEditOp` is the one gate between an op from anywhere
(`makeEditOp`, an op literal, a persisted log) and the backend or the log.

- **It first builds a deep-frozen copy by walking the op.** The walk refuses:
  - a prototype other than Object's or Array's: Map, Set, Date, typed arrays
    and class instances;
  - BigInt, functions and symbols;
  - non-finite numbers;
  - array holes and `undefined` elements;
  - any own `toJSON`;
  - cycles;
  - nesting past 100 levels.
- **It normalizes two things the way JSON does.** An `undefined` property is
  dropped, and `-0` becomes `0`. THREE produces `-0` in ordinary matrices.
- **Only then do the schema and the per-load scan run, on that copy.**
  `applyEditOp` applies the copy and returns it, and `recordApplied` records
  it. So what was checked, applied and persisted is one object.
- **What this closes (review of #2346, round 2):**
  - A `toJSON` could emit `{batchId: 7}` after the scan.
  - A `BigInt` used to fail only in the record step, after the backend had
    already changed.
  - A `Map` would have replayed as `{}`.

`recordApplied` runs the gate again. For an op it already made, that is a
lookup. Either way, an op literal that skipped `makeEditOp`, or an op mutated
after it was applied, cannot put anything else in the log.

L1 does not restrict which kinds a `view` op may be. Eviction is a view-layer
`delete`. Whether any other pairing is meaningful is for the code that makes
view ops (#1913) to say.

### Invertibility: captured at apply, kept beside the op

`applyEditOp` captures what reverts the op **before** any of its forward steps
run. A multi-target op therefore records each target as it was, even if one of
its own steps changes another.

| Kind | Captured (per target) | Revert |
|---|---|---|
| `create` | nothing | `delete` what it made |
| `duplicate` | nothing | `delete` each copy |
| `delete` | `capture(target)`: everything `restore` needs (matrix, colour, row, geometry) | `restore(ref, snapshot)` |
| `transform` | `getMatrix` | `setMatrix(prior)` |
| `setProperty` | `getProperty(key)` (`null` when absent) | `setProperty(key, prior)` |
| `setGeometry` | `getGeometry` | `setGeometry(prior)` |

How the undo record is kept:

- **It lives in the log entry, `{op, undo}`, and not in the op.** A delete's
  snapshot holds per-load ids such as a row's `parent` and `occurrenceId`.
- **It is never persisted.** `editLog.js#appliedOps` returns the applied ops
  only, which is what L3 writes. A replay captures them afresh.
- **Redo re-applies the op and captures again.** So the undo after a redo
  returns to the state at the redo, including anything a view op changed in
  between.

### Undo/redo is a cursor

The log is `{entries, cursor, cleanCursor}`. `entries[0 … cursor)` have been
applied; the rest are the redo tail. Undo and redo move the cursor. Nothing
is kept on a second stack.

- **A document op recorded after an undo truncates the redo tail.**
- **A view op is applied but leaves the log as it was.** It is not in
  history, it does not dirty, and it does not truncate redo, since nothing
  the user could undo has changed. `editLog.js#recordApplied` is the one
  place this is decided.
- **Dirty means `cursor !== cleanCursor`.** A fresh load is clean at 0, and
  `markClean` (L3's save) moves the clean point. Undoing back to the saved
  point is clean again. If a truncation drops the saved point, that state can
  never come back, and `cleanCursor` becomes -1.

### The applier and the resolver

Both are pure. They turn an op into calls on an `EditBackend`, and its refs
into targets through a resolver. L2 implements both.

- **`EditBackend`** has one method per element action:
  - `create(ref, payload)`, `delete(target)`, `capture(target)`,
    `restore(ref, snapshot)` and `duplicate(target, copyRef, payload)`;
  - `transform(target, matrix)`, `getMatrix`, `setMatrix`;
  - `getProperty` / `setProperty`, `getGeometry` / `setGeometry`.

  After `create`, `duplicate` and `restore` return, the resolver must resolve
  the ref they were given. `restore` takes the ref, not a target, because a
  deleted element may no longer resolve.
  - An optional `unsupported(op, targets)` lets a backend refuse an op it
    cannot perform, before anything runs (§6c).
- **The resolver** is `makeEditRefResolver({g, o, n})`, one lookup per ref
  kind the model can answer. It gives one of three answers per ref
  (`editApply.js#RefStatus`):

  | Answer | Means |
  |---|---|
  | `{status: 'live', target}` | It names a live element; `target` is the backend's per-load handle |
  | `{status: 'absent', reason}` | **Proven** to name nothing live: the lookup covers every element the ref could name and found none, or found it deleted |
  | `{status: 'unknown', reason}` | The lookup cannot tell: unavailable, ambiguous, or not covering the elements |

  - Any other answer, including the pre-tri-state `{target}`, is read as
    unknown.
  - A ref of a kind the model has no lookup for is unknown.
  - For IFC, the `g` lookup starts from `ifcGlobalIdIndex(spatialTree)`
    (GlobalId → expressID, exact; §5.1). A GlobalId two elements share is
    unknown. A miss is absent only when every node in the tree carries a
    GlobalId; on a cache hit none does, so a miss there is unknown. The
    index covers the spatial tree only, so an element outside it (an
    opening, a type) is not seen; L2's lookup has to close that gap. L2
    adds expressID → live instances, plus its registry of created refs.
- **Refs are canonical.** `editRefs.js#editRefError` accepts only the
  spelling `formatEditRef` gives back. `nMesh~1` and `nMesh` name one node,
  as do `o01` and `o1`. Accepting both would let one op name one element
  twice: the uniqueness check would pass on the strings, and the second step
  of a multi-target delete would fail-stop (review of #2346, round 5). With
  one spelling per element, uniqueness of strings is uniqueness of elements.
- **One precondition table, checked before the first backend call, in
  every direction.** `editApply.js#EDIT_PRECONDITIONS[kind][direction](op)`
  gives `{live, absent}`: the refs that must be live and the refs that must
  be proven absent. `checkPreconditions` resolves them all before anything
  runs, the undo capture's reads included.

  | Kind | Apply (and redo) | Undo |
  |---|---|---|
  | `create` | target absent | target live |
  | `delete` | targets live | targets absent (`restore` brings them back) |
  | `duplicate` | sources live, copies absent | copies live |
  | `transform`, `setProperty`, `setGeometry` | targets live | targets live |

  - The `live` refs, resolved in order, are the targets the steps act on.
  - Everything is derived from the op. An undo record adds no refs, since a
    delete's snapshots are restored under the op's own targets.
  - Only `live` satisfies a must-be-live ref, and only `absent` satisfies a
    must-be-absent one. **`unknown` never does, either way.**
  - The table is the one mechanism. It replaced the per-kind special cases,
    each of which was found in turn by review of #2346: in round 4, a
    create's target and a duplicate's copies were never checked; in round 5,
    a delete's undo restored refs without checking them, and a failed lookup
    was read as absent. The next edge case is a row, not a branch.
- **A refusal changes nothing.** An invalid op, or one whose preconditions
  fail, returns `{ok: false, reason, unresolved?, live?, unknown?}`. Each
  list holds `{ref, reason}`:
  - `unresolved`: refs that had to be live and aren't;
  - `live`: refs that had to be absent and name a live element;
  - `unknown`: refs that had to be absent and can't be proven so.

  Every failing ref is reported, never just the first. The log stays
  consistent and the next op is accepted. Sessions reach these states,
  because view ops are not in history:
  - an eviction can remove an element an earlier document op's undo has to
    touch;
  - a view-layer `create` can take the ref a delete's undo would restore.

  An undone create's or duplicate's outputs are deleted, so they are absent
  again and redo proceeds.
- **Revert runs newest target first**, the mirror of apply. Redo is
  `applyEditOp` again, capturing a fresh undo record.

### When the backend throws: fail-stop, then replay

**The `EditBackend` contract: a throw from any method means the scene's
state is unknown.** The method may have changed some of it before throwing,
and so may the steps of the same op that ran before it. The L0 ops throw on
real states: `BatchEditIdError`, `BatchEditReentryError`, and a failed
allocation in `batchedGeometryCapacity.js`. A throw from the resolver is
treated the same way, since a resolver that throws instead of answering
`{reason}` is broken.

**L1 does not compensate.** On any such throw during apply, undo or redo:

- Nothing is put back, and no partial step is rolled back.
- `editApply.js#EditInconsistentError` is thrown. It carries the original
  error as `cause`, plus the canonical `op` and the `direction` (`apply`,
  `undo` or `redo`, `editApply.js#EditDirection`) for diagnostics.
- `EditSlice` marks the log inconsistent: `isEditInconsistent` is set and the
  error is kept in `editInconsistency`. The cursor stays where it was.
- While it is set, every `applyEdit` (view ops included), `undoEdit` and
  `redoEdit` refuses with a reason that says so. `resetEdits` does not clear
  it, since dropping the history leaves the scene just as broken.

**Why fail-stop and not compensation (review of #2346).** The first design
reverted the steps already done and rethrew. Each review round found the next
way that was wrong:

1. Undo had no rollback, so a multi-target undo that failed part way left the
   backend half reverted under an unmoved cursor.
2. The compensation can itself throw, on the same allocation that failed the
   edit.
3. A step that mutates and then throws is not compensated, because a step is
   only counted as done once it returns.

The third is not a counting bug to patch. A compensation is a further run of
backend calls against a backend that has just shown it throws, over a state
nobody can see. No version of it can be made safe, so there is none. Fewer
mechanisms is the point: the code that could get this wrong was removed
rather than grown.

**Recovery is replay, which §1 already implies.** The source is immutable and
the log is the document:

1. Rebuild the scene from the source, with a **new** backend object.
2. Replay `appliedOps(editLog)` over it, which is the applied prefix up to
   the cursor. The replay captures fresh undo records.
3. Call `markEditsRecovered(context, replayedLog)`.

Recovery is a reload: the page rebuilds the scene from the source and L3
replays the saved log over it (§6f). The failed op was never recorded, so
it is not in what is replayed. Doing the same in place, without the
reload, is not built.

`markEditsRecovered` is the only way back to consistent, other than
installing a different model. It is refused when the log is not
inconsistent, and refused when given any backend that has failed: a rebuilt
scene comes with a new backend object, so a failed one means nothing was
rebuilt.

**A failed backend is never installed again.** The slice keeps every backend
that has thrown in a `WeakSet`, and `setEditContext` and
`markEditsRecovered` both refuse one. Without it, backend A fails, B is
installed (which rightly clears the state, as a new model), and reinstalling
A passes the identity check because A is not B (review of #2346, round 4).
The set is never cleared: by the contract, a recovered scene is a new
backend object, so nothing in it can become usable again. These checks are
cheap and deliberately narrow. It cannot see a new
backend object wrapped around the old, broken scene; L2's one-backend-per-scene
contract (EditSlice, below) rules that out.

### EditSlice

The store holds the log and the booleans derived from it (`editCursor`,
`isEditDirty`, `canUndoEdit`, `canRedoEdit`), kept in step on every change.
It also holds `editContext`, the `{backend, resolver}` pair L2 installs for
the loaded model, and `editLogBackend`, the backend the log's undo records
were captured against.

- **`setEditContext` tells a new model from a lifecycle update by the
  backend's identity.**
  - A backend other than `editLogBackend` is a new model. The log is reset
    and the slice is consistent again, since the old undo records hold
    another scene's per-load state.
  - The same backend (with a new resolver or a rebuilt context object), or
    null, keeps the log and any inconsistency as they are. Clearing the
    context therefore does not clear an inconsistency (review of #2346,
    round 3).
  - A backend that has ever failed is refused, with `{ok: false, reason}`,
    and nothing changes (above). `setEditContext` returns `{ok}`.
  - Why identity: the backend *is* the scene the undo records describe. A
    model or session id would call a rebuilt scene of the same model "the
    same", which is exactly the case that must not be. The context object
    is too fine, since a caller may rebuild `{backend, resolver}` around the
    same scene.
  - **So L2's contract is one backend object per built scene.** A rebuild
    makes a new one.
- `isEditInconsistent` / `editInconsistency` and `markEditsRecovered` are the
  inconsistent state and its exit (above).
- With no context, every action reports `no edit backend` and changes nothing.
- `applyEdit`, `undoEdit` and `redoEdit` return the applier's
  `{ok, reason?, unresolved?, live?, unknown?}`, or throw
  `EditInconsistentError`.
- **A projection of the model session's log, since open-t200 slice 3a**
  (design/tracks/open-t200/layering.md §4.5, "One op log per
  `ModelSession`"). Every field above is a per-model field
  (`session/modelStateFields.js#editModelState`): the model session holds
  it in its state (`session.edits` reads `{log, appliedOps, cursor,
  isInconsistent}`), and the store shows the active session's. No action
  changed: a write through the slice lands in the bound session and the
  store together (`store/modelProjection.js`). So each open model keeps
  its own log, and the same-backend rule is per session; a switch shows
  the next model's log, empty for a new one.

### Left to L2 and L3

- **L2 (#1917).** The batched backend and its resolver are §6c, which also
  lists the slices still to come: the UI behind `?feature=edit` (the flag
  exists, default off, and gates nothing yet), tree and Properties, STEP.
- **L3 (#1918).**
  - Serialize `appliedOps`.
  - Bind any log holding a non-portable ref to its source's content key
    (§5.2).
  - Validate untrusted logs with `validateEditOp` plus resolution, and report
    what did not apply.


## 6c. L2: the batched apply backend (#1917)

L2 lands in slices. This section covers the first: the `EditBackend` and
resolver for a batched IFC model, with no UI. The table at the end says what
each later slice adds.

| File | Layer | Holds |
|---|---|---|
| `src/model/batchedEditBackend.js` | model | `makeBatchedEditBackend(model)`: the `EditBackend` over `batchedEdit.js`, the registry of created elements, `unsupported`, `onElementChange` |
| `src/model/extrusionGeometry.js` | model | The Tier 1 generator's mesh (§8): a closed profile swept along +Z |
| `src/model/batchedEdit.js` | model | Adds `mintElementId` and `reserveElementIds` to L0's mint |
| `src/session/edit/batchedEditContext.js` | session | `makeBatchedEditContext(model, {spatialTree})`: the `{backend, resolver}` pair EditSlice drives |

The split follows the layers (design/tracks/open-t200/layering.md): the
backend touches only the batch, so it is model code, and the model layer may
not import the op log. The resolver needs `ifcGlobalIdIndex` and `RefStatus`,
so it is session code.

### An element is a parent id

The backend acts on **elements**. An element is every live instance whose
`instanceParents` row holds one id. For a source IFC element the id is its
expressID. For an element the log made it is an id minted for this load.
That id is the `target` the resolver returns. It is per-load and never
reaches an op.

- An IFC product with several representation items has several instances.
  Every method reaches all of them: the fixture's element 100 has two.
- The index from element id to instances is built at the first use, then
  kept in step by an `onBatchEdit` listener. An edit made by anything else
  that goes through `batchedEdit.js` (#1913's eviction) is seen too.
- **Minted element ids** (`batchedEdit#mintElementId`) start above every
  row's parent, like L0's other mints. They also start above
  `firstFreeElementId`, which the session sets to one past the spatial
  tree's largest expressID. The rows show only elements that have geometry;
  a storey still owns its id in the tree and the selection. An element
  outside both (a property set, an opening) can share an id with a created
  element. Nothing keys the scene by those, but a Properties read by
  expressID must ask the backend first (the UI slice).

### What each method does

| Method | Batch calls | Notes |
|---|---|---|
| `delete` | `deleteBatchedInstance` per instance | The element is then *deleted*, which the resolver answers as proven absent |
| `capture` | reads | Per instance: its batch, batch geometry id, matrix and whole row. Colours come from `instanceColors`, the table the highlight restores from, so a delete made while the element is selected does not bake the highlight in |
| `restore` | `addBatchedInstance` per instance | The row as it was, occurrence id included. The batch id is whatever three gives |
| `duplicate` | `addBatchedInstance` per instance | A minted element id, a minted occurrence id per instance, the source's shape and source geometry id (so export writes the shape once), `payload.matrix` pre-multiplied |
| `transform` | `setBatchedInstanceMatrix` per instance | The delta is pre-multiplied: it acts in the batch frame, after the placement |
| `getMatrix` / `setMatrix` | reads / `setBatchedInstanceMatrix` | An element's placement is `[occurrenceId, matrix]` pairs, not one matrix. L1 passes it back without looking inside. Keyed by occurrence id because a delete and its undo change the batch ids but keep the row |
| `create` | `addBatchedGeometry`, `addBatchedInstance` | Below |
| `getProperty` / `setProperty` | none | Created elements only (below) |
| `getGeometry` / `setGeometry` | none | Not supported yet; `unsupported` refuses the op |

**A redo gets the same element id.** `create` and `duplicate` reuse the id
the ref had before an undo deleted it, so a selection or panel that named
the element this load names it again.

**Carry-overs from L0 (§6.4) that needed no new code.** A transform goes
through `setBatchedInstanceMatrix`, which bumps the batch revision, so
residency re-measures the moved instance, the pick tree walks it and three
recomputes the whole-batch bounds. L0's suite already pins each of those.

### `create`: the extrusion payload

The first generator is Tier 1 of [create-engine.md](create-engine.md):

```
{generator: 'extrusion',
 profile: {type: 'rectangle', xDim, yDim} | {type: 'circle', radius} | {type: 'polygon', points: [[x, y], …]},
 depth,
 matrix?, color?: [r, g, b, a], name?, ifcClass?}
```

- **The frame is `IfcExtrudedAreaSolid`'s.** The profile lies in the local
  XY plane, a rectangle centred on the origin, and is swept `depth` along
  local +Z. `matrix` places that solid in the batch frame. A caller in a
  Y-up scene rotates it there; the generator does not guess.
- **The schema is exact.** `batchedEditBackend.js#createPayloadError` refuses
  any key it does not list, a polygon past 1,024 points, and anything that
  cannot be built. This is the exact schema §6b asked each generator to
  bring; L1's per-load key scan still runs first.
- **The mesh is derived.** It is built from the payload on every replay and
  is never stored. It is flat-shaded, with `position` and `normal`, the
  attribute set every batch build path uses.
- **Which batch.** Alpha below 1 goes to the transparent batch, otherwise the
  opaque one. A model without the batch the colour needs refuses the op.
- **A redo reuses the shape.** three cannot give a geometry's space back, so
  the backend keeps the shape a ref built and adds it again only if the
  payload's profile, depth or opacity changed.
- **Properties.** A created element starts with `{Name, Type}`: `name` and
  `ifcClass`, the class defaulting to `IfcBuildingElementProxy`. The backend
  holds them, and they are the whole truth for that element.

### `unsupported`: a refusal instead of a throw

L1's contract is that a throw from the backend means the scene's state is
unknown, and the log fail-stops (§6b). A backend that simply cannot do
something must not reach that state. So `EditBackend` gained one optional
method:

- `unsupported(op, targets)` returns why the backend cannot perform the op,
  or null.
- `applyEditOp` asks after the refs resolve and before the first call, the
  undo capture included. A non-null answer is a refusal that changes
  nothing: `{ok: false, reason}`.
- It is not asked on undo. What was applied can be reverted.
- If it throws, that is a broken backend and fail-stops like any other
  throw.

What the batched backend refuses today:

| Op | Refused when |
|---|---|
| `create` | the payload fails `createPayloadError`, or the model has no batch for the colour's opacity |
| `setProperty` | any target is a source element. Its properties live in the engine, which the backend cannot read synchronously, so it could not record what an undo puts back |
| `setGeometry` | always |

### The resolver

`makeBatchedEditContext` answers `g` refs in this order:

1. **A ref whose created element is live** resolves to it, through the
   backend's registry.
2. **Otherwise the source is asked**: `ifcGlobalIdIndex` over the spatial
   tree (§5.1). A ref the tree does not hold, which the log created and has
   since deleted, is proven absent. That is what lets the redo of an undone
   create proceed. The source is asked first because a `create` may take the
   ref of a deleted source element: with both ops undone the registry still
   holds the ref for the create's redo, and the source element is the live
   one.
3. **A source element** is then looked up by expressID in the backend:

   | The element | Answer |
   |---|---|
   | has live instances | live; the expressID is the target |
   | was deleted by this log | absent |
   | is in the tree with nothing in the scene (a storey, a site, an element whose geometry failed) | **unknown** |

   The third row is deliberate. The element exists, so it is not absent and
   a `create` must not take its GlobalId. It has nothing an op here could
   act on, so it is not live.

`o` and `n` refs have no lookup, so they answer unknown and every op naming
one is refused before the backend is called.

**Still open from §6b:** the index covers the spatial tree only. An IfcRoot
outside it (an opening, a type) is not seen, so a hand-written `create`
under its GlobalId would be allowed. The in-process editor always mints, so
this is L3's untrusted-log check (#1918).

### Open decision for L3: the frame of a persisted matrix

Every matrix in an op (`transform`, `duplicate`, a `create`'s placement) is
in the batch's own frame, the one its instance matrices are in. That frame
is the authored one moved by the engine's coordination and Share's recentre
(`appliedCoordination`, `coordinationOffset`; `glbCacheKey.js`, 0.21.0). It
is the same for the same source bytes and the same build, which is all an
in-memory log needs.

A persisted log outlives a build. If either offset ever changes for a
source, a stored matrix would place its element somewhere else. L3 (#1918)
has to choose before it writes one: store matrices in the authored frame and
convert at the backend, or bind the log to the frame it was recorded in. The
backend keeps the frame in one place so either is a small change. This is
the owner's decision. L3 took the second in its narrowest form, which
forecloses neither: the file records its frame, and a replay over another
frame skips the matrix ops and says so (§6f, "The frame of a saved
matrix").

### STEP: an element is an occurrence

A STEP model's rows share a parent across the uses of a part: every nut of
an assembly is one product, and its rows' `instanceParents` all hold that
product's id. So a STEP element is an **occurrence**: the rows whose
`instanceOccurrencePaths` entry starts with one NAUO path, optionally
narrowed to one body's geometry id.

- **The backend** (`batchedEditBackend#occurrenceElement`) indexes every
  row under each prefix of its path, kept in step by the batch edits, and
  mints an element id the first time an occurrence is named, the way a
  created element gets one. Every other method takes either kind, so L1
  and the op log see no difference. An `o` ref's ids are read two ways, as
  a permalink's are: first as a path (an assembly, a part, or a conway#628
  body that ends its path with its own id), then, when that names nothing,
  as a part's path with one body's geometry id after it.
- **Deleted** covers the occurrence's own delete and a delete of any
  assembly above it, so a nut inside a deleted sub-assembly reads deleted
  though nobody named it, and its `o` ref resolves absent.
- **The resolver** (`batchedEditContext`) treats a model whose tree carries
  occurrence paths as STEP. Its source has no GlobalIds, so a `g` ref there
  is only ever one the log created, and any other is proven absent (which
  is also what lets `editContextFor` offer it). An `o` ref is live, absent
  when deleted or when nothing is at its path, and unknown for a tree node
  with no geometry. `refOf(id)` gives a STEP row no ref, since its id names
  every use of its product; `occurrenceRefOf(path, solid)` gives the
  selection's.
- **What a copy is.** A duplicate of an occurrence is a created element: its
  rows have no path and a parent of their own, as in IFC, and it is named
  after its source's tree node (both formats now: `describeElement`).
- **Targets that overlap are refused.** An assembly and a part inside it
  name the same rows. Run one after the other, a delete would find the
  part gone and throw mid-op (an unknown scene, §6b), and a move would move
  it twice. So `unsupported` refuses an op whose targets share a row,
  before anything changes. The Edit menu never sends one: a selection that
  holds an assembly and a part inside it acts on the assembly
  (`editActions#occurrenceCovers`). The assistant's tools and a saved log
  get the refusal.
- **Not built:** a part placed at the file's top level outside any assembly
  (its path is empty) has no `o` ref, so it is not offered for editing.

### What is left of L2

| Slice | Adds |
|---|---|
| STEP | **Built** (below, "STEP: an element is an occurrence"). |
| Later | Scene-graph models (`n` refs); `setGeometry`; source-element properties; moving an instance between batches when an op crosses alpha 1; one notification for a bulk op; the reveal-hidden ghost overlay (§6.4) |


## 6d. L2: the edit menu and keys (#1917)

The first user-visible piece, behind `?feature=edit` (off by default). It
is deliberately small: enough to exercise every op the backend has from a
pointer, a finger and the keyboard.

| Module | Does |
|---|---|
| `src/session/edit/modelEditing.js` (`ModelSession#editing`) | The model's editing, owned by its session (#2624): makes the model's edit context when the model is ready, installs it, replays its saved edits, saves the log, and takes the context out during an isolation or when the scene goes. Derived from the session's own state, so a load, a return to a kept model and a dropped scene take the same path, whichever shell is drawn. A new scene is installed and replayed only while its session is the one shown, so a replay that throws always reaches the user's alert and a session left during its cache write does not replay into a scene it will rest; its return replays it. The context's maker (`session/edit/editContext.js#editContextFor`) is injected by the view (`useModelSessionHost.js`): the batched backend reaches Sentry's SDK |
| `src/session/edit/editLogActions.js` | The log's actions (install, apply, undo, redo, clean, recover, the fail-stop) over a `{get, set}` port: the store's `EditSlice` runs them over the store, the session over its own state |
| `src/Components/Edit/useModelEditSession.js` (+ `EditSession.jsx`) | A connector with no decisions: holds the host's `enableEditing` while `?feature=edit` is in the URL, and follows the installed backend's element changes into the viewer's isolator. CadView mounts it once (#2606 put the lifecycle here from the Edit button; #2624 moved it to the session) |
| `src/Components/Edit/EditControl.jsx` | The old shell's Edit button in the bottom bar (ElementsControl) and its menu: Add box, Duplicate, Delete, Undo, Redo. A view only: drawn while there is a context |
| `src/Components/Edit/editActions.js` | The actions, shared by the menu and the keys. Each builds an op from the selection and hands it to `EditSlice` |
| `src/app/shortcutKeys.js` | The keys, tried before the view keys when the flag is on |

### Which models get the button

`editContextFor(model, tree)` (`session/edit/editContext.js`) builds the
context on first ask and keeps it per model object, weakly. A return to a kept model gets the same backend,
so `EditSlice` keeps its log (§6b). It answers null, and no button is
drawn, for:

- a model that is not batched (a scene-graph format, a volume);
- a model with no spatial tree yet;
- a tree with a node that has no usable GlobalId: one missing or malformed,
  or an artifact cached before schema 0.27.0 (§5.1). The index cannot say
  whether any ref is taken, so every op would be refused, and the model is
  not offered for editing at all. The check resolves a freshly minted ref,
  which a covering index proves absent.

Two elements sharing one GlobalId, a defect of some exporters, is not that
case. The model is editable; `refOf` gives those two elements no ref, so
Duplicate and Delete are not offered for them.

A STEP model has no GlobalIds and gets the button: its resolver proves a
fresh `g` ref absent (§6c, "STEP: an element is an occurrence"). Its
selection is named by its occurrences, never its row ids
(`editActions.js#selectedRefs`): the store's `selectedOccurrencePath` for
one, `selectedOccurrenceRows` for a multi-selection (#2531), as
`tools/viewTools.js#selectionRefs` reads them for the assistant. A
selection whose occurrence an edit takes away is dropped, as an element's
is.

### The actions

| Action | Menu | Key | Op |
|---|---|---|---|
| Add box | Add box | | `create`: a cube a tenth of the model's largest dimension, centred on top of the model's bounds; then selected |
| Duplicate | Duplicate | Ctrl/Cmd+C, then Ctrl/Cmd+V | `duplicate`: each copy moved 5% of the model's largest dimension along scene X; the copies are selected |
| Delete | Delete | Delete, Backspace | `delete`; the selection is cleared |
| Undo | Undo | Ctrl/Cmd+Z | the log's cursor back one |
| Redo | Redo | Shift+Ctrl/Cmd+Z, Ctrl+Y | the cursor forward one |

- **Refs.** The selection holds element ids. `context.refOf(id)` turns one
  into the ref an op names: the created ref for a created element, else
  `g<GlobalId>` from the tree. A selected id is left out when it has no
  ref, and when it has nothing in the scene: a NavTree click on a storey
  selects the storey with everything under it, and the storey itself has
  no geometry to act on.
- **Placement** is computed in scene space and converted into the frame
  the instances are placed in (the batch's inverse world matrix), which is
  the frame the backend applies a matrix in today. L3 decides the frame a
  saved op carries (§6c).
- **Copy** keeps refs in page memory, not in the system clipboard.
- **Delete with nothing selected** stays the cut plane's key, as before.
- **Selection after an undo or redo.** If any selected element is now
  deleted, the selection is cleared.
- **The isolator's product list** follows element adds and removes
  (`followElementChanges`), so a created element can be hidden and
  isolated. The menu is not offered during isolation.

### What the user is told

| Condition | User sees | Sentry | GA |
|---|---|---|---|
| An op is refused (a paste of an element deleted since) | Snackbar: "Can't do that: <reason>" | nothing | nothing |
| The backend throws (§6b fail-stop) | Alert: the edit failed part way, reload to continue. The Edit button goes; every later action is refused | one error, from `AlertDialog` (`trackAlert`): an `EditFailedError` with the backend's error as its cause | `alert`, with the constant message |

The alert is the one reporter of a backend throw. `editActions.js` raises
it as an Error and captures nothing itself, so one failure is one event.

### Known gaps

- Search does not follow the log: a created element is not found, and a
  deleted one still is (its row is gone, so the hit selects nothing).
- Selecting a created element writes its id to the link (`#sel:e…`). The id
  is per load, so the link's selection names nothing for its recipient.
  The recipient also opens the source: edits are saved on the editor's
  device only (§6f).
- The new shell (`?feature=shell2`) does not mount ElementsControl, so it
  has no Edit menu yet.
- On a phone the tree and Properties are a bottom sheet over the bottom
  bar, so the sheet is closed to reach the Edit menu.

### Tests

`Edit.spec.ts` runs the menu on desktop and mobile and the keys on desktop,
against `edit-pick.ifc` (CutPlanePick's fixture with valid GlobalIds). A
delete is checked by what the user would see: the hover at the canvas
centre lands on the box that was behind the deleted wall.


## 6e. L2: the tree and Properties follow the log (#1917)

The source's spatial tree is immutable, like the source. The edit context
keeps it (`context.sourceTree`) and indexes it by GlobalId, so it must go
on seeing every source element. What the user is shown is a projection of
it, `editedSpatialTree(sourceTree, backend)` in
`src/session/edit/editedTree.js`:

| In the log | In the tree |
|---|---|
| A deleted element | Its node is left out. If nodes under it survive (an element that aggregates parts) it stays, as their parent |
| A created element | A child of the root, after the root's own children, in creation order: a node with its id, class, name and GlobalId |
| Nothing to show (no edits, or all undone) | The source root itself, the same object |

- **Created elements sit under the root** because nothing says where else:
  a `create` op names no storey. An op that does can place it; that is
  L3's or `create-310`'s to add, not a change to this rule's shape.
- **Copy-on-write.** A node is cloned only when something under it
  changed. Callers compare roots by identity to know whether to act.
- **Who installs it.** CadView subscribes to the store's `editLog` and
  `editContext`. On a change it projects the tree and, if the root differs
  from the store's, rebuilds its element lookup
  (`setupLookupAndParentLinks`, which relinks `parent` on shared nodes)
  and sets `rootElement` and `elementTypesMap`. So the NavTree in both
  modes, the path dropdown and everything else that reads `rootElement`
  follow without knowing about edits. It is a subscription, not a
  selector, so an edit does not re-render the view.
- **Properties** for a created element come from the backend's record
  (`createdElementProperties`): type, express id, name, GlobalId. Nothing
  in the source describes it.
- **Cost.** One walk of the tree per edit, a map lookup per node.

`Edit.spec.ts` covers it on both form factors: a created box gets a row,
the wall's row goes on delete and returns on undo, the tree is the
source's again with everything undone, and Properties shows the box.


## 6f. L3: the log is saved and replayed (#1918)

Behind `?feature=edit`, like the menu. Without the flag a model opens as
its source and nothing here runs.

### What is saved, and where

- **The file** is JSONL (`src/session/edit/editLogFile.js`): a header line
  `{format, version, frame}`, then `editLog.js#appliedOps`, one op per
  line, oldest first. No undo records and no redo tail.
- **The store** is `src/workspace/persistence.ts` (`loadEditLogText`,
  `saveEditLogText`): one localStorage item per model, the same durability
  class as the workspace's own records. It holds the text and nothing
  else; a model whose every edit is undone has its item removed.
- **The key is the model's identity** (`routes/modelIdentity.ts`), not the
  source's content key. A `g` ref is portable (§5), so the edits a user
  made to a model at a branch follow that model when the branch moves, and
  the ones whose target the new version dropped are reported (below). A
  log that holds a non-portable ref is bound to the source's bytes as well,
  through the header's `source` (§5.2, "As built"). One log per model: the "edit-log id" the story
  mentions waits for a second log to tell apart.
- **The key is the session's** (`ModelSession#modelKey`): the model's
  editing belongs to its session (`session/edit/modelEditing.js`), which
  saves under its own key. It is never derived from the store's
  `modelPath`, which during a switch is already the next model's while the
  store still shows this one; a key taken then once saved this model's
  edits under the other model (before #2624 the load recorded the key
  against the model in `editLogKey.js` for this reason).
- **Saved at every change** (`session/edit/editPersistence.js`
  `#saveEditLog`, called by the session's editing after each change of its
  log): an edit, an undo and a redo each write the applied
  ops, and the log is then clean (`markEditsClean`). There is no Save
  button and nothing to warn about on leaving. If storage refuses the
  write the user is told once, and the log stays dirty.
- **Limits.** A file is at most `MAX_EDIT_LOG_CHARS` (512 Ki UTF-16 units)
  and `MAX_EDIT_LOG_OPS` (5000). A log past either is not written, which
  the user hears as a failed save. Two tabs editing one model overwrite
  each other's file; the last write wins.

### Replay

`editPersistence.js#restoreSavedEdits` runs once per built scene, right
after the model's session (`modelEditing.js`) installs the model's context:

1. `parseEditLog` reads the text as untrusted, the device's own included.
   The length and the line count are checked before parsing, and every op
   goes through `canonicalEditOp`, the check an op made in the page gets.
   A file that fails anywhere is refused whole, the model is shown without
   edits, and the user is told. One op is never dropped from the middle,
   because later ops may build on it.
2. `replayEditLog` hands each op to the log's `applyEdit`
   (`editLogActions.js`, over the session's state), the door a user's edit
   takes. So restored edits are in the log with fresh undo
   records, and can be undone.
3. **An op the model refuses is skipped and counted**: its target is gone
   because the source changed, or it built on an op that was skipped. The
   user is told how many of how many did not apply. The replay does not
   rewrite the file, so the skipped ops stay saved until the user's next
   edit, which saves what is applied. An op that names a STEP occurrence
   is skipped without being tried when the model's bytes are not the ones
   it was saved over (§5.2, "As built").
4. A backend throw is the fail-stop of §6b: the alert, and a reload. **The
   saved log is dropped**, and nothing more is saved for that scene. Kept,
   it would throw the same way at the reload and on every later open of
   the model, with editing off each time and no way for the user to get
   the model back. The edits are lost; the Sentry event the alert sends
   carries the backend's error.

The replay does not depend on any Edit control being drawn, or on any
component: the model's session runs it, whichever shell is on screen. During an isolation editing is
off (§6d), and a link can open a model already isolated; the session then
installs the context for the replay alone and takes it out again, so the
model shows as the user left it and editing stays off until the isolation
ends.

"Once per built scene" is by backend object, like the log itself (§6b,
editLogActions.js): the session's editing looking again over the same
model (an isolation turning editing off and on), and a return to a kept
model, replay nothing.

### The cache rule: option (a)

**Edited state is never cached. The artifact in OPFS is the source's, and
the log is replayed over it on every load.** A replay costs one backend
call per op. Revisit if generated geometry (`create-320`) makes it slow;
its meshes get their own cache (§8).

The cache writer already declines an edited model (§7, `glbExport.js`),
and it runs at idle, after the model is on screen. So a replay that ran
first would leave a model with saved edits uncached for good, and every
open of it a full parse. **The restore therefore waits for the cache
write** (`isRestoreWaiting`: the store's `isCacheWriteInFlight`), and only
for a model that has saved edits. While it waits the context is not
installed, so the Edit button is absent and the keys do nothing: the user
cannot edit a model whose saved edits are still to come. On a cache hit
nothing is written and the replay is immediate.

### The frame of a saved matrix

§6c left this open. What is built records the frame and refuses to guess:

- The header's `frame` is the two values that fix the batch's frame
  (`model/appliedCoordination.js`): `{applied, offset}`, the engine's
  applied coordination and Share's own recentre, each `null` when the
  model carries none.
- On replay, if the loaded model's frame is not the recorded one, number
  for number, every op that places by a matrix (`transform`, `create`, a
  `duplicate` with a matrix) is skipped and reported like any other op
  that did not apply. Deletes and property edits still apply.
- Since the file says which frame its matrices are in, converting them to
  another frame (`C = T' · T⁻¹`; a placement becomes `C · M`, a delta
  `C · D · C⁻¹`) can be added without a format change. It is not built:
  nothing has changed a source's frame yet, so there is no case to test it
  against. Storing matrices in the authored frame instead remains possible
  the same way, at the cost of a version bump. **Owner: say if you want
  either now.**
- Known hole: the `?feature=batchedMesh` and merged fallback builders
  apply a recentre without stamping it (`appliedCoordination.js`, "SCOPE"),
  so their frame reads as "none" whatever it was.

### Not built

- **Sharing.** A link opens the source for its recipient. A permalink term
  for a small log, and the workspace store for a large one, are the next
  slice of #1918; `parseEditLog` is the check a log from a link will go
  through.
- **In-place recovery** after a backend throw (§6b). A reload does it.
- **Eviction.** A saved log stays until its model's edits are all undone.
  Logs share the origin's localStorage quota with the workspace's records,
  so many heavily edited models can make other writes there fail. Moving
  logs to the workspace store (the sharing slice) is where this ends.
- **Keeping ops skipped for the frame.** An op skipped for any reason is
  dropped from the file by the user's next edit. For a target that is gone
  that is right. For a frame mismatch it loses a `transform` or `create`
  that would apply again under the recorded frame. **Owner: say if those
  should be carried forward instead**, which needs the file to hold ops
  that are not in the log.
- Edits are not replayed for a visitor without `?feature=edit`.

### Tests

`editLogFile.test.js` (format, caps, every refusal, replay and its skips),
`session/edit/editPersistence.test.js` (save at each change, replay once
per scene, skips kept until the next edit, a frame change, an unreadable
file, a backend throw, a refused write, each model under its own key) and
`session/edit/modelEditing.test.js` (install when ready, the wait for the
cache write, replay while isolated, editing off and on, a return to a
kept model keeping its context and log, a dropped scene replayed into a
new one). `Edit.spec.ts` deletes the wall and adds a box, reloads,
and reads the same scene off the batches' tables on desktop and mobile,
once over a cache hit and once over a cache miss. The miss is made the
way a user makes one, by editing before the first load's cache write runs
(the write is held by `modelSwitch.ts#holdCacheWrite`): the spec checks
that the reload shows the source with no Edit button while its write is
held, the edits once it is let go, and a hit on the load after.
`EditStep.spec.ts` deletes one occurrence of a reused part of `index.step`
from its NavTree row, on desktop and mobile, checks the part's other uses
are still drawn, and reloads: the delete is replayed over the cache hit,
which carries the same source hash as the parse. Without the loader's
stamp it fails at the reload.

**What the user is told** about the saved log is a snackbar that stays
until it is closed: the log could not be read, some saved edits no longer
apply (and how many), or the edits could not be saved on this device. Each
is passed to the snackbar as a plain string. They were first passed as
`{autoDismiss: false}`, which the snackbar asserts against in render, so
any of them took the page down; the STEP spec found it.


## 6g. `create-310`: the assistant's write tools (#1919)

**The agent writes ops, never scene code.** `src/tools/editTools.js` is an
Assist tool provider, `edit`, beside `model` and `view`. Each tool builds
one op and hands it to the store's `applyEdit`, the door the Edit menu's
actions take. An assistant's edit is therefore in the model's log like a
user's: the Edit menu undoes it, L3 saves it, and the precondition table
(§6b) refuses it on the same grounds.

| Tool | Op | Input | Returns |
|---|---|---|---|
| `edit.delete` | `delete` | `refs` | how many |
| `edit.move` | `transform` | `refs`, `by: [x, y, z]` | the elements' refs |
| `edit.duplicate` | `duplicate` | `refs`, `by?` | the copies' refs |
| `edit.createBox` | `create` (extrusion) | `size`, `center`, `name?` | the box's ref |
| `edit.createExtrusion` | `create` (extrusion) | `profile`, `height`, `base`, `direction?`, `rotation?`, `name?`, `ifcClass?`, `color?` | the solid's ref |

`edit.createExtrusion` is `create-320`'s Tier 1 generator; its frame and
schema are in [create-engine.md](create-engine.md) §"As built".

- **Behind `?feature=edit`.** `assistHost.js` adds the provider only then,
  so without the flag the tools are not on the wire and cost a turn
  nothing. What the model needs to know is in the tools' descriptions, not
  in the system prompt: the hosted relay owns that text
  (`netlify/functions/ai-chat.js`) and it cannot follow a flag.
- **Every tool is `mutatesDocument`**, so Assist's policy for it is
  `confirm` (`assist/policy.ts`): the loop asks the host before it runs
  one. The chat asks on the call's own task (#2570): the loop's
  `approval-request` event turns the task into a question built from the
  call's input (`Components/Bot/taskLabels.js#approvalQuestion`, e.g.
  "Delete 2 elements?") with Approve and Decline (`TaskChip.jsx`), and
  `Components/Bot/assistApprovals.js` holds `policy.confirm` open until
  the answer. Only Approve runs the tool. Decline answers the model
  `denied` and the task reads "Declined: …". The question is asked
  before the registry validates the input, so the wording reads the
  input defensively. Stop, New chat and a model switch all abort the
  session, and the abort declines: the loop stops waiting, the request's
  `signal` takes the question down, and an answer that lands with the
  stop does not run the tool. A question left unanswered for ten minutes
  declines itself through the request's `expired` signal, and the model is
  told `expired` (ai-workspace.md §9 "Timeouts"). One asked while the
  panel is closed waits for it to open, up to that expiry. A waiting task
  always shows in the compact chip, behind no newer step. The dev hook
  (`window.__bldrsAssistTools.call(name, input, {approve: true})`) is
  how the tool specs, and a person at the console, say yes without the
  chat.
- **Refs.** A tool takes what the read tools return (`e<id>`, a GlobalId,
  an `o` occurrence) and names each element in the op by its `g` ref
  (`editContext.refOf`) or, in a STEP model, its canonical `o` ref
  (`editContext.occurrenceRefOf`). An IFC element with no GlobalId of its
  own, and a STEP row named by its id, are `unsupported_ref`. `tools/refs.js#resolveRefs` asks the edit context
  first for a GlobalId, so a created element's ref resolves in every tool
  (`view.select` included) and a deleted element's does not.
- **Coordinates are the scene's**, the ones `view.focus` and
  `model.measure` report. `editActions.js#sceneMoveMatrix` and
  `#sceneBoxShape` turn them into the instances' frame an op's matrix is
  in.
- **Undo.** The result's `undo` takes the op back only while it is still
  the log's last applied one, and is `expired` otherwise: the log is
  walked in order, by the Edit menu, and an undo out of order would take
  back someone else's edit.
- **Failures.** A refusal (unresolved ref, no edit context, the model
  says no) is a `ToolError` the model reads, with nothing changed. With no
  edit context the error names the one cause (#2606): an isolation
  (`rejected`), a load still running (`not_ready`), a format the backend
  can't edit (`rejected`, `NOT_EDITABLE_MESSAGE`, which says IFC and STEP
  can be edited), or saved edits still being restored (`not_ready`). A
  message that offered "not editable" as one guess among several was read
  back to a user as "STEP is read-only". A
  backend throw is the fail-stop of §6b: the one alert, and the tool
  answers that editing is off.

**Edit in chat** (#2606). The new shell has no Edit menu. Its way in is
a pencil on the selection's chip and on the selected row of the path
dropdown's tree, offered while the assistant could edit that element: an
edit context is installed and one element is selected, with `assist` on
(`Containers/Shell/editInChat.js#canEditInChat`). A click opens the chat
with `Edit <mention>: ` at the composer's caret and the caret after it
(`chatMentions.js#requestMention`'s `around`), so the user types what to
do and sends it. The pencil edits nothing itself: the edit is the
assistant's tool call, through the approval card above.

Not built: a preview of the pending change (ghosted overlay), accepting
several calls as one undo step, and remembering an answer ("always allow
for this chat"); which apps may call write tools
(§9); property edits and geometry beyond a box (`create-320`).

Tests: `tools/editTools.test.js` (each tool against the batches' tables,
undo, every refusal, the backend throw) and `tools/editTools.spec.ts`
(desktop and mobile: the four tools through the dev hook, the scene read
back in world space, five Edit-menu undos back to the source; no `edit.*`
tool without the flag).
The new shell: `Containers/Shell/ShellEdit.spec.ts` (desktop and mobile:
the chip's pencil puts the template in the chat, `edit.move` moves one
occurrence of the STEP logo, and the tree row's pencil), `editInChat.test.js`
and the template cases in `BotChat.mention.test.jsx`.
The card: `Components/Bot/BotApproval.spec.ts` (desktop and mobile, the
real chat with a scripted model: Decline, Approve then the chat's Undo,
and Stop, each read off the scene), `assistApprovals.test.js`,
`taskLabels.test.js`, and the abort case in `assist/loop.test.js`.

## 7. Constraints

- **Feature flag.** Every user-visible piece ships behind `?feature=edit`,
  default off (`src/FeatureFlags.js`, added with L1). L0 has no UI and changes
  no behaviour for an unedited model, so it needs no flag. L1 has no UI either,
  so the flag gates nothing until L2.
- **Data sovereignty** (roadmap §7.2). Model bytes stay client-side. Ops are
  small and model-derived; what an agent sends to an LLM is governed by the
  "what the AI can see" boundary, not by this doc.
- **Persistence through `src/workspace/persistence.ts`.** The log is a
  document-shaped sidecar ([workspace-store.md](workspace-store.md) §4: never a
  second bespoke store), keyed by the model's identity (§6f says why not
  the source's cache key).
- **An edited model never writes under its source's cache key.** The OPFS
  artifact key is content-addressed to the *source* (`src/loader/sourceCacheKey.js`
  → `glbCacheKey`). Writing edited state under it would serve the edit to
  everyone who opens the unedited source.
- **Untrusted logs.** A log loaded from someone else's link is validated: size
  caps, and refs that must resolve. The rules are
  [glb-model-sharing.md](glb-model-sharing.md) §"Validation and trust", as
  [viewer-replacement.md](viewer-replacement.md) §3b.iii applies them to the
  artifact's payloads. A ref that no longer resolves is reported, not
  silently dropped.
- **Tests.** Every story with UI has a `describeMobileAndDesktop` happy-path
  E2E (`src/tests/e2e/formFactor.ts`) that asserts **scene state**: batch
  tables, `getVisibleAt`, instance and geometry counts. DOM state is not
  enough. The vacuous-assertion bar in [STYLE.md](../../STYLE.md)
  §"Assertions must be able to fail" applies.


## 8. Generative creation (`create-320`)

The engine research (#1921) is in [create-engine.md](create-engine.md). In
short:

- **Don't adopt CADAM** (`Adam-CAD/CADAM` @ `eb21680`) as an engine, an
  iframe app or a service. Borrow its ideas and use the upstream OpenSCAD WASM
  directly.
- **Tier 1 generator: extrusions.** A `create` payload carries profile, depth,
  placement, IFC class and psets. It maps 1:1 onto `IfcExtrudedAreaSolid`, so a
  Conway writer can export it with no loss. Ship this first. It is L2's
  "create primitive", promoted to the agent-facing generator.
- **Tier 2 generator: OpenSCAD WASM**, embedded behind the flag. The `create`
  payload is `{generator: 'openscad', engineVersion, code, params, ifcClass,
  psets}`. A parameter edit is a `setProperty` that re-runs the compile. The
  derived mesh is cached in OPFS keyed by a hash of the payload, and is never
  the source of truth.
- **Conway has no writer** (conway @ `e1d1fbe`), but its editing design (a
  tombstone + append overlay over immutable source bytes) matches the op-log
  decision in §1.


## 9. Open questions

- **L3 cache option.** Decided: (a), never cache edited state and always
  replay over the source artifact (§6f). (b), a derived key
  `(sourceKey, opLogDigest)`, is the fallback if OpenSCAD-generated
  elements make replay slow; their meshes are cached separately (§8).
- **Cross-model paste.** A paste from model A into model B needs A's geometry
  in B's log. Does the op carry the geometry, or a ref into A's artifact? It
  also needs a policy for tables B lacks: an IFC batch has no occurrence-path
  table, and L0's `writeRow` drops a column whose table is absent rather than
  inventing one.
- **STEP shared-part edits.** A STEP part is placed many times (NAUO
  occurrences). Does "transform this bolt" edit one occurrence (`o` ref) or the
  part definition (every occurrence)? The UI needs to make the difference
  visible. *Proposed* in [create-engine.md](create-engine.md) §B2, for IFC
  and STEP alike: an edit acts on the selected use and copies whatever it
  shares (copy-on-write), and "every use" is a separate, explicit action
  that shows its count. Owner to confirm.
- **Permissioning.** Who may edit a shared model's log, and which agent tools
  may write (roadmap §10, sandbox security model). `create-310` makes this
  mandatory before write tools ship.
