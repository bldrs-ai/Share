import useStore from '../store/useStore'
import {storeProjection, unbindSession} from '../store/modelProjection'
import {LoadAbortedError} from '../utils/loadAbort'
import {HANG_TIMEOUT_MS, LoadReporter, loadFailureInfoOf} from '../loader/loadProgress'
import {consoleTeeHolder} from '../loader/consoleTee'
import {LoadState, ModelSession, ModelSessionHost} from './modelSession'
import {EngineHost} from '../engine/EngineHost'
import {createEngineModelLoad} from '../engine/engineModelLoad'
import {BufferGeometry, Mesh, MeshBasicMaterial} from 'three'
import {addModelToRoot, modelsOfRoot} from '../model/loadEvents'


// open-205 #2019 (Phase 1b step 1): a model session owns its load job, and
// only a session's current job writes its state; the store shows the active
// session's (open-t200 slice 3a, store/modelProjection.js). These pin the
// structural half: a write from a session the view is no longer bound to
// never reaches the store, whatever the load does (CadView.test.jsx drives
// the same through a real load).
describe('session/modelSession', () => {
  let forget
  let host
  let engineHost

  /**
   * @param {string} kind
   * @return {object} an Engine double whose close is counted
   */
  function makeFakeEngine(kind) {
    const engine = {kind, closed: false}
    engine.close = jest.fn(() => {
      engine.closed = true
      return Promise.resolve()
    })
    return engine
  }

  /** @return {Array<object>} the engine host's rows for a counted engine */
  const workerRows = () => engineHost.snapshot().filter((row) => row.kind === 'worker')

  beforeEach(() => {
    forget = jest.fn()
    engineHost = new EngineHost({
      makeConwayEngine: () => makeFakeEngine('mainThread'),
      spawnWorker: () => Promise.resolve(makeFakeEngine('worker')),
      installGate: false,
    })
    host = new ModelSessionHost({
      onForget: forget, makeReport: (options) => new LoadReporter(options), engineHost, projection: storeProjection,
    })
    // The projection is the store's, one for the page: drop whatever an
    // earlier test bound, and start from the defaults.
    unbindSession()
  })

  afterEach(() => {
    window.ondblclick = null
    window.onkeydown = null
  })

  it('writes the active session\'s current job into the store', () => {
    const job = host.open('A').beginLoad({isAbortable: true})
    const modelOfA = {name: 'A'}

    expect(job.isCurrent()).toBe(true)
    expect(job.set({model: modelOfA, isModelReady: true})).toBe(true)
    expect(useStore.getState().model).toBe(modelOfA)
    expect(useStore.getState().isModelReady).toBe(true)
  })

  it('drops every write of a session the user has left, and aborts its load', () => {
    const sessionA = host.open('A')
    const jobOfA = sessionA.beginLoad({isAbortable: true})
    host.open('B').beginLoad({isAbortable: true})

    expect(sessionA.isClosed).toBe(true)
    expect(jobOfA.signal.aborted, 'leaving A aborts its load').toBe(true)
    expect(jobOfA.isCurrent()).toBe(false)
    // A's load finishing anyway (a mesh parse cannot be stopped) writes
    // nothing over B.
    expect(jobOfA.set({model: {name: 'A'}, isModelReady: true})).toBe(false)
    expect(useStore.getState().model).toBeNull()
    expect(useStore.getState().isModelReady).toBe(false)
    const sideEffect = jest.fn()
    expect(jobOfA.ifCurrent(sideEffect)).toBe(false)
    expect(sideEffect).not.toHaveBeenCalled()
    expect(() => jobOfA.throwIfLeft()).toThrow(LoadAbortedError)
  })

  it('drops the writes of a left session that has no abort signal (the kill switch)', () => {
    const jobOfA = host.open('A').beginLoad({isAbortable: false})
    expect(jobOfA.signal).toBeUndefined()
    host.open('B')

    expect(jobOfA.set({model: {name: 'A'}})).toBe(false)
    expect(useStore.getState().model).toBeNull()
  })

  it('a return to A is a new session: the first A\'s load stays left', () => {
    const jobOfFirstA = host.open('A').beginLoad({isAbortable: false})
    host.open('B')
    const secondA = host.open('A')

    expect(secondA.isActive()).toBe(true)
    expect(jobOfFirstA.isCurrent()).toBe(false)
    expect(jobOfFirstA.set({model: {name: 'first A'}})).toBe(false)
    expect(useStore.getState().model).toBeNull()
  })

  it('forgets the model\'s state on every switch, the first open included', () => {
    const sessionA = host.open('A')
    expect(forget).toHaveBeenLastCalledWith({isSwitch: true, left: null})
    host.open('B')
    expect(forget).toHaveBeenCalledTimes(2)
    // The store shows B by then, so the view reads what A had up off A.
    expect(forget).toHaveBeenLastCalledWith({isSwitch: true, left: sessionA})
  })

  // open-t200 slice 3a (layering.md §4.5): a session's run writes its own
  // state, and only the active session's reaches the store. Red with the
  // write going through the projection whether or not the session is active.
  it('a background session\'s run writes its own state, and not the store', () => {
    host.open('A')
    const background = new ModelSession(host, 'B')
    const job = background.beginLoad({isAbortable: true})
    const model = {name: 'B'}

    expect(job.set({model, isModelReady: true})).toBe(true)
    expect(background.state.get('model')).toBe(model)
    expect(useStore.getState().model).toBeNull()
    expect(useStore.getState().isModelReady).toBe(false)
  })

  // §4.5a: the key cannot give the route back, so the session records it
  // for the drawer's list (slice 3b). Red with `path` not passed through.
  it('records the path it was opened from, and keeps it through a selection\'s reopen', () => {
    const key = 'https://github.com/o/r/main/file.ifc'
    const session = host.open(key, {path: '/share/v/gh/o/r/main/file.ifc'})
    expect(session.path).toBe('/share/v/gh/o/r/main/file.ifc')
    // A selection adds element segments to the route, and the key is the
    // same (routes/modelIdentity.test.ts): the same session, which keeps the
    // path it was opened with.
    expect(host.open(key, {path: '/share/v/gh/o/r/main/file.ifc/88/111'})).toBe(session)
    expect(session.path).toBe('/share/v/gh/o/r/main/file.ifc')
  })

  it('records no path for an open that gives none (headless)', () => {
    expect(host.open('A').path).toBeNull()
  })

  // Found on #2442: a remount across route families binds the next view, and
  // its first open is of the store's model key, the left model's. Taking the
  // left view's session over ran it again over a viewer that view disposed.
  it('gives a view bound since a new session, even for the same model', () => {
    host.bindView(forget)
    const first = host.open('A')
    host.bindView(forget)
    forget.mockClear()
    const second = host.open('A')
    expect(second).not.toBe(first)
    expect(first.isClosed).toBe(true)
    expect(forget).toHaveBeenCalledWith({isSwitch: true, left: first})
    expect(host.open('A')).toBe(second)
  })

  it('keeps the session for the same model (a theme or view-settings rebuild)', () => {
    const session = host.open('A')
    expect(host.open('A')).toBe(session)
    expect(forget).toHaveBeenCalledTimes(1)
  })

  it('a new run supersedes the previous one of the same session', () => {
    const session = host.open('A')
    const first = session.beginLoad({isAbortable: true})
    const second = session.beginLoad({isAbortable: true})

    expect(first.signal.aborted).toBe(true)
    expect(first.isCurrent()).toBe(false)
    expect(second.isCurrent()).toBe(true)
    expect(first.set({model: {name: 'first run'}})).toBe(false)
    expect(useStore.getState().model).toBeNull()
  })

  // #2019's page-wide owner cleared this before slice 3a. A superseded run's
  // writer can no longer clear it through its dropped state writer, so
  // without the reset "Caching for next load…" stays up over a cache hit.
  it('starts a new run of the session with no cache write in flight', () => {
    const session = host.open('A')
    const first = session.beginLoad({isAbortable: true})
    first.set({isCacheWriteInFlight: true})
    session.beginLoad({isAbortable: true})
    expect(first.set({isCacheWriteInFlight: false})).toBe(false)
    expect(session.state.get('isCacheWriteInFlight')).toBe(false)
    expect(useStore.getState().isCacheWriteInFlight).toBe(false)
  })

  it('forgets what a run given up mid-load brought up before the next run starts', () => {
    const session = host.open('A')
    session.beginLoad({isAbortable: true})
    forget.mockClear()
    // The viewer is re-created mid-load (a theme change): the run is given
    // up, and the replay starts from scratch.
    session.abortLoad()
    session.beginLoad({isAbortable: true})
    expect(forget).toHaveBeenCalledWith({isSwitch: false})
  })

  it('keeps a finished run\'s state when the next run of the session starts', () => {
    const session = host.open('A')
    const first = session.beginLoad({isAbortable: true})
    first.markReady()
    expect(session.loadState).toBe(LoadState.READY)
    forget.mockClear()
    session.abortLoad()
    session.beginLoad({isAbortable: true})
    expect(forget).not.toHaveBeenCalled()
  })

  it('closing a session tells its closing listeners first, releases its engine lease and drops it', async () => {
    const sessionA = host.open('A')
    const lease = await sessionA.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
    const engine = lease.engine
    // What the binder sees at `closing` (layering.md §4.6): the root not yet
    // freed and the engine not yet released.
    const model = new Mesh(new BufferGeometry(), new MeshBasicMaterial())
    addModelToRoot(sessionA.root, model)
    const seenAtClosing = []
    sessionA.onClosing(() => seenAtClosing.push({
      children: sessionA.root.children.length, engineClosed: engine.close.mock.calls.length,
    }))

    host.open('B')

    expect(seenAtClosing).toEqual([{children: 1, engineClosed: 0}])
    expect(sessionA.root.children).toEqual([])
    expect(engine.close).toHaveBeenCalledTimes(1)
    expect(lease.engine).toBeNull()
    expect(sessionA.leases.size).toBe(0)
    expect(engineHost.snapshot()).toEqual([])
    expect(sessionA.loadState).toBe(LoadState.CLOSED)
  })

  // layering.md §4.2: a theme change and the authed retry run again in the
  // SAME session, and the viewer whose dispose used to free the previous
  // run's engine holds none any more, so beginLoad releases it.
  it('a second beginLoad releases the first run\'s lease before the second acquires', async () => {
    const session = host.open('A')
    const first = await session.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
    expect(workerRows()).toHaveLength(1)
    const second = session.beginLoad({isAbortable: true})
    // Released at the run's start: the next run's acquire has not happened.
    expect(first.engine).toBeNull()
    expect(workerRows()).toEqual([])
    await second.enginePort().acquire({format: 'ifc'})
    expect(workerRows()).toHaveLength(1)
    expect(session.leases.size).toBe(1)
  })

  // Review of #2417, N1, the reviewer's repro: a run that is not abortable
  // (the kill switch's) and is superseded while its spawn is in flight got
  // its lease back released, and the load then read `on` off a null engine.
  it('a load whose lease lands after its run was superseded gives up as aborted', async () => {
    let land
    engineHost.spawnWorker = () => new Promise((resolve) => {
      land = resolve
    })
    const session = host.open('A')
    const job = session.beginLoad({isAbortable: false})
    const load = createEngineModelLoad({format: 'ifc', acquire: (meta) => job.enginePort().acquire(meta)})
    const parsing = load.parse(new Uint8Array(8), {})
    await Promise.resolve()
    session.beginLoad({isAbortable: false})
    const late = makeFakeEngine('worker')
    land(late)
    await expect(parsing).rejects.toBeInstanceOf(LoadAbortedError)
    expect(late.close).toHaveBeenCalledTimes(1)
    expect(session.leases.size).toBe(0)
  })

  // Review of #2417, round 2 (N-a): CadView's WebGL-failure branch leaves the
  // run and releases the session's leases; a non-abortable run's acquire
  // still in flight then lands, and must be released, not recorded.
  it('a lease that lands after its run was left is released at once, even for a run that is not abortable', async () => {
    let land
    engineHost.spawnWorker = () => new Promise((resolve) => {
      land = resolve
    })
    const session = host.open('A')
    const job = session.beginLoad({isAbortable: false})
    const acquiring = job.enginePort().acquire({format: 'ifc'})
    await Promise.resolve()
    job.leave()
    session.releaseLeases()
    const late = makeFakeEngine('worker')
    land(late)
    await expect(acquiring).rejects.toBeInstanceOf(LoadAbortedError)
    expect(late.close).toHaveBeenCalledTimes(1)
    expect(session.leases.size).toBe(0)
  })

  it('a lease that lands after its run was superseded is released at once, never recorded', async () => {
    const session = host.open('A')
    const firstPort = session.beginLoad({isAbortable: true}).enginePort()
    const acquiring = firstPort.acquire({format: 'ifc'})
    session.beginLoad({isAbortable: true})
    // Released as it landed, and the port says so as an abort.
    await expect(acquiring).rejects.toBeInstanceOf(LoadAbortedError)
    expect(session.leases.size).toBe(0)
    expect(workerRows()).toEqual([])
  })

  it('tells sessions apart by id, and tracks a run\'s state (engine-worker.md §5.2)', () => {
    const sessionA = host.open('A')
    const job = sessionA.beginLoad({isAbortable: true})
    expect(sessionA.loadState).toBe(LoadState.LOADING)
    job.markFailed()
    expect(sessionA.loadState).toBe(LoadState.FAILED)
    const sessionB = host.open('B')
    expect(sessionB.id).not.toBe(sessionA.id)
    // A left run's verdict is not the session's any more.
    job.markReady()
    expect(sessionA.loadState).toBe(LoadState.CLOSED)
  })

  it('runs what was bound to close with the session, once', () => {
    const sessionA = host.open('A')
    const closer = jest.fn()
    sessionA.bindCloser(closer)
    host.open('B')
    sessionA.close()
    expect(closer).toHaveBeenCalledTimes(1)
  })

  it('a new run tells the closing listeners, then starts from an empty root (layering.md §7 "2b")', () => {
    const session = host.open('A')
    session.beginLoad({isAbortable: true})
    addModelToRoot(session.root, new Mesh(new BufferGeometry(), new MeshBasicMaterial()))
    const childrenAtClosing = []
    session.onClosing(() => childrenAtClosing.push(session.root.children.length))
    session.beginLoad({isAbortable: true})
    expect(childrenAtClosing).toEqual([1])
    expect(session.root.children).toEqual([])
    expect(modelsOfRoot(session.root)).toEqual([])
  })

  describe('the loading UI belongs to the run that put it up (codex on #2247)', () => {
    beforeEach(() => {
      useStore.setState({isModelLoading: false, snackMessage: null})
    })

    it('a left run unwinding after the next view\'s run began leaves that run\'s overlay and snackbar', () => {
      // Two views, as after a remount across route families: one page host,
      // and the next view's open leaves A (layering.md §4.5, "The session host
      // is the page's"). The loading UI is per model since slice 3a, so A's
      // late writes go to A's state, never to B's on screen.
      const jobOfA = host.open('A').beginLoad({isAbortable: true})
      jobOfA.showLoading('Loading A')
      host.bindView(() => null)
      const jobOfB = host.open('B').beginLoad({isAbortable: true})
      jobOfB.showLoading('Loading B')

      jobOfA.hideLoading()
      jobOfA.updateLoadingMessage('Loading A: still working')
      jobOfA.endLoading()

      expect(useStore.getState().isModelLoading).toBe(true)
      expect(useStore.getState().snackMessage).toBe('Loading B')
      jobOfB.endLoading()
      expect(useStore.getState().isModelLoading).toBe(false)
      expect(useStore.getState().snackMessage).toBeNull()
    })

    it('the left view\'s run stops being current as soon as the next view opens its session', () => {
      const leftView = host.bindView(() => null)
      const jobOfA = host.open('A').beginLoad({isAbortable: true})
      // The next view mounts and opens B before the left view's unmount leave
      // (a microtask later) has run.
      host.bindView(() => null)
      const sessionB = host.open('B')
      sessionB.beginLoad({isAbortable: true})

      expect(jobOfA.isCurrent()).toBe(false)
      expect(jobOfA.set({model: {name: 'A'}})).toBe(false)
      expect(useStore.getState().model).toBeNull()
      // The left view's unmount then leaves nothing: B is the next view's.
      host.leaveIfBound(leftView)
      expect(host.active).toBe(sessionB)
      expect(sessionB.isClosed).toBe(false)
    })

    it('an unmount with no view bound since leaves the active session', () => {
      const view = host.bindView(() => null)
      const jobOfA = host.open('A').beginLoad({isAbortable: true})
      host.leaveIfBound(view)
      expect(host.active).toBeNull()
      expect(jobOfA.signal.aborted).toBe(true)
    })

    it('a run given up with no run after it still takes its own down', () => {
      const jobOfA = host.open('A').beginLoad({isAbortable: true})
      jobOfA.showLoading('Loading A')
      host.closeActive()
      expect(jobOfA.isCurrent()).toBe(false)

      jobOfA.endLoading()

      expect(useStore.getState().isModelLoading).toBe(false)
      expect(useStore.getState().snackMessage).toBeNull()
    })

    it('a run the user has already left never puts it up', () => {
      const sessionA = host.open('A')
      const jobOfA = sessionA.beginLoad({isAbortable: true})
      jobOfA.endLoading()
      host.open('B').state.set({isModelLoading: false})
      jobOfA.showLoading('Loading A')
      expect(useStore.getState().isModelLoading).toBe(false)
      expect(useStore.getState().snackMessage).toBeNull()
      expect(sessionA.state.get('isModelLoading')).toBe(false)
    })

    // A session is opened to load its model, so its overlay is up from the
    // bind, before its first run begins: a switch whose left run has to
    // unwind first is covered, as the left run's page-wide overlay covered
    // it before slice 3a. Red with a session starting from the defaults.
    it('a new session starts with its overlay up, and its first run\'s end takes it down', () => {
      const session = host.open('A')
      expect(useStore.getState().isModelLoading).toBe(true)
      const job = session.beginLoad({isAbortable: true})
      job.showLoading('Loading A')
      job.endLoading()
      expect(useStore.getState().isModelLoading).toBe(false)
      expect(useStore.getState().snackMessage).toBeNull()
    })
  })

  it('a headless load closed while its tree is read gives up as aborted, not with the model', async () => {
    let resolveTree
    const model = {getSpatialStructure: jest.fn(() => new Promise((resolve) => {
      resolveTree = resolve
    }))}
    host.configure({load: () => Promise.resolve(model)})
    const session = host.open('a.ifc')
    const loading = session.load({url: 'a.ifc'}, {report: null})
    // The load's own awaits (the reporter, the context) come first.
    const maxTicks = 50
    for (let i = 0; i < maxTicks && model.getSpatialStructure.mock.calls.length === 0; i++) {
      await Promise.resolve()
    }
    expect(model.getSpatialStructure).toHaveBeenCalled()
    host.closeActive()
    resolveTree({expressID: 1, children: []})
    await expect(loading).rejects.toBeInstanceOf(LoadAbortedError)
    expect(session.state.get('isModelReady')).toBe(false)
  })

  it('closeActive (an unmount) closes the session without forgetting the store', () => {
    const job = host.open('A').beginLoad({isAbortable: true})
    forget.mockClear()
    host.closeActive()

    expect(host.active).toBeNull()
    expect(job.signal.aborted).toBe(true)
    expect(job.isCurrent()).toBe(false)
    expect(forget).not.toHaveBeenCalled()
  })

  // open-t200 slice R (design/tracks/open-t200/layering.md §4.4): each run
  // makes its own reporter, whose sink is the run, so a run the user has
  // left reports into nothing however late it reports.
  describe('a reporter per run', () => {
    let infoSpy

    beforeEach(() => {
      jest.useFakeTimers()
      infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {})
      useStore.setState({loadReportLines: [], currentLoadLine: null, loadResult: null})
    })

    afterEach(() => {
      infoSpy.mockRestore()
      jest.useRealTimers()
    })

    // The remount of #2247: the left view's run unwinds after the next
    // view's has begun. Red with one reporter shared by the page, as
    // `activeReporter` was: A's late line lands in B's report and A's end
    // ends it. Since slice 3a both views share the page's host, so B's open
    // leaves A and A's reporter is ended by then.
    it('two runs at once keep their lines apart, and each ends only itself', () => {
      const jobOfA = host.open('A').beginLoad({isAbortable: true})
      const reportOfA = jobOfA.beginReport({fileInfo: 'a.ifc'})
      const jobOfB = host.open('B').beginLoad({isAbortable: true})
      const reportOfB = jobOfB.beginReport({fileInfo: 'b.ifc'})
      reportOfB.line('Source: B')
      reportOfB.progress({phase: 'geometry', completed: 1, total: 4, elapsedMs: 10})

      reportOfA.line('Source: A, late')
      reportOfA.end(new Error('A failed after the user left'))

      expect(reportOfA).not.toBe(reportOfB)
      expect(reportOfA.ended).toBe(true)
      expect(reportOfB.lines).not.toContain('Source: A, late')
      expect(reportOfB.ended).toBe(false)
      // What the user sees is B's report alone: A's writes went nowhere.
      expect(useStore.getState().loadReportLines).toEqual(reportOfB.lines)
      expect(useStore.getState().loadResult).toBeNull()
      expect(useStore.getState().currentLoadLine).not.toBeNull()
      reportOfB.end()
      expect(useStore.getState().loadResult).toEqual({status: 'success', summaryLine: 'Loaded b.ifc'})
    })

    // What the next load's begin did to the previous reporter before slice
    // R, now done by the run being given up.
    it('leaving a run quiets its reporter: no stall clock, and the console tee given up', () => {
      const jobOfA = host.open('A').beginLoad({isAbortable: false})
      const reportOfA = jobOfA.beginReport({fileInfo: 'a.ifc', onStall: jest.fn()})
      reportOfA.progress({phase: 'geometry', completed: 1, total: 4, elapsedMs: 10})
      expect(consoleTeeHolder()).toBe(reportOfA)

      host.open('B')

      expect(reportOfA.ended).toBe(true)
      expect(consoleTeeHolder()).toBeNull()
      jest.advanceTimersByTime(HANG_TIMEOUT_MS)
      expect(reportOfA.onStall).not.toHaveBeenCalled()
      // Still readable, for the abort's GA event.
      expect(loadFailureInfoOf(jobOfA.report).phase).toBe('geometry')
    })

    // Before slice R a serial told "a reporter began for this attempt" apart
    // from "an earlier load's is still lingering". Red if a run read the
    // last reporter of the page: the new run would report A's phase.
    it('a run that failed before its reporter began reads no earlier run\'s phase', () => {
      const session = host.open('A')
      const first = session.beginLoad({isAbortable: true})
      first.beginReport({fileInfo: 'a.ifc'}).progress({phase: 'geometry', completed: 1, total: 4})
      const second = session.beginLoad({isAbortable: true})

      expect(second.report).toBeNull()
      expect(loadFailureInfoOf(second.report)).toEqual({phase: undefined, fileSize: undefined, format: undefined})
      expect(loadFailureInfoOf(first.report).phase).toBe('geometry')
    })
  })
})
