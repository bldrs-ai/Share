/* eslint-disable no-magic-numbers */
// The Conway-direct selection / preselection tests below need real
// three.js classes (real `Mesh.userData`, real `Object3D.traverse`,
// real parenting). The shareViewerTestHarness loader does
// `jest.mock('three')` at module top, which Jest hoists to every
// file that loads the mock. Override with an explicit factory that
// re-exports the actual three module, restoring full behaviour for
// this test file. ShareViewer's super() chain still works because
// the harness itself doesn't depend on three's
// auto-mocking — its viewer-API surface lives on `this.IFC` /
// `this.context` which the mock builds independently.
jest.mock('three', () => jest.requireActual('three'))

// Phase-2 left a hidden bug: ShareViewer.castRayToIfcScene /
// .highlightIfcItem call `this.context.castRayIfc()`, which existed on the
// fork's IfcContext but not on the ThreeContext wrapper. Tests didn't
// catch it because the impl-level mock stubs setSelection / highlightIfcItem
// as own-property jest.fn()s that shadow the real prototype methods.
//
// These tests reach past the impl mock by calling
// `ShareViewer.prototype.castRayToIfcScene.call(viewer)`, exercising the
// real code path. They lock in the contract that the ShareViewer ↔
// ThreeContext seam routes raycasting correctly.

// Slice 5d.4: load the Jest harness for its side effects — it registers
// `jest.mock()` for ShareViewer's heavy deps (`./ifc/ShareIfc`,
// `./three/context`, IfcHighlighter, …). ShareViewer no longer
// self-imports the fork to trigger this, so the `raycast routing` tests
// below that construct `new ShareViewer()` need the harness loaded here,
// before `./ShareViewer` resolves those deps. The hoisted
// `jest.mock('three', requireActual)` above still wins for three.
import '../../__mocks__/shareViewerTestHarness'
import {Box3, BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshBasicMaterial, Scene, Vector3} from 'three'
import {ShareViewer} from './ShareViewer'
import {flatMeshToBatchedModel} from '../model/flatMeshToBatchedModel'
import {createModelRoot} from '../model/loadEvents'
import ProgressiveLoadSession from '../loader/ProgressiveLoadSession'
import {instanceMapFromGeometry, instanceMapFromOrderedPlacedRanges} from '../model/IfcInstanceMap'
import Selector from './three/Selector'
import LightingGui from './three/LightingGui'
import RenderDemand from './three/renderDemand'
import ThreeContext from './three/ThreeContext'
import {occurrencePathKey} from '../utils/occurrencePaths'
import {isCollected} from '../utils/gc.fixture'
import {
  LOAD_PREVIEW_GROUP_KEY, PREVIEW_EXPRESS_ID_KEY, PREVIEW_GEOMETRY_ID_KEY, PREVIEW_OCCURRENCE_PATH_KEY,
} from '../model/previewSelection'


const TEST_MODEL_ID = 7
const TEST_EXPRESS_ID = 42


describe('viewer/ShareViewer raycast routing', () => {
  it('castRayToIfcScene routes through ThreeContext.castRayIfc to the legacy raycaster', () => {
    const viewer = new ShareViewer()
    // Sanity: the constructor should have wrapped this.context.
    expect(viewer.context).toBeInstanceOf(ThreeContext)

    // Inject a legacy castRayIfc that returns a known hit.
    const fakeMesh = {
      modelID: TEST_MODEL_ID,
      geometry: {attributes: {expressID: {array: new Int8Array([TEST_EXPRESS_ID])}}},
    }
    const fakeHit = {object: fakeMesh, faceIndex: 0}
    viewer.context._legacy.castRayIfc = jest.fn(() => fakeHit)

    // Real getPickedItemId would call IFC.loader.ifcManager.getExpressId;
    // stub it deterministically for this test.
    viewer.getPickedItemId = jest.fn(() => TEST_EXPRESS_ID)

    const result = ShareViewer.prototype.castRayToIfcScene.call(viewer)
    expect(viewer.context._legacy.castRayIfc).toHaveBeenCalled()
    expect(result).toEqual({modelID: TEST_MODEL_ID, id: TEST_EXPRESS_ID})
  })

  it('castRayToIfcScene returns null when the raycast misses', () => {
    const viewer = new ShareViewer()
    viewer.context._legacy.castRayIfc = jest.fn(() => null)

    const result = ShareViewer.prototype.castRayToIfcScene.call(viewer)
    expect(result).toBeNull()
  })
})


// Conway-direct selection / preselection helpers. These don't need a
// full WebGL pipeline — the helpers only touch the model tree, the
// per-Mesh `instanceMap`, and an injected `highlighter` interface.
// We test the prototype methods against a hand-built viewer-like
// stand-in so each test asserts one explicit behaviour without
// constructing the full ShareViewer dependency graph.


/**
 * @param {number} triangles
 * @param {number} parentExpressId
 * @return {Mesh}
 */
function makeTaggedMesh(triangles, parentExpressId) {
  const geom = new BufferGeometry()
  const vertCount = triangles * 3
  geom.setAttribute(
    'position', new BufferAttribute(new Float32Array(vertCount * 3), 3))
  // One synthetic instance per triangle, all under one parent.
  const expressIDs = new Uint32Array(vertCount).fill(parentExpressId)
  const instanceIDs = new Uint32Array(vertCount)
  const indices = new Uint32Array(vertCount)
  for (let t = 0; t < triangles; t++) {
    instanceIDs[t * 3] = t
    instanceIDs[(t * 3) + 1] = t
    instanceIDs[(t * 3) + 2] = t
    indices[t * 3] = t * 3
    indices[(t * 3) + 1] = (t * 3) + 1
    indices[(t * 3) + 2] = (t * 3) + 2
  }
  geom.setAttribute('expressID', new BufferAttribute(expressIDs, 1))
  geom.setAttribute('instanceID', new BufferAttribute(instanceIDs, 1))
  geom.setIndex(new BufferAttribute(indices, 1))
  const mesh = new Mesh(geom)
  mesh.instanceMap = instanceMapFromGeometry(geom)
  return mesh
}


/** @return {object} ShareViewer-prototype-bound stand-in for the helpers. */
function makeViewerLike() {
  const scene = new Scene()
  const highlighter = {
    _set: [],
    setHighlighted: jest.fn((arr) => {
      highlighter._set = arr ?? []
    }),
    addToHighlighting: jest.fn((m) => {
      if (!highlighter._set.includes(m)) {
        highlighter._set.push(m)
      }
    }),
    removeFromHighlighting: jest.fn((m) => {
      highlighter._set = highlighter._set.filter((x) => x !== m)
    }),
  }
  // Inherit from ShareViewer.prototype so `this.xxx()` dispatches to
  // sibling helper methods (e.g. `_setConwaySelectionFromModel` calls
  // `this._clearConwaySelectionSubsets()` internally).
  const viewer = Object.create(ShareViewer.prototype)
  const forkSelector = {
    selection: {material: null},
    preselection: {material: null},
  }
  Object.assign(viewer, {
    _conwaySelectionSubsets: [],
    _conwayPreselectionPool: null,
    context: {getScene: () => scene},
    highlighter,
    IFC: {selector: forkSelector},
    selector: new Selector(forkSelector),
    _scene: scene,
  })
  return viewer
}


