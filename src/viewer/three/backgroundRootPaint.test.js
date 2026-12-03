/* eslint-disable no-magic-numbers */
import {BatchedMesh, BoxGeometry, Group, Matrix4, MeshBasicMaterial, Scene, Color, Vector3} from 'three'
import RenderDemand from './renderDemand'
import {installSceneHooks} from './renderDemandHooks'
import {createEngineModelLoad} from '../../engine/engineModelLoad'
import {createModelRoot, onRoot} from '../../model/loadEvents'
import {ResidencyController} from '../../model/ResidencyController'
import {applySceneGraphVisibility} from '../../model/sceneGraphVisibility'
import {EngineEvent} from '../../engine/Engine'


/**
 * A background session's load must not paint the model on screen
 * (open-t200 slice 3b; design/tracks/open-t200/layering.md §7 "3b"): the
 * render-on-demand asks are page-wide (three's change hooks patch every
 * `Object3D#add` and `BatchedMesh` mutator, and `requestPaint` reaches every
 * live viewer), so the work a session does on a root no viewer shows runs in
 * `utils/paintRequest.js#withoutPaintRequests`, through its root
 * (model/loadEvents.js#onRoot, #requestPaintOf).
 *
 * The load is the real engine model load (engine/engineModelLoad.js) over an
 * engine held at its pump; releasing it delivers the batches, which a
 * builder-like handler assembles into a BatchedMesh under the session's
 * detached root, as IncrementalBatchedBuilder does. The foreground viewer is
 * a session RenderDemand with the hooks installed.
 */


/**
 * An engine held at its pump: `open` answers at once, and its batches and
 * `done` go out only when the test calls `release`.
 *
 * @return {object}
 */
function makeHeldEngine() {
  const handlers = new Map()
  const emit = (type, msg) => {
    for (const handler of handlers.get(type) ?? []) {
      handler(msg)
    }
  }
  return {
    kind: 'worker',
    modelID: 0,
    info: {conwayVersion: 'test'},
    capabilities: {},
    on(type, handler) {
      handlers.set(type, [...(handlers.get(type) ?? []), handler])
      return () => undefined
    },
    open: jest.fn(() => Promise.resolve({modelID: 0, deferred: true})),
    pump: jest.fn(() => Promise.resolve()),
    close: jest.fn(() => Promise.resolve()),
    release(batchCount) {
      for (let i = 0; i < batchCount; i++) {
        emit(EngineEvent.PROGRESS, {event: {phase: 'geometry', done: i, total: batchCount}})
        emit(EngineEvent.BATCH, {flatMeshes: [{expressID: 10 + i}], progress: {done: i + 1, total: batchCount}})
      }
      emit(EngineEvent.DONE, {summary: {}})
    },
  }
}


describe('viewer/three: a detached root paints nothing', () => {
  let demand
  let uninstallHooks
  let asks

  beforeEach(() => {
    let clock = 10_000
    demand = new RenderDemand({now: () => clock})
    demand.startSession()
    expect(demand.shouldRender()).toBe(true)
    demand.rendered(1)
    clock += 16
    asks = {full: 0, background: 0, overlay: 0}
    // Counted at the viewer's three entry points, which every ask reaches:
    // requestPaint → invalidate, requestBackgroundPaint (the hooks) →
    // invalidateBackground, requestOverlayPaint → invalidateOverlay.
    jest.spyOn(demand, 'invalidate').mockImplementation(() => asks.full++)
    jest.spyOn(demand, 'invalidateBackground').mockImplementation(() => asks.background++)
    jest.spyOn(demand, 'invalidateOverlay').mockImplementation(() => asks.overlay++)
    uninstallHooks = installSceneHooks()
  })

  afterEach(() => {
    uninstallHooks()
    demand.dispose()
  })

  /**
   * Load into `root` over a held engine, release it, and return the
   * assembled model.
   *
   * @param {object} root
   * @param {Function} scope the load's (ShareIfcLoader passes onRoot's)
   * @return {Promise<{group: Group, mesh: BatchedMesh}>}
   */
  async function loadHeldThenRelease(root, scope) {
    const engine = makeHeldEngine()
    const load = createEngineModelLoad({
      format: 'ifc',
      acquire: () => Promise.resolve({engine, release: () => Promise.resolve()}),
      scope,
    })
    const group = new Group()
    const mesh = new BatchedMesh(8, 8 * 36, 8 * 36, new MeshBasicMaterial())
    const geometry = new BoxGeometry(1, 1, 1)
    const onMeshBatch = (flatMeshes) => {
      // What the incremental builder does per batch: its group goes under the
      // root on the first, then each batch adds geometry and instances.
      if (group.parent === null) {
        root.add(group)
        group.add(mesh)
      }
      const geometryId = mesh.addGeometry(geometry)
      const instanceId = mesh.addInstance(geometryId)
      mesh.setMatrixAt(instanceId, new Matrix4().makeTranslation(flatMeshes[0].expressID, 0, 0))
      mesh.setColorAt(instanceId, new Color(1, 0, 0))
    }
    const parsing = load.parse(new ArrayBuffer(16), {onMeshBatch, onProgress: () => undefined})
    // Held at the pump: the engine is open and nothing has arrived.
    while (engine.open.mock.calls.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect(group.parent).toBe(null)
    engine.release(3)
    await parsing
    mesh.instanceParents = new Uint32Array([10, 11, 12])
    return {group, mesh}
  }

  it('assembles a background load\'s batches, and its residency and visibility changes, with no paint ask', async () => {
    const root = createModelRoot()
    const {group, mesh} = await loadHeldThenRelease(root, (fn) => onRoot(root, fn))
    expect(mesh.instanceCount).toBe(3)
    // A background model's ResidencyController (an assistant tool's budget
    // change) and its scene-graph visibility ask with requestPaint directly.
    const controller = new ResidencyController(group, {getCamera: () => ({position: new Vector3(0, 0, 10)})})
    controller.setTarget(0)
    expect(mesh.getVisibleAt(0)).toBe(false)
    applySceneGraphVisibility(group, {hiddenIds: [11]})
    controller.dispose()
    expect(asks).toEqual({full: 0, background: 0, overlay: 0})

    // The control: the same root once a viewer shows it asks for every change,
    // so the zero above is the scope's, not a test that cannot see an ask.
    new Scene().add(root)
    expect(asks.background).toBeGreaterThan(0)
    const shownController = new ResidencyController(group, {getCamera: () => ({position: new Vector3(0, 0, 10)})})
    shownController.setTarget(0)
    expect(asks.full).toBeGreaterThan(0)
    shownController.dispose()
  })

  it('asks as before for a root a viewer shows, while it loads', async () => {
    const root = createModelRoot()
    new Scene().add(root)
    await loadHeldThenRelease(root, (fn) => onRoot(root, fn))
    expect(asks.background).toBeGreaterThan(0)
  })
})

