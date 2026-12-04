/* eslint-disable no-magic-numbers */
// ShareViewer#attach / #detach (design/tracks/open-t200/layering.md §4.6,
// slice 2b) over the real pieces they drive: the isolator, the clipper and
// ShareIfc's registry, a real batched model (tools.fixture.js), the real
// store as the state port, and a camera-controls double that keeps its pose.
// The harness mocks ShareViewer's heavy dependencies; these three are put
// back, as viewTools.step.test.js does.
jest.mock('three', () => jest.requireActual('three'))
jest.mock('./three/IfcIsolator', () => jest.requireActual('./three/IfcIsolator'))
import '../../__mocks__/shareViewerTestHarness'
import {BufferGeometry, Mesh, MeshBasicMaterial, Scene, Vector3} from 'three'
import {ShareViewer} from './ShareViewer'
import ThreeContext from './three/ThreeContext'
import IfcIsolator from './three/IfcIsolator'
import Clipper from './three/Clipper'
import {addModelToRoot, createModelRoot, isModelRoot} from '../model/loadEvents'
import {disposeModelRoot} from '../model/disposeRoot'
import useStore from '../store/useStore'
import {storeStatePort} from '../store/statePort'
import {makeCameraControls, makeModel, visibleProducts} from '../tools/tools.fixture'


const ShareIfc = jest.requireActual('./ifc/ShareIfc').default
const ALL = [100, 101, 102, 103, 200, 201, 202]


/**
 * A ShareViewer over a plain scene, with the real isolator, clipper and
 * registry, and nothing that needs WebGL.
 *
 * @return {{viewer: object, scene: Scene, controls: object}}
 */
function makeViewer() {
  const scene = new Scene()
  const controls = makeCameraControls()
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => ({left: 0, top: 0, width: 800, height: 600})
  const camera = {zoom: 1, getWorldDirection: (target) => target.set(0, 0, -1)}
  const legacy = {
    getScene: () => scene,
    getCamera: () => camera,
    getDomElement: () => canvas,
    getRenderer: () => undefined,
    getClippingPlanes: () => [],
    renderer: {clippingPlanes: [], localClippingEnabled: false},
    // goHome stands in for IfcCamera#goHome: the pose a new viewer starts at.
    ifcCamera: {cameraControls: controls, perspectiveCamera: camera, goHome: () => controls.setLookAt(10, 10, 10, 0, 0, 0)},
    items: {ifcModels: [], pickableIfcModels: [], components: []},
    castRayIfc: () => null,
    castRay: () => [],
  }
  const viewer = Object.create(ShareViewer.prototype)
  Object.assign(viewer, {
    _selectedExpressIds: [],
    _conwaySelectionSubsets: [],
    context: new ThreeContext(legacy),
    IFC: new ShareIfc(legacy),
    postProcessor: {createOutlineEffect: () => ({setSelection: jest.fn()})},
    highlighter: {setHighlighted: jest.fn(), removeFromHighlighting: jest.fn(), hoverOverlay: null},
    selector: {clearSelection: jest.fn(), clearPreselection: jest.fn()},
  })
  // A class-field arrow on ShareViewer, so not on its prototype.
  viewer.getSelectedIds = () => [...viewer._selectedExpressIds]
  viewer.isolator = new IfcIsolator(viewer.context, viewer)
  viewer.clipper = new Clipper(viewer)
  return {viewer, scene, controls}
}


/**
 * @param {object} viewer
 * @return {Array<object>} the cut planes, as plain data
 */
function planesOf(viewer) {
  return viewer.clipper.planes.map(({normal, point, direction, offset}) => ({
    normal: normal.toArray(), point: point.toArray(), direction, offset,
  }))
}