describe('viewer/ShareViewer Conway-direct selection helpers', () => {
  describe('_setConwaySelectionFromModel', () => {
    it('traverses the model, parents subsets, tracks them, calls setHighlighted', () => {
      const viewer = makeViewerLike()
      // Multi-mesh model — the cache-hit shape. Group containing two
      // Meshes, each with its own instanceMap covering 2 instances.
      const group = new Group()
      const m0 = makeTaggedMesh(2, 100)
      const m1 = makeTaggedMesh(2, 200)
      group.add(m0)
      group.add(m1)
      viewer._scene.add(group)

      ShareViewer.prototype._setConwaySelectionFromModel.call(
        viewer, group, (mesh) => mesh.instanceMap.createSubsetMeshByParent(
          [mesh === m0 ? 100 : 200], {}))

      // One subset per child Mesh; each parented under the source's parent.
      expect(viewer._conwaySelectionSubsets.length).toBe(2)
      for (const subset of viewer._conwaySelectionSubsets) {
        expect(subset.parent).toBe(group)
        expect(subset.userData.sourceMesh).toBeDefined()
      }
      // Highlighter receives the array (not null, since we have hits).
      expect(viewer.highlighter.setHighlighted).toHaveBeenCalledWith(
        viewer._conwaySelectionSubsets)
    })

    it('empty traversal → highlighter cleared (null), slot empty', () => {
      const viewer = makeViewerLike()
      // Model with no meshes carrying instanceMap → buildSubset never invoked.
      const group = new Group()
      viewer._scene.add(group)

      ShareViewer.prototype._setConwaySelectionFromModel.call(
        viewer, group, () => null)

      expect(viewer._conwaySelectionSubsets).toEqual([])
      expect(viewer.highlighter.setHighlighted).toHaveBeenCalledWith(null)
    })

    it('clears previous slot before installing new (no leak across calls)', () => {
      const viewer = makeViewerLike()
      const m0 = makeTaggedMesh(1, 100)
      viewer._scene.add(m0)

      // First call: install one subset.
      ShareViewer.prototype._setConwaySelectionFromModel.call(
        viewer, m0, (mesh) => mesh.instanceMap.createSubsetMeshByParent([100], {}))
      const first = viewer._conwaySelectionSubsets[0]
      expect(first.parent).not.toBeNull()

      // Second call: previous subset's parent should be cleared.
      ShareViewer.prototype._setConwaySelectionFromModel.call(
        viewer, m0, (mesh) => mesh.instanceMap.createSubsetMeshByParent([100], {}))
      expect(first.parent).toBeNull()
      expect(viewer._conwaySelectionSubsets.length).toBe(1)
      expect(viewer._conwaySelectionSubsets[0]).not.toBe(first)
    })

    it('falls back to scene when source mesh has no parent', () => {
      const viewer = makeViewerLike()
      // Orphan mesh — not parented to anything.
      const m0 = makeTaggedMesh(1, 100)
      ShareViewer.prototype._setConwaySelectionFromModel.call(
        viewer, m0, (mesh) => mesh.instanceMap.createSubsetMeshByParent([100], {}))
      const subset = viewer._conwaySelectionSubsets[0]
      // mesh.parent is null → subset goes under context.getScene().
      expect(subset.parent).toBe(viewer._scene)
    })
  })


  describe('_clearConwaySelectionSubsets', () => {
    it('removes subsets from their parents and disposes their geometry', () => {
      const viewer = makeViewerLike()
      const m0 = makeTaggedMesh(1, 100)
      viewer._scene.add(m0)
      ShareViewer.prototype._setConwaySelectionFromModel.call(
        viewer, m0, (mesh) => mesh.instanceMap.createSubsetMeshByParent([100], {}))
      const subset = viewer._conwaySelectionSubsets[0]
      const disposeSpy = jest.spyOn(subset.geometry, 'dispose')

      ShareViewer.prototype._clearConwaySelectionSubsets.call(viewer)

      expect(subset.parent).toBeNull()
      expect(disposeSpy).toHaveBeenCalled()
      expect(viewer._conwaySelectionSubsets).toEqual([])
    })

    it('does not dispose the source mesh\'s own geometry (subset shares attribute buffers, not the geometry object)', () => {
      const viewer = makeViewerLike()
      const m0 = makeTaggedMesh(1, 100)
      viewer._scene.add(m0)
      ShareViewer.prototype._setConwaySelectionFromModel.call(
        viewer, m0, (mesh) => mesh.instanceMap.createSubsetMeshByParent([100], {}))
      const sourceDisposeSpy = jest.spyOn(m0.geometry, 'dispose')

      ShareViewer.prototype._clearConwaySelectionSubsets.call(viewer)

      expect(sourceDisposeSpy).not.toHaveBeenCalled()
    })

    it('safe to call on empty slot', () => {
      const viewer = makeViewerLike()
      expect(() => ShareViewer.prototype._clearConwaySelectionSubsets.call(viewer))
        .not.toThrow()
    })
  })


  describe('_setConwayPreselectionFromHit (pooled)', () => {
    it('builds a single-instance subset from the picked Mesh\'s map and adds to highlighting', () => {
      const viewer = makeViewerLike()
      const m0 = makeTaggedMesh(3, 100) // 3 instances under parent 100
      viewer._scene.add(m0)

      // Hover at faceIndex=1 → instance 1 (the second triangle).
      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 1)

      const pool = viewer._conwayPreselectionPool
      expect(pool).not.toBeNull()
      expect(pool.mesh.visible).toBe(true)
      // Subset covers exactly one triangle — instance 1. The index
      // buffer's capacity may be larger (rounded up); the *rendered*
      // count comes from setDrawRange.
      expect(pool.geometry.drawRange.count).toBe(3)
      expect(pool.mesh.parent).toBe(viewer._scene)
      expect(viewer.highlighter.addToHighlighting).toHaveBeenCalledWith(pool.mesh)
      expect(pool.inHighlighter).toBe(true)
    })

    it('reuses the same pool across hovers (allocation-free in steady state)', () => {
      // The motivating perf fix: hovering at interactive rates over a
      // big model previously allocated a fresh Mesh + BufferGeometry
      // + Uint32Array per move. The pool keeps one Mesh alive and
      // updates the index buffer in place.
      const viewer = makeViewerLike()
      const m0 = makeTaggedMesh(3, 100)
      viewer._scene.add(m0)

      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 0)
      const firstMesh = viewer._conwayPreselectionPool.mesh
      const firstIndexArr = viewer._conwayPreselectionPool.indexArray

      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 2)
      const secondMesh = viewer._conwayPreselectionPool.mesh
      const secondIndexArr = viewer._conwayPreselectionPool.indexArray

      // Same Mesh + same backing index array — pool reused.
      expect(secondMesh).toBe(firstMesh)
      expect(secondIndexArr).toBe(firstIndexArr)
      // Highlighter saw exactly one add — the pool stays in the set
      // across hovers (no remove + re-add churn).
      expect(viewer.highlighter.addToHighlighting).toHaveBeenCalledTimes(1)
      expect(viewer.highlighter.removeFromHighlighting).not.toHaveBeenCalled()
    })

    it('grows the index buffer to fit a larger instance, but only when needed', () => {
      const viewer = makeViewerLike()
      // Make an instance with enough triangles that the first
      // allocation (rounded up to MIN_PRESELECTION_INDEX_CAP=256
      // via nextPow2) will need to grow.
      const m0 = makeTaggedMesh(200, 100) // 200 instances of 1 tri each
      viewer._scene.add(m0)

      // First hover: tiny instance, default cap.
      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 0)
      const initialCap = viewer._conwayPreselectionPool.indexArray.length

      // For makeTaggedMesh, each instance has only 1 triangle (3
      // indices), well below the default 256 cap. So no growth.
      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 199)
      expect(viewer._conwayPreselectionPool.indexArray.length).toBe(initialCap)
    })

    it('reparents only when the hovered Mesh\'s parent actually changed', () => {
      // Cache-hit multi-Mesh case: hovering within ONE child Mesh
      // should not churn the scene tree.
      const viewer = makeViewerLike()
      const m0 = makeTaggedMesh(5, 100)
      viewer._scene.add(m0)

      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 0)
      const pool = viewer._conwayPreselectionPool
      const initialParent = pool.mesh.parent
      const initialChildCount = initialParent.children.length

      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 3)
      // Still parented under the same node, no remove + add cycle.
      expect(pool.mesh.parent).toBe(initialParent)
      expect(initialParent.children.length).toBe(initialChildCount)
    })

    it('reassigns vertex attributes when hovering across source meshes (cache-hit multi-mesh)', () => {
      // Cache-hit GLB has N child Meshes (one per material primitive).
      // Hovering moves between them; pool's geometry attrs need to
      // point at whichever source is hovered.
      const viewer = makeViewerLike()
      const m0 = makeTaggedMesh(2, 100)
      const m1 = makeTaggedMesh(2, 200)
      viewer._scene.add(m0)
      viewer._scene.add(m1)

      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 0)
      const pool = viewer._conwayPreselectionPool
      expect(pool.geometry.getAttribute('position')).toBe(m0.geometry.getAttribute('position'))

      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m1, 0)
      expect(pool.geometry.getAttribute('position')).toBe(m1.geometry.getAttribute('position'))
    })

    it('picked mesh without instanceMap → hides the pool (idempotent if not yet shown)', () => {
      const viewer = makeViewerLike()
      const m0 = new Mesh(new BufferGeometry())
      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 0)
      expect(viewer._conwayPreselectionPool).toBeNull()
      expect(viewer.highlighter.addToHighlighting).not.toHaveBeenCalled()
    })

    it('out-of-range faceIndex → hides the pool', () => {
      const viewer = makeViewerLike()
      const m0 = makeTaggedMesh(2, 100)
      // Show first so the pool exists.
      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 0)
      expect(viewer._conwayPreselectionPool.mesh.visible).toBe(true)
      // Then hover an invalid face.
      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 999)
      expect(viewer._conwayPreselectionPool.mesh.visible).toBe(false)
      expect(viewer.highlighter.removeFromHighlighting)
        .toHaveBeenCalledWith(viewer._conwayPreselectionPool.mesh)
    })
  })


  describe('_clearConwayPreselectionSubsets (pooled)', () => {
    it('hides the pool mesh and prunes it from the highlighter without disposing', () => {
      const viewer = makeViewerLike()
      const m0 = makeTaggedMesh(2, 100)
      viewer._scene.add(m0)
      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 0)
      const pool = viewer._conwayPreselectionPool
      const disposeSpy = jest.spyOn(pool.geometry, 'dispose')

      ShareViewer.prototype._clearConwayPreselectionSubsets.call(viewer)

      // Pool stays alive (re-used on next hover), just hidden.
      expect(viewer._conwayPreselectionPool).toBe(pool)
      expect(pool.mesh.visible).toBe(false)
      expect(pool.inHighlighter).toBe(false)
      expect(viewer.highlighter.removeFromHighlighting).toHaveBeenCalledWith(pool.mesh)
      // No dispose — that's the whole point of the pool.
      expect(disposeSpy).not.toHaveBeenCalled()
    })

    it('safe to call before any hover (pool not yet initialised)', () => {
      const viewer = makeViewerLike()
      expect(() => ShareViewer.prototype._clearConwayPreselectionSubsets.call(viewer))
        .not.toThrow()
      expect(viewer.highlighter.removeFromHighlighting).not.toHaveBeenCalled()
    })

    it('safe to call twice in a row (idempotent)', () => {
      const viewer = makeViewerLike()
      const m0 = makeTaggedMesh(2, 100)
      ShareViewer.prototype._setConwayPreselectionFromHit.call(viewer, m0, 0)
      ShareViewer.prototype._clearConwayPreselectionSubsets.call(viewer)
      ShareViewer.prototype._clearConwayPreselectionSubsets.call(viewer)
      // Only one removeFromHighlighting call.
      expect(viewer.highlighter.removeFromHighlighting).toHaveBeenCalledTimes(1)
    })
  })
})


