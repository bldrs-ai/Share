/* eslint-disable no-magic-numbers */
import {Scene, Sphere, Vector3} from 'three'
import {EngineHost} from '../../engine/EngineHost'
import {applyDisplayTerms} from '../../Components/Residency/displayActions'
import {storeProjection, unbindSession} from '../../store/modelProjection'
import useStore from '../../store/useStore'
import {displayMachinery} from '../../viewer/display/displayMachinery'
import {gridOverlayIn} from '../../viewer/display/gridMode'
import {ModelSessionHost} from '../modelSession'


/**
 * The model's display upkeep, owned by its session (#2613;
 * session/display/modelDisplay.js): built from the session's state while it
 * is on screen, the same for a load and a return, with no Display menu
 * mounted. A return is a real one: `?feature=workspace` keeps the session
 * left, and opening its key again resumes it (session/ModelSessionHost.test.js
 * holds that part).
 */
describe('session/display/ModelDisplay', () => {
  let originalLocation
  let host

  /** @param {string} search */
  function setSearch(search) {
    Object.defineProperty(window, 'location', {writable: true, value: {...originalLocation, search}})
  }

  /** @return {Promise<void>} once the upkeep's flush (and what it queued) has run */
  function settle() {
    return new Promise((resolve) => setTimeout(resolve, 0))
  }

  /**
   * A batched-model double with three instances of increasing size at the
   * origin, as ResidencyController reads one (ResidencyControl.test.jsx).
   *
   * @return {object}
   */
  function residencyModel() {
    const radii = [1, 2, 3]
    return {
      isBatchedMesh: true,
      instanceParents: [11, 12, 20],
      instanceGeometryIds: [500, 500, 600],
      material: {wireframe: false},
      userData: {},
      geometry: {attributes: {position: {}}, index: {}},
      getGeometryIdAt: (index) => index,
      getGeometryRangeAt: (geometryId, target = {}) => Object.assign(target, {
        vertexStart: 0, vertexCount: radii[geometryId] * 100, indexStart: 0, indexCount: radii[geometryId] * 100,
      }),
      getBoundingSphereAt: (geometryId, target) => target.copy(new Sphere(new Vector3(), radii[geometryId])),
      getMatrixAt: (index, matrix) => matrix.identity(),
      setVisibleAt: jest.fn(),
    }
  }

  /**
   * The viewer-layer code, as spies over the real appliers, with a motion
   * driver double and no grid.
   *
   * @return {object}
   */
  function spyMachinery() {
    return {
      ...displayMachinery,
      applyResidency: jest.fn(displayMachinery.applyResidency),
      isMotionOn: () => true,
      makeMotionDriver: jest.fn(() => ({dispose: jest.fn(), schedulePrepare: jest.fn()})),
      applyMotionResidency: jest.fn(),
      canReadGrid: () => false,
    }
  }

  /**
   * Open `key` and show `model` in it as a load does: the model, the
   * restore step's display term, ready.
   *
   * @param {string} key
   * @param {object} model
   * @return {Promise<object>} the session
   */
  async function load(key, model) {
    const session = host.open(key, {path: `/share/v/p/${key}.ifc`})
    const job = session.beginLoad({isAbortable: true})
    job.markLoaded()
    job.set({model})
    applyDisplayTerms(window.location, model)
    job.set({isModelReady: true})
    job.markReady()
    await settle()
    return session
  }

  /**
   * Return to `key`'s kept session as CadView's resume does: not ready until
   * the step has run, the step, then ready.
   *
   * @param {string} key
   * @return {Promise<object>} the session
   */
  async function returnTo(key) {
    const session = host.open(key)
    session.writeState({isModelReady: false})
    applyDisplayTerms(window.location, session.state.get('model'))
    session.writeState({isModelReady: true})
    await settle()
    return session
  }

  beforeEach(() => {
    originalLocation = window.location
    setSearch('?feature=workspace')
    window.location.hash = ''
    const engineHost = new EngineHost({installGate: false, device: () => ({deviceMemoryGiB: 8, isMobile: false})})
    host = new ModelSessionHost({engineHost, projection: storeProjection, whenIdle: () => undefined})
    unbindSession()
  })

  afterEach(() => {
    for (const session of [...host.held.values()]) {
      session.close()
    }
    unbindSession()
    window.location.hash = ''
    Object.defineProperty(window, 'location', {writable: true, value: originalLocation})
  })

  it('builds the controller only while its session is on screen, and again on a return', async () => {
    host.configure({display: spyMachinery()})
    const model = residencyModel()
    const a = await load('A', model)
    const built = a.state.get('residencyController')
    expect(built).not.toBeNull()
    expect(built.instanceCount).toBe(3)
    expect(useStore.getState().residencyController).toBe(built)

    const dispose = jest.spyOn(built, 'dispose')
    await load('B', residencyModel())
    expect(dispose).toHaveBeenCalled()
    expect(a.state.get('residencyController')).toBeNull()

    await returnTo('A')
    const rebuilt = a.state.get('residencyController')
    expect(rebuilt).not.toBeNull()
    expect(rebuilt).not.toBe(built)
    expect(useStore.getState().residencyController).toBe(rebuilt)
  })

  it('keeps no display without the viewer-layer code (headless)', async () => {
    const a = await load('A', residencyModel())
    expect(a.state.get('residencyController')).toBeNull()
  })

  // Found on #2442 by the signed-in Drive E2E: a controller measured over a
  // freed model's batches threw out of three. The session tells its display
  // before it frees the root; the state can still name the model after (a new
  // run's empty root, a theme change). Break-it: drop `forgetScene` from
  // `clearRoot_`, or the freed-model check from `sync_`.
  it('never measures a model whose scene was freed', async () => {
    host.configure({display: spyMachinery()})
    const model = residencyModel()
    const a = await load('A', model)
    expect(a.state.get('residencyController')).not.toBeNull()
    model.getMatrixAt = jest.fn(() => {
      throw new TypeError('Cannot read properties of null (reading \'image\')')
    })
    // A new run of the same session, as a theme change starts: its root is
    // emptied, and `model` is still the freed one until the run writes its own.
    a.beginLoad({isAbortable: true})
    await settle()
    expect(a.state.get('model')).toBe(model)
    expect(a.state.get('residencyController')).toBeNull()
    a.writeState({displayOverrides: {model: {scope: {kind: 'model'}, appearance: {residency: {percent: 40}}}}})
    await settle()
    expect(model.getMatrixAt).not.toHaveBeenCalled()
    expect(a.state.get('residencyController')).toBeNull()

    // The run's own model is built over.
    const next = residencyModel()
    a.writeState({model: next})
    await settle()
    expect(a.state.get('residencyController')?.instanceCount).toBe(3)
  })

  // The ordering a cold link needs: the step seeds the overrides before
  // there is a controller (it is built a microtask later), and they land the
  // moment it is. Then a later change lands on the next flush.
  it('applies a link\'s residency once the controller is built, and each change after', async () => {
    const machinery = spyMachinery()
    host.configure({display: machinery})
    window.location.hash = '#d:res=34'
    const model = residencyModel()
    const a = await load('A', model)
    const controller = a.state.get('residencyController')
    expect(machinery.applyResidency).toHaveBeenCalledWith(controller, expect.any(Array))
    expect(model.setVisibleAt).toHaveBeenCalledWith(0, false)

    model.setVisibleAt.mockClear()
    useStore.getState().setDisplayOverride({kind: 'model'}, {residency: {percent: 100, metric: 'occupancy'}})
    await settle()
    expect(model.setVisibleAt).toHaveBeenCalledWith(0, true)
  })

  it('builds the motion driver over the page\'s viewer, again for a new viewer, and drops it at a leave', async () => {
    const machinery = spyMachinery()
    host.configure({display: machinery})
    const a = await load('A', residencyModel())
    expect(a.state.get('motionResidencyDriver')).toBeNull()

    const firstViewer = {context: {}}
    const release = host.attachDisplayView({viewer: firstViewer})
    await settle()
    const driver = a.state.get('motionResidencyDriver')
    expect(machinery.makeMotionDriver).toHaveBeenLastCalledWith(
      a.state.get('residencyController'), firstViewer, expect.any(Object))

    host.attachDisplayView({viewer: {context: {}}})
    await settle()
    expect(driver.dispose).toHaveBeenCalled()
    const second = a.state.get('motionResidencyDriver')
    expect(second).not.toBe(driver)

    // The first viewer's release, late: it is not the view any more.
    release()
    await settle()
    expect(a.state.get('motionResidencyDriver')).toBe(second)

    await load('B', residencyModel())
    expect(second.dispose).toHaveBeenCalled()
    expect(a.state.get('motionResidencyDriver')).toBeNull()
  })

  describe('the grid', () => {
    // conway's A for a metre model near the origin (ResidencyControl.test.jsx).
    const Y_UP = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]
    const GRID_RECORDS = [{
      expressID: 9010, globalId: 'g', name: 'Grid', skippedAxes: 0,
      axes: [
        {expressID: 9011, tag: 'A', family: 'U', points: [0, -1, 0, 0, 2, 0]},
        {expressID: 9012, tag: '1', family: 'V', points: [-1, 0, 0, 2, 0, 0]},
      ],
    }]

    /** @return {object} a model whose engine answers the grid read */
    function gridModel() {
      return {
        isBatchedMesh: true,
        material: {wireframe: false},
        userData: {appliedCoordination: Y_UP},
        engine: {capabilities: {gridAxes: true}, closed: false, gridAxes: jest.fn(() => Promise.resolve(GRID_RECORDS))},
      }
    }

    let scene

    beforeEach(() => {
      scene = new Scene()
      host.configure({display: {...displayMachinery, whenIdle: (fn) => (fn(), () => undefined)}})
      host.attachDisplayView({viewer: {context: {getScene: () => scene}}})
    })

    /** @return {number|undefined} the drawn grid's points, or undefined with none */
    const drawn = () => gridOverlayIn(scene)?.geometry.attributes.position.count

    // The restore step's load-versus-return case, at the owner (it was
    // ResidencyControl.test.jsx's while the menu read the link): the same
    // link gives a load and a return to the kept model the same grid, with
    // no Display menu mounted. Break-it: build the display only for a new
    // model (a return then shows none), or keep it up while the session is
    // off screen (the kept model's lines stay over B). Reading the link on a
    // load only is the next test's.
    describe.each([
      ['#d:grid=1', 4],
      ['#d:grid=0', undefined],
      ['', undefined],
    ])('the link %p', (hash, points) => {
      it('gives a load and a return the same grid', async () => {
        window.location.hash = hash
        const kept = gridModel()
        await load('A', kept)
        await settle()
        expect(drawn()).toBe(points)

        // Away to another model, whose grid is off: the kept one's lines go.
        window.location.hash = ''
        await load('B', gridModel())
        await settle()
        expect(drawn()).toBeUndefined()

        // Back, with the link as the return's URL carries it.
        window.location.hash = hash
        await returnTo('A')
        await settle()
        expect(drawn()).toBe(points)
        // The records are the model's: a return does not ask its engine again.
        expect(kept.engine.gridAxes).toHaveBeenCalledTimes(1)
      })
    })

    // §6.5's precedence: a link's term wins over a kept session's state.
    // Break-it: drop `applyDisplayTerms` from `returnTo` (a load-only read).
    it('a return\'s link wins over the state the model was left with', async () => {
      window.location.hash = '#d:grid=1'
      await load('A', gridModel())
      await settle()
      expect(drawn()).toBe(4)
      window.location.hash = ''
      await load('B', gridModel())
      window.location.hash = '#d:grid=0'
      await returnTo('A')
      await settle()
      expect(drawn()).toBeUndefined()
    })

    // A drawer click carries no hash: the return takes the kept state.
    it('a return with no link keeps the state the model was left with', async () => {
      window.location.hash = '#d:grid=1'
      await load('A', gridModel())
      window.location.hash = ''
      await load('B', gridModel())
      await returnTo('A')
      await settle()
      expect(drawn()).toBe(4)
    })

    it('never reads before the model is ready, so a load never waits on it', async () => {
      const model = gridModel()
      const a = host.open('A')
      a.writeState({model})
      await settle()
      expect(model.engine.gridAxes).not.toHaveBeenCalled()
      expect(a.state.get('gridAxes')).toBeNull()
      a.writeState({isModelReady: true})
      await settle()
      expect(model.engine.gridAxes).toHaveBeenCalledTimes(1)
      expect(a.state.get('gridAxes')).toHaveLength(1)
    })

    it('reads at once when the menu asks first', async () => {
      const model = gridModel()
      const a = host.open('A')
      a.writeState({model})
      await settle()
      a.display.readGridNow()
      await settle()
      expect(model.engine.gridAxes).toHaveBeenCalledTimes(1)
    })

    // Codex on #2635: a read waiting for idle time is not one in flight.
    // Opening the menu after the model is ready (the read scheduled, not
    // started) cancels the wait and reads at once, so the switch isn't held
    // disabled until the idle timeout. Break-it: mark the read as reading when
    // it is scheduled; `readGridNow` then finds it "reading" and waits.
    it('reads at once when the menu asks after a read was scheduled for idle time', async () => {
      const cancel = jest.fn()
      const idle = []
      host.configure({display: {...displayMachinery, whenIdle: (fn) => (idle.push(fn), cancel)}})
      const model = gridModel()
      const a = host.open('A')
      a.writeState({model, isModelReady: true})
      await settle()
      expect(idle).toHaveLength(1)
      expect(model.engine.gridAxes).not.toHaveBeenCalled()

      a.display.readGridNow()
      await settle()
      expect(cancel).toHaveBeenCalledTimes(1)
      expect(model.engine.gridAxes).toHaveBeenCalledTimes(1)
      expect(a.state.get('gridAxes')).toHaveLength(1)
    })
  })
})