describe('viewer/ShareViewer#attach and #detach', () => {
  beforeEach(() => {
    useStore.setState({
      hiddenElements: {}, hiddenOccurrenceKeys: {}, isolatedElements: {}, isolatedOccurrenceKeys: {},
      isTempIsolationModeOn: false, selectedElements: [], selectedInstanceIds: [], rootElement: null,
    })
  })

  it('detach then attach puts back the camera, the planes, and the hidden, isolated and selected sets', async () => {
    const {viewer, scene, controls} = makeViewer()
    const {model, tree, batch} = makeModel()
    useStore.setState({rootElement: tree})
    const root = createModelRoot()
    await viewer.attach(root, {statePort: storeStatePort})
    addModelToRoot(root, model)
    await viewer.isolator.setModel(model)
    // The user's view of the model: hides, an isolation, a selection, a cut
    // plane, a camera move.
    viewer.isolator.hideElementsById([101])
    viewer.isolator.isolateElementsById([100, 102, 200])
    useStore.setState({selectedElements: ['102']})
    viewer.isolator.paintSelectionFromState()
    viewer.clipper.setModel(model)
    viewer.clipper.createFromNormalAndCoplanarPoint(new Vector3(0, -1, 0), new Vector3(0, 2, 0), 'y', 2)
    viewer.clipper.setInteractionEnabled(true)
    controls.setLookAt(7, 8, 9, 1, 2, 3)
    const before = {
      visible: visibleProducts(batch), hidden: [...viewer.isolator.hiddenIds],
      isolated: [...viewer.isolator.isolatedIds], selected: viewer.getSelectedIds(), planes: planesOf(viewer),
      state: {...useStore.getState()},
    }
    expect(before.visible).toEqual([100, 102, 200])

    const viewState = viewer.detach(root)

    // The root leaves showing its model as loaded, and the viewer holds
    // nothing of it; its state is untouched.
    expect(scene.children.includes(root)).toBe(false)
    expect(visibleProducts(batch)).toEqual(ALL)
    expect(viewer.isolator.ifcModel).toBeNull()
    expect(viewer.getSelectedIds()).toEqual([])
    expect(viewer.clipper.planes).toEqual([])
    expect(viewer.IFC.context.items.ifcModels).toEqual([])
    expect(viewer.context.getModelRoot()).toBeNull()
    for (const key of ['hiddenElements', 'isolatedElements', 'isTempIsolationModeOn', 'selectedElements']) {
      expect(useStore.getState()[key]).toEqual(before.state[key])
    }

    controls.setLookAt(0, 0, 50, 0, 0, 0)
    await viewer.attach(root, {viewState, statePort: storeStatePort})

    expect(controls.getPosition().toArray()).toEqual([7, 8, 9])
    expect(controls.getTarget().toArray()).toEqual([1, 2, 3])
    expect(planesOf(viewer)).toEqual(before.planes)
    expect(viewer.isolator.hiddenIds).toEqual(before.hidden)
    expect(viewer.isolator.isolatedIds).toEqual(before.isolated)
    expect(viewer.isolator.tempIsolationModeOn).toBe(true)
    expect(visibleProducts(batch)).toEqual(before.visible)
    expect(viewer.getSelectedIds()).toEqual(before.selected)
    expect(viewer.IFC.context.items.ifcModels).toEqual([model])
    for (const key of ['hiddenElements', 'isolatedElements', 'isTempIsolationModeOn', 'selectedElements']) {
      expect(useStore.getState()[key]).toEqual(before.state[key])
    }
  })

  // Slice 3b's return to a kept model: the hides go back through the
  // isolator's hide, which takes a hidden element out of the selection.
  it('attach puts back a hide of the selected element without taking it out of the selection', async () => {
    const {viewer} = makeViewer()
    const {model, tree} = makeModel()
    useStore.setState({rootElement: tree})
    const root = createModelRoot()
    await viewer.attach(root, {statePort: storeStatePort})
    addModelToRoot(root, model)
    await viewer.isolator.setModel(model)
    // What H does to the selection (app/shortcutKeys.js): hidden, and still
    // the selection, so H shows it again.
    useStore.setState({selectedElements: ['101']})
    viewer.isolator.paintSelectionFromState()
    viewer.isolator.hideElementsById([101])
    useStore.setState({selectedElements: ['101']})
    const viewState = viewer.detach(root)

    await viewer.attach(root, {viewState, statePort: storeStatePort})

    expect(viewer.isolator.hiddenIds).toEqual([101])
    expect(useStore.getState().selectedElements).toEqual(['101'])
  })

  // #2438 regression: with one viewer for the page the camera outlives the
  // model, and the next open's follow and fit keep its direction.
  it('a root shown afresh starts from a new viewer\'s camera, unless a #c: link pins it', async () => {
    const {viewer, controls} = makeViewer()
    const first = createModelRoot()
    await viewer.attach(first, {statePort: storeStatePort})
    controls.setLookAt(-3, -4, -5, 1, 2, 3)
    viewer.detach(first)

    await viewer.attach(createModelRoot(), {statePort: storeStatePort})
    expect(controls.getPosition().toArray()).toEqual([10, 10, 10])
    expect(controls.getTarget().toArray()).toEqual([0, 0, 0])

    // The link's pose, which the UI applied as the URL changed, stays.
    controls.setLookAt(-3, -4, -5, 1, 2, 3)
    await viewer.attach(createModelRoot(), {statePort: storeStatePort, isCameraPinned: () => true})
    expect(controls.getPosition().toArray()).toEqual([-3, -4, -5])
    expect(controls.getTarget().toArray()).toEqual([1, 2, 3])
  })

  // Codex on #2445, round 2: a return through a link or a history entry
  // whose `#c:` differs from the pose the model was left at.
  it('a filled root comes back at its kept pose, unless a #c: link pins the camera', async () => {
    const {viewer, controls} = makeViewer()
    const root = createModelRoot()
    await viewer.attach(root, {statePort: storeStatePort})
    controls.setLookAt(7, 8, 9, 1, 2, 3)
    const viewState = viewer.detach(root)

    controls.setLookAt(0, 0, 50, 0, 0, 0)
    await viewer.attach(root, {viewState, statePort: storeStatePort})
    expect(controls.getPosition().toArray()).toEqual([7, 8, 9])
    viewer.detach(root)

    // The link's pose, which the UI applied as the URL changed.
    controls.setLookAt(-3, -4, -5, 1, 2, 3)
    await viewer.attach(root, {viewState, statePort: storeStatePort, isCameraPinned: () => true})
    expect(controls.getPosition().toArray()).toEqual([-3, -4, -5])
    expect(controls.getTarget().toArray()).toEqual([1, 2, 3])
  })

  // Owner's preview test of #2448: the jet-engine sample, left for the
  // robot-hand sample (its link pose a few centimetres off a small model),
  // came back zoomed far in. A resume runs no placement, so the range and
  // clip planes the next model's fit left were applied to the kept pose.
  it('a filled root comes back with the dolly range and clip planes it was left with', async () => {
    const {viewer, controls} = makeViewer()
    const perspective = viewer.IFC.context.ifcCamera.perspectiveCamera
    perspective.updateProjectionMatrix = jest.fn()
    const setLimits = ([minDistance, maxDistance, near, far]) => {
      Object.assign(controls, {minDistance, maxDistance})
      Object.assign(perspective, {near, far})
    }
    const limits = () => [controls.minDistance, controls.maxDistance, perspective.near, perspective.far]
    const root = createModelRoot()
    await viewer.attach(root, {statePort: storeStatePort})
    setLimits([0.1, 100, 0.05, 150])
    controls.setLookAt(5, 5, 6, 0, 0, 0)
    const viewState = viewer.detach(root)

    // The next model's fit: a range far smaller than the kept pose's distance.
    setLimits([0.003, 3, 0.0015, 5])
    await viewer.attach(root, {viewState, statePort: storeStatePort})
    expect(limits()).toEqual([0.1, 100, 0.05, 150])
    expect(perspective.updateProjectionMatrix).toHaveBeenCalled()
    expect(controls.getPosition().toArray()).toEqual([5, 5, 6])
  })

  it('attaching a filled root with no view state binds its model and paints its selection from the state', async () => {
    const {viewer, scene} = makeViewer()
    const {model, tree} = makeModel()
    const root = createModelRoot()
    addModelToRoot(root, model)
    useStore.setState({rootElement: tree, selectedElements: ['101', '103']})

    await viewer.attach(root, {statePort: storeStatePort})

    expect(scene.children.includes(root)).toBe(true)
    expect(viewer.isolator.ifcModel).toBe(model)
    expect(viewer.getSelectedIds()).toEqual([101, 103])
  })

  // open-t200 slice 2d: a filled root skips its load's end, where the look's
  // materials are applied (Containers/modelPlacement.js).
  it('applies the look to a filled root\'s model at attach', async () => {
    const {viewer} = makeViewer()
    viewer.applyLookToModel = jest.fn()
    const {model} = makeModel()
    const root = createModelRoot()
    addModelToRoot(root, model)
    await viewer.attach(root, {statePort: storeStatePort})
    expect(viewer.applyLookToModel).toHaveBeenCalledWith(model)
  })

  it('registers a model the load hands over while the root is shown, and lets it go at detach', async () => {
    const {viewer} = makeViewer()
    const root = createModelRoot()
    await viewer.attach(root, {statePort: storeStatePort})
    const {model} = makeModel()
    addModelToRoot(root, model)
    expect(viewer.IFC.context.items.ifcModels).toEqual([model])
    expect(viewer.IFC.context.items.pickableIfcModels).toEqual([model])

    viewer.detach(root)
    expect(viewer.IFC.context.items.ifcModels).toEqual([])
    expect(viewer.IFC.context.items.pickableIfcModels).toEqual([])
    // A detached root registers nothing in the viewer it left.
    addModelToRoot(root, makeModel().model)
    expect(viewer.IFC.context.items.ifcModels).toEqual([])
  })

  it('runs a root\'s view resources\' attach once per attach, and detach once per detach', async () => {
    const {viewer, scene} = makeViewer()
    const root = createModelRoot()
    const view = {attach: jest.fn(), detach: jest.fn(), dispose: jest.fn()}
    await viewer.attach(root)
    // As a splat load sets them: on the root, just before it hands the model
    // over (loader/splats.js, Loader.js#load).
    root.userData.view = view
    addModelToRoot(root, makeModel().model)
    addModelToRoot(root, makeModel().model)
    expect(view.attach).toHaveBeenCalledTimes(1)
    expect(view.attach).toHaveBeenCalledWith(viewer)
    await viewer.attach(root)
    expect(view.attach).toHaveBeenCalledTimes(1)

    viewer.detach(root)
    expect(view.detach).toHaveBeenCalledTimes(1)
    await viewer.attach(root)
    expect(view.attach).toHaveBeenCalledTimes(2)
    expect(scene.children.filter(isModelRoot)).toHaveLength(1)
    expect(view.dispose).not.toHaveBeenCalled()
  })

  it('detach, dispose the content, refill and attach: one root in the scene, the camera where it was (reload)', async () => {
    const {viewer, scene, controls} = makeViewer()
    const root = createModelRoot()
    const first = makeModel()
    await viewer.attach(root, {statePort: storeStatePort})
    addModelToRoot(root, first.model)
    await viewer.isolator.setModel(first.model)
    controls.setLookAt(4, 5, 6, 1, 1, 1)

    const viewState = viewer.detach(root)
    disposeModelRoot(root)
    const refill = makeModel()
    addModelToRoot(root, refill.model)
    controls.setLookAt(0, 0, 50, 0, 0, 0)
    await viewer.attach(root, {viewState, statePort: storeStatePort})

    expect(scene.children.filter(isModelRoot)).toHaveLength(1)
    expect(root.children).toEqual([refill.model])
    expect(viewer.IFC.context.items.ifcModels).toEqual([refill.model])
    expect(viewer.isolator.ifcModel).toBe(refill.model)
    expect(controls.getPosition().toArray()).toEqual([4, 5, 6])
    expect(controls.getTarget().toArray()).toEqual([1, 1, 1])
  })

  it('a model still being bound when its root detaches is not left on the isolator', async () => {
    const {viewer} = makeViewer()
    const root = createModelRoot()
    const {model} = makeModel()
    addModelToRoot(root, model)
    const binding = viewer.attach(root, {statePort: storeStatePort})
    viewer.detach(root)
    await binding
    expect(viewer.isolator.ifcModel).toBeNull()
    expect(viewer.isolator.visualElementsIds).toEqual([])
    expect(viewer.isolator.spatialStructure).toEqual({})
  })

  it('a later model\'s bind is not undone by an earlier one that settles after it', async () => {
    const {viewer} = makeViewer()
    const first = createModelRoot()
    const second = createModelRoot()
    const a = makeModel()
    const b = makeModel()
    // Each tree has a storey the other lacks, so whose tree the isolator read
    // shows.
    b.tree.children[0].children[0].children.push(
      {expressID: 999, type: 'IFCBUILDINGSTOREY', children: [{expressID: 998, children: []}]})
    a.tree.children[0].children[0].children.push(
      {expressID: 777, type: 'IFCBUILDINGSTOREY', children: [{expressID: 776, children: []}]})
    addModelToRoot(first, a.model)
    addModelToRoot(second, b.model)
    const binding = viewer.attach(first, {statePort: storeStatePort})
    await viewer.attach(second, {statePort: storeStatePort})
    await binding
    expect(viewer.isolator.ifcModel).toBe(b.model)
    expect(Object.keys(viewer.isolator.spatialStructure)).toContain('999')
    expect(Object.keys(viewer.isolator.spatialStructure)).not.toContain('777')
  })

  it('a step that fails still leaves the root out of the scene and the isolator off its state', async () => {
    const {viewer, scene} = makeViewer()
    const root = createModelRoot()
    await viewer.attach(root, {statePort: storeStatePort})
    addModelToRoot(root, makeModel().model)
    viewer.forgetModelPaint = () => {
      throw new Error('paint teardown failed')
    }
    // Logged at debug's WARN, which the test setup silences.
    viewer.detach(root)
    expect(scene.children.includes(root)).toBe(false)
    expect(viewer.context.getModelRoot()).toBeNull()
    expect(viewer.isolator.statePort).not.toBe(storeStatePort)
    expect(viewer.IFC.context.items.ifcModels).toEqual([])
  })

  it('takes the hover pool and the selection subsets out of the root even when a paint step fails', async () => {
    const {viewer} = makeViewer()
    viewer.selector.getPreselectionMaterial = () => new MeshBasicMaterial()
    const root = createModelRoot()
    await viewer.attach(root, {statePort: storeStatePort})
    const {model} = makeModel()
    addModelToRoot(root, model)
    // A hover and a selection, as they hang under the model's meshes.
    const pool = viewer._ensureConwayPreselectionPool(3)
    model.add(pool.mesh)
    const subset = new Mesh(new BufferGeometry(), new MeshBasicMaterial())
    model.add(subset)
    viewer._conwaySelectionSubsets = [subset]
    viewer._clearPreselectionForAllModels = () => {
      throw new Error('preselection teardown failed')
    }

    viewer.detach(root)

    expect(pool.mesh.parent).toBeNull()
    expect(subset.parent).toBeNull()
    expect(viewer._conwaySelectionSubsets).toEqual([])
  })

  it('a released isolator carries no hides or isolation to the next model', async () => {
    const {viewer} = makeViewer()
    const {model, tree} = makeModel()
    useStore.setState({rootElement: tree})
    await viewer.attach(createModelRoot(), {statePort: storeStatePort})
    await viewer.isolator.setModel(model)
    viewer.isolator.hideElementsById([101])
    viewer.isolator.isolateElementsById([100])
    await viewer.isolator.setModel(null)
    expect(viewer.isolator.hiddenIds).toEqual([])
    expect(viewer.isolator.isolatedIds).toEqual([])
    expect(viewer.isolator.tempIsolationModeOn).toBe(false)
  })

  // What a viewer's dispose leaves of a root (this test), and that neither of
  // the two places that used to free its content does any more
  // (context.test.js, Containers/viewer.test.js).
  it('a viewer\'s dispose detaches its root and frees nothing of it', async () => {
    const {viewer, scene} = makeViewer()
    const root = createModelRoot()
    await viewer.attach(root, {statePort: storeStatePort})
    const {model, batch} = makeModel()
    addModelToRoot(root, model)
    const dispose = jest.spyOn(batch.geometry, 'dispose')
    const warn = jest.spyOn(console, 'warn')
    try {
      await viewer.dispose()
      // Not a dispose step that failed quietly.
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
    expect(scene.children.includes(root)).toBe(false)
    expect(viewer.attached).toBeNull()
    expect(dispose).not.toHaveBeenCalled()
    expect(root.children).toEqual([model])
  })
})