/**
 * Build a Mesh whose `instanceMap` carries STEP occurrence paths — one range
 * per (parent, occurrencePath). Uses the ordered-ranges populator so the map
 * gets `occurrencePathToInstanceIds` (the reverse index the resolver reads).
 *
 * @param {Array<{parentExpressId: number, triangleCount: number,
 *   occurrencePath: number[]}>} ranges
 * @return {Mesh}
 */
function makeOccurrenceMesh(ranges) {
  const totalTris = ranges.reduce((n, r) => n + r.triangleCount, 0)
  const geom = new BufferGeometry()
  geom.setAttribute(
    'position', new BufferAttribute(new Float32Array(totalTris * 9), 3))
  geom.setIndex(new BufferAttribute(new Uint32Array(totalTris * 3), 1))
  const mesh = new Mesh(geom)
  mesh.instanceMap = instanceMapFromOrderedPlacedRanges(ranges, {geometry: geom})
  return mesh
}


/**
 * @param {object} model top-level Object3D to expose as ifcModels[0]
 * @return {object} ShareViewer-prototype-bound stand-in with _modelById wired
 */
function makeResolverViewer(model) {
  const viewer = Object.create(ShareViewer.prototype)
  viewer.IFC = {context: {items: {ifcModels: [model]}}}
  return viewer
}


describe('viewer/ShareViewer getRootLevelInstances', () => {
  it('lists the instances with an empty occurrence path and the ids that own them (#1909)', () => {
    // A root-product placement (empty path) beside two placed under NAUOs.
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 8, triangleCount: 1, occurrencePath: []},
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10, 20]},
      {parentExpressId: 8, triangleCount: 1, occurrencePath: []},
    ])
    const found = ShareViewer.prototype.getRootLevelInstances.call(makeResolverViewer(mesh), 0)
    expect(found.instanceIds).toEqual([0, 2])
    expect(found.parentExpressIds).toEqual([8])
    expect(found.instanceOwners).toEqual([8, 8])
  })

  it('says which owner each root-level instance has, for telling the parts of a multi-root file apart (#1901)', () => {
    // twoRootShells in miniature: two top-level parts owned by PDS 8 and 3008,
    // every placement at the empty path.
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 8, triangleCount: 1, occurrencePath: []},
      {parentExpressId: 3008, triangleCount: 1, occurrencePath: []},
      {parentExpressId: 8, triangleCount: 1, occurrencePath: []},
    ])
    const found = ShareViewer.prototype.getRootLevelInstances.call(makeResolverViewer(mesh), 0)
    expect(found.instanceIds).toEqual([0, 1, 2])
    expect(found.instanceOwners).toEqual([8, 3008, 8])
  })

  it('is empty for a model with no occurrence data (IFC) and for an unknown model', () => {
    const ifc = makeOccurrenceMesh([{parentExpressId: 100, triangleCount: 1}])
    expect(ShareViewer.prototype.getRootLevelInstances.call(makeResolverViewer(ifc), 0))
      .toEqual({instanceIds: [], parentExpressIds: [], instanceOwners: [], instanceGeometryIds: []})
    expect(ShareViewer.prototype.getRootLevelInstances.call(makeResolverViewer(ifc), 3))
      .toEqual({instanceIds: [], parentExpressIds: [], instanceOwners: [], instanceGeometryIds: []})
  })

  it('reads the batched render path off its per-batch tables', () => {
    const batched = new Mesh(new BufferGeometry())
    batched.isBatchedMesh = true
    batched.instanceOccurrencePaths = [[], [10], []]
    batched.instanceOccurrenceIds = [40, 41, 42]
    batched.instanceParents = [8, 100, 8]
    batched.instanceGeometryIds = [30, 31, 32]
    const found = ShareViewer.prototype.getRootLevelInstances.call(makeResolverViewer(batched), 0)
    expect(found).toEqual({
      instanceIds: [40, 42], parentExpressIds: [8], instanceOwners: [8, 8], instanceGeometryIds: [30, 32],
    })
  })
})


