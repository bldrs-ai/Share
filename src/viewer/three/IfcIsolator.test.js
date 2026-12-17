/* eslint-disable no-magic-numbers */
// Tests for the pure-logic predicates in IfcIsolator. The class is
// tightly coupled to the Three.js scene for most of its methods, but
// `canBePickedInScene`, `canBeHidden`, and `flattenChildren` (integer
// branch) are pure lookups against internal arrays/maps — testable
// without a real scene.
//
// The `flattenChildren(stringLabel)` branch calls `useStore` to find
// element types, so those tests are skipped here.
//
// `_subsetMeshes` / `_addSubsetToScene` / `_removeSubsetFromScene` are
// the Conway-direct surface area (Mesh[] return shape). Tested below
// with real `Group` / `Mesh` instances against the stubbed context.

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
} from 'three'
import {applyVisibilityHash, writeVisibilityHash} from '../../Components/Residency/visibilityHash'
import IfcIsolator from './IfcIsolator'
import {storeStatePort} from '../../store/statePort'
import {createModelRoot} from '../../model/loadEvents'


// Mock the heavy dependencies so the constructor doesn't crash.
// (Slice 5d.4 dropped the dead `web-ifc-viewer/dist/components` mock —
// IfcIsolator no longer imports the fork.)
jest.mock('../ShareViewer', () => ({}))
jest.mock('postprocessing', () => ({
  BlendFunction: {SCREEN: 1},
}))

// Mock useStore (used by flattenChildren's string branch and other
// methods). We only need it to not crash during construction.
jest.mock('../../store/useStore', () => ({
  __esModule: true,
  default: {
    getState: jest.fn(() => ({elementTypesMap: []})),
    subscribe: jest.fn(),
    setState: jest.fn(),
  },
}))


/**
 * Build a minimally-viable IfcIsolator by injecting stubs for the
 * context and viewer the constructor depends on.
 *
 * @param {object} [overrides]
 * @return {IfcIsolator}
 */
function makeIsolator(overrides = {}) {
  const scene = overrides.scene ?? {add: jest.fn(), remove: jest.fn()}
  const pickable = overrides.pickable ?? []
  const context = {
    getScene: () => scene,
    getModelRoot: () => overrides.modelRoot ?? null,
    getPickableModels: () => pickable,
    getClippingPlanes: () => [],
    renderer: {
      update: jest.fn(),
    },
    items: {pickableIfcModels: []},
  }
  const viewer = {
    postProcessor: {
      createOutlineEffect: jest.fn(() => ({setSelection: jest.fn()})),
    },
    IFC: {selector: {selection: {unpick: jest.fn()}, preselection: {unpick: jest.fn()}}},
    setSelection: jest.fn(),
    setInstanceSelection: jest.fn(),
    getSelectedIds: jest.fn(() => []),
    highlighter: {setHighlighted: jest.fn()},
    _clearPreselectionForAllModels: jest.fn(),
    _clearConwaySelectionSubsets: jest.fn(),
  }
  const isolator = new IfcIsolator(context, viewer)
  // The state the viewer hands the isolator at attach (layering.md §4.6): the
  // store, here its mock, which the tests below set and read.
  isolator.setStatePort(storeStatePort)
  return isolator
}


/**
 * @param {IfcIsolator} iso
 * @param {number} nodeId a NavTree row id
 * @return {boolean} whether any occurrence under that row is hidden
 */
function hasHiddenRow(iso, nodeId) {
  return [...iso.hiddenOccurrencePaths.values()].some((entry) => entry.nodeId === nodeId)
}