describe('viewer/ShareViewer getInstanceIdsForOccurrencePath', () => {
  it('resolves a leaf occurrence path to exactly its own instance(s)', () => {
    // One reused part-type (parent 100) placed at two occurrences; the paths
    // differ only in their root NAUO. A leaf lookup must return just its one
    // instance, not the sibling reuse.
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10, 20]},
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [11, 20]},
    ])
    const viewer = makeResolverViewer(mesh)

    const first = ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(viewer, 0, [10, 20])
    const second = ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(viewer, 0, [11, 20])
    expect(first).toEqual([0])
    expect(second).toEqual([1])
  })

  it('with includeDescendants:false takes the exact leaf lookup (no descendants)', () => {
    // A leaf click must resolve to only its own instance even though a deeper
    // path exists that has it as a prefix — the exact-key branch must not scan.
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10]},
      {parentExpressId: 101, triangleCount: 1, occurrencePath: [10, 20]},
    ])
    const viewer = makeResolverViewer(mesh)
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      viewer, 0, [10], {includeDescendants: false})).toEqual([0])
    // Same path with descendants included also pulls the child at [10,20].
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      viewer, 0, [10], {includeDescendants: true}).sort()).toEqual([0, 1])
  })

  it('with includeDescendants:false falls back to the prefix scan on an exact miss', () => {
    // The Arty_Z7 / Alibre shape: a leaf part's brep hangs off its placement
    // representation through a plain shape_representation_relationship, so
    // Conway stamps the geometry with the SRR's own id below the leaf NAUO —
    // every geometry path is strictly deeper than the tree leaf's
    // ([10, 20, 38151] vs [10, 20]) and the exact key doesn't exist. The leaf
    // click must still find its instances; hide (always prefix-inclusive)
    // already did, which was the "hide works but highlight doesn't" asymmetry.
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10, 20, 38151]},
      {parentExpressId: 101, triangleCount: 1, occurrencePath: [10, 21, 38152]},
    ])
    const viewer = makeResolverViewer(mesh)
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      viewer, 0, [10, 20], {includeDescendants: false})).toEqual([0])
    // A sibling leaf's extended path must not bleed in.
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      viewer, 0, [10, 21], {includeDescendants: false})).toEqual([1])
  })

  it('narrows to one solid with geometryExpressId (multibody part)', () => {
    // The SolidWorks multibody shape (the NEMA motor): every named solid
    // shares the part's occurrence path — extended by the SRR's own id on the
    // geometry side — and PlacedGeometry.geometryExpressID is the solid's own
    // express id, the NavTree ephemeral solid node's key.
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10, 66], geometryExpressId: 250},
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10, 66], geometryExpressId: 9382},
      {parentExpressId: 101, triangleCount: 1, occurrencePath: [11], geometryExpressId: 9751},
    ])
    const viewer = makeResolverViewer(mesh)
    // Solid node under the part leaf at [10]: the exact key misses (geometry
    // keys are SRR-extended), the prefix scan + filter find the one body.
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      viewer, 0, [10], {includeDescendants: false, geometryExpressId: 9382})).toEqual([1])
    // No filter: the whole part, both bodies.
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      viewer, 0, [10], {includeDescendants: false}).sort()).toEqual([0, 1])
    // Filter also applies on the exact-key fast path.
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      viewer, 0, [11], {includeDescendants: false, geometryExpressId: 9751})).toEqual([2])
    // A geometry id the path doesn't hold resolves to nothing.
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      viewer, 0, [10], {includeDescendants: false, geometryExpressId: 424242})).toEqual([])
  })

  it('enumerates distinct geometry ids under a path (getGeometryIdsForOccurrencePath)', () => {
    // The discovery half of anonymous-geometry addressing (conway#387): a
    // multibody part's pieces share its (SRR-extended) path; the "N more…"
    // expansion lists their geometry ids. Duplicated ids across instances
    // dedup; a sibling part's pieces stay out.
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10, 66], geometryExpressId: 250},
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10, 66], geometryExpressId: 4462},
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10, 66], geometryExpressId: 250},
      {parentExpressId: 101, triangleCount: 1, occurrencePath: [11], geometryExpressId: 9751},
    ])
    const viewer = makeResolverViewer(mesh)
    expect(ShareViewer.prototype.getGeometryIdsForOccurrencePath.call(viewer, 0, [10]))
      .toEqual([250, 4462])
    expect(ShareViewer.prototype.getGeometryIdsForOccurrencePath.call(viewer, 0, [11]))
      .toEqual([9751])
    // No geometry-id table (IFC / old cache) → empty, callers degrade.
    const bare = makeOccurrenceMesh([
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10]},
    ])
    expect(ShareViewer.prototype.getGeometryIdsForOccurrencePath.call(
      makeResolverViewer(bare), 0, [10])).toEqual([])
  })

  it('is prefix-inclusive: an assembly path lights up every leaf beneath it', () => {
    // Two leaves under assembly-occurrence [10]; a lookup on [10] returns both,
    // a lookup on the exact leaf returns just one.
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10, 20]},
      {parentExpressId: 101, triangleCount: 1, occurrencePath: [10, 21]},
      {parentExpressId: 102, triangleCount: 1, occurrencePath: [99]},
    ])
    const viewer = makeResolverViewer(mesh)

    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(viewer, 0, [10]).sort())
      .toEqual([0, 1])
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(viewer, 0, [10, 20]))
      .toEqual([0])
  })

  it('does not treat a numeric-prefix collision as a descendant ([1] must not match [12])', () => {
    // Guards the `startsWith` join: keying on the raw string would let [1] match
    // "12/..."; the '/' separator in the key prevents that.
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [1, 5]},
      {parentExpressId: 101, triangleCount: 1, occurrencePath: [12, 5]},
    ])
    const viewer = makeResolverViewer(mesh)
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(viewer, 0, [1]))
      .toEqual([0])
  })

  it('returns [] for an empty path, missing model, or a map without occurrence data', () => {
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 100, triangleCount: 1, occurrencePath: [10, 20]},
    ])
    const viewer = makeResolverViewer(mesh)
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(viewer, 0, [])).toEqual([])

    const noModel = makeResolverViewer(null)
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(noModel, 0, [10, 20]))
      .toEqual([])

    // IFC-style mesh: instanceMap from per-vertex attrs has no occurrence tables.
    const ifcMesh = makeTaggedMesh(1, 100)
    const ifcViewer = makeResolverViewer(ifcMesh)
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(ifcViewer, 0, [10, 20]))
      .toEqual([])
  })

  it('resolves one body of a no-NAUO multibody model to its own instance (conway#628)', () => {
    // BLSN_007 in miniature (test-models-private#98): ONE product, no NAUOs,
    // named bodies whose occurrence path is just their own express id. Every
    // instance shares the product_definition_shape as parent, so the path is
    // the only thing that tells the bodies apart — before conway#628 they all
    // shared one path and a NavTree click highlighted the whole hull.
    const mesh = makeOccurrenceMesh([
      {parentExpressId: 1020254, triangleCount: 1,
        occurrencePath: [367733], geometryExpressId: 367733},
      {parentExpressId: 1020254, triangleCount: 1,
        occurrencePath: [367891], geometryExpressId: 367891},
      {parentExpressId: 1020254, triangleCount: 1,
        occurrencePath: [368002], geometryExpressId: 368002},
    ])
    const viewer = makeResolverViewer(mesh)
    const forBody = (bodyId) => ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      viewer, 0, [bodyId], {includeDescendants: false, geometryExpressId: bodyId})
    // The NavTree solid-leaf click funnel: exact key + geometry-id filter.
    expect(forBody(367733)).toEqual([0])
    expect(forBody(367891)).toEqual([1])
    expect(forBody(368002)).toEqual([2])
    // The hide funnel takes the same path without the leaf fast path
    // (includeDescendants defaults true); a body has no descendants, so the
    // prefix scan must still yield exactly the one instance.
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      viewer, 0, [367891], {geometryExpressId: 367891})).toEqual([1])
  })

  describe('a body whose geometry path drifted from its row\'s (Share#2544)', () => {
    // The tree's body rows are [part, body] (conway#628); here the geometry
    // has a segment between the two (660, the id of a relationship carrying
    // a transformation, as tests/fixtures/.../step/multibodyBoard.step), or
    // none for the body at all. Two occurrences of the part (20 and 30), so
    // the fallback must stay inside the row's own occurrence.
    const PART_A = 20
    const PART_B = 30
    const REL = 660
    const BODY_1 = 327
    const BODY_2 = 485

    /**
     * @param {Array<number>} between segments between the part and the body
     * @return {object} a viewer over a merged mesh with two bodies per part
     */
    function driftedViewer(between) {
      const pathOf = (part, body) => (between === null ? [part] : [part, ...between, body])
      return makeResolverViewer(makeOccurrenceMesh([
        {parentExpressId: 9, triangleCount: 1, occurrencePath: pathOf(PART_A, BODY_1), geometryExpressId: BODY_1},
        {parentExpressId: 9, triangleCount: 1, occurrencePath: pathOf(PART_A, BODY_2), geometryExpressId: BODY_2},
        {parentExpressId: 9, triangleCount: 1, occurrencePath: pathOf(PART_B, BODY_1), geometryExpressId: BODY_1},
        {parentExpressId: 9, triangleCount: 1, occurrencePath: pathOf(PART_B, BODY_2), geometryExpressId: BODY_2},
      ]))
    }

    /**
     * @param {object} viewer
     * @param {Array<number>} path
     * @param {object} opts
     * @return {Array<number>} the resolved instances
     */
    const resolve = (viewer, path, opts) =>
      ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(viewer, 0, path, opts)

    it('resolves the row\'s (part, body) pair through a segment between them', () => {
      const viewer = driftedViewer([REL])
      // The row click and the link (exact-first), and Hide/Isolate and the
      // highlight of rows (prefix scan): each the one body in its occurrence.
      expect(resolve(viewer, [PART_A, BODY_2], {includeDescendants: false, geometryExpressId: BODY_2})).toEqual([1])
      expect(resolve(viewer, [PART_B, BODY_1], {includeDescendants: true, geometryExpressId: BODY_1})).toEqual([2])
      // The part's row is unchanged: every body under it.
      expect(resolve(viewer, [PART_A], {includeDescendants: true})).toEqual([0, 1])
    })

    it('resolves the pair when the geometry carries no body segment', () => {
      const viewer = driftedViewer(null)
      expect(resolve(viewer, [PART_B, BODY_2], {includeDescendants: false, geometryExpressId: BODY_2})).toEqual([3])
    })

    it('falls back only for a body\'s own key, and only on a miss', () => {
      const viewer = driftedViewer([REL])
      // No geometry id: the path alone names nothing, and nothing is guessed.
      expect(resolve(viewer, [PART_A, BODY_2], {includeDescendants: true})).toEqual([])
      // A path that doesn't end with the body's id is no body row.
      expect(resolve(viewer, [PART_A, 999], {includeDescendants: true, geometryExpressId: BODY_2})).toEqual([])
      // A body whose key matches is answered by it, not by its part.
      const aligned = driftedViewer([])
      expect(resolve(aligned, [PART_A, BODY_1], {includeDescendants: false, geometryExpressId: BODY_1})).toEqual([0])
    })

    it('does the same on the batched render path', () => {
      const view = {
        isBatchedMesh: true,
        instanceOccurrenceIds: [40, 41, 42, 43],
        instanceGeometryIds: [BODY_1, BODY_2, BODY_1, BODY_2],
        occurrencePathToBatchIds: new Map([
          [occurrencePathKey([PART_A, REL, BODY_1]), [0]],
          [occurrencePathKey([PART_A, REL, BODY_2]), [1]],
          [occurrencePathKey([PART_B, REL, BODY_1]), [2]],
          [occurrencePathKey([PART_B, REL, BODY_2]), [3]],
        ]),
      }
      const viewer = makeResolverViewer({traverse: (visit) => visit(view)})
      expect(resolve(viewer, [PART_B, BODY_2], {includeDescendants: false, geometryExpressId: BODY_2})).toEqual([43])
      expect(resolve(viewer, [PART_A], {includeDescendants: true})).toEqual([40, 41])
    })
  })
})


describe('viewer/ShareViewer highlightIfcItem — batched hover', () => {
  const IDENTITY_MAT = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]
  const GREY = {x: 0.8, y: 0.8, z: 0.8, w: 1}
  const HOVER = {r: 1, g: 0, b: 0}

  /** @return {object} conway api stub with one unit-triangle shape at id 999 */
  function unitTriApi() {
    const vertexData = new Float32Array([
      0, 0, 0, 0, 0, 1,
      1, 0, 0, 0, 0, 1,
      0, 1, 0, 0, 0, 1,
    ])
    const indexData = new Uint32Array([0, 1, 2])
    return {
      GetGeometry: (_m, id) => (id === 999 ? {
        GetVertexData: () => id,
        GetIndexData: () => id,
        GetVertexDataSize: () => vertexData.length,
        GetIndexDataSize: () => indexData.length,
      } : null),
      GetVertexArray: () => vertexData,
      GetIndexArray: () => indexData,
    }
  }

  /**
   * A live batched model in the BLSN_007 shape (test-models-private#98): ONE
   * product owning three separately pickable bodies. Distinct translations,
   * since coincident placements of one geometry are deduplicated.
   *
   * @return {object} BatchedMesh with the pick + highlight tables wired
   */
  function noNauoMultibodyModel() {
    const geometries = [0, 1, 2].map((i) => {
      const flatTransformation = IDENTITY_MAT.slice()
      flatTransformation[12] = i * 2
      return {geometryExpressID: 999, flatTransformation, color: GREY}
    })
    const {batches} = flatMeshToBatchedModel(
      [{expressID: 1020254, geometries}], unitTriApi(), 0)
    const mesh = batches[0].mesh
    mesh.instanceParents = batches[0].instanceParents
    mesh.instanceColors = batches[0].instanceColors
    mesh.instanceOccurrenceIds = batches[0].instanceOccurrenceIds
    mesh.capabilities = {expressIdPicking: true, batchedPicking: true}
    return mesh
  }

  /**
   * @param {object} model the batched model to serve as the scene's only model
   * @param {object|null} hit the raycast result castRayIfc should return
   * @return {object} ShareViewer with just the surfaces highlightIfcItem reads
   */
  function makeHoverViewer(model, hit) {
    const viewer = new ShareViewer()
    viewer.context._legacy.castRayIfc = jest.fn(() => hit)
    viewer.IFC.context = {items: {ifcModels: [model]}}
    viewer.isolator = {canBePickedInScene: () => true}
    viewer.selector = {
      getPreselectionMaterial: () => ({color: HOVER}),
      togglePreselectionVisibility: jest.fn(),
    }
    return viewer
  }

  /**
   * @param {object} mesh BatchedMesh
   * @return {Array<boolean>} per batchId, whether it carries the hover colour
   */
  function hoverPainted(mesh) {
    return [0, 1, 2].map((batchId) => {
      const c = mesh.getColorAt(batchId, new Color())
      return c.r > 0.5 && c.g < 0.5
    })
  }

  it('paints only the hovered body, not every body of the shared parent', async () => {
    // The reported bug: hovering any part of BLSN_007 turned the WHOLE model
    // cyan. Its 2,268 bodies share one product_definition_shape, and the hover
    // branch resolved the hit to that parent id
    // (`getPickedItemId` → `instanceParents[batchId]`) and painted every
    // instance under it. The click funnel was already per-instance; hover is a
    // separate path (`viewer.js` mousemove → highlightIfcItem).
    const model = noNauoMultibodyModel()
    // Premise: one parent for all three bodies — otherwise this proves nothing.
    expect(new Set(model.instanceParents).size).toBe(1)

    const viewer = makeHoverViewer(model, {object: model, batchId: 1, faceIndex: 0})
    await ShareViewer.prototype.highlightIfcItem.call(viewer)
    expect(hoverPainted(model)).toEqual([false, true, false])
  })

  it('follows the cursor between bodies of one product', async () => {
    // The per-frame hover dedup used to key on the resolved product id. Every
    // body here resolves to the SAME product, so an id-keyed dedup would treat
    // moving between them as "unchanged" and strand the highlight on the first.
    const model = noNauoMultibodyModel()
    const hit = {object: model, batchId: 0, faceIndex: 0}
    const viewer = makeHoverViewer(model, hit)
    await ShareViewer.prototype.highlightIfcItem.call(viewer)
    expect(hoverPainted(model)).toEqual([true, false, false])

    hit.batchId = 2
    await ShareViewer.prototype.highlightIfcItem.call(viewer)
    expect(hoverPainted(model)).toEqual([false, false, true])
  })

  it('degrades to product-level hover when the batch carries no occurrence ids', async () => {
    // IFC and older cached batched artifacts have no `instanceOccurrenceIds`;
    // there, every instance of the hovered product IS the right granularity.
    const model = noNauoMultibodyModel()
    delete model.instanceOccurrenceIds
    const viewer = makeHoverViewer(model, {object: model, batchId: 1, faceIndex: 0})
    await ShareViewer.prototype.highlightIfcItem.call(viewer)
    expect(hoverPainted(model)).toEqual([true, true, true])
  })

  // A tree row's preview (#2555, interface-shell.md Follow-up Y): the same
  // hover paths, keyed by what the row resolved to.
  describe('previewTreeRow', () => {
    it('previews one body by its occurrence id, and takes it off', () => {
      const model = noNauoMultibodyModel()
      const viewer = makeHoverViewer(model, null)
      // Without the overlay (the recolour it falls back to).
      expect(viewer.previewTreeRow({ids: [model.instanceOccurrenceIds[2]], byOccurrence: true})).toBe(true)
      expect(hoverPainted(model)).toEqual([false, false, true])
      viewer.clearTreeRowPreview()
      expect(hoverPainted(model)).toEqual([false, false, false])
    })

    it('replaces the scene\'s hover, and hands the hover back to the scene\'s next pick', async () => {
      const model = noNauoMultibodyModel()
      const hit = {object: model, batchId: 0, faceIndex: 0}
      const viewer = makeHoverViewer(model, hit)
      await ShareViewer.prototype.highlightIfcItem.call(viewer)
      viewer.previewTreeRow({ids: [model.instanceOccurrenceIds[1]], byOccurrence: true})
      expect(hoverPainted(model)).toEqual([false, true, false])
      // The pointer back on the same body: drawn again, not skipped as the
      // unchanged hover of before the preview.
      await ShareViewer.prototype.highlightIfcItem.call(viewer)
      expect(hoverPainted(model)).toEqual([true, false, false])
      // The row's late clear leaves the scene's hover alone.
      viewer.clearTreeRowPreview()
      expect(hoverPainted(model)).toEqual([true, false, false])
    })

    it('draws through the hover overlay in the look asked, and changes no selection', () => {
      const model = noNauoMultibodyModel()
      const viewer = makeHoverViewer(model, null)
      const setHover = jest.fn(() => true)
      viewer.highlighter = {hoverOverlay: {setHover, clear: jest.fn()}}
      viewer.setSelection = jest.fn()
      viewer.setInstanceSelection = jest.fn()
      expect(viewer.previewTreeRow({ids: [1020254], byOccurrence: false}, 'outline')).toBe(true)
      const [resolve, color, look] = setHover.mock.calls[0]
      expect(look).toBe('outline')
      expect(color).toBe(HOVER)
      expect(resolve()).toEqual([{mesh: model, batchIds: [0, 1, 2]}])
      // Drawn by the overlay: nothing recoloured.
      expect(hoverPainted(model)).toEqual([false, false, false])
      expect(viewer.setSelection).not.toHaveBeenCalled()
      expect(viewer.setInstanceSelection).not.toHaveBeenCalled()
    })

    it('previews nothing for no ids, while walking, or on a model that is not batched', () => {
      const model = noNauoMultibodyModel()
      const viewer = makeHoverViewer(model, null)
      expect(viewer.previewTreeRow({ids: [], byOccurrence: true})).toBe(false)
      expect(viewer.previewTreeRow(null)).toBe(false)
      viewer.setHoverSuspended(true)
      expect(viewer.previewTreeRow({ids: [model.instanceOccurrenceIds[0]], byOccurrence: true})).toBe(false)
      expect(hoverPainted(model)).toEqual([false, false, false])
      const plain = makeHoverViewer(new Group(), null)
      expect(plain.previewTreeRow({ids: [1], byOccurrence: false})).toBe(false)
    })

    // A row entered on one model whose timer fires after an in-app switch
    // attached another (rowHoverPreview.js, "No preview lands on another
    // model").
    it('drops a target resolved for a model it no longer shows', () => {
      const model = noNauoMultibodyModel()
      const viewer = makeHoverViewer(model, null)
      const ids = [model.instanceOccurrenceIds[2]]
      expect(viewer.treeRowPreviewModel()).toBe(model)
      expect(viewer.previewTreeRow({ids, byOccurrence: true, model: {}})).toBe(false)
      expect(hoverPainted(model)).toEqual([false, false, false])
      expect(viewer.previewTreeRow({ids, byOccurrence: true, model})).toBe(true)
      expect(hoverPainted(model)).toEqual([false, false, true])
    })

    it('names its memo\'s generation by the model and its edits', () => {
      const model = noNauoMultibodyModel()
      const viewer = makeHoverViewer(model, null)
      expect(viewer.treeRowPreviewGeneration()).toEqual([model, 0])
    })
  })
})