describe('viewer/three/IfcIsolator', () => {
  // A selection made on a load's preview, or the I and H keys while the next
  // model loads into the one viewer for the page (open-t200 slice 2e), reach
  // the isolator before setModel. Each must do nothing: going on set the
  // isolation flags and then threw building a subset over no model (Opus
  // review of #2438).
  describe('with no model yet', () => {
    it('isolates and hides nothing, and leaves the isolation flags off', () => {
      const iso = makeIsolator()
      iso.viewer.getSelectedIds.mockReturnValue([42])
      expect(iso.ifcModel ?? null).toBeNull()
      expect(() => iso.toggleIsolationMode()).not.toThrow()
      expect(() => iso.isolateElementsById([42])).not.toThrow()
      expect(() => iso.isolateOccurrences([{nodeId: 7, occurrencePath: [7]}])).not.toThrow()
      expect(iso.tempIsolationModeOn).toBe(false)
      expect(iso.isolatedIds).toEqual([])
      expect(() => iso.hideSelectedElements()).not.toThrow()
      expect(iso.hiddenIds).toEqual([])
    })
  })

  describe('canBePickedInScene', () => {
    /**
     * Put element rules on an isolator with no model (#2546): the rule set
     * is the truth, and `hiddenIds` its derived answer.
     *
     * @param {object} iso
     * @param {object} rules
     * @param {Array<number>} [rules.hide]
     * @param {Array<number>|null} [rules.isolate]
     */
    function withRules(iso, {hide = [], isolate = null}) {
      iso._elementRules = {rules: new Map(hide.map((id) => [id, 'hide'])), isolation: isolate ? new Set(isolate) : null}
      if (isolate) {
        iso.tempIsolationModeOn = true
        iso.isolatedIds = isolate
      }
      iso._refreshVisibility()
    }

    it('returns true for an element that is not hidden', () => {
      const iso = makeIsolator()
      withRules(iso, {hide: [10, 20]})
      expect(iso.canBePickedInScene(30)).toBe(true)
    })

    it('returns false for a hidden element', () => {
      const iso = makeIsolator()
      withRules(iso, {hide: [10, 20]})
      expect(iso.canBePickedInScene(10)).toBe(false)
    })

    it('in temp isolation mode, requires the element to be both non-hidden AND isolated', () => {
      const iso = makeIsolator()
      withRules(iso, {isolate: [42]})

      expect(iso.canBePickedInScene(42)).toBe(true) // isolated, not hidden
      expect(iso.canBePickedInScene(99)).toBe(false) // not isolated
    })

    it('in temp isolation mode, hidden elements are still rejected even if isolated', () => {
      const iso = makeIsolator()
      withRules(iso, {hide: [42], isolate: [42]})

      expect(iso.canBePickedInScene(42)).toBe(false)
    })

    // #2546: the isolated element's subtree follows its show rule, and a
    // part hidden inside it is not.
    it('in temp isolation mode, a part of the isolated element is pickable unless hidden', () => {
      const iso = makeIsolator()
      iso.spatialStructure = {42: [43, 44]}
      withRules(iso, {hide: [44], isolate: [42]})
      expect(iso.canBePickedInScene(43)).toBe(true)
      expect(iso.canBePickedInScene(44)).toBe(false)
    })

    // A container selected in the tree reaches the isolator as itself plus
    // every part under it (`Containers/selection.js`). The isolation's show
    // rules go on the top-most of them only, or each part would carry its
    // own show, nearer than a hide made later on a container between them
    // (review of #2604).
    it('isolating an element with its parts listed leaves a later hide of a container inside it in charge', () => {
      const iso = makeIsolator()
      iso.ifcModel = {}
      iso.initTemporaryIsolationSubset = jest.fn()
      iso.spatialStructure = {1: [10], 10: [11, 12]}
      iso.visualElementsIds = [11, 12]

      iso.isolateElementsById([1, 10, 11, 12])
      expect(iso.canBePickedInScene(11)).toBe(true)
      // The glasses and the store still name everything isolated.
      expect(iso.isolatedIds).toEqual([1, 10, 11, 12])

      iso._addElementHideRules([10])
      expect(iso.canBePickedInScene(11)).toBe(false)
      expect(iso.canBePickedInScene(12)).toBe(false)
    })

    // H on that tree selection puts one hide on the container and keeps the
    // selection; I straight after names the parts too, none of which has a
    // rule of its own. The container's hide, inside the isolation, hides
    // them: the isolation would draw nothing at all, and is refused, as
    // isolating a hidden element always was (review of #2604). Since round
    // 4 the refusal is decided on what the isolation would draw, so the
    // second isolation needs an element with geometry outside the hidden
    // container (20) to go on; isolating the site over a hidden container
    // and nothing else draws nothing either.
    it('refuses to isolate a hidden element named with its parts', () => {
      const iso = makeIsolator()
      iso.ifcModel = {}
      iso.initTemporaryIsolationSubset = jest.fn()
      iso.spatialStructure = {1: [10, 20], 10: [11, 12]}
      iso.visualElementsIds = [11, 12, 20]

      iso._addElementHideRules([10, 11, 12])
      iso.isolateElementsById([10, 11, 12])
      expect(iso.tempIsolationModeOn).toBe(false)
      expect(iso.initTemporaryIsolationSubset).not.toHaveBeenCalled()

      // With something drawn under the site, it isolates.
      iso.isolateElementsById([10, 11, 12, 1])
      expect(iso.tempIsolationModeOn).toBe(true)
      expect(iso.canBePickedInScene(20)).toBe(true)
      expect(iso.canBePickedInScene(11)).toBe(false)
    })
  })


  describe('canBeHidden', () => {
    it('returns true if the element is in visualElementsIds', () => {
      const iso = makeIsolator()
      iso.visualElementsIds = [1, 2, 3]
      expect(iso.canBeHidden(2)).toBe(true)
    })

    it('returns true if the element is a key in spatialStructure', () => {
      const iso = makeIsolator()
      iso.spatialStructure = {10: [11, 12], 20: []}
      expect(iso.canBeHidden(10)).toBe(true)
    })

    it('returns false if the element is in neither set', () => {
      const iso = makeIsolator()
      iso.visualElementsIds = [1]
      iso.spatialStructure = {10: []}
      expect(iso.canBeHidden(999)).toBe(false)
    })

    // TODO: canBeHidden uses string coercion via Object.keys().includes
    // (`\`${elementId}\``). This means canBeHidden(10) matches
    // spatialStructure['10']. In the integer branch of flattenChildren
    // the lookup is `this.spatialStructure[elementId]` which in JS also
    // coerces to string. Consistent but potentially confusing if IDs are
    // ever mixed int/string. Refactor target: pick one and normalize.
    it('coerces elementId to string when checking spatialStructure keys', () => {
      const iso = makeIsolator()
      iso.spatialStructure = {10: []}
      // int 10 matches string key "10"
      expect(iso.canBeHidden(10)).toBe(true)
    })
  })


  // ----------------------------------------------------------------
  // Conway-direct subset shape — Mesh[] return from createSubset.
  // ----------------------------------------------------------------


  describe('_subsetMeshes', () => {
    it('returns [] for null / undefined / empty array', () => {
      const iso = makeIsolator()
      expect(iso._subsetMeshes(null)).toEqual([])
      expect(iso._subsetMeshes(undefined)).toEqual([])
      expect(iso._subsetMeshes([])).toEqual([])
    })

    it('wraps a single Mesh in a one-element array', () => {
      const iso = makeIsolator()
      const m = new Mesh()
      expect(iso._subsetMeshes(m)).toEqual([m])
    })

    it('returns the array as-is for Mesh[] input', () => {
      const iso = makeIsolator()
      const a = new Mesh()
      const b = new Mesh()
      expect(iso._subsetMeshes([a, b])).toEqual([a, b])
    })
  })


  describe('_addSubsetToScene / _removeSubsetFromScene', () => {
    /**
     * @return {{scene: Group, pickable: Array, iso: IfcIsolator}}
     */
    function setup() {
      const scene = new Group()
      const pickable = []
      const iso = makeIsolator({scene, pickable})
      return {scene, pickable, iso}
    }

    it('adds and removes a single Mesh — wit-three return shape', () => {
      const {scene, pickable, iso} = setup()
      const m = new Mesh()
      iso._addSubsetToScene(m)
      expect(scene.children).toContain(m)
      expect(pickable).toEqual([m])
      iso._removeSubsetFromScene(m)
      expect(scene.children).not.toContain(m)
      expect(pickable).toEqual([])
    })

    it('adds and removes a Mesh[] — Conway-direct return shape', () => {
      const {pickable, iso} = setup()
      const a = new Mesh()
      const b = new Mesh()
      iso._addSubsetToScene([a, b])
      expect(pickable).toEqual([a, b])
      iso._removeSubsetFromScene([a, b])
      expect(pickable).toEqual([])
    })

    it('lifts subsets parented under a sub-Group to scene root', () => {
      // Cache-hit Conway-direct case: `attachInstanceMapSubsets`
      // parents the subset under its source mesh's parent — the
      // ifcModel Group. By the time `_addSubsetToScene` runs, the
      // isolator has just removed that Group from the scene, so a
      // subset that stays under it would be invisible (detached
      // subtree). Use `scene.attach` to lift it to the scene root
      // with world transform preserved.
      const {scene, pickable, iso} = setup()
      const innerGroup = new Group()
      scene.add(innerGroup)
      const m = new Mesh()
      innerGroup.add(m)
      iso._addSubsetToScene(m)
      expect(m.parent).toBe(scene)
      expect(innerGroup.children).not.toContain(m)
      expect(pickable).toEqual([m])
    })

    it('lifts subsets parented under a DETACHED Group to scene root (the H bug fix)', () => {
      // The exact ordering that hit the original H-toggle bug:
      //   1. Group is in scene with original children.
      //   2. Isolator removes Group → Group.parent = null (detached).
      //   3. `attachInstanceMapSubsets` creates subsets and parents
      //      them under each source mesh's parent (the now-detached
      //      Group).
      //   4. `_addSubsetToScene` must rescue them to scene root,
      //      otherwise they render nowhere.
      const {scene, pickable, iso} = setup()
      const detachedGroup = new Group()
      const m = new Mesh()
      detachedGroup.add(m)
      // detachedGroup is NOT in scene; m's parent is detachedGroup.
      iso._addSubsetToScene(m)
      expect(m.parent).toBe(scene)
      expect(pickable).toEqual([m])
    })

    it('removes by reference, not pop() — safe when other models intervene', () => {
      // After `_addSubsetToScene(a)`, suppose another loader pushes `x`
      // onto pickable. `_removeSubsetFromScene(a)` must still find and
      // remove `a` without disturbing `x`.
      const {pickable, iso} = setup()
      const a = new Mesh()
      const x = new Mesh()
      iso._addSubsetToScene(a)
      pickable.push(x)
      iso._removeSubsetFromScene(a)
      expect(pickable).toEqual([x])
    })

    it('tolerates pickable not containing the mesh on remove', () => {
      const {scene, iso} = setup()
      const m = new Mesh()
      scene.add(m)
      // Pickable was never primed for this mesh.
      expect(() => iso._removeSubsetFromScene(m)).not.toThrow()
      expect(scene.children).not.toContain(m)
    })
  })


  describe('setModel — hierarchical (cache-hit Conway-direct) shape', () => {
    /**
     * Stub ifcManager.getSpatialStructure so setModel doesn't crash
     * on the spatial-collection step.
     *
     * @return {object}
     */
    function makeFakeManager() {
      return {
        getSpatialStructure: jest.fn(() => Promise.resolve({
          expressID: 1,
          children: [],
        })),
      }
    }

    it('reads expressIDs from a single-Mesh model via geometry attribute', () => {
      const iso = makeIsolator()
      const geom = new BufferGeometry()
      geom.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
      geom.setAttribute('expressID', new BufferAttribute(new Uint32Array([10, 20, 30]), 1))
      const model = new Mesh(geom, new MeshBasicMaterial())
      model.ifcManager = makeFakeManager()
      return iso.setModel(model).then(() => {
        expect(iso.visualElementsIds.sort()).toEqual([10, 20, 30])
      })
    })

    it('unions expressIDs across child Meshes for a Group model', () => {
      const iso = makeIsolator()
      const root = new Group()
      // Child Mesh 1 — expressIDs 10, 20
      const g1 = new BufferGeometry()
      g1.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
      g1.setAttribute('expressID', new BufferAttribute(new Uint32Array([10, 10, 20]), 1))
      root.add(new Mesh(g1, new MeshBasicMaterial()))
      // Child Mesh 2 — expressIDs 20, 30, 40 (20 overlaps with child 1)
      const g2 = new BufferGeometry()
      g2.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
      g2.setAttribute('expressID', new BufferAttribute(new Uint32Array([20, 30, 40]), 1))
      root.add(new Mesh(g2, new MeshBasicMaterial()))
      root.ifcManager = makeFakeManager()
      return iso.setModel(root).then(() => {
        expect(iso.visualElementsIds.sort((a, b) => a - b)).toEqual([10, 20, 30, 40])
      })
    })

    it('unions expressIDs from a BatchedMesh model via instanceParents', () => {
      const iso = makeIsolator()
      // A BatchedMesh has a `.geometry` (its packed buffer) but no
      // per-vertex expressID — the IDs live in `instanceParents`. The
      // batched branch must win over the geometry-attribute branch.
      const geom = new BufferGeometry()
      geom.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
      const model = new Mesh(geom, new MeshBasicMaterial())
      model.isBatchedMesh = true
      model.instanceParents = new Uint32Array([100, 100, 200, 300])
      model.ifcManager = makeFakeManager()
      return iso.setModel(model).then(() => {
        expect(iso.visualElementsIds.sort((a, b) => a - b)).toEqual([100, 200, 300])
      })
    })

    it('skips Group children without an expressID attribute', () => {
      const iso = makeIsolator()
      const root = new Group()
      // Mesh with attribute.
      const g1 = new BufferGeometry()
      g1.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
      g1.setAttribute('expressID', new BufferAttribute(new Uint32Array([5]), 1))
      root.add(new Mesh(g1, new MeshBasicMaterial()))
      // Mesh without attribute.
      const g2 = new BufferGeometry()
      g2.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
      root.add(new Mesh(g2, new MeshBasicMaterial()))
      root.ifcManager = makeFakeManager()
      return iso.setModel(root).then(() => {
        expect(iso.visualElementsIds).toEqual([5])
      })
    })

    it('populates spatialStructure from the model\'s OWN getSpatialStructure (cache-hit GLB)', () => {
      // Cache-hit GLB models expose their spatial tree as an own closure and
      // have no `ifcManager` spatial method. Without honoring that, the
      // isolator's spatialStructure stays empty and canBeHidden returns false
      // for every node — so the NavTree renders no hide/eye icons on reload.
      const iso = makeIsolator()
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
      // Per-vertex ids are the geometry owner (product_definition_shape for
      // STEP): 900. The tree node ids (NAUO) are different: 5, 6.
      g.setAttribute('expressID', new BufferAttribute(new Uint32Array([900, 900, 900]), 1))
      const model = new Mesh(g, new MeshBasicMaterial())
      // Own method (hasOwnProperty true), no ifcManager — the cache-hit shape.
      // Node 6 is an assembly (has a child); leaves aren't hidable, matching the
      // NavTree showing eyes on assemblies, not leaf parts.
      model.getSpatialStructure = jest.fn(() => Promise.resolve({
        expressID: 5,
        children: [{expressID: 6, children: [{expressID: 7, children: []}]}],
      }))
      return iso.setModel(model).then(() => {
        expect(model.getSpatialStructure).toHaveBeenCalled()
        // The assembly NAUO node id (6) isn't a geometry owner id, so it's
        // hidable only via the spatial structure — which must now be populated.
        expect(iso.canBeHidden(6)).toBe(true)
        expect(iso.canBeHidden(900)).toBe(true)
      })
    })

    // open-t200 slice 2d (#2315): the isolator outlives its models under one
    // viewer, and collectSpatialElementsId only adds.
    it('reads the spatial structure afresh for each model', async () => {
      const iso = makeIsolator()
      /**
       * @param {number} rootId
       * @return {Mesh} a cache-hit shaped model whose tree is one assembly
       */
      const modelWithTree = (rootId) => {
        const g = new BufferGeometry()
        g.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
        g.setAttribute('expressID', new BufferAttribute(new Uint32Array([rootId, rootId, rootId]), 1))
        const model = new Mesh(g, new MeshBasicMaterial())
        model.getSpatialStructure = () => Promise.resolve({expressID: rootId, children: [{expressID: rootId + 1, children: []}]})
        return model
      }
      await iso.setModel(modelWithTree(100))
      await iso.setModel(modelWithTree(200))
      expect(Object.keys(iso.spatialStructure)).toEqual(['200'])
    })
  })


  // ----------------------------------------------------------------
  // Integration: full isolate / hide / reveal flows against a model
  // wired with `attachInstanceMapSubsets`. Reproduces the cache-hit
  // Conway-direct shape (ifcModel = Group, children = per-material
  // Meshes with `instanceMap`). The cache-miss single-Mesh shape is
  // a degenerate special case of this — covered by the
  // `_addSubsetToScene`/`_removeSubsetFromScene` tests above.
  //
  // Tracks `expressID` granularity at parent-IFC-product level (one
  // PlacedGeometry per product, three products, two child Meshes for
  // material variety). Each test sets up a fresh scene + isolator
  // and asserts the post-operation invariants on (a) what's in the
  // scene, (b) what's in `pickableModels`, (c) the isolator's
  // internal slot state.
  // ----------------------------------------------------------------
  describe('isolate / hide / reveal combinations (cache-hit Conway-direct)', () => {
    // Lazy-loaded inside `beforeAll` because `attachInstanceMapSubsets`
    // touches three.js internals that need the module-scope imports.
    let attachInstanceMapSubsets
    let instanceMapFromOrderedPlacedRanges
    beforeAll(() => {
      attachInstanceMapSubsets = require('../../model/elementSubsets').attachInstanceMapSubsets
      instanceMapFromOrderedPlacedRanges = require('../../model/IfcInstanceMap').instanceMapFromOrderedPlacedRanges
    })

    /**
     * Build a Group containing two child Meshes, each with its own
     * instanceMap covering different parent IFC products. Matches the
     * cache-hit Conway-direct shape: one mesh per material group.
     *
     *   childMesh1: parents [100, 200] (1 instance each, 1 tri each)
     *   childMesh2: parents [300]      (1 instance, 1 tri)
     *
     * Total visualElementsIds = [100, 200, 300].
     *
     * @return {{model: Group, c1: Mesh, c2: Mesh}}
     */
    function makeHierarchicalModel() {
      const c1 = makeChildMesh([
        {parentExpressId: 100, triangleCount: 1},
        {parentExpressId: 200, triangleCount: 1},
      ])
      const c2 = makeChildMesh([
        {parentExpressId: 300, triangleCount: 1},
      ])
      const model = new Group()
      model.add(c1, c2)
      attachInstanceMapSubsets(model, null)
      return {model, c1, c2}
    }


    /**
     * @param {Array<{parentExpressId: number, triangleCount: number}>} ranges
     * @return {Mesh}
     */
    function makeChildMesh(ranges) {
      const totalTri = ranges.reduce((n, r) => n + r.triangleCount, 0)
      const geom = new BufferGeometry()
      // Three vertices per triangle, sequential index.
      geom.setAttribute('position', new BufferAttribute(new Float32Array(totalTri * 9), 3))
      const indexArr = new Uint32Array(totalTri * 3)
      for (let i = 0; i < indexArr.length; i++) {
        indexArr[i] = i
      }
      geom.setIndex(new BufferAttribute(indexArr, 1))
      const mesh = new Mesh(geom, new MeshBasicMaterial())
      mesh.instanceMap = instanceMapFromOrderedPlacedRanges(ranges, {geometry: geom})
      return mesh
    }


    /**
     * @return {{scene: Group, pickable: Array, iso: IfcIsolator, model: Group}}
     */
    function setupIsolatorWithModel() {
      const scene = new Group()
      const pickable = []
      const iso = makeIsolator({scene, pickable})
      const {model} = makeHierarchicalModel()
      scene.add(model)
      pickable.push(model)
      // Seed isolator state — bypass the full `setModel` flow (which
      // requires a stubbed `ifcManager.getSpatialStructure`).
      iso.ifcModel = model
      iso.visualElementsIds = [100, 200, 300]
      iso.spatialStructure = {}
      return {scene, pickable, iso, model}
    }

    it('isolate-on (initTemporaryIsolationSubset) shows only the isolated parents', () => {
      const {scene, pickable, iso, model} = setupIsolatorWithModel()
      iso.initTemporaryIsolationSubset([100])
      // Model is detached.
      expect(scene.children).not.toContain(model)
      expect(pickable).not.toContain(model)
      // Isolation subsets are now scene children.
      const subsetMeshes = iso._subsetMeshes(iso.isolationSubset)
      expect(subsetMeshes.length).toBeGreaterThan(0)
      for (const m of subsetMeshes) {
        expect(m.parent).toBe(scene)
        expect(pickable).toContain(m)
      }
    })

    it('hide-then-isolate cycle leaves the model visible via subsets, not orphaned', () => {
      // The exact flow the user reported. Pre-fix: subsets stayed
      // parented under the detached Group → invisible. Post-fix:
      // scene.attach lifts them to the scene root.
      const {scene, pickable, iso} = setupIsolatorWithModel()
      // Step 1: hide element 100.
      iso.hiddenIds = [100]
      const toBeShown = iso.visualElementsIds.filter((e) => !iso.hiddenIds.includes(e))
      iso.initHideOperationsSubset(toBeShown)
      const hideSubsets = iso._subsetMeshes(iso.unhiddenSubset)
      expect(hideSubsets.length).toBeGreaterThan(0)
      for (const m of hideSubsets) {
        expect(m.parent).toBe(scene)
      }
      // Step 2: isolate element 300 (toggle resets hide first via
      // initTemporaryIsolationSubset — but we test the entry path).
      iso.initTemporaryIsolationSubset([300])
      const isoSubsets = iso._subsetMeshes(iso.isolationSubset)
      for (const m of isoSubsets) {
        expect(m.parent).toBe(scene)
        expect(pickable).toContain(m)
      }
      // Hide subsets are no longer tracked / in scene (replaced by
      // isolation under the same customID — wins via removePrevious).
      for (const m of hideSubsets) {
        expect(m.parent).not.toBe(scene)
      }
    })


    /**
     * Count triangles across a subset (single Mesh or Mesh[]).
     *
     * @param {object} iso
     * @param {Mesh|Mesh[]|null} subset
     * @return {number}
     */
    function countTriangles(iso, subset) {
      const meshes = iso._subsetMeshes(subset)
      let total = 0
      for (const m of meshes) {
        const idx = m.geometry?.getIndex?.()
        if (idx) {
          total += idx.count / 3
        }
      }
      return total
    }


    it('hide subset CONTAINS the to-be-shown elements (not the hidden one)', () => {
      // Content-level regression gate. The earlier "H acts like
      // isolate" report turned out to be the cache-hit Group case:
      // subsets stayed under the detached Group and rendered as
      // nothing; the only thing visible was the selection overlay
      // on the would-be-hidden element, mimicking isolation. This
      // test counts triangles in the subset to confirm the SHOWN
      // elements are present — not just that the subset is in the
      // scene tree.
      //
      // Fixture: 3 parents [100, 200, 300] × 1 tri each across two
      // child Meshes (childMesh1 owns 100+200, childMesh2 owns 300).
      // Hide 100 → subset must contain 2 tris (200 + 300), NOT 1
      // (which would mean it contained only 100, i.e. the inverse).
      const {iso} = setupIsolatorWithModel()
      iso.hiddenIds = [100]
      const toBeShown = iso.visualElementsIds.filter((e) => !iso.hiddenIds.includes(e))
      iso.initHideOperationsSubset(toBeShown)
      expect(countTriangles(iso, iso.unhiddenSubset)).toBe(2)
    })


    it('hide subset triangle count matches toBeShown.length × tris-per-parent', () => {
      // 3 parents, 1 tri each → total 3.
      // Hide 1, expect 2 tris.
      // Hide 2, expect 1 tri.
      // Hide 3 (all), expect 0 tris.
      const {iso} = setupIsolatorWithModel()
      for (const hidden of [[100], [100, 200], [100, 200, 300]]) {
        iso.hiddenIds = hidden
        const toBeShown = iso.visualElementsIds.filter((e) => !hidden.includes(e))
        iso.initHideOperationsSubset(toBeShown)
        expect(countTriangles(iso, iso.unhiddenSubset)).toBe(toBeShown.length)
      }
    })


    it('isolate subset CONTAINS the isolated elements only', () => {
      // Symmetric check for isolate — must contain JUST the isolated
      // element(s).
      const {iso} = setupIsolatorWithModel()
      iso.initTemporaryIsolationSubset([100])
      expect(countTriangles(iso, iso.isolationSubset)).toBe(1)
      iso.initTemporaryIsolationSubset([100, 200])
      expect(countTriangles(iso, iso.isolationSubset)).toBe(2)
    })

    it('reveal subsets attach to the scene root (not the detached Group)', () => {
      const {scene, iso} = setupIsolatorWithModel()
      // Enter hide mode first so the reveal has something to render.
      iso.hiddenIds = [100, 200]
      const toBeShown = iso.visualElementsIds.filter((e) => !iso.hiddenIds.includes(e))
      iso.initHideOperationsSubset(toBeShown)
      // Reveal: should show ghosts of hidden elements.
      iso.toggleRevealHiddenElements()
      expect(iso.revealHiddenElementsMode).toBe(true)
      const revealMeshes = iso._subsetMeshes(iso.revealedElementsSubset)
      expect(revealMeshes.length).toBeGreaterThan(0)
      for (const m of revealMeshes) {
        expect(m.parent).toBe(scene)
      }
    })

    it('unhide-all restores the original model to the scene', () => {
      const {scene, pickable, iso, model} = setupIsolatorWithModel()
      // Hide an element.
      iso.hiddenIds = [100]
      const toBeShown = iso.visualElementsIds.filter((e) => !iso.hiddenIds.includes(e))
      iso.initHideOperationsSubset(toBeShown)
      expect(scene.children).not.toContain(model)
      // Unhide all.
      iso.unHideAllElements()
      expect(scene.children).toContain(model)
      expect(pickable).toContain(model)
      expect(iso.unhiddenSubset).toBeNull()
      expect(iso.hiddenIds).toEqual([])
    })

    // layering.md §7 "2a": the model lives under its session's root, and a
    // hide that detached it must put it back there, not loose in the scene,
    // where a fit with no target (the root) would no longer find it.
    it('unhide-all restores the model under its session root, not loose in the scene', () => {
      const scene = new Group()
      const root = createModelRoot()
      scene.add(root)
      const pickable = []
      const iso = makeIsolator({scene, pickable, modelRoot: root})
      const {model} = makeHierarchicalModel()
      root.add(model)
      pickable.push(model)
      iso.ifcModel = model
      iso.visualElementsIds = [100, 200, 300]
      iso.spatialStructure = {}
      iso.hiddenIds = [100]
      iso.initHideOperationsSubset([200, 300])
      expect(model.parent === null).toBe(true)
      iso.unHideAllElements()
      expect(model.parent === root).toBe(true)
      expect(scene.children.includes(model)).toBe(false)
    })

    it('hideOccurrence hides one occurrence\'s instances, leaving the reused part\'s siblings', () => {
      // One product (100) reused across 3 occurrences: instances 0, 1, 2.
      // Hiding occurrence instance 1 must leave 2 triangles (instances 0, 2)
      // in the reveal — the "H hides both / eye does nothing" bug was that
      // hiding by the shared product id removed all three.
      const scene = new Group()
      const pickable = []
      const iso = makeIsolator({scene, pickable})
      const child = makeChildMesh([
        {parentExpressId: 100, triangleCount: 1},
        {parentExpressId: 100, triangleCount: 1},
        {parentExpressId: 100, triangleCount: 1},
      ])
      const model = new Group()
      model.add(child)
      attachInstanceMapSubsets(model, null)
      scene.add(model)
      pickable.push(model)
      iso.ifcModel = model
      iso.visualElementsIds = [100]
      iso.spatialStructure = {}

      const useStore = require('../../store/useStore').default
      iso.hideOccurrence(6, [1])
      expect(hasHiddenRow(iso, 6)).toBe(true)
      // Store keyed by the NAUO node id so the NavTree eye toggles.
      expect(useStore.setState).toHaveBeenLastCalledWith(
        {hiddenElements: {6: true}, hiddenOccurrenceKeys: {'#6': true}})
      expect(scene.children).not.toContain(model) // full model swapped for reveal
      expect(countTriangles(iso, iso.unhiddenSubset)).toBe(2) // instances 0 + 2

      // Unhiding the only hidden occurrence restores the full model.
      iso.unHideOccurrence(6)
      expect(hasHiddenRow(iso, 6)).toBe(false)
      expect(scene.children).toContain(model)
      expect(iso.unhiddenSubset).toBeNull()
      expect(useStore.setState).toHaveBeenLastCalledWith({hiddenElements: {}, hiddenOccurrenceKeys: {}})
    })

    it('hideSelectedElements hides one body of a no-NAUO multibody product (conway#628)', () => {
      // BLSN_007 (test-models-private#98): one product, no NAUOs, named bodies
      // whose occurrence path is their own express id. Every body shares the
      // product_definition_shape (100 here), so the product-type hide below
      // would vanish the whole hull; the H key must take the occurrence branch
      // and remove just the selected body's instance.
      const scene = new Group()
      const pickable = []
      const iso = makeIsolator({scene, pickable})
      const child = makeChildMesh([
        {parentExpressId: 100, triangleCount: 1,
          occurrencePath: [367733], geometryExpressId: 367733},
        {parentExpressId: 100, triangleCount: 1,
          occurrencePath: [367891], geometryExpressId: 367891},
        {parentExpressId: 100, triangleCount: 1,
          occurrencePath: [368002], geometryExpressId: 368002},
      ])
      const model = new Group()
      model.add(child)
      attachInstanceMapSubsets(model, null)
      scene.add(model)
      pickable.push(model)
      iso.ifcModel = model
      iso.visualElementsIds = [100]
      iso.spatialStructure = {}
      // Resolve through the mesh's own occurrence tables, the same join
      // ShareViewer.getInstanceIdsForOccurrencePath makes (unit-tested against
      // this shape in ShareViewer.test.js).
      // Plain Array, matching the real resolver's return — hideOccurrence's
      // guard is `Array.isArray`, which a Uint32Array does not satisfy.
      iso.viewer.getInstanceIdsForOccurrencePath = (modelID, path, {geometryExpressId} = {}) =>
        Array.from(child.instanceMap.getInstanceIdsByOccurrencePath(path) ?? []).filter(
          (instanceId) => geometryExpressId === undefined || geometryExpressId === null ||
            child.instanceMap.getGeometryExpressIdByInstance(instanceId) === geometryExpressId)

      const useStore = require('../../store/useStore').default
      const origGetState = useStore.getState.getMockImplementation()
      useStore.getState.mockReturnValue({
        elementTypesMap: [],
        selectedElements: [],
        selectedInstanceIds: [],
        selectedOccurrencePath: [367891],
        selectedSolidExpressId: 367891,
      })
      try {
        iso.hideSelectedElements()
        // Keyed by the body's own express id so its NavTree eye toggles alone.
        expect(hasHiddenRow(iso, 367891)).toBe(true)
        expect(iso.hiddenOccurrences.get('367891#367891')).toEqual([1])
        // Two of the three bodies remain — hiding by the shared parent id
        // would have left zero.
        expect(countTriangles(iso, iso.unhiddenSubset)).toBe(2)

        // Second H press unhides it: the full model comes back.
        iso.hideSelectedElements()
        expect(hasHiddenRow(iso, 367891)).toBe(false)
        expect(scene.children).toContain(model)

        // With the hides switched off (#2609), H on a drawn body hides it
        // and brings the kept hides back: two bodies gone.
        iso.hideSelectedElements()
        useStore.getState.mockReturnValue({
          elementTypesMap: [],
          selectedElements: [],
          selectedInstanceIds: [],
          selectedOccurrencePath: [368002],
          selectedSolidExpressId: 368002,
        })
        iso.setHidesOn(false)
        expect(iso.areHidesOff()).toBe(true)
        expect(scene.children).toContain(model)
        iso.hideSelectedElements()
        expect(iso.areHidesOff()).toBe(false)
        expect(hasHiddenRow(iso, 367891)).toBe(true)
        expect(hasHiddenRow(iso, 368002)).toBe(true)
        expect(countTriangles(iso, iso.unhiddenSubset)).toBe(1)
      } finally {
        useStore.getState.mockImplementation(origGetState)
      }
    })

    it('product-type and per-occurrence hides compose without clobbering each other', () => {
      // Regression for the review cluster: the pre-existing product-type hide
      // paths replaced hiddenElements from hiddenIds only, wiping occurrence eye
      // keys; unHideElementsById restored the full model when hiddenIds emptied,
      // resurrecting a still-hidden occurrence.
      const scene = new Group()
      const pickable = []
      const iso = makeIsolator({scene, pickable})
      const child = makeChildMesh([
        {parentExpressId: 100, triangleCount: 1}, // inst 0
        {parentExpressId: 100, triangleCount: 1}, // inst 1
        {parentExpressId: 100, triangleCount: 1}, // inst 2
        {parentExpressId: 200, triangleCount: 1}, // inst 3
      ])
      const model = new Group()
      model.add(child)
      attachInstanceMapSubsets(model, null)
      scene.add(model)
      pickable.push(model)
      iso.ifcModel = model
      iso.visualElementsIds = [100, 200]
      iso.spatialStructure = {}
      const useStore = require('../../store/useStore').default
      // hideElementsById reads selectedElements off the store; the shared mock
      // only stubs elementTypesMap, so widen getState for this test and restore.
      const origGetState = useStore.getState.getMockImplementation()
      useStore.getState.mockReturnValue({
        elementTypesMap: [], selectedElements: [], selectedInstanceIds: [],
        updateHiddenStatus: jest.fn(),
      })
      try {
        // Hide occurrence (node 6 → instance 1), then a whole product (200).
        iso.hideOccurrence(6, [1])
        iso.hideElementsById([200])
        // Store carries BOTH keys — the occurrence eye key survives the product
        // write (hideElementsById also writes selectedElements, so assert the
        // specific hiddenElements call rather than the last).
        expect(useStore.setState).toHaveBeenCalledWith(
          {hiddenElements: {200: true, 6: true}, hiddenOccurrenceKeys: {'#6': true}})
        // Reveal shows parent 100 instances 0 + 2 (200 hidden, instance 1 hidden).
        expect(countTriangles(iso, iso.unhiddenSubset)).toBe(2)

        // Unhide the product — the occurrence must stay hidden (not resurrected).
        useStore.setState.mockClear()
        iso.unHideElementsById([200])
        expect(hasHiddenRow(iso, 6)).toBe(true)
        expect(scene.children).not.toContain(model) // still a reveal subset, not full model
        expect(useStore.setState).toHaveBeenCalledWith({hiddenElements: {6: true}, hiddenOccurrenceKeys: {'#6': true}})
        // 200 restored (inst 3) + 100's insts 0,2 — instance 1 still excluded.
        // 3 of the 4 total instances (not 4) proves the occurrence stayed hidden.
        expect(countTriangles(iso, iso.unhiddenSubset)).toBe(3)
      } finally {
        useStore.getState.mockImplementation(origGetState)
      }
    })

    it('reset-isolation with no hidden ids restores the model', () => {
      const {scene, pickable, iso, model} = setupIsolatorWithModel()
      iso.tempIsolationModeOn = true
      iso.initTemporaryIsolationSubset([100])
      expect(scene.children).not.toContain(model)
      iso.resetTempIsolation()
      expect(scene.children).toContain(model)
      expect(pickable).toContain(model)
      expect(iso.isolationSubset).toBeNull()
      expect(iso.tempIsolationModeOn).toBe(false)
    })

    it('reset-isolation with hidden ids routes back to the hide-subset state', () => {
      const {scene, pickable, iso, model} = setupIsolatorWithModel()
      iso.hideElementsById([100])
      iso.isolateElementsById([200])
      // Now reset — should rebuild the hide subset (show 200 + 300,
      // hide 100), not just put the model back.
      iso.resetTempIsolation()
      expect(scene.children).not.toContain(model)
      const unhide = iso._subsetMeshes(iso.unhiddenSubset)
      expect(unhide.length).toBeGreaterThan(0)
      for (const m of unhide) {
        expect(m.parent).toBe(scene)
        expect(pickable).toContain(m)
      }
    })

    it('hideSelectedElements preserves selection state for H-toggle semantics', () => {
      // The H key should toggle: first press hides the selected
      // element, second press unhides it. For toggle to work, the
      // selection list MUST persist across the hide — otherwise a
      // second `getSelectedIds()` returns empty and the early-return
      // kicks in.
      //
      // Preserving selection also dodges the "selection rebirth" the
      // earlier setState-clears-both fix was guarding against: the
      // React effect's deps (`selectedElements`, `selectedInstanceIds`)
      // stay unchanged through the hide, so the effect doesn't re-run
      // and `setInstanceSelection` doesn't get called on a stale
      // instance id.
      const useStore = require('../../store/useStore').default
      // Mock's setState is the module-singleton — calls accumulate
      // across tests. Clear before exercising the path under test.
      useStore.setState.mockClear()
      const {iso} = setupIsolatorWithModel()
      iso.viewer.getSelectedIds = () => [100]
      iso.hiddenIds = []
      iso.hideSelectedElements()
      // The hidden-state setState went through.
      const setStateCalls = useStore.setState.mock.calls.map((c) => c[0])
      const hiddenWrite = setStateCalls.find(
        (call) => call && 'hiddenElements' in call)
      expect(hiddenWrite).toBeDefined()
      expect(hiddenWrite.hiddenElements).toEqual({100: true})
      // But NO setState ever zeroed selectedElements / selectedInstanceIds.
      // The store-side selection is left alone so the next H sees
      // the same selection.
      const selectionClear = setStateCalls.find(
        (call) => call && 'selectedElements' in call)
      expect(selectionClear).toBeUndefined()
    })

    it('hideSelectedElements on already-hidden selection unhides (H toggle)', () => {
      const {iso} = setupIsolatorWithModel()
      iso.viewer.getSelectedIds = () => [100]
      // Spy on unHideElementsById so we know the toggle branch fired
      // — mock the implementation so the spy intercepts before the
      // full unhide cascade (which would need a more elaborate store
      // setup to walk through cleanly).
      const unHideSpy = jest.spyOn(iso, 'unHideElementsById').mockImplementation(() => {})
      iso.hideElementsById([100]) // already hidden
      iso.hideSelectedElements()
      expect(unHideSpy).toHaveBeenCalledWith([100])
      unHideSpy.mockRestore()
    })

    it('hideSelectedElements clears the cyan selection visual after building hide subset', () => {
      // The cyan overlay used to linger at the hidden element's
      // position because hide preserved the store-side selection
      // (for H-toggle) AND didn't touch the visual. User feedback:
      // "it should be removed, via the clear and rebuilt as you
      // say." So hide now drives `_clearSelectionVisualOnly` after
      // assembling the hide subset; the store-side selection is
      // still preserved so the next H press can rebuild it.
      const {iso} = setupIsolatorWithModel()
      iso.viewer.getSelectedIds = () => [100]
      // Earlier tests' store writes (a hide by id prunes the selection) are
      // not this one's.
      const useStore = require('../../store/useStore').default
      useStore.setState.mockClear()
      iso.hideSelectedElements()
      expect(iso.viewer.highlighter.setHighlighted).toHaveBeenCalledWith(null)
      expect(iso.viewer._clearConwaySelectionSubsets).toHaveBeenCalled()
      // And no store-side selection clear happened (toggle relies on
      // the selection persisting).
      const setStateCalls = useStore.setState.mock.calls.map((c) => c[0])
      const selectionWrite = setStateCalls.find(
        (call) => call && 'selectedElements' in call)
      expect(selectionWrite).toBeUndefined()
    })


    it('_rebuildSelectionVisualFromStore re-issues setSelection + setInstanceSelection from store', () => {
      const useStore = require('../../store/useStore').default
      const {iso} = setupIsolatorWithModel()
      // Seed the store so the rebuild has something to read.
      useStore.getState.mockImplementation(() => ({
        elementTypesMap: [],
        selectedElements: ['100'],
        selectedInstanceIds: [4],
      }))
      iso._rebuildSelectionVisualFromStore()
      // Parent-level rebuild dispatched.
      expect(iso.viewer.setSelection).toHaveBeenCalledWith(0, [100], false)
      // Per-instance narrowing dispatched too (the original click
      // tagged us with a PlacedGeometry).
      expect(iso.viewer.setInstanceSelection).toHaveBeenCalledWith(0, [4])
    })


    it('_rebuildSelectionVisualFromStore no-ops when store has no selection', () => {
      const useStore = require('../../store/useStore').default
      const {iso} = setupIsolatorWithModel()
      useStore.getState.mockImplementation(() => ({
        elementTypesMap: [],
        selectedElements: [],
        selectedInstanceIds: [],
      }))
      iso.viewer.setSelection.mockClear()
      iso.viewer.setInstanceSelection.mockClear()
      iso._rebuildSelectionVisualFromStore()
      expect(iso.viewer.setSelection).not.toHaveBeenCalled()
      expect(iso.viewer.setInstanceSelection).not.toHaveBeenCalled()
    })


    it('_rebuildSelectionVisualFromStore skips setInstanceSelection when no instance ids', () => {
      const useStore = require('../../store/useStore').default
      const {iso} = setupIsolatorWithModel()
      useStore.getState.mockImplementation(() => ({
        elementTypesMap: [],
        selectedElements: ['100'],
        selectedInstanceIds: [],
      }))
      iso.viewer.setInstanceSelection.mockClear()
      iso._rebuildSelectionVisualFromStore()
      expect(iso.viewer.setSelection).toHaveBeenCalledWith(0, [100], false)
      expect(iso.viewer.setInstanceSelection).not.toHaveBeenCalled()
    })
  })


  // ----------------------------------------------------------------
  // Batched render path (Share#1806). The default Conway-direct model is
  // a `THREE.BatchedMesh`: hide / isolate mask per-instance visibility in
  // place instead of re-baking a subset Mesh, because a baked Mesh gets
  // the batch's shared colourless material and cannot read the batch's
  // per-instance colour texture (the reported "isolated parts turn light
  // grey"). These tests assert the visibility *and* the colours, so they
  // go red against the subset behaviour.
  // ----------------------------------------------------------------
  describe('batched path — in-place isolation via setVisibleAt', () => {
    let flatMeshToBatchedModel
    let attachBatchedSubsets
    let ResidencyController
    let applyBatchedSelection
    let applyBatchedInstanceSelection
    beforeAll(() => {
      flatMeshToBatchedModel = require('../../model/flatMeshToBatchedModel').flatMeshToBatchedModel
      attachBatchedSubsets = require('../../model/batchedSubset').attachBatchedSubsets
      ResidencyController = require('../../model/ResidencyController').ResidencyController
      applyBatchedSelection = require('../../model/batchedHighlight').applyBatchedSelection
      applyBatchedInstanceSelection = require('../../model/batchedHighlight').applyBatchedInstanceSelection
    })

    /** Identity 4x4, three.js column-major flat form. */
    const IDENTITY_MAT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    const RED = {x: 1, y: 0, z: 0, w: 1}
    const GREEN = {x: 0, y: 1, z: 0, w: 1}
    const BLUE = {x: 0, y: 0, z: 1, w: 1}

    /**
     * @param {number} x translation in X (keeps placements distinct so the
     *   builder's coincident-placement dedupe doesn't collapse them)
     * @return {Array<number>} column-major translation matrix
     */
    function translateX(x) {
      const m = [...IDENTITY_MAT]
      m[12] = x
      return m
    }

    /** @return {object} mock Conway IfcAPI serving one unit triangle at id 999. */
    function unitTriApi() {
      const verts = new Float32Array([
        0, 0, 0, 0, 0, 1,
        1, 0, 0, 0, 0, 1,
        0, 1, 0, 0, 0, 1,
      ])
      const indices = new Uint32Array([0, 1, 2])
      return {
        GetGeometry: (_modelID, id) => (id === 999 ? {
          GetVertexData: () => id,
          GetIndexData: () => id,
          GetVertexDataSize: () => verts.length,
          GetIndexDataSize: () => indices.length,
        } : null),
        GetVertexArray: () => verts,
        GetIndexArray: () => indices,
      }
    }

    /**
     * One decorated opaque BatchedMesh with four instances in emission order
     * (which is also their occurrence id):
     *
     *   0: product 100, RED    1: product 100, RED
     *   2: product 200, GREEN  3: product 300, BLUE
     *
     * Product 100 is placed twice so the per-occurrence hide has a reused
     * part to narrow onto. `attachBatchedSubsets` is attached exactly as
     * production does — so the pre-fix subset path would actually run here
     * and these tests fail on behaviour, not on a missing method.
     *
     * @return {object} a THREE.BatchedMesh carrying the pick tables
     */
    function makeBatchedModel() {
      const geom = (color) => [{geometryExpressID: 999, flatTransformation: IDENTITY_MAT, color}]
      const at = (x, color) => [{geometryExpressID: 999, flatTransformation: translateX(x), color}]
      const flatMeshes = [
        {expressID: 100, geometries: geom(RED)},
        {expressID: 100, geometries: at(10, RED)},
        {expressID: 200, geometries: at(20, GREEN)},
        {expressID: 300, geometries: at(30, BLUE)},
      ]
      const {batches} = flatMeshToBatchedModel(flatMeshes, unitTriApi(), 0)
      expect(batches.length).toBe(1) // all opaque → one batch
      const batch = batches[0]
      const mesh = batch.mesh
      mesh.instanceParents = batch.instanceParents
      mesh.instanceOccurrenceIds = batch.instanceOccurrenceIds
      mesh.instanceColors = batch.instanceColors
      attachBatchedSubsets(mesh, null, {})
      return mesh
    }

    /**
     * @return {{scene: Group, pickable: Array, iso: IfcIsolator, mesh: object}}
     */
    function setupBatchedIsolator() {
      const scene = new Group()
      const pickable = []
      const iso = makeIsolator({scene, pickable})
      const mesh = makeBatchedModel()
      scene.add(mesh)
      pickable.push(mesh)
      iso.ifcModel = mesh
      iso.visualElementsIds = [100, 200, 300]
      iso.spatialStructure = {}
      return {scene, pickable, iso, mesh}
    }

    /**
     * @param {object} mesh BatchedMesh
     * @return {Array<boolean>} per-instance visibility, batchId order
     */
    function visibility(mesh) {
      const out = []
      for (let batchId = 0; batchId < mesh.instanceParents.length; batchId++) {
        out.push(mesh.getVisibleAt(batchId))
      }
      return out
    }

    /**
     * @param {object} mesh BatchedMesh
     * @param {number} batchId
     * @return {Color} the instance colour currently in the batch's colour texture
     */
    function colorAt(mesh, batchId) {
      return mesh.getColorAt(batchId, new Color())
    }

    describe('STEP occurrences', () => {
      const useStoreMock = require('../../store/useStore').default

      /**
       * Product 100's two placements as two occurrences of a reused part
       * under assembly 10 (rows 11 and 12), plus 200 at row 20 — the tree ids
       * are NAUOs, none of which owns geometry.
       *
       * @param {object} [state] store state beyond the tree
       * @return {object} setupBatchedIsolator's result
       */
      function setupStep(state = {}) {
        const setup = setupBatchedIsolator()
        const {iso, mesh} = setup
        mesh.occurrencePathToBatchIds = new Map([['10/11', [0]], ['10/12', [1]], ['20', [2]]])
        const byPath = {'10': [0, 1], '10/11': [0], '10/12': [1], '20': [2]}
        iso.viewer.getInstanceIdsForOccurrencePath = jest.fn((modelId, path) => byPath[path.join('/')] ?? [])
        const rootElement = {expressID: 1, children: [
          {expressID: 10, occurrencePath: [10], children: [
            {expressID: 11, occurrencePath: [10, 11], children: []},
            {expressID: 12, occurrencePath: [10, 12], children: []},
          ]},
          {expressID: 20, occurrencePath: [20], children: []},
        ]}
        useStoreMock.getState.mockReturnValue({
          elementTypesMap: [], selectedElements: [], rootElement,
          selectedOccurrencePath: null, selectedSolidExpressId: null, ...state,
        })
        return setup
      }

      afterEach(() => {
        useStoreMock.getState.mockReturnValue({elementTypesMap: []})
      })

      it('isolates the selected occurrence, not every reuse of its part', () => {
        const {iso, mesh} = setupStep({
          selectedElements: ['100'], selectedAnchorIds: ['100'],
          selectedOccurrencePath: [10, 12],
        })
        // A scene pick keeps the geometry's product id as the selection; by
        // id, isolation would show both placements of 100 (and by row id,
        // nothing at all).
        iso.viewer.getSelectedIds = jest.fn(() => [100])
        iso.isolateSelectedElements()
        expect(visibility(mesh)).toEqual([false, true, false, false])
        expect(iso.isolatedOccurrences).toEqual([{nodeId: 12, occurrencePath: [10, 12], solidExpressId: null}])
        // Glasses on this occurrence's row only: its copies share row id 12.
        expect(useStoreMock.setState).toHaveBeenCalledWith(
          {isolatedElements: {12: true}, isolatedOccurrenceKeys: {'10/12#': true}})
        // Picking stays open on the isolated geometry, whose product id is no row.
        expect(iso.canBePickedInScene(100)).toBe(true)
        iso.resetTempIsolation()
        expect(visibility(mesh)).toEqual([true, true, true, true])
        expect(iso.isolatedOccurrences).toBeNull()
      })

      it('isolates and hides a multi-selection of rows through their occurrences', () => {
        const {iso, mesh} = setupStep({selectedElements: ['11', '20'], selectedAnchorIds: ['11', '20']})
        iso.viewer.getSelectedIds = jest.fn(() => [11, 20])
        iso.isolateSelectedElements()
        expect(visibility(mesh)).toEqual([true, false, true, false])
        iso.resetTempIsolation()

        iso.hideSelectedElements()
        expect(visibility(mesh)).toEqual([false, true, false, true])
        expect([...iso.hiddenOccurrencePaths.values()].map(({nodeId}) => nodeId).sort()).toEqual([11, 20])
        // H again brings them back.
        iso.hideSelectedElements()
        expect(visibility(mesh)).toEqual([true, true, true, true])
        expect(iso.hiddenOccurrences.size).toBe(0)
      })

      it('hides every duplicate of a reused sub-assembly its row names, keeping each path', () => {
        // Sub-assembly 50 placed under both 10 and 20: its two copies share
        // the row id, so a selection of it names both occurrences.
        const {iso, mesh} = setupBatchedIsolator()
        mesh.occurrencePathToBatchIds = new Map([['10/50', [0]], ['20/50', [1]]])
        const byPath = {'10/50': [0], '20/50': [1]}
        iso.viewer.getInstanceIdsForOccurrencePath = jest.fn((modelId, path) => byPath[path.join('/')] ?? [])
        useStoreMock.getState.mockReturnValue({
          elementTypesMap: [], selectedElements: ['50'], selectedAnchorIds: ['50'],
          selectedOccurrencePath: null, selectedSolidExpressId: null,
          rootElement: {expressID: 1, children: [
            {expressID: 10, occurrencePath: [10], children: [{expressID: 50, occurrencePath: [10, 50], children: []}]},
            {expressID: 20, occurrencePath: [20], children: [{expressID: 50, occurrencePath: [20, 50], children: []}]},
          ]},
        })
        iso.hideSelectedElements()
        // Keyed by the shared id, each used to overwrite the last: one copy stayed.
        expect(visibility(mesh)).toEqual([false, false, true, true])
        expect([...iso.hiddenOccurrencePaths.values()].map(({occurrencePath}) => occurrencePath.join('/')).sort())
          .toEqual(['10/50', '20/50'])
        iso.hideSelectedElements()
        expect(visibility(mesh)).toEqual([true, true, true, true])
      })

      // #2531: a multi-selection that carries its occurrences (a scoped
      // search, a shift-click) names one copy of the reused 50, not both.
      // Break-it: drop `rows` from _selectionOccurrences and both copies go.
      it('hides and isolates only the occurrences a multi-selection carries', () => {
        const {iso, mesh} = setupBatchedIsolator()
        mesh.occurrencePathToBatchIds = new Map([['10/50', [0]], ['20/50', [1]]])
        const byPath = {'10/50': [0], '20/50': [1]}
        iso.viewer.getInstanceIdsForOccurrencePath = jest.fn((modelId, path) => byPath[path.join('/')] ?? [])
        useStoreMock.getState.mockReturnValue({
          elementTypesMap: [], selectedElements: ['50'], selectedAnchorIds: ['50'],
          selectedOccurrencePath: null, selectedSolidExpressId: null,
          selectedOccurrenceRows: [{nodeId: 50, occurrencePath: [20, 50], solidExpressId: null}],
          rootElement: {expressID: 1, children: [
            {expressID: 10, occurrencePath: [10], children: [{expressID: 50, occurrencePath: [10, 50], children: []}]},
            {expressID: 20, occurrencePath: [20], children: [{expressID: 50, occurrencePath: [20, 50], children: []}]},
          ]},
        })
        iso.viewer.getSelectedIds = jest.fn(() => [50])
        iso.isolateSelectedElements()
        expect(visibility(mesh)).toEqual([false, true, false, false])
        iso.resetTempIsolation()
        iso.hideSelectedElements()
        expect(visibility(mesh)).toEqual([true, false, true, true])
        expect([...iso.hiddenOccurrencePaths.values()].map(({occurrencePath}) => occurrencePath.join('/')))
          .toEqual(['20/50'])
      })

      describe('the whole root product (#1909)', () => {
        // Root 1 with geometry of its own (batches 2 and 3, empty path) and a
        // child occurrence (batches 0-1 under 10). A row click on the root
        // selects all four; the root's empty path is no key for the occurrence
        // lookup, so H and Isolate used to reach the owner ids only.
        /**
         * @param {Array<number>} selectedInstanceIds the selection's instances
         * @return {object} setupBatchedIsolator's result, with the root's selection in the store
         */
        function setupRoot(selectedInstanceIds) {
          const setup = setupBatchedIsolator()
          const {iso, mesh} = setup
          mesh.occurrencePathToBatchIds = new Map([['10', [0, 1]]])
          iso.viewer.getInstanceIdsForOccurrencePath = jest.fn((modelId, path) => (path[0] === 10 ? [0, 1] : []))
          iso.viewer.getRootLevelInstances = jest.fn(() => ({instanceIds: [2, 3], parentExpressIds: [100]}))
          iso.viewer.getSelectedIds = jest.fn(() => [1, 100])
          useStoreMock.getState.mockReturnValue({
            elementTypesMap: [], selectedElements: ['1', '100'], selectedAnchorIds: ['1'],
            selectedInstanceIds, selectedOccurrencePath: null, selectedSolidExpressId: null,
            rootElement: {expressID: 1, occurrencePath: [], children: [
              {expressID: 10, occurrencePath: [10], children: []},
            ]},
          })
          return setup
        }

        it('hides the root-level geometry and every descendant, and H again brings them back', () => {
          const {iso, mesh} = setupRoot([0, 1, 2, 3])
          iso.hideSelectedElements()
          expect(visibility(mesh)).toEqual([false, false, false, false])
          iso.hideSelectedElements()
          expect(visibility(mesh)).toEqual([true, true, true, true])
          expect(iso.hiddenOccurrences.size).toBe(0)
        })

        it('isolates the whole product as its rows: the root\'s own geometry, and each child (#1924)', () => {
          const {iso} = setupRoot([0, 1, 2, 3])
          iso.isolateSelectedElements()
          expect([...iso.isolatedInstanceIds].sort()).toEqual([0, 1, 2, 3])
          // The link is built from this list. Isolated as one pathless entry,
          // the product was left out of it, and the link reopened unisolated.
          // The root's own geometry has no path to resolve, so it keeps its
          // instances (what a snapshot restores it from).
          expect(iso.isolatedOccurrences).toEqual([
            {nodeId: 1, occurrencePath: [], solidExpressId: null, instanceIds: [2, 3]},
            {nodeId: 10, occurrencePath: [10], solidExpressId: null},
          ])
          expect(useStoreMock.setState).toHaveBeenCalledWith(
            expect.objectContaining({isolatedOccurrenceKeys: {'#1': true, '10#': true}}))
        })

        it('hides the whole product as its rows, so the children\'s eyes read hidden too (#1924)', () => {
          const {iso, mesh} = setupRoot([0, 1, 2, 3])
          iso.hideSelectedElements()
          expect(visibility(mesh)).toEqual([false, false, false, false])
          // As one pathless entry only the root's row was marked, and the
          // child's eye read "visible" over hidden geometry.
          expect(useStoreMock.setState).toHaveBeenLastCalledWith({
            hiddenElements: {1: true, 10: true}, hiddenOccurrenceKeys: {'#1': true, '10#': true},
          })
          expect(iso.hiddenOccurrences.get('#1')).toEqual([2, 3])
          expect(iso.hiddenOccurrences.get('10#')).toEqual([0, 1])
          // The child's eye shows just the child.
          iso.unHideOccurrence(10, {occurrencePath: [10], solidExpressId: null})
          expect(visibility(mesh)).toEqual([true, true, false, false])
        })

        it('the root row\'s eye hides the whole product, and shows what H hid (#1924)', () => {
          const {iso, mesh} = setupRoot([])
          expect(iso.hideProduct(1)).toBe(true)
          expect(visibility(mesh)).toEqual([false, false, false, false])
          expect(useStoreMock.setState).toHaveBeenLastCalledWith({
            hiddenElements: {1: true, 10: true}, hiddenOccurrenceKeys: {'#1': true, '10#': true},
          })
          expect(iso.unHideProduct(1)).toBe(true)
          expect(visibility(mesh)).toEqual([true, true, true, true])
          expect(iso.hiddenOccurrences.size).toBe(0)

          // After a whole-product H. Its click went to the element-id route,
          // found none of the product's ids hidden, and did nothing.
          useStoreMock.getState.mockReturnValue({...useStoreMock.getState(), selectedInstanceIds: [0, 1, 2, 3]})
          iso.hideSelectedElements()
          expect(visibility(mesh)).toEqual([false, false, false, false])
          expect(iso.unHideProduct(1)).toBe(true)
          expect(visibility(mesh)).toEqual([true, true, true, true])
          expect(iso.hiddenOccurrences.size).toBe(0)
        })

        // codex on #2001: a child the user hid on its own eye before the
        // product was hidden is not the product's to show. The STEP
        // occurrence eyes key each row on its own (`unHideOccurrences`
        // removes only the keys it names), so showing an assembly occurrence
        // leaves a child hidden on its own eye hidden, and main's
        // whole-product H, one `#<root>` entry, left it hidden on H again.
        it('showing the product leaves a child hidden on its own eye before it hidden', () => {
          const {iso, mesh} = setupRoot([])
          iso.hideOccurrence(10, [0, 1], {occurrencePath: [10], solidExpressId: null})
          iso.hideProduct(1)
          expect(visibility(mesh)).toEqual([false, false, false, false])
          iso.unHideProduct(1)
          expect(visibility(mesh)).toEqual([false, false, true, true])
          expect(useStoreMock.setState).toHaveBeenLastCalledWith({
            hiddenElements: {10: true}, hiddenOccurrenceKeys: {'10#': true},
          })
        })

        it('H again on the whole product leaves a child hidden on its own eye before the first H hidden', () => {
          const {iso, mesh} = setupRoot([0, 1, 2, 3])
          iso.hideOccurrence(10, [0, 1], {occurrencePath: [10], solidExpressId: null})
          iso.hideSelectedElements()
          expect(visibility(mesh)).toEqual([false, false, false, false])
          iso.hideSelectedElements()
          expect(visibility(mesh)).toEqual([false, false, true, true])
        })

        it('showing the product shows a child shown and hidden again on its own eye only if it was hidden with it', () => {
          const {iso, mesh} = setupRoot([])
          iso.hideProduct(1)
          // Shown on its own eye, then hidden on it again: its own hide now.
          iso.unHideOccurrence(10, {occurrencePath: [10], solidExpressId: null})
          iso.hideOccurrence(10, [0, 1], {occurrencePath: [10], solidExpressId: null})
          iso.unHideProduct(1)
          expect(visibility(mesh)).toEqual([false, false, true, true])
        })

        it('is no product eye on any other row', () => {
          const {iso, mesh} = setupRoot([])
          // A child row: its own path is what its eye hides.
          expect(iso.hideProduct(10)).toBe(false)
          expect(iso.unHideProduct(10)).toBe(false)
          // A root with no root-level geometry (a plain assembly): the id route, as before.
          iso.viewer.getRootLevelInstances = jest.fn(() => ({instanceIds: [], parentExpressIds: []}))
          expect(iso.hideProduct(1)).toBe(false)
          // IFC: the viewer has no root-level instances to ask for.
          delete iso.viewer.getRootLevelInstances
          expect(iso.hideProduct(1)).toBe(false)
          expect(visibility(mesh)).toEqual([true, true, true, true])
        })

        it('names a top-level product\'s own root-level geometry for the link, and no other row', () => {
          const {iso} = setupRoot([])
          const {rootElement} = useStoreMock.getState()
          expect(iso.productRootLevelOccurrence(1, rootElement))
            .toEqual({nodeId: 1, occurrencePath: [], solidExpressId: null, instanceIds: [2, 3]})
          expect(iso.productRootLevelOccurrence(10, rootElement)).toBeNull()
          iso.viewer.getRootLevelInstances = jest.fn(() => ({instanceIds: [], parentExpressIds: []}))
          expect(iso.productRootLevelOccurrence(1, rootElement)).toBeNull()
        })

        // `_productParts` holds keys of `hiddenOccurrences`, so it is dropped
        // wherever they are: Show All (`unHideAllElements`) and a
        // scene-graph model set into the isolator (`setModel`).
        it('a scene-graph model set up after a product hide does not inherit what the product hid with it', async () => {
          const {iso} = setupRoot([])
          iso.hideProduct(1)
          expect(iso.productHidePartsSnapshot()).toEqual([['#1', ['10#']]])
          const sceneGraph = new Group()
          sceneGraph.expressID = 0
          sceneGraph.getSpatialStructure = () => Promise.resolve({expressID: 0, children: []})
          await iso.setModel(sceneGraph)
          expect(iso.hiddenOccurrences.size).toBe(0)
          expect(iso.productHidePartsSnapshot()).toEqual([])
        })

        it('a pick narrowed to some of the root-level geometry keeps the owner-id route', () => {
          const {iso} = setupRoot([3])
          expect(iso._selectionOccurrences()).toEqual([])
        })

        it('is no root occurrence when the selected row is not the root', () => {
          const {iso} = setupRoot([0, 1, 2, 3])
          useStoreMock.getState.mockReturnValue({...useStoreMock.getState(), selectedAnchorIds: ['10']})
          expect(iso._selectionOccurrences().map(({nodeId}) => nodeId)).toEqual([10])
        })

        it('in a multi-root file, a whole part is that part\'s own geometry and its children\'s only (#1901)', () => {
          // Two parts under Conway's wrapper (0), every root-level batch at the
          // empty path: part 7 owns batch 2 (owner 100), part 3007 owns batch 3
          // (owner 200) and has a child occurrence 10 (batches 0, 1). The
          // part's owner list says which root-level batches are whose.
          const {iso, mesh} = setupBatchedIsolator()
          mesh.occurrencePathToBatchIds = new Map([['10', [0, 1]]])
          iso.viewer.getInstanceIdsForOccurrencePath = jest.fn((modelId, path) => (path[0] === 10 ? [0, 1] : []))
          iso.viewer.getRootLevelInstances = jest.fn(() => ({
            instanceIds: [2, 3], parentExpressIds: [100, 200], instanceOwners: [100, 200],
          }))
          const part = (expressID, owner, children = []) => ({
            expressID, occurrencePath: [], productDefinitionShapeExpressIDs: [owner], children,
          })
          useStoreMock.getState.mockReturnValue({
            elementTypesMap: [], selectedElements: ['3007', '200'], selectedAnchorIds: ['3007'],
            selectedInstanceIds: [0, 1, 3], selectedOccurrencePath: null, selectedSolidExpressId: null,
            rootElement: {expressID: 0, occurrencePath: [], children: [
              part(7, 100),
              part(3007, 200, [{expressID: 10, occurrencePath: [10], children: []}]),
            ]},
          })
          expect(iso._selectionOccurrences()).toEqual([
            {nodeId: 3007, occurrencePath: [], solidExpressId: null, instanceIds: [0, 1, 3]},
          ])
        })

        // Review of #2604: a whole product outside an isolation is not drawn
        // because of the isolation's root, not a hide of its own, so H shows
        // all of it, its children with it, as its eye does (`unHideProduct`).
        // Before, H kept only the rows hidden with a product hide
        // (`_productParts`), which there were none of: just the product's
        // root-level geometry came back.
        it('H on a whole product outside an isolation shows all of it, its children too', () => {
          const {iso, mesh} = setupBatchedIsolator()
          mesh.occurrencePathToBatchIds = new Map([['10', [0, 1]]])
          iso.viewer.getInstanceIdsForOccurrencePath = jest.fn((modelId, path) => (path[0] === 10 ? [0, 1] : []))
          iso.viewer.getRootLevelInstances = jest.fn(() => ({
            instanceIds: [2, 3], parentExpressIds: [100, 200], instanceOwners: [100, 200],
          }))
          const part = (expressID, owner, children = []) => ({
            expressID, occurrencePath: [], productDefinitionShapeExpressIDs: [owner], children,
          })
          const rootElement = {expressID: 0, occurrencePath: [], children: [
            part(7, 100),
            part(3007, 200, [{expressID: 10, occurrencePath: [10], children: []}]),
          ]}
          const select = (anchor, owner, selectedInstanceIds) => useStoreMock.getState.mockReturnValue({
            elementTypesMap: [], selectedElements: [String(anchor), String(owner)], selectedAnchorIds: [String(anchor)],
            selectedInstanceIds, selectedOccurrencePath: null, selectedSolidExpressId: null, rootElement,
          })
          select(7, 100, [2])
          iso.viewer.getSelectedIds = jest.fn(() => [7, 100])
          iso.isolateSelectedElements()
          expect(visibility(mesh)).toEqual([false, false, true, false])

          select(3007, 200, [0, 1, 3])
          iso.viewer.getSelectedIds = jest.fn(() => [3007, 200])
          iso.hideSelectedElements()
          expect(visibility(mesh)).toEqual([true, true, true, true])
          // And H again hides the whole of it.
          iso.hideSelectedElements()
          expect(visibility(mesh)).toEqual([false, false, true, false])
        })
      })

      describe('a nested assembly partly in a whole-product selection (codex on #2001)', () => {
        // Root 1 owns instance 3 (empty path). Its child assembly 10 has
        // geometry at its own path (instance 2) beside children 11
        // (instance 0) and 12 (instance 1). The selection is the root's own
        // geometry, 10's own, and 11: the whole product by the gate (all of
        // the root's own instances are selected), but not all of 10.
        const placements = [
          {id: 0, path: '10/11', geometry: 600},
          {id: 1, path: '10/12', geometry: 700},
          {id: 2, path: '10', geometry: 500},
        ]
        const rootElement = {expressID: 1, occurrencePath: [], children: [
          {expressID: 10, occurrencePath: [10], children: [
            {expressID: 11, occurrencePath: [10, 11], children: []},
            {expressID: 12, occurrencePath: [10, 12], children: []},
          ]},
        ]}

        /**
         * A loaded model, with ShareViewer's path and geometry lookups over
         * `placements` (prefix-inclusive unless asked not to be).
         *
         * @param {Array<object>} [table] the placements
         * @return {object} setupBatchedIsolator's result
         */
        function setupNested(table = placements) {
          const setup = setupBatchedIsolator()
          const {iso, mesh} = setup
          mesh.occurrencePathToBatchIds = new Map([['10', [2]], ['10/11', [0]], ['10/12', [1]]])
          const under = (path, includeDescendants) => {
            const key = path.join('/')
            return table.filter((placement) => placement.path === key ||
              (includeDescendants && placement.path.startsWith(`${key}/`)))
          }
          iso.viewer.getInstanceIdsForOccurrencePath = jest.fn((modelId, path,
            {includeDescendants = true, geometryExpressId = null} = {}) =>
            under(path, includeDescendants)
              .filter(({geometry}) => geometryExpressId === null || geometry === geometryExpressId)
              .map(({id}) => id))
          iso.viewer.getGeometryIdsForOccurrencePath = jest.fn((modelId, path) =>
            [...new Set(under(path, true).map(({geometry}) => geometry))])
          iso.viewer.getRootLevelInstances = jest.fn(() => ({instanceIds: [3], parentExpressIds: [100]}))
          iso.viewer.isolator = iso
          useStoreMock.getState.mockReturnValue({
            elementTypesMap: [], selectedElements: ['1', '100'], selectedAnchorIds: ['1'],
            selectedInstanceIds: [3, 2, 0], selectedOccurrencePath: null, selectedSolidExpressId: null,
            rootElement,
          })
          return setup
        }

        /**
         * @return {object} a location double with a normalized `hash`
         */
        function loc() {
          let value = ''
          return {
            get hash() {
              return value
            },
            set hash(next) {
              value = next && !next.startsWith('#') ? `#${next}` : next
            },
          }
        }

        it('the link reopens exactly the instances the whole-product Hide hid', () => {
          const sender = setupNested()
          sender.iso.hideSelectedElements()
          expect([...sender.iso._hiddenInstanceIdSet()].sort()).toEqual([0, 2, 3])
          const location = loc()
          expect(writeVisibilityHash(location, sender.iso.viewer)).toBe(true)

          const receiver = setupNested()
          expect(applyVisibilityHash(location, receiver.iso.viewer, rootElement)).toEqual([])
          // Written as `o10` for 10's own geometry, the link hid 10's other
          // child (instance 1) as well.
          expect([...receiver.iso._hiddenInstanceIdSet()].sort()).toEqual([0, 2, 3])
          expect(visibility(receiver.mesh)).toEqual(visibility(sender.mesh))
          // The link can't say which rows were hidden on their own, so the
          // reopened product's eye shows every row it lists under it.
          expect(receiver.iso.unHideProduct(1)).toBe(true)
          expect(receiver.iso.hiddenOccurrences.size).toBe(0)
        })

        it('the link reopens exactly the instances the whole-product Isolate isolated', () => {
          const sender = setupNested()
          sender.iso.isolateSelectedElements()
          expect([...sender.iso.isolatedInstanceIds].sort()).toEqual([0, 2, 3])
          const location = loc()
          expect(writeVisibilityHash(location, sender.iso.viewer)).toBe(true)

          const receiver = setupNested()
          applyVisibilityHash(location, receiver.iso.viewer, rootElement)
          expect([...receiver.iso.isolatedInstanceIds].sort()).toEqual([0, 2, 3])
        })

        it('leaves the state out of the link when no ref names a part exactly', () => {
          // 10's own geometry shares its id with 11's, so no ref names it
          // alone: `o10.600` is both, and `o10` all three.
          const shared = placements.map((placement) => (placement.id === 2 ? {...placement, geometry: 600} : placement))
          const sender = setupNested(shared)
          sender.iso.hideSelectedElements()
          expect([...sender.iso._hiddenInstanceIdSet()].sort()).toEqual([0, 2, 3])
          const location = loc()
          const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
          // Rather than a link that reopens something else and looks complete.
          expect(writeVisibilityHash(location, sender.iso.viewer)).toBe(false)
          expect(location.hash).not.toContain('hide=')
          expect(warn).toHaveBeenCalled()

          // Isolating it is the same.
          sender.iso.hideSelectedElements()
          sender.iso.isolateSelectedElements()
          expect([...sender.iso.isolatedInstanceIds].sort()).toEqual([0, 2, 3])
          expect(writeVisibilityHash(location, sender.iso.viewer)).toBe(false)
          expect(location.hash).not.toContain('iso=')
          warn.mockRestore()
        })
      })

      it('leaves the selection it isolated unpainted until the selection changes', () => {
        const selectedElements = ['11', '20']
        const {iso} = setupStep({selectedElements, selectedAnchorIds: selectedElements})
        iso.viewer.getSelectedIds = jest.fn(() => [11, 20])
        expect(iso.isSelectionPaintSuppressed()).toBe(false)
        iso.isolateSelectedElements()
        // The viewer's later repaint of this same selection (a link restoring
        // it) is held off...
        expect(iso.isSelectionPaintSuppressed()).toBe(true)
        // ...but a new selection paints, isolated or not.
        useStoreMock.getState.mockReturnValue({...useStoreMock.getState(), selectedElements: ['11']})
        expect(iso.isSelectionPaintSuppressed()).toBe(false)
        useStoreMock.getState.mockReturnValue({...useStoreMock.getState(), selectedElements})
        iso.resetTempIsolation()
        expect(iso.isSelectionPaintSuppressed()).toBe(false)
      })

      it('hides and shows each copy of a reused sub-assembly on its own eye', () => {
        // Two copies of sub-assembly 50 (under 10 and under 20) share row id 50.
        const {iso, mesh} = setupBatchedIsolator()
        const first = {occurrencePath: [10, 50], solidExpressId: null}
        const second = {occurrencePath: [20, 50], solidExpressId: null}
        iso.hideOccurrence(50, [0], first)
        iso.hideOccurrence(50, [1], second)
        // Keyed by row id, the second eye read "hidden" already and showed the first.
        expect(visibility(mesh)).toEqual([false, false, true, true])
        expect(useStoreMock.setState).toHaveBeenLastCalledWith({
          hiddenElements: {50: true}, hiddenOccurrenceKeys: {'10/50#': true, '20/50#': true},
        })
        iso.unHideOccurrence(50, first)
        expect(visibility(mesh)).toEqual([true, false, true, true])
        expect(useStoreMock.setState).toHaveBeenLastCalledWith({
          hiddenElements: {50: true}, hiddenOccurrenceKeys: {'20/50#': true},
        })
      })

      it('gives every row with geometry an eye, leaf occurrences included', () => {
        const {iso} = setupStep()
        // `canBeHidden` reads element ids; a leaf row's NAUO id is none.
        expect(iso.canBeHidden(11)).toBe(false)
        expect(iso.canHideOccurrence([10, 11])).toBe(true)
        expect(iso.canHideOccurrence([10])).toBe(true)
        expect(iso.canHideOccurrence([30])).toBe(false)
        iso.canHideOccurrence([10, 11])
        expect(iso.viewer.getInstanceIdsForOccurrencePath).toHaveBeenCalledTimes(3)
      })

      it('isolates occurrences on the merged path by keeping just their instances', () => {
        const iso = makeIsolator()
        const mesh = new Mesh(new BufferGeometry(), new MeshBasicMaterial())
        mesh.instanceMap = {occurrencePathToInstanceIds: new Map([['10/11', [5]]])}
        const root = new Group()
        root.add(mesh)
        root.createSubset = jest.fn(() => [])
        iso.ifcModel = root
        iso.visualElementsIds = [100, 200]
        iso.viewer.getInstanceIdsForOccurrencePath = jest.fn(() => [5, 6])
        // A hidden child occurrence (instance 6) and a hidden product (200)
        // stay hidden while isolating, as on the batched path.
        iso.hideOccurrence(12, [6], {occurrencePath: [10, 11, 12]})
        iso.hideElementsById([200])
        iso.isolateOccurrences([{nodeId: 11, occurrencePath: [10, 11], solidExpressId: null}])
        // The rules' answer (#2546): the isolated occurrence's instances less
        // the hidden child's, so nothing is left to exclude.
        expect(root.createSubset).toHaveBeenLastCalledWith(expect.objectContaining({
          ids: [100], includeInstances: new Set([5]), excludeInstances: new Set(),
        }))
        expect(iso.tempIsolationModeOn).toBe(true)
      })

      it('keeps isolating by element id on a model that isn\'t occurrence-keyed', () => {
        const {iso, mesh} = setupBatchedIsolator()
        useStoreMock.getState.mockReturnValue({
          elementTypesMap: [], selectedElements: ['100'], selectedAnchorIds: ['100'],
          rootElement: {expressID: 1, children: [{expressID: 100, children: []}]},
        })
        iso.viewer.getInstanceIdsForOccurrencePath = jest.fn(() => [])
        iso.viewer.getSelectedIds = jest.fn(() => [100])
        iso.isolateSelectedElements()
        expect(visibility(mesh)).toEqual([true, true, false, false])
        expect(iso.isolatedOccurrences).toBeNull()
      })
    })

    it('isolates in place: only the isolated product stays visible, model stays in scene', () => {
      const {scene, pickable, iso, mesh} = setupBatchedIsolator()
      iso.viewer.getSelectedIds = jest.fn(() => [100])

      iso.isolateSelectedElements()

      // Pre-fix this detached the model and added a baked subset Mesh.
      expect(scene.children).toContain(mesh)
      expect(pickable).toEqual([mesh])
      expect(iso.isolationSubset).toBeNull()
      expect(visibility(mesh)).toEqual([true, true, false, false])
    })

    it('outlines the batch meshes themselves — there is no subset to point at', () => {
      const {iso, mesh} = setupBatchedIsolator()
      iso.viewer.getSelectedIds = jest.fn(() => [100])

      iso.isolateSelectedElements()

      // Pinning the argument matters because of what it costs: an OutlineEffect
      // whose selection holds a `THREE.BatchedMesh` compiles its mask pass
      // (postprocessing's DepthComparisonMaterial) with three's USE_BATCHING
      // define, and that shader ships without the batching chunks —
      // `'batchingMatrix' : undeclared identifier`, no outline at all, and a
      // per-frame `useProgram: program not valid`. `outlineBatching.js` patches
      // the material so this selection is drawable; if the batches ever stop
      // being what is selected here, that patch is dead weight, and if this
      // starts selecting batches somewhere the patch doesn't reach, the outline
      // silently disappears again.
      expect(iso.isolationOutlineEffect.setSelection).toHaveBeenCalledWith([mesh])
      expect(iso.isolationSubset).toBeNull()
    })

    it('renders the isolated part from the coloured batch, not a grey subset (#1806)', () => {
      const {scene, iso, mesh} = setupBatchedIsolator()
      iso.viewer.getSelectedIds = jest.fn(() => [100])

      iso.isolateSelectedElements()

      // What is on screen IS the batch — nothing else was added to the scene.
      // (Pre-fix a re-baked subset Mesh took its place, wearing the batch's
      // shared colourless material: the reported light grey. Asserting the
      // colour alone would still pass then, since the detached batch keeps its
      // colour texture — so the rendered-object assertion carries the claim.)
      expect(scene.children).toEqual([mesh])
      expect(mesh.getVisibleAt(0)).toBe(true)
      // The surviving instances still carry their own colour — the whole point
      // of masking rather than re-baking onto the batch's shared material.
      const isolated = colorAt(mesh, 0)
      expect(isolated.r).toBeCloseTo(1)
      expect(isolated.g).toBeCloseTo(0)
      expect(isolated.b).toBeCloseTo(0)
      // Masked-out instances keep theirs too, so un-isolating needs no repaint.
      const masked = colorAt(mesh, 2)
      expect(masked.g).toBeCloseTo(1)
      const stillMasked = colorAt(mesh, 3)
      expect(stillMasked.b).toBeCloseTo(1)
    })

    it('un-isolate restores full visibility and drops the mask (round trip)', () => {
      const {scene, pickable, iso, mesh} = setupBatchedIsolator()
      iso.viewer.getSelectedIds = jest.fn(() => [100])

      iso.isolateSelectedElements()
      // Midpoint: the isolate actually took effect (without this the round-trip
      // assertion below would pass against a no-op isolate).
      expect(visibility(mesh)).toEqual([true, true, false, false])

      iso.resetTempIsolation()

      expect(visibility(mesh)).toEqual([true, true, true, true])
      expect(mesh.userData.isolationMask).toBeUndefined()
      // No duplicate model in the scene / pick registry from the restore.
      expect(scene.children.filter((c) => c === mesh).length).toBe(1)
      expect(pickable).toEqual([mesh])
      expect(colorAt(mesh, 2).g).toBeCloseTo(1)
    })

    it('composes isolation with a product-type hide (both filters must pass)', () => {
      const {iso, mesh} = setupBatchedIsolator()
      // Hide 300 first, the way hideElementsById would.
      iso.hideElementsById([300])
      expect(visibility(mesh)).toEqual([true, true, true, false])

      // Isolate 100 + 300: 300 is isolated but still hidden, so it stays masked.
      iso.viewer.getSelectedIds = jest.fn(() => [100, 300])
      iso.isolateSelectedElements()
      expect(visibility(mesh)).toEqual([true, true, false, false])

      // Un-isolating returns to the hide-only state, not to everything-visible.
      iso.resetTempIsolation()
      expect(visibility(mesh)).toEqual([true, true, true, false])
    })

    it('hides a single occurrence of a reused part, leaving its sibling visible', () => {
      const {iso, mesh} = setupBatchedIsolator()
      // Occurrence id 1 is product 100's second placement (node 6 = its NAUO id).
      iso.hideOccurrence(6, [1])
      expect(visibility(mesh)).toEqual([true, false, true, true])

      iso.unHideOccurrence(6)
      expect(visibility(mesh)).toEqual([true, true, true, true])
      expect(mesh.userData.isolationMask).toBeUndefined()
    })

    it('unHideAllElements clears a product hide in place', () => {
      const {scene, pickable, iso, mesh} = setupBatchedIsolator()
      iso.hideElementsById([200])
      expect(visibility(mesh)).toEqual([true, true, false, true])

      iso.unHideAllElements()
      expect(visibility(mesh)).toEqual([true, true, true, true])
      expect(scene.children.filter((c) => c === mesh).length).toBe(1)
      expect(pickable).toEqual([mesh])
    })

    it('isolates the ids passed straight to initTemporaryIsolationSubset (BotChat)', () => {
      // BotChat calls this method directly, without entering isolation mode —
      // so the batched filter has to read `includedIds`, not `isolatedIds`.
      const {iso, mesh} = setupBatchedIsolator()
      iso.initTemporaryIsolationSubset([200])
      expect(iso.tempIsolationModeOn).toBe(false)
      expect(visibility(mesh)).toEqual([false, false, true, false])
    })

    // create-300 L0 (#1915). `visibility()` above walks every row with
    // `getVisibleAt`, which three throws on for a deleted id, so these read
    // the live ids explicitly. The mask follows each edit as it lands
    // (batchedEdit `onBatchEdit`), so nothing here re-applies isolation by
    // hand between an edit and its assertion.
    describe('around edits', () => {
      let edit
      beforeAll(() => {
        edit = require('../../model/batchedEdit')
      })

      /**
       * @param {object} mesh BatchedMesh
       * @param {Array<number>} ids batch ids to read
       * @return {Array<boolean>}
       */
      function visibleAt(mesh, ids) {
        return ids.map((batchId) => mesh.getVisibleAt(batchId))
      }

      /**
       * Paste one instance of the fixture's shape (source id 999).
       *
       * @param {object} mesh BatchedMesh
       * @param {number} parent product id
       * @param {number} x translation
       * @return {number} the paste's batch id
       */
      function paste(mesh, parent, x) {
        return edit.addBatchedInstance(mesh, mesh.getGeometryIdAt(0),
          {parent, occurrenceId: 4, geometryId: 999, color: {x: 1, y: 0, z: 0, w: 1}},
          new Matrix4().makeTranslation(x, 0, 0))
      }

      it('isolates, hides and restores around a deleted instance', () => {
        const {iso, mesh} = setupBatchedIsolator()
        edit.deleteBatchedInstance(mesh, 2) // product 200

        iso.viewer.getSelectedIds = jest.fn(() => [100])
        expect(() => iso.isolateSelectedElements()).not.toThrow()
        expect(visibleAt(mesh, [0, 1, 3])).toEqual([true, true, false])

        expect(() => iso.resetTempIsolation()).not.toThrow()
        expect(visibleAt(mesh, [0, 1, 3])).toEqual([true, true, true])
        expect(mesh.userData.isolationMask).toBeUndefined()
      })

      it('masks an instance pasted while isolated the moment it lands, past the mask\'s end', () => {
        const {iso, mesh} = setupBatchedIsolator()
        iso.viewer.getSelectedIds = jest.fn(() => [100])
        iso.isolateSelectedElements()
        expect(mesh.userData.isolationMask.base).toHaveLength(4)

        // A paste of product 300 while isolated: no id is free, so three
        // appends it at 4 — one past the mask taken at isolate time. 300 is
        // not isolated, so the paste is masked like its siblings.
        const pasted = paste(mesh, 300, 40)
        expect(pasted).toBe(4)
        expect(visibleAt(mesh, [0, 1, 2, 3, 4])).toEqual([true, true, false, false, false])

        iso.resetTempIsolation()

        // Un-isolating hands the paste back visible, like everything else.
        expect(visibleAt(mesh, [0, 1, 2, 3, 4])).toEqual([true, true, true, true, true])
      })

      // Review of #2604: an element created while an isolation is on (a
      // replayed duplicate or extrusion, model-edit.md §6f) gets a parent id
      // the tree walk behind `_undrawnIds` never saw. It sits under the root
      // (model-edit.md §6e), outside every isolated node: not drawn, unless
      // the user shows it, which adds it to the isolation. Main kept it out
      // through the isolation's parent whitelist.
      it('keeps an element created during an isolation out of it, until the user shows it', () => {
        const {iso, mesh} = setupBatchedIsolator()
        iso.viewer.getSelectedIds = jest.fn(() => [100])
        iso.isolateSelectedElements()

        const created = paste(mesh, 900, 40)
        expect(visibleAt(mesh, [0, 1, 2, 3, created])).toEqual([true, true, false, false, false])
        // Its row's eye reads hidden, so a click on it shows it.
        expect(iso.isRowHidden({elementId: 900})).toBe(true)
        // A later pass over the rules (a hide inside the isolation) agrees.
        iso.hideElementsById([200])
        expect(visibleAt(mesh, [0, 1, 2, 3, created])).toEqual([true, true, false, false, false])

        // Shown on its own, it is drawn alongside the isolated element.
        iso.unHideElementsById([900])
        expect(visibleAt(mesh, [0, 1, 2, 3, created])).toEqual([true, true, false, false, true])
        expect(iso.isRowHidden({elementId: 900})).toBe(false)

        iso.resetTempIsolation()
        expect(visibleAt(mesh, [0, 1, 2, 3, created])).toEqual([true, true, false, true, true])
      })

      it('keeps a paste of the isolated product shown when it takes an id isolation was hiding', () => {
        // three issues a recycled id visible, so the paste LOOKS right with or
        // without the mask's listener. What the listener fixes is the mask:
        // without it, `allow` still says "hidden" for the old product 300 at
        // id 3, and the next residency write (through the wrapper) hides the
        // isolated product's paste.
        const {iso, mesh} = setupBatchedIsolator()
        iso.viewer.getSelectedIds = jest.fn(() => [200])
        iso.isolateSelectedElements()
        edit.deleteBatchedInstance(mesh, 3)

        const pasted = paste(mesh, 200, 40)
        expect(pasted).toBe(3)
        mesh.setVisibleAt(pasted, true) // what residency's apply writes

        expect(visibleAt(mesh, [0, 1, 2, 3])).toEqual([false, false, true, true])
      })

      it('treats a paste into a recycled id as new, not as the deleted instance was', () => {
        const {iso, mesh} = setupBatchedIsolator()
        // Residency evicts product 200, then an isolation of 100 snapshots that
        // into the mask: base[2] = 0, allow[2] = 0.
        mesh.setVisibleAt(2, false)
        iso.viewer.getSelectedIds = jest.fn(() => [100])
        iso.isolateSelectedElements()
        edit.deleteBatchedInstance(mesh, 2)

        // A paste of product 100: three recycles id 2 (BatchedMesh.js:580-591).
        // 100 is isolated, so the paste shows — unless the mask still carries
        // the deleted instance's eviction for id 2.
        const pasted = paste(mesh, 100, 40)
        expect(pasted).toBe(2)
        expect(visibleAt(mesh, [0, 1, 2, 3])).toEqual([true, true, true, false])

        iso.resetTempIsolation()
        expect(visibleAt(mesh, [0, 1, 2, 3])).toEqual([true, true, true, true])
      })

      it('residency remeasured after a paste still records an eviction isolation was hiding', () => {
        // ResidencyController remeasures after an edit. Its fresh records must
        // not adopt three's bit as residency's own belief: under the mask that
        // bit is base AND allow, so isolation's hide on id 2 would read as
        // "already evicted" and the eviction below would never reach `base`.
        const {iso, mesh} = setupBatchedIsolator()
        const residency = new ResidencyController(mesh)
        iso.viewer.getSelectedIds = jest.fn(() => [100])
        iso.isolateSelectedElements()
        paste(mesh, 100, 40)

        residency.setTarget(0)
        iso.resetTempIsolation()

        expect(visibleAt(mesh, [0, 1, 2, 3, 4])).toEqual([false, false, false, false, false])
      })

      // Both listeners write an added instance's bit: residency's write lands
      // in `base` through the mask wrapper, the isolator's in `allow`. Each case
      // is one where they DISAGREE about the paste, so the result shows that
      // both ruled — `base AND allow` — and release replays residency's
      // intent, not the isolator's. Run in both subscription orders.
      it.each([
        ['residency hides, isolation shows', 0, 100, true],
        ['residency hides, isolation shows', 0, 100, false],
        ['residency shows, isolation hides', 0.99, 300, true],
        ['residency shows, isolation hides', 0.99, 300, false],
      ])('%s a paste: hidden, and released to residency (target %s, product %s, residency subscribed first: %s)',
        (_case, target, product, residencyFirst) => {
          const {iso, mesh} = setupBatchedIsolator()
          iso.viewer.getSelectedIds = jest.fn(() => [100])
          let residency
          if (residencyFirst) {
            residency = new ResidencyController(mesh)
            residency.setTarget(target)
            iso.isolateSelectedElements()
          } else {
            iso.isolateSelectedElements()
            residency = new ResidencyController(mesh)
            residency.setTarget(target)
          }

          const pasted = paste(mesh, product, 40)
          expect(mesh.getVisibleAt(pasted)).toBe(false)

          iso.resetTempIsolation()
          // Five instances at 0.99 keep all five; at 0, none.
          expect(mesh.getVisibleAt(pasted)).toBe(target > 0)
          residency.setTarget(1)
          expect(visibleAt(mesh, [0, 1, 2, 3, pasted])).toEqual([true, true, true, true, true])
        })

      it('a paste of the isolated product into its own freed id is shown, not the old eviction', () => {
        // Same product into the same id: nothing about membership changes, so
        // the reset has to come from the DELETE forgetting the id.
        const {iso, mesh} = setupBatchedIsolator()
        mesh.setVisibleAt(1, false) // residency evicts product 100's second placement
        iso.viewer.getSelectedIds = jest.fn(() => [100])
        iso.isolateSelectedElements()
        expect(visibleAt(mesh, [0, 1, 2, 3])).toEqual([true, false, false, false])
        edit.deleteBatchedInstance(mesh, 1)
        const pasted = paste(mesh, 100, 40)
        expect(pasted).toBe(1)
        expect(visibleAt(mesh, [0, 1, 2, 3])).toEqual([true, true, false, false])

        // Release replays `base`: the old eviction of id 1 must be gone with
        // the instance that had it.
        iso.resetTempIsolation()
        expect(visibleAt(mesh, [0, 1, 2, 3])).toEqual([true, true, true, true])
      })

      it('un-isolating does not replay the deleted instance\'s eviction onto a paste', () => {
        const {iso, mesh} = setupBatchedIsolator()
        mesh.setVisibleAt(2, false)
        iso.viewer.getSelectedIds = jest.fn(() => [100])
        iso.isolateSelectedElements()
        edit.deleteBatchedInstance(mesh, 2)
        const pasted = paste(mesh, 300, 40)
        expect(pasted).toBe(2)

        iso.resetTempIsolation()

        expect(visibleAt(mesh, [0, 1, 2, 3])).toEqual([true, true, true, true])
      })

      it('follows edits only while a mask is installed, and wraps nothing but setVisibleAt', () => {
        const {iso, mesh} = setupBatchedIsolator()
        iso.viewer.getSelectedIds = jest.fn(() => [100])
        iso.isolateSelectedElements()
        // Isolating also clears the selection highlight, whose state holds
        // its own (mesh-lifetime) subscription; the mask's is the other one.
        const withMask = edit.batchEditListenerCount(mesh)
        expect(withMask).toBeGreaterThanOrEqual(1)
        expect(Object.prototype.hasOwnProperty.call(mesh, 'addInstance')).toBe(false)
        // A second pass reuses the mask and its one subscription.
        iso._applyBatchedVisibility()
        expect(edit.batchEditListenerCount(mesh)).toBe(withMask)

        iso.resetTempIsolation()

        expect(edit.batchEditListenerCount(mesh)).toBe(withMask - 1)
        // With no mask, a paste is three's default: shown, and nothing writes
        // a mask that is gone.
        const pasted = paste(mesh, 300, 40)
        expect(mesh.getVisibleAt(pasted)).toBe(true)
        expect(mesh.userData.isolationMask).toBeUndefined()
      })
    })

    it('dispose releases the mask so the model is left as residency had it', () => {
      const {iso, mesh} = setupBatchedIsolator()
      mesh.setVisibleAt(3, false) // a residency eviction
      iso.viewer.getSelectedIds = jest.fn(() => [100])
      iso.isolateSelectedElements()

      iso.dispose()

      expect(mesh.userData.isolationMask).toBeUndefined()
      expect(visibility(mesh)).toEqual([true, true, true, false])
    })

    // open-205 (#2023): a disposed viewer can be held for a while by closures
    // from before an in-app switch; its isolator must not keep the old model
    // (and, on the main-thread engine, its IfcAPI) reachable through it.
    it('dispose lets go of the model and the subsets cut from it', () => {
      const {iso} = setupBatchedIsolator()
      iso.viewer.getSelectedIds = jest.fn(() => [100])
      iso.isolateSelectedElements()
      expect(iso.ifcModel).not.toBeNull()

      iso.dispose()

      expect(iso.ifcModel).toBeNull()
      expect(iso.unhiddenSubset).toBeNull()
      expect(iso.isolationSubset).toBeNull()
      expect(iso.revealedElementsSubset).toBeNull()
    })

    it('preserves residency\'s eviction across an isolate / un-isolate round trip', () => {
      // Residency (ResidencyController) owns the same setVisibleAt bit. Its
      // intent must survive isolation rather than being blanket-restored —
      // hence the mask's `base` snapshot + setVisibleAt interception.
      const {iso, mesh} = setupBatchedIsolator()
      const residency = new ResidencyController(mesh)
      expect(residency.instanceCount).toBe(4)
      // Evict everything, then bring half back: instance 0 (nearest the camera
      // proxy) is not what matters — only that SOME instances are evicted.
      residency.setTarget(0)
      expect(visibility(mesh)).toEqual([false, false, false, false])

      iso.viewer.getSelectedIds = jest.fn(() => [100])
      iso.isolateSelectedElements()
      // Isolation can't resurrect what residency evicted.
      expect(visibility(mesh)).toEqual([false, false, false, false])

      // Residency re-admits everything WHILE isolated: isolation still wins for
      // the parts it masks, but the intent is recorded.
      residency.setTarget(1)
      expect(visibility(mesh)).toEqual([true, true, false, false])

      iso.resetTempIsolation()
      expect(visibility(mesh)).toEqual([true, true, true, true])
    })

    it('keeps a user hide through a camera-motion overlay and brings back only what motion evicted', () => {
      // B3: the motion overlay writes the same setVisibleAt bit, through the
      // same mask, so a part the user hid stays hidden at rest and in motion,
      // and the restore at rest shows only what motion took away.
      const {iso, mesh} = setupBatchedIsolator()
      const residency = new ResidencyController(mesh)
      iso.hideElementsById([300])
      expect(visibility(mesh)).toEqual([true, true, true, false])

      residency.beginMotion()
      residency.setMotionFraction(0.5)
      expect(visibility(mesh).filter(Boolean).length).toBeLessThan(3)
      // Motion can only take away: the hidden part is never drawn.
      expect(visibility(mesh)[3]).toBe(false)
      residency.endMotion()
      expect(visibility(mesh)).toEqual([true, true, true, false])

      // And the hide still lifts to the full set, residency's intent intact.
      iso.unHideElementsById([300])
      expect(visibility(mesh)).toEqual([true, true, true, true])
    })

    it('restores residency\'s exact visibility on un-isolate, not everything-visible', () => {
      const {iso, mesh} = setupBatchedIsolator()
      // Simulate an eviction of instance 3 — setVisibleAt is residency's only
      // write surface, so this is exactly what the controller does.
      mesh.setVisibleAt(3, false)

      iso.viewer.getSelectedIds = jest.fn(() => [100])
      iso.isolateSelectedElements()
      expect(visibility(mesh)).toEqual([true, true, false, false])

      iso.resetTempIsolation()
      // Instance 3 stays evicted: the mask replayed residency's snapshot.
      expect(visibility(mesh)).toEqual([true, true, true, false])
      expect(mesh.userData.isolationMask).toBeUndefined()
    })


    // ------------------------------------------------------------------
    // Selection paint vs. isolation (Share#1806). On this path the selection
    // highlight is not an overlay Mesh but cyan written onto the live
    // instances (`applyBatchedSelection` → `setColorAt`). Every user-reachable
    // isolate goes through `isolateSelectedElements`, which isolates *the
    // selection* — so the isolated part is exactly the part wearing cyan, and
    // without an explicit clear "isolating a part preserves its colour" fails
    // on its own default flow. `_clearSelectionVisualOnly` is the seam: it was
    // a no-op for batched models (it only knew the highlighter + Conway
    // subsets), so hide was blind to this too.
    // ------------------------------------------------------------------

    /** Cyan `batchedHighlight` paints selection with (its DEFAULT_HIGHLIGHT). */
    const SELECTION_CYAN = {r: 0, g: 0.8, b: 1}

    /**
     * Assert one instance's live colour in the batch's colour texture — what
     * the GPU actually draws, as opposed to `instanceColors`, the JS side-array
     * of ORIGINAL colours that `setColorAt` never writes (so comparing that
     * across an isolate can't fail: it is byte-identical either way).
     *
     * @param {object} mesh BatchedMesh
     * @param {number} batchId
     * @param {object} rgb expected `{r,g,b}` 0..1
     */
    function expectColorAt(mesh, batchId, rgb) {
      const c = colorAt(mesh, batchId)
      expect([c.r, c.g, c.b].map((v) => Math.round(v * 100) / 100))
        .toEqual([rgb.r, rgb.g, rgb.b].map((v) => Math.round(v * 100) / 100))
    }

    /**
     * Point the mock viewer's selection entry points at the real batched
     * highlight, as `ShareViewer#setSelection` / `#setInstanceSelection` do on
     * this path. The restore assertions need it: un-isolate rebuilds the visual
     * by calling back through the viewer, so a bare `jest.fn()` would record
     * the call and repaint nothing.
     *
     * @param {IfcIsolator} iso
     * @param {object} mesh BatchedMesh
     */
    function wireBatchedSelection(iso, mesh) {
      iso.viewer.setSelection = jest.fn(
        (_modelID, ids) => applyBatchedSelection(mesh, ids, SELECTION_CYAN))
      iso.viewer.setInstanceSelection = jest.fn(
        (_modelID, ids) => applyBatchedInstanceSelection(mesh, ids, SELECTION_CYAN))
    }

    /**
     * Seed the mocked store for one test and restore the module-singleton
     * mock afterwards (it is shared across this file's suites).
     *
     * @param {object} state extra store fields to serve
     * @param {Function} body the test body
     */
    function withStoreState(state, body) {
      const useStore = require('../../store/useStore').default
      const orig = useStore.getState.getMockImplementation()
      useStore.getState.mockImplementation(() => ({elementTypesMap: [], ...state}))
      try {
        body()
      } finally {
        useStore.getState.mockImplementation(orig)
      }
    }

    it('isolate clears the selection paint, so the isolated part shows its own colour (#1806)', () => {
      const {iso, mesh} = setupBatchedIsolator()
      // Select product 100 the way ShareViewer does on this path.
      applyBatchedSelection(mesh, [100], SELECTION_CYAN)
      // Midpoint — the paint really is on both of 100's occurrences, so the
      // assertions after the isolate have something to go red against.
      expectColorAt(mesh, 0, SELECTION_CYAN)
      expectColorAt(mesh, 1, SELECTION_CYAN)

      iso.viewer.getSelectedIds = jest.fn(() => [100])
      iso.isolateSelectedElements()

      // Both occurrences of the reused product are back to their own red.
      expectColorAt(mesh, 0, {r: 1, g: 0, b: 0})
      expectColorAt(mesh, 1, {r: 1, g: 0, b: 0})
      // The isolate itself still happened (a clear that also broke isolation
      // would otherwise satisfy the colour assertions).
      expect(visibility(mesh)).toEqual([true, true, false, false])
    })

    it('an isolation that is not the selection keeps the selection\'s paint (#2544)', () => {
      // A link's isolation with a selection inside it: 100 is selected and
      // painted, and the link isolates 100 and 200 together.
      withStoreState({selectedElements: ['100']}, () => {
        const {iso, mesh} = setupBatchedIsolator()
        applyBatchedSelection(mesh, [100], SELECTION_CYAN)
        iso.isolateElementsById([100, 200])
        expectColorAt(mesh, 0, SELECTION_CYAN)
        expectColorAt(mesh, 1, SELECTION_CYAN)
        expect(iso.isSelectionPaintSuppressed()).toBe(false)
        expect(visibility(mesh)).toEqual([true, true, true, false])
      })
    })

    it('an isolation of exactly the selection, from a link, drops its paint as the live Isolate does', () => {
      withStoreState({selectedElements: ['100']}, () => {
        const {iso, mesh} = setupBatchedIsolator()
        applyBatchedSelection(mesh, [100], SELECTION_CYAN)
        iso.isolateElementsById([100])
        expectColorAt(mesh, 0, {r: 1, g: 0, b: 0})
        expectColorAt(mesh, 1, {r: 1, g: 0, b: 0})
        expect(iso.isSelectionPaintSuppressed()).toBe(true)
      })
    })

    it('isolate drops only the paint — the logical selection is untouched', () => {
      const useStore = require('../../store/useStore').default
      useStore.setState.mockClear()
      const {iso, mesh} = setupBatchedIsolator()
      applyBatchedSelection(mesh, [100], SELECTION_CYAN)
      iso.viewer.getSelectedIds = jest.fn(() => [100])
      // The viewer's own selection cache — read by later picks and by the
      // permalink — must survive the clear as well.
      iso.viewer._selectedExpressIds = [100]

      iso.isolateSelectedElements()

      const setStateCalls = useStore.setState.mock.calls.map((c) => c[0])
      // Isolation state was published (so the scan below isn't over nothing).
      expect(setStateCalls.some((c) => c && 'isTempIsolationModeOn' in c)).toBe(true)
      // …and nothing wrote the store-side selection. CadView's
      // `[selectedElements, selectedInstanceIds]` effect therefore doesn't
      // re-run and can't repaint over the clear.
      const selectionWrite = setStateCalls.find(
        (c) => c && ('selectedElements' in c || 'selectedInstanceIds' in c))
      expect(selectionWrite).toBeUndefined()
      expect(iso.viewer._selectedExpressIds).toEqual([100])
    })

    it('un-isolate repaints the selection cyan from the preserved store state', () => {
      withStoreState({selectedElements: ['100'], selectedInstanceIds: []}, () => {
        const {iso, mesh} = setupBatchedIsolator()
        wireBatchedSelection(iso, mesh)
        applyBatchedSelection(mesh, [100], SELECTION_CYAN)
        iso.viewer.getSelectedIds = jest.fn(() => [100])

        iso.isolateSelectedElements()
        expectColorAt(mesh, 0, {r: 1, g: 0, b: 0}) // midpoint: cleared

        iso.resetTempIsolation()

        // Every occurrence of the selected product is cyan again.
        expectColorAt(mesh, 0, SELECTION_CYAN)
        expectColorAt(mesh, 1, SELECTION_CYAN)
        // Unselected parts were never touched by any of it.
        expectColorAt(mesh, 2, {r: 0, g: 1, b: 0})
      })
    })

    it('un-isolate restores a per-occurrence selection to that occurrence only', () => {
      // `selectedInstanceIds` narrowing (`applyBatchedInstanceSelection`) is a
      // second repaint on top of the parent-level one; the rebuild has to run
      // both or a per-occurrence pick comes back highlighting all six
      // occurrences of the part.
      withStoreState({selectedElements: ['100'], selectedInstanceIds: [1]}, () => {
        const {iso, mesh} = setupBatchedIsolator()
        wireBatchedSelection(iso, mesh)
        applyBatchedSelection(mesh, [100], SELECTION_CYAN)
        applyBatchedInstanceSelection(mesh, [1], SELECTION_CYAN)
        iso.viewer.getSelectedIds = jest.fn(() => [100])

        iso.isolateSelectedElements()
        expectColorAt(mesh, 1, {r: 1, g: 0, b: 0}) // midpoint: cleared

        iso.resetTempIsolation()

        expectColorAt(mesh, 1, SELECTION_CYAN)
        expectColorAt(mesh, 0, {r: 1, g: 0, b: 0}) // sibling occurrence stays red
      })
    })

    it('a selection made while isolated still paints cyan', () => {
      // The clear is one-shot at isolate time, not a suppression: clicking a
      // part while isolated must still give the normal selection feedback.
      const {iso, mesh} = setupBatchedIsolator()
      iso.viewer.getSelectedIds = jest.fn(() => [100])
      iso.isolateSelectedElements()
      expectColorAt(mesh, 0, {r: 1, g: 0, b: 0})

      applyBatchedSelection(mesh, [100], SELECTION_CYAN)

      expectColorAt(mesh, 0, SELECTION_CYAN)
    })

    it('hide clears the selection paint too (same seam)', () => {
      const {iso, mesh} = setupBatchedIsolator()
      applyBatchedSelection(mesh, [200], SELECTION_CYAN)
      expectColorAt(mesh, 2, SELECTION_CYAN)

      iso.viewer.getSelectedIds = jest.fn(() => [200])
      iso.hideSelectedElements()

      // Green again — and masked out, so the hide itself ran.
      expectColorAt(mesh, 2, {r: 0, g: 1, b: 0})
      expect(mesh.getVisibleAt(2)).toBe(false)
    })
  })


  // Review of #2604, round 4. The isolation was two rules, `root: hide` and
  // `X: show`, in the same space as the user's own, so any `show` the user
  // had made was nearer than the root's hide and leaked into every later
  // isolation (P1), and the STEP isolate path kept a show on each listed
  // occurrence (P2). It is now a mask over the user's rules
  // (visibilityRules.js). Each sequence is the review's, through the
  // isolator's public methods, asserting what is drawn.
  describe('an isolation is a mask over the user\'s rules (review of #2604, round 4)', () => {
    const useStoreMock = require('../../store/useStore').default

    afterEach(() => {
      useStoreMock.getState.mockReturnValue({elementTypesMap: []})
    })

    /**
     * Site 1 with container 10 (parts 11, 12) and element 20; 11, 12 and 20
     * have geometry. The subset builds are stubbed: what is drawn is the
     * rules' answer, which every backend reads.
     *
     * @return {IfcIsolator}
     */
    function makeTreeIsolator() {
      const iso = makeIsolator()
      iso.ifcModel = {}
      iso.initTemporaryIsolationSubset = jest.fn()
      iso.initHideOperationsSubset = jest.fn()
      iso._restoreModelToScene = jest.fn()
      iso.spatialStructure = {1: [10, 20], 10: [11, 12]}
      iso.visualElementsIds = [11, 12, 20]
      return iso
    }

    /**
     * @param {IfcIsolator} iso
     * @return {Array<number>} the elements with geometry that are drawn
     */
    function drawn(iso) {
      return iso.visualElementsIds.filter((id) => !iso._isElementUndrawn(id))
    }

    // Break-it (each of L, K, I): in visibilityRules#isDrawn, draw a node
    // with a user `show` outside every isolated node, and 11 is drawn here.
    it('L: a part shown under a hidden container is not drawn in an isolation of something else', () => {
      const iso = makeTreeIsolator()
      iso.hideElementsById([10])
      iso.unHideElementsById([11])
      expect(drawn(iso)).toEqual([11, 20])
      iso.isolateElementsById([20])
      expect(drawn(iso)).toEqual([20])
      expect(iso.canBePickedInScene(11)).toBe(false)
      iso.resetTempIsolation()
      expect(drawn(iso)).toEqual([11, 20])
      expect(iso.elementRuleEntries()).toEqual([[10, 'hide'], [11, 'show']])
    })

    it('K: a row shown during an isolation joins it, and is not drawn in the next one', () => {
      const iso = makeTreeIsolator()
      iso.isolateElementsById([20])
      iso.unHideElementsById([11])
      expect(drawn(iso)).toEqual([11, 20])
      // It joined the isolation: its glasses, and the link's `iso=`.
      expect(iso.isolatedIds).toEqual([20, 11])
      expect(useStoreMock.setState).toHaveBeenCalledWith({isolatedElements: {20: true, 11: true}})
      expect(iso.elementRuleEntries()).toEqual([])
      iso.resetTempIsolation()
      expect(drawn(iso)).toEqual([11, 12, 20])
      iso.isolateElementsById([12])
      expect(drawn(iso)).toEqual([12])
    })

    // Break-it: skip dropStaleShows in _refreshVisibility, and the rules
    // keep `11: show`.
    it('I: a show left with no hide above it goes, so it leaks into no later isolation', () => {
      const iso = makeTreeIsolator()
      iso.hideElementsById([10])
      iso.unHideElementsById([11])
      iso.unHideElementsById([10])
      expect(drawn(iso)).toEqual([11, 12, 20])
      expect(iso.elementRuleEntries()).toEqual([])
      expect(iso.hiddenIds).toEqual([])
      iso.isolateElementsById([20])
      expect(drawn(iso)).toEqual([20])
    })

    // Break-it: restore the guard over top-most ids, and this is refused.
    it('P3.1: isolating a hidden container named with a part shown under it draws that part', () => {
      const iso = makeTreeIsolator()
      iso.viewer.getSelectedIds.mockReturnValue([10, 11, 12])
      iso.hideSelectedElements()
      expect(iso.elementRuleEntries()).toEqual([[10, 'hide']])
      iso.unHideElementsById([11])
      iso.isolateElementsById([10, 11, 12])
      expect(iso.tempIsolationModeOn).toBe(true)
      expect(drawn(iso)).toEqual([11])
    })

    // Break-it: let the refusal pass whenever any id named has no hide of
    // its own, and the isolation goes on drawing nothing.
    it('P3.2: an isolation that would draw nothing is refused, and the state is unchanged', () => {
      const iso = makeTreeIsolator()
      iso.hideElementsById([11])
      iso.hideElementsById([12])
      iso.isolateElementsById([10, 11, 12])
      expect(iso.tempIsolationModeOn).toBe(false)
      expect(iso.initTemporaryIsolationSubset).not.toHaveBeenCalled()
      expect(drawn(iso)).toEqual([20])
      // A link or a kept state still puts it back as sent.
      iso.isolateElementsById([10, 11, 12], {restoring: true})
      expect(iso.tempIsolationModeOn).toBe(true)
      expect(drawn(iso)).toEqual([])
    })

    // The first round's bug, now by construction rather than by reducing the
    // isolated list: the isolation keeps every id named, and a hide on a
    // container between two of them still wins.
    it('isolating a container with its parts listed keeps them all, and a hide on the container inside wins', () => {
      const iso = makeTreeIsolator()
      iso.isolateElementsById([1, 10, 11, 12])
      iso.hideElementsById([10])
      expect(drawn(iso)).toEqual([20])
      expect(iso.isolatedIds).toEqual([1, 10, 11, 12])
    })

    // Break-it: put back the hidden set as hide rules (hideElementsById), as
    // before, and 11 is hidden again.
    it('P3.4: a re-init puts back a show under a hide', () => {
      const {reapplyHiddenElements} = require('../../Containers/modelPlacement')
      const sender = makeTreeIsolator()
      sender.hideElementsById([10])
      sender.unHideElementsById([11])
      const hiddenElements = Object.fromEntries(sender.hiddenIds.map((id) => [id, true]))
      useStoreMock.getState.mockReturnValue({elementTypesMap: [], hiddenElements, selectedElements: []})
      const rebuilt = makeTreeIsolator()
      reapplyHiddenElements({isolator: rebuilt})
      expect(drawn(rebuilt)).toEqual([11, 20])
      expect(rebuilt.elementRuleEntries()).toEqual([[10, 'hide'], [11, 'show']])
    })

    // Break-it: drop the `isHidingOff` reset from reapplyHiddenElements, and
    // the store keeps a Hidden chip, off, over a viewer that holds no hides.
    it('a re-init over hides switched off (#2609) says they are gone', () => {
      const {reapplyHiddenElements} = require('../../Containers/modelPlacement')
      useStoreMock.getState.mockReturnValue({elementTypesMap: [], hiddenElements: {}, isHidingOff: true, selectedElements: []})
      useStoreMock.setState.mockClear()
      const rebuilt = makeTreeIsolator()
      reapplyHiddenElements({isolator: rebuilt})
      expect(useStoreMock.setState).toHaveBeenCalledWith({isHidingOff: false})
      expect(drawn(rebuilt)).toEqual([11, 12, 20])
    })

    describe('STEP occurrences', () => {
      /**
       * Assembly row 10 with part rows 11 (instances 0, 1: body rows 11.12
       * and 11.13) and 14 (instance 2), and row 20 (instance 3).
       *
       * @param {object} [state] store state beyond the tree
       * @return {IfcIsolator}
       */
      function makeStepIsolator(state = {}) {
        const iso = makeTreeIsolator()
        const byPath = {
          '10': [0, 1, 2], '10/11': [0, 1], '10/11/12': [0], '10/11/13': [1], '10/14': [2], '20': [3],
        }
        iso.viewer.getInstanceIdsForOccurrencePath = jest.fn((modelId, path) => byPath[path.join('/')] ?? [])
        iso._occurrenceKeyed = true
        useStoreMock.getState.mockReturnValue({
          elementTypesMap: [], selectedElements: [], selectedOccurrencePath: null, selectedSolidExpressId: null,
          rootElement: {expressID: 1, children: [
            {expressID: 10, occurrencePath: [10], children: [
              {expressID: 11, occurrencePath: [10, 11], children: [
                {expressID: 12, occurrencePath: [10, 11, 12], children: []},
                {expressID: 13, occurrencePath: [10, 11, 13], children: []},
              ]},
              {expressID: 14, occurrencePath: [10, 14], children: []},
            ]},
            {expressID: 20, occurrencePath: [20], children: []},
          ]},
          ...state,
        })
        return iso
      }

      const row = (...path) => ({nodeId: path[path.length - 1], occurrencePath: path, solidExpressId: null})
      const withIds = (iso, occurrence) => ({
        ...occurrence, instanceIds: iso.viewer.getInstanceIdsForOccurrencePath(0, occurrence.occurrencePath),
      })

      /**
       * @param {IfcIsolator} iso
       * @return {Array<number>} the instances drawn
       */
      function drawnInstances(iso) {
        const all = [0, 1, 2, 3]
        const isolated = iso._drawnIsolatedInstanceSet()
        if (isolated) {
          return all.filter((id) => isolated.has(id))
        }
        const hidden = iso._hiddenInstanceIdSet()
        return all.filter((id) => !hidden.has(id))
      }

      // Break-it: in visibilityRules#coveredMembers, count user rules
      // shallower than the top-most isolated node, and 1 is drawn.
      it('J: a stale shown occurrence goes, and leaks into no later isolation', () => {
        const iso = makeStepIsolator()
        iso.hideOccurrences([withIds(iso, row(10))])
        iso.unHideOccurrences([row(10, 11)])
        iso.unHideOccurrences([row(10)])
        expect(drawnInstances(iso)).toEqual([0, 1, 2, 3])
        expect(iso.shownOccurrences.size).toBe(0)
        iso.isolateOccurrences([row(20)])
        expect(drawnInstances(iso)).toEqual([3])
      })

      it('L: an occurrence shown under a hidden one is not drawn in an isolation elsewhere', () => {
        const iso = makeStepIsolator()
        iso.hideOccurrences([withIds(iso, row(10))])
        iso.unHideOccurrences([row(10, 11)])
        expect(drawnInstances(iso)).toEqual([0, 1, 3])
        iso.isolateOccurrences([row(20)])
        expect(drawnInstances(iso)).toEqual([3])
        iso.resetTempIsolation()
        expect(drawnInstances(iso)).toEqual([0, 1, 3])
      })

      it('K: a row shown during an isolation joins it, and is not drawn in the next one', () => {
        const iso = makeStepIsolator()
        iso.isolateOccurrences([row(20)])
        expect(iso.isRowHidden({elementId: 14, occurrencePath: [10, 14]})).toBe(true)
        iso.unHideOccurrences([row(10, 14)])
        expect(drawnInstances(iso)).toEqual([2, 3])
        expect(iso.isRowHidden({elementId: 14, occurrencePath: [10, 14]})).toBe(false)
        expect(iso.isolatedOccurrences.map(({occurrencePath}) => occurrencePath.join('/'))).toEqual(['20', '10/14'])
        expect(iso.shownOccurrences.size).toBe(0)
        iso.resetTempIsolation()
        iso.isolateOccurrences([row(10, 11)])
        expect(drawnInstances(iso)).toEqual([0, 1])
      })

      // P2: the IFC equivalent draws nothing of the part.
      // Break-it: read the user's rules only up to the NEAREST isolated
      // occurrence, and instance 0 stays drawn.
      it('G: isolating an assembly and a body below it, then hiding the part between, hides the body', () => {
        const iso = makeStepIsolator()
        iso.isolateOccurrences([row(10), row(10, 11, 12)])
        expect(drawnInstances(iso)).toEqual([0, 1, 2])
        iso.hideOccurrences([withIds(iso, row(10, 11))])
        expect(drawnInstances(iso)).toEqual([2])
        expect(iso.isRowHidden({elementId: 12, occurrencePath: [10, 11, 12]})).toBe(true)
        expect(iso.isRowHidden({elementId: 11, occurrencePath: [10, 11]})).toBe(true)
      })

      it('G: hiding the isolated assembly itself hides the body isolated below it', () => {
        const iso = makeStepIsolator()
        iso.isolateOccurrences([row(10), row(10, 11, 12)])
        iso.hideOccurrences([withIds(iso, row(10))])
        expect(drawnInstances(iso)).toEqual([])
      })

      // The hide side of P2: H on an assembly named with a body below it put
      // a hide on both, so showing the assembly left the body hidden; IFC's
      // H puts one on the top-most only.
      // Break-it: drop the top-most reduction in hideSelectedElements, and
      // instance 0 stays hidden.
      it('H on an assembly named with a body below it hides the assembly only, as IFC does', () => {
        const iso = makeStepIsolator({
          selectedElements: ['10', '12'], selectedAnchorIds: ['10', '12'],
          selectedOccurrenceRows: [row(10), row(10, 11, 12)],
        })
        iso.hideSelectedElements()
        expect([...iso.hiddenOccurrences.keys()]).toEqual(['10#'])
        expect(drawnInstances(iso)).toEqual([3])
        iso.unHideOccurrences([row(10)])
        expect(drawnInstances(iso)).toEqual([0, 1, 2, 3])
      })
    })
  })


  describe('flattenChildren (integer elementId branch)', () => {
    it('returns just [elementId] if the element has no children', () => {
      const iso = makeIsolator()
      iso.spatialStructure = {5: []}
      expect(iso.flattenChildren(5)).toEqual([5])
    })

    it('flattens a one-level tree', () => {
      const iso = makeIsolator()
      iso.spatialStructure = {1: [2, 3], 2: [], 3: []}
      expect(iso.flattenChildren(1).sort()).toEqual([1, 2, 3])
    })

    it('flattens a multi-level tree', () => {
      const iso = makeIsolator()
      iso.spatialStructure = {
        1: [2, 3],
        2: [4],
        3: [],
        4: [5],
        5: [],
      }
      expect(iso.flattenChildren(1).sort()).toEqual([1, 2, 3, 4, 5])
    })

    it('returns [elementId] for an id not present in spatialStructure', () => {
      const iso = makeIsolator()
      iso.spatialStructure = {}
      // children is undefined → the if(children !== undefined) guard skips
      expect(iso.flattenChildren(99)).toEqual([99])
    })
  })


  // ADF, OBJ, third-party GLB, …: elements are Object3Ds tagged with serial
  // `expressID`s and the model has no `createSubset`. The subset path used to
  // detach the model and then throw on the missing `createSubset`, so hiding
  // one tooth blanked the scene.
  describe('scene-graph models (sceneGraphVisibility.js)', () => {
    const useStoreMock = require('../../store/useStore').default

    /**
     * root 0 ─ jaw 1 ─┬─ facc 2 (loader-hidden)
     *                 └─ tooth 3 ─ crown 4, tooth 5 ─ crown 6
     *
     * @return {object}
     */
    function makeSceneGraph() {
      const tag = (obj, id) => {
        obj.expressID = id
        return obj
      }
      const crown = (id) => tag(new Mesh(new BufferGeometry(), new MeshBasicMaterial()), id)
      const root = tag(new Group(), 0)
      const jaw = tag(new Group(), 1)
      const facc = tag(new Group(), 2)
      facc.visible = false
      const tooth3 = tag(new Group(), 3)
      const crown4 = crown(4)
      const tooth5 = tag(new Group(), 5)
      const crown6 = crown(6)
      tooth3.add(crown4)
      tooth5.add(crown6)
      jaw.add(facc, tooth3, tooth5)
      root.add(jaw)
      const node = (obj) => ({expressID: obj.expressID, children: obj.children.map(node)})
      root.getSpatialStructure = () => Promise.resolve(node(root))
      return {root, facc, crown4, crown6}
    }

    beforeEach(() => {
      useStoreMock.getState.mockReturnValue({elementTypesMap: [], selectedElements: []})
    })

    afterEach(() => {
      useStoreMock.getState.mockReturnValue({elementTypesMap: []})
    })

    it('adopts loader-hidden elements, so their NavTree eyes read hidden', async () => {
      const iso = makeIsolator()
      const {root, facc} = makeSceneGraph()
      await iso.setModel(root)
      expect(iso.visualElementsIds).toEqual([0, 1, 2, 3, 4, 5, 6])
      expect(iso.hiddenIds).toEqual([2])
      expect(useStoreMock.setState).toHaveBeenCalledWith({hiddenElements: {2: true}, hiddenOccurrenceKeys: {}})
      expect(useStoreMock.setState).toHaveBeenLastCalledWith({sceneGraphDefaultsSeeded: true})
      expect(facc.visible).toBe(false)
    })

    it('does not reseed over the user\'s hidden state when the same model is set up again', async () => {
      // A viewer re-init (theme change) reloads the model; CadView#onViewer
      // then reapplies the store's hiddenElements, which must still be the user's.
      const {root, facc} = makeSceneGraph()
      useStoreMock.getState.mockReturnValue({
        elementTypesMap: [], selectedElements: [], sceneGraphDefaultsSeeded: true,
      })
      useStoreMock.setState.mockClear()
      const iso = makeIsolator()
      await iso.setModel(root)
      expect(iso.hiddenIds).toEqual([])
      expect(useStoreMock.setState).not.toHaveBeenCalled()
      // Everything shows until CadView reapplies the user's hides.
      expect(facc.visible).toBe(true)
    })

    it('hides one element in place: the model stays in the scene and its siblings stay shown', async () => {
      const scene = new Group()
      const pickable = []
      const iso = makeIsolator({scene, pickable})
      const {root, crown4, crown6} = makeSceneGraph()
      scene.add(root)
      pickable.push(root)
      await iso.setModel(root)
      // What the NavTree eye does: the element and its subtree.
      iso.hideElementsById(iso.flattenChildren(3))
      expect(root.parent).toBe(scene)
      expect(pickable).toEqual([root])
      expect(crown4.visible).toBe(false)
      expect(crown6.visible).toBe(true)
      iso.unHideElementsById(iso.flattenChildren(3))
      expect(crown4.visible).toBe(true)
      // The loader-hidden overlay is still hidden until asked for.
      expect(iso.hiddenIds).toEqual([2])
    })

    it('shows a loader-hidden overlay from its eye, and Show All shows everything', async () => {
      const iso = makeIsolator()
      const {root, facc} = makeSceneGraph()
      await iso.setModel(root)
      iso.unHideElementsById(iso.flattenChildren(2))
      expect(facc.visible).toBe(true)
      iso.hideElementsById(iso.flattenChildren(2))
      expect(facc.visible).toBe(false)
      iso.unHideAllElements()
      expect(facc.visible).toBe(true)
    })

    it('does not isolate an empty selection, which would blank the model', async () => {
      const iso = makeIsolator()
      const {root, crown4, crown6} = makeSceneGraph()
      await iso.setModel(root)
      iso.viewer.getSelectedIds.mockReturnValue([])
      iso.isolateSelectedElements()
      expect(iso.tempIsolationModeOn).toBe(false)
      expect([crown4.visible, crown6.visible]).toEqual([true, true])
    })

    it('does not isolate a selection that is all hidden, which would blank the model', async () => {
      const iso = makeIsolator()
      const {root, crown4, crown6} = makeSceneGraph()
      await iso.setModel(root)
      // Hide the selected crown (the loader-hidden facc stays hidden too).
      iso.viewer.getSelectedIds.mockReturnValue([4])
      iso.hideSelectedElements()
      expect(crown4.visible).toBe(false)
      iso.isolateSelectedElements()
      expect(iso.tempIsolationModeOn).toBe(false)
      expect([crown4.visible, crown6.visible]).toEqual([false, true])
    })

    it('isolates in place and restores the hides on reset', async () => {
      const iso = makeIsolator()
      const {root, facc, crown4, crown6} = makeSceneGraph()
      await iso.setModel(root)
      iso.viewer.getSelectedIds.mockReturnValue([4])
      iso.isolateSelectedElements()
      expect([crown4.visible, crown6.visible, facc.visible]).toEqual([true, false, false])
      expect(iso.isolationOutlineEffect.setSelection).toHaveBeenLastCalledWith([crown4])
      iso.resetTempIsolation()
      expect([crown4.visible, crown6.visible, facc.visible]).toEqual([true, true, false])
    })


    // #2609: each layer switched off and on through the one refresh, on
    // this backend as on the batched one (visibilityState.test.js).
    describe('a layer switched off (#2609)', () => {
      /**
       * Isolate tooth 3, hide crown 4 inside it.
       *
       * @return {Promise<object>}
       */
      async function isolatedWithHide() {
        const iso = makeIsolator()
        const parts = makeSceneGraph()
        await iso.setModel(parts.root)
        iso.unHideAllElements()
        iso.isolateElementsById([3])
        iso.hideElementsById([4])
        return {iso, ...parts}
      }

      // Break-it: leave `tempIsolationModeOn` true in setIsolationOn(false),
      // and the scene keeps the isolation.
      it('the isolation off draws everything but the hide, and back on isolates again', async () => {
        const {iso, crown4, crown6, facc} = await isolatedWithHide()
        expect([crown4.visible, crown6.visible]).toEqual([false, false])
        iso.setIsolationOn(false)
        expect(iso.tempIsolationModeOn).toBe(false)
        expect(iso.isIsolationOff()).toBe(true)
        expect([crown4.visible, crown6.visible, facc.visible]).toEqual([false, true, true])
        expect(useStoreMock.setState).toHaveBeenCalledWith(expect.objectContaining({
          isTempIsolationModeOn: false, isIsolationOff: true}))
        iso.setIsolationOn(true)
        expect(iso.tempIsolationModeOn).toBe(true)
        expect([crown4.visible, crown6.visible]).toEqual([false, false])
        expect(iso.isolatedIds).toEqual([3])
      })

      it('the hides off draw the isolation whole, and the store says nothing is hidden', async () => {
        const {iso, crown4, crown6} = await isolatedWithHide()
        iso.setHidesOn(false)
        expect(iso.areHidesOff()).toBe(true)
        expect(iso.hiddenIds).toEqual([])
        expect([crown4.visible, crown6.visible]).toEqual([true, false])
        expect(useStoreMock.setState).toHaveBeenCalledWith({isHidingOff: true})
        expect(iso.canBePickedInScene(4)).toBe(true)
        iso.setHidesOn(true)
        expect([crown4.visible, crown6.visible]).toEqual([false, false])
      })

      // Break-it: let visibilityRules#hide keep `rulesOff` AND drop
      // `_hidesOnForAction` from hideElementsById (either one switches the
      // hides on), and crown 4 stays drawn.
      it('a new Hide while the hides are off switches them on first', async () => {
        const {iso, crown4, crown6} = await isolatedWithHide()
        iso.setIsolationOn(false)
        iso.setHidesOn(false)
        expect([crown4.visible, crown6.visible]).toEqual([true, true])
        iso.hideElementsById([6])
        expect(iso.areHidesOff()).toBe(false)
        expect([crown4.visible, crown6.visible]).toEqual([false, false])
      })

      it('H on an element drawn with the hides off hides it, the others coming back', async () => {
        const {iso, crown4, crown6} = await isolatedWithHide()
        iso.resetTempIsolation()
        iso.setHidesOn(false)
        iso.viewer.getSelectedIds.mockReturnValue([4])
        iso.hideSelectedElements()
        expect(iso.areHidesOff()).toBe(false)
        expect([crown4.visible, crown6.visible]).toEqual([false, true])
      })

      it('Isolate while one is off replaces it, on; ending one that is off removes it', async () => {
        const {iso, crown4, crown6} = await isolatedWithHide()
        iso.setIsolationOn(false)
        iso.isolateElementsById([5])
        expect(iso.isIsolationOff()).toBe(false)
        expect([crown4.visible, crown6.visible]).toEqual([false, true])
        iso.setIsolationOn(false)
        iso.resetTempIsolation()
        expect(iso.isIsolationOff()).toBe(false)
        expect(iso.isolatedIds).toEqual([])
        iso.setIsolationOn(true)
        expect(iso.tempIsolationModeOn).toBe(false)
      })

      it('Show all removes both layers while they are off', async () => {
        const {iso, crown4, crown6} = await isolatedWithHide()
        iso.setIsolationOn(false)
        iso.setHidesOn(false)
        iso.unHideAllElements()
        expect([iso.isIsolationOff(), iso.areHidesOff()]).toEqual([false, false])
        iso.setHidesOn(true)
        iso.setIsolationOn(true)
        expect([crown4.visible, crown6.visible]).toEqual([true, true])
      })

      // Review of #2626. The selection is kept across a switch and CadView's
      // selection effect does not run again, so the switch repaints what is
      // still drawn itself. Break-it: clear the paint in setHidesOn(true)
      // without the repaint, and crown 6 loses its highlight.
      it('the hides back on keep the paint of a selection made while they were off', async () => {
        const iso = makeIsolator()
        const {root} = makeSceneGraph()
        await iso.setModel(root)
        iso.hideElementsById([4])
        iso.setHidesOn(false)
        useStoreMock.getState.mockReturnValue({elementTypesMap: [], selectedElements: ['6'], selectedInstanceIds: []})
        iso.viewer.setSelection.mockClear()
        iso.setHidesOn(true)
        expect(iso.viewer.setSelection).toHaveBeenLastCalledWith(0, [6], false)
      })

      // Break-it: repaint whatever is selected in setHidesOn(true), and the
      // hidden crown's highlight is asked for again.
      it('the hides back on leave a selection they hide unpainted', async () => {
        const iso = makeIsolator()
        const {root} = makeSceneGraph()
        await iso.setModel(root)
        iso.hideElementsById([4])
        iso.setHidesOn(false)
        useStoreMock.getState.mockReturnValue({elementTypesMap: [], selectedElements: ['4'], selectedInstanceIds: []})
        iso.viewer.setSelection.mockClear()
        iso.viewer.highlighter.setHighlighted.mockClear()
        iso.setHidesOn(true)
        expect(iso.viewer.setSelection).not.toHaveBeenCalled()
        expect(iso.viewer.highlighter.setHighlighted).toHaveBeenLastCalledWith(null)
      })
    })
  })
})