// Scene-graph models (ADF, OBJ, …) lack `expressIdPicking`, so setSelection
// skips the subset highlight; but the logical selection must still reach
// `getSelectedIds`, which the isolator's H and I read.
describe('viewer/ShareViewer setSelection on a model without expressIdPicking', () => {
  it('still records the selection for getSelectedIds', async () => {
    const model = new Group()
    model.capabilities = {expressIdPicking: false}
    const viewer = makeResolverViewer(model)
    viewer._selectedExpressIds = []
    await ShareViewer.prototype.setSelection.call(viewer, 0, [5])
    // `getSelectedIds` is a class field returning a copy of this array.
    expect(viewer._selectedExpressIds).toEqual([5])
  })
})


describe('viewer/ShareViewer setPreviewSelection', () => {
  // Nothing end-to-end reaches a STEP preview mesh while conway parks its
  // parse-end tick (conway#773), so this is what holds the path and the solid
  // on their way to the preview paint.
  /**
   * @param {Array<object>} meshes preview meshes
   * @param {object} selection the selection material
   * @return {object} a viewer showing a session root that holds them in a load
   *   preview group (layering.md §7 "2a")
   */
  function previewViewer(meshes, selection) {
    const root = createModelRoot()
    const group = new Group()
    group.userData[LOAD_PREVIEW_GROUP_KEY] = true
    meshes.forEach((mesh) => group.add(mesh))
    root.add(group)
    const viewer = Object.create(ShareViewer.prototype)
    viewer.context = {getModelRoot: () => root, getRenderDemand: () => null}
    viewer.selector = {getSelectionMaterial: () => selection}
    return viewer
  }

  /**
   * @param {Array<number>} path
   * @param {number} geometryId
   * @return {object} a STEP preview mesh of part 8
   */
  function stepPreviewMesh(path, geometryId) {
    const mesh = new Mesh(new BufferGeometry(), new MeshBasicMaterial())
    mesh.userData[PREVIEW_EXPRESS_ID_KEY] = 8
    mesh.userData[PREVIEW_OCCURRENCE_PATH_KEY] = path
    mesh.userData[PREVIEW_GEOMETRY_ID_KEY] = geometryId
    return mesh
  }

  it('paints the selected occurrence of a reused part, not every reuse', () => {
    const selection = new MeshBasicMaterial()
    const picked = stepPreviewMesh([10, 20], 30)
    const reuse = stepPreviewMesh([11, 20], 30)
    const viewer = previewViewer([picked, reuse], selection)
    expect(viewer.setPreviewSelection([8], {occurrencePath: [10, 20]})).toBe(1)
    expect(picked.material).toBe(selection)
    expect(reuse.material).not.toBe(selection)
  })

  it('paints only the root-level shell the pick named', () => {
    const selection = new MeshBasicMaterial()
    const picked = stepPreviewMesh([], 31)
    const sibling = stepPreviewMesh([], 30)
    const viewer = previewViewer([picked, sibling], selection)
    expect(viewer.setPreviewSelection([8], {rootGeometryId: 31})).toBe(1)
    expect(picked.material).toBe(selection)
    expect(sibling.material).not.toBe(selection)
  })

  it('narrows the occurrence to the selected body', () => {
    const selection = new MeshBasicMaterial()
    const body = stepPreviewMesh([10], 30)
    const sibling = stepPreviewMesh([10], 31)
    const viewer = previewViewer([body, sibling], selection)
    expect(viewer.setPreviewSelection([10], {occurrencePath: [10], solidExpressId: 30})).toBe(1)
    expect(body.material).toBe(selection)
    expect(sibling.material).not.toBe(selection)
  })
})


describe('viewer/ShareViewer per-instance queries while a load streams (no model yet)', () => {
  // Codex on #2084: a shift-pick of a root-level STEP shell mid-pump toggles
  // through getRootLevelInstances(0), which found no model 0 and answered
  // nothing, so the second shift-pick left the owner selected. Until the model
  // exists the viewer answers from the rows the builder has written
  // (streamingBatchPick.js#streamingTablesModel), with its own code.
  /** @return {object} a viewer with no model 0, showing a session root with one streaming root */
  function streamingViewer() {
    const view = {
      isBatchedMesh: true,
      instanceParents: [8, 100, 3008],
      instanceOccurrenceIds: [40, 41, 42],
      instanceGeometryIds: [1, 2, 3],
      instanceOccurrencePaths: [[], [10, 20], []],
      occurrencePathToBatchIds: new Map([[occurrencePathKey([10, 20]), [1]]]),
    }
    const sessionRoot = createModelRoot()
    const root = new Group()
    root.userData.streamingBatches = {liveTables: () => [view]}
    sessionRoot.add(root)
    const viewer = Object.create(ShareViewer.prototype)
    viewer.IFC = {context: {items: {ifcModels: []}}}
    viewer.context = {getModelRoot: () => sessionRoot}
    return viewer
  }

  it('lists the streaming rows at the root, with their owners', () => {
    expect(ShareViewer.prototype.getRootLevelInstances.call(streamingViewer(), 0))
      .toEqual({
        instanceIds: [40, 42], parentExpressIds: [8, 3008], instanceOwners: [8, 3008], instanceGeometryIds: [1, 3],
      })
  })

  it('resolves an occurrence to the streaming rows at and under it', () => {
    expect(ShareViewer.prototype.getInstanceIdsForOccurrencePath.call(
      streamingViewer(), 0, [10], {includeDescendants: true})).toEqual([41])
  })

  it('answers nothing when nothing streams and there is no model', () => {
    const viewer = Object.create(ShareViewer.prototype)
    viewer.IFC = {context: {items: {ifcModels: []}}}
    viewer.context = {getModelRoot: () => createModelRoot()}
    expect(ShareViewer.prototype.getRootLevelInstances.call(viewer, 0))
      .toEqual({instanceIds: [], parentExpressIds: [], instanceOwners: [], instanceGeometryIds: []})
  })
})


describe('viewer/ShareViewer#attach across viewer rebuilds', () => {
  // layering.md §7 "2a": a session's root outlives the viewer it was shown in
  // (a theme change rebuilds the viewer around the same session), so a
  // disposed viewer's follower must let go of the root, or the next load
  // would drive the disposed viewer's camera and RenderDemand.
  /**
   * @param {object} scene
   * @return {object} a viewer over its own camera, controls and demand fakes
   */
  function viewerWithView(scene) {
    const controls = {
      minDistance: 1, maxDistance: 300,
      fitToSphere: jest.fn(), update: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn(),
      getPosition: (out) => out.set(0, 0, 10), getTarget: (out) => out.set(0, 0, 0),
    }
    const camera = {fov: 45, aspect: 1.5, near: 1, far: 100, updateProjectionMatrix: () => undefined}
    const demand = {
      begin: jest.fn(() => () => undefined), invalidate: jest.fn(), invalidateBackground: jest.fn(),
      runFollowMove: jest.fn((move) => move()), isUserDriving: false,
    }
    const legacy = {getScene: () => scene, ifcCamera: {cameraControls: controls, perspectiveCamera: camera},
      renderDemand: demand, dispose: () => undefined}
    const viewer = Object.create(ShareViewer.prototype)
    viewer.context = new ThreeContext(legacy)
    viewer.IFC = {context: legacy}
    return {viewer, controls, demand}
  }

  it('a disposed viewer\'s camera and demand hear nothing of the next load into the same root', async () => {
    const scene = new Scene()
    const root = createModelRoot()
    const first = viewerWithView(scene)
    first.viewer.attach(root)
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      await first.viewer.dispose()
    } finally {
      console.warn.mockRestore()
    }
    const next = viewerWithView(scene)
    next.viewer.attach(root)

    const load = new ProgressiveLoadSession({root})
    load.notifyBounds(new Box3().setFromCenterAndSize(new Vector3(0, 0, 0), new Vector3(1, 1, 1)))
    load.finish()

    expect(first.demand.begin).not.toHaveBeenCalled()
    expect(first.demand.invalidate).not.toHaveBeenCalled()
    expect(first.controls.fitToSphere).not.toHaveBeenCalled()
    expect(next.demand.begin).toHaveBeenCalledTimes(1)
    expect(next.controls.fitToSphere).toHaveBeenCalledTimes(1)
    // One attachment on the root, the shown viewer's: one listener per event
    // (the follower's four, and the attachment's `modeladd`).
    expect(Object.values(root._listeners).map((listeners) => listeners.length)).toEqual([1, 1, 1, 1, 1])
  })

  it('showing the root again keeps its one attachment rather than adding one', () => {
    const scene = new Scene()
    const root = createModelRoot()
    const {viewer} = viewerWithView(scene)
    viewer.attach(root)
    viewer.attach(root)
    expect(Object.values(root._listeners).map((listeners) => listeners.length)).toEqual([1, 1, 1, 1, 1])
    expect(scene.children.filter((child) => child === root)).toHaveLength(1)
    expect(viewer.context.getModelRoot() === root).toBe(true)
  })

  // open-t200 slice 2e: Sentry's `model_viewer` tag (utils/reportModelOpen.js)
  // says `kept` once the viewer has shown an earlier open's root.
  it('isKeptFor: not for the first root it shows, nor that root again; kept for the next', () => {
    const scene = new Scene()
    const a = createModelRoot()
    const b = createModelRoot()
    const {viewer} = viewerWithView(scene)
    expect(viewer.isKeptFor(a)).toBe(false)
    viewer.attach(a)
    // A's root again: a re-run in the same session (the auth-state effect, an
    // authed retry). A CadView remount makes a new session, so a new root:
    // `kept`, which is right, since a remount comes with another model.
    expect(viewer.isKeptFor(a)).toBe(false)
    expect(viewer.isKeptFor(b)).toBe(true)
    viewer.attach(b)
    expect(viewer.isKeptFor(b)).toBe(true)
  })
})


// open-t200 slice 2c (layering.md §7 "2c–2e"): with one viewer for the page
// a theme change sets the theme's colours on the live viewer, where it used to
// build a new one (Containers/viewerTheme.js#applyThemeInPlace). Each test
// here is one thing the rebuild re-derived from the theme, or the look it
// rebuilt and the theme does not own.
// open-t200 slice 2d: with one viewer for the page the viewer has no idle
// engine, so no manager; a pick on a non-batched mesh asks the picked model's.
describe('viewer/ShareViewer#getPickedItemId with no viewer manager', () => {
  /**
   * @param {object|null} modelManager the picked model's ifcManager
   * @return {{viewer: object, mesh: Mesh}}
   */
  function pickSetup(modelManager) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
    geometry.setAttribute('expressID', new BufferAttribute(new Uint32Array([42, 42, 42]), 1))
    geometry.setIndex([0, 1, 2])
    const mesh = new Mesh(geometry, new MeshBasicMaterial())
    const model = new Group()
    model.add(mesh)
    model.ifcManager = modelManager
    const viewer = Object.create(ShareViewer.prototype)
    viewer.IFC = {loader: {ifcManager: null}, context: {items: {ifcModels: [model]}}}
    return {viewer, mesh}
  }

  it('asks the picked model\'s own manager', () => {
    const {viewer, mesh} = pickSetup({getExpressId: (geom) => geom.id})
    expect(viewer.getPickedItemId({object: mesh, faceIndex: 0})).toBe(mesh.geometry.id)
  })

  it('reads the per-vertex attribute for a model whose manager cannot', () => {
    const {viewer, mesh} = pickSetup({getSpatialStructure: () => null})
    expect(viewer.getPickedItemId({object: mesh, faceIndex: 0})).toBe(42)
  })
})


describe('viewer/ShareViewer theme in place (slice 2c)', () => {
  let clock
  let demand

  beforeEach(() => {
    clock = 10_000
    demand = new RenderDemand({now: () => clock})
    demand.startSession()
    expect(demand.shouldRender()).toBe(true)
    demand.rendered(1)
    clock += 16
    expect(demand.shouldRender()).toBe(false)
  })

  afterEach(() => {
    demand.dispose()
  })

  /** @return {boolean} whether the next frame paints */
  function nextFramePaints() {
    clock += 16
    return demand.shouldRender()
  }

  /**
   * @param {Scene} scene
   * @return {ShareViewer} a viewer over just that scene
   */
  function viewerOver(scene) {
    const viewer = Object.create(ShareViewer.prototype)
    viewer.context = {getScene: () => scene}
    return viewer
  }

  it('sets the background on the scene\'s own Color, and asks for a paint', () => {
    const scene = new Scene()
    scene.background = new Color('#ffffff')
    const color = scene.background
    viewerOver(scene).setBackground('#000000')
    expect(scene.background).toBe(color)
    expect(scene.background.getHexString()).toBe('000000')
    expect(nextFramePaints()).toBe(true)
  })

  it('gives a scene with no background colour one', () => {
    const scene = new Scene()
    viewerOver(scene).setBackground('#123456')
    expect(scene.background.isColor).toBe(true)
    expect(scene.background.getHexString()).toBe('123456')
  })

  it('drops the hover overlay\'s cached frame, which holds the old colour', () => {
    const viewer = viewerOver(new Scene())
    viewer.highlighter = {hoverOverlay: {invalidate: jest.fn()}}
    viewer.setBackground('#000000')
    expect(viewer.highlighter.hoverOverlay.invalidate).toHaveBeenCalledTimes(1)
  })

  it('shows the new colour in the Render panel\'s background control', () => {
    const scene = new Scene()
    scene.background = new Color('#ffffff')
    const viewer = viewerOver(scene)
    const host = document.createElement('div')
    viewer._lookGui = new LightingGui(viewer, host)
    try {
      const swatch = () => host.querySelector('input[type="color"]').value
      expect(swatch()).toBe('#ffffff')
      viewer.setBackground('#336699')
      expect(swatch()).toBe('#336699')
    } finally {
      viewer._lookGui.dispose()
    }
  })

  it('keeps the look: the environment, the post processor and its AO, the current look and the lights', () => {
    const scene = new Scene()
    scene.background = new Color('#ffffff')
    const environment = {isTexture: true}
    scene.environment = environment
    scene.environmentIntensity = 0.75
    const viewer = viewerOver(scene)
    viewer.postProcessor = {setToneMappingForLook: jest.fn(), setAOEnabled: jest.fn()}
    viewer._currentLook = 'flat'
    viewer._envType = 'none'
    const buildEnvironment = jest.spyOn(viewer, '_buildEnvironment')
    viewer.setBackground('#000000')
    expect(scene.environment).toBe(environment)
    expect(scene.environmentIntensity).toBe(0.75)
    expect(buildEnvironment).not.toHaveBeenCalled()
    expect(viewer.postProcessor.setToneMappingForLook).not.toHaveBeenCalled()
    expect(viewer.postProcessor.setAOEnabled).not.toHaveBeenCalled()
    expect(viewer._currentLook).toBe('flat')
    expect(viewer._envType).toBe('none')
  })

  it('sets the highlight on the selection and hover materials already given out, and asks for a paint', () => {
    const viewer = viewerOver(new Scene())
    const selection = new MeshBasicMaterial({color: '#ff0000'})
    const hover = new MeshBasicMaterial({color: '#ff0000'})
    viewer.selector = new Selector({selection: {material: selection}, preselection: {material: hover}})
    viewer.setHighlightColor('#00f0ff')
    expect(selection.color.getHexString()).toBe('00f0ff')
    expect(hover.color.getHexString()).toBe('00f0ff')
    expect(nextFramePaints()).toBe(true)
  })
})


describe('viewer/ShareViewer dispose', () => {
  // open-205 (#2019): a disposed viewer can stay reachable for a while after
  // an in-app model switch (stale React render scopes keep it). On the
  // main-thread engine (`?feature=disableEngineWorker`) its IFC loader shares
  // the IfcAPI, the whole engine and the model's WASM heap, so that stayed
  // alive through `viewer.ifcLoader.ifcManager.ifcAPI` after a switch.
  it('lets the IFC loader\'s engine go, though the viewer stays reachable', async () => {
    const viewer = new ShareViewer()
    const engineRef = giveIfcLoader(viewer)
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      await viewer.dispose()
    } finally {
      console.warn.mockRestore()
    }
    expect(viewer.ifcLoader).toBeNull()
    expect(await isCollected(engineRef)).toBe(true)
  })
})


/**
 * Give the viewer an IFC loader over an engine stand-in that only it holds,
 * the shape ShareViewer's constructor installs (`ifcLoader.ifcManager.ifcAPI`).
 * Its own function so this file's scope never holds the engine.
 *
 * @param {ShareViewer} viewer
 * @return {WeakRef} to the engine
 */
function giveIfcLoader(viewer) {
  const ifcAPI = {models: new Map()}
  viewer.ifcLoader = {ifcManager: {ifcAPI}}
  return new WeakRef(ifcAPI)
}


describe('viewer/ShareViewer the Earth layer\'s ground', () => {
  it('gives the ground back when the Earth guest fails, and doesn\'t ask it again for that model', () => {
    const viewer = new ShareViewer()
    viewer._groundPlane = {visible: false, material: {}}
    viewer._shadowEnabled = true
    viewer._shadowLevel = 1
    const model = new Group()
    const layer = {model, dispose: jest.fn()}
    viewer._earth = layer
    viewer._applyShadowLevel()
    // The Earth is the ground while it shows.
    expect(viewer._groundPlane.visible).toBe(false)
    viewer._dropFailedEarth(layer)
    expect(layer.dispose).toHaveBeenCalledTimes(1)
    expect(viewer._earth).toBeNull()
    expect(viewer._groundPlane.visible).toBe(true)
    // A re-ground of the same model (an attach, a load's end) leaves it off.
    viewer._syncEarth(model)
    expect(viewer._earthFailedFor).toBe(model)
    // A detach and a re-attach of the same root leaves it off too.
    viewer._syncEarth(null)
    viewer._syncEarth(model)
    expect(viewer._earthFailedFor).toBe(model)
    expect(viewer._earth).toBeNull()
    // A stale layer's late failure changes nothing.
    viewer._dropFailedEarth({model: new Group(), dispose: jest.fn()})
    expect(viewer._groundPlane.visible).toBe(true)
  })
})


describe('viewer/ShareViewer the layers control\'s Earth', () => {
  it('hides and shows the Earth, gives the ground back while hidden, and tells its listeners', () => {
    const viewer = new ShareViewer()
    viewer._groundPlane = {visible: false, material: {}}
    viewer._shadowEnabled = true
    viewer._shadowLevel = 1
    const layer = {model: new Group(), credits: [{text: 'OSM'}], setShown: jest.fn(), dispose: jest.fn()}
    viewer._earth = layer
    const listener = jest.fn()
    const unsubscribe = viewer.onEarthChange(listener)
    viewer._emitEarth()
    const shownState = viewer.earthState()
    expect(shownState).toEqual({available: true, shown: true, credits: [{text: 'OSM'}]})
    // The same object until something changes (a useSyncExternalStore snapshot).
    expect(viewer.earthState()).toBe(shownState)

    viewer.setEarthShown(false)
    expect(layer.setShown).toHaveBeenLastCalledWith(false)
    expect(viewer._groundPlane.visible).toBe(true)
    expect(viewer.earthState()).toEqual({available: true, shown: false, credits: [{text: 'OSM'}]})
    expect(viewer.earthState()).not.toBe(shownState)

    viewer.setEarthShown(true)
    expect(layer.setShown).toHaveBeenLastCalledWith(true)
    expect(viewer._groundPlane.visible).toBe(false)
    expect(listener).toHaveBeenCalledTimes(3)

    // A failed guest takes the control away.
    viewer._dropFailedEarth(layer)
    expect(viewer.earthState().available).toBe(false)
    unsubscribe()
    viewer.setEarthShown(false)
    expect(listener).toHaveBeenCalledTimes(4)
  })
})
