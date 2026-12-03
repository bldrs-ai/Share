import {BufferGeometry, Mesh, MeshBasicMaterial} from 'three'
import {EngineHost, EvictReason, LeaseState} from '../engine/EngineHost'
import {addModelToRoot} from '../model/loadEvents'
import useStore from '../store/useStore'
import {storeProjection, unbindSession} from '../store/modelProjection'
import {LoadState, ModelSessionHost, ReturnKind} from './modelSession'


/**
 * The session host under cap N (open-t200 slice 3b;
 * design/tracks/open-t200/layering.md §4.5, "The scene count is the session
 * host's" and "The drawer's surface", and §7 "3b"'s unit tests). The predicate
 * reads `?feature=workspace` off the location, as on the page; the engine
 * host's numbers come from its test override.
 */
describe('session/ModelSessionHost', () => {
  let originalLocation
  let engineHost
  let host
  let clock

  /** @param {string} search */
  function setSearch(search) {
    Object.defineProperty(window, 'location', {writable: true, value: {...originalLocation, search}})
  }

  /** @return {object} an Engine double */
  function makeFakeEngine() {
    const engine = {kind: 'worker', closed: false}
    engine.close = jest.fn(() => {
      engine.closed = true
      return Promise.resolve()
    })
    return engine
  }

  beforeEach(() => {
    originalLocation = window.location
    setSearch('?feature=workspace')
    clock = 1
    engineHost = new EngineHost({
      makeConwayEngine: makeFakeEngine,
      spawnWorker: () => Promise.resolve(makeFakeEngine()),
      installGate: false,
      device: () => ({deviceMemoryGiB: 8, isMobile: false}),
    })
    host = new ModelSessionHost({engineHost, projection: storeProjection, now: () => clock++})
    unbindSession()
  })

  afterEach(() => {
    Object.defineProperty(window, 'location', {writable: true, value: originalLocation})
  })

  /**
   * Open `key` and bring its model up as the view's load does at its end: a
   * mesh in its root, and the run ready. No lease, as for a mesh format.
   *
   * @param {string} key
   * @param {object} [state] more of the session's state (`glbArtifact`)
   * @return {object} the session
   */
  function openReady(key, state = {}) {
    const session = host.open(key, {path: `/share/v/p/${key}.glb`})
    const job = session.beginLoad({isAbortable: true})
    addModelToRoot(session.root, new Mesh(new BufferGeometry(), new MeshBasicMaterial()))
    job.markLoaded()
    job.set({isModelReady: true, ...state})
    job.markReady()
    return session
  }


  /** @return {Promise<void>} once the microtasks queued so far have run (a scheduled rest) */
  function flushMicrotasks() {
    return new Promise((resolve) => setTimeout(resolve, 0))
  }

  describe('the scene count', () => {
    it('with maxScenes 2, three mesh sessions opened in turn leave two, the first closed with its root freed', () => {
      engineHost.setLimitsOverride({maxScenes: 2})
      const a = openReady('A')
      const b = openReady('B')
      expect(b.isActive()).toBe(true)
      expect(a.isClosed, 'kept: under the count').toBe(false)
      const c = openReady('C')
      expect(a.isClosed).toBe(true)
      expect(a.root.children).toHaveLength(0)
      expect([b.isClosed, c.isClosed]).toEqual([false, false])
      expect(host.snapshot().filter((row) => row.hasScene)).toHaveLength(2)
    })

    it('closes a ready session with no artifact before one still capturing, whichever was on screen last', () => {
      engineHost.setLimitsOverride({maxScenes: 3})
      const writing = openReady('writing', {isCacheWriteInFlight: true})
      const meshOnly = openReady('meshOnly')
      openReady('third')
      // `writing` was on screen first, so LRU alone would pick it.
      openReady('fourth')
      expect(meshOnly.isClosed).toBe(true)
      expect(writing.isClosed).toBe(false)
    })

    it('does not count a session at rest, and counts it again when a return builds its scene', async () => {
      engineHost.setLimitsOverride({maxScenes: 2})
      const a = openReady('A', {glbArtifact: {bytes: 1}})
      openReady('B')
      await flushMicrotasks()
      expect(a.loadState).toBe(LoadState.CACHED)
      const c = openReady('C')
      expect(a.isClosed, 'no scene to count').toBe(false)
      expect(host.snapshot().filter((row) => row.hasScene)).toHaveLength(2)
      // Back to A: its run builds a scene again, so B, the oldest kept, goes.
      expect(host.open('A') === a).toBe(true)
      expect(host.held.size).toBe(2)
      expect(c.isClosed).toBe(false)
    })

    it('within a tier, closes the least recently on screen', () => {
      engineHost.setLimitsOverride({maxScenes: 2})
      const a = openReady('A')
      const b = openReady('B')
      // Back to A: B is the older one now. Sessions are compared by identity,
      // never diffed: a session reaches the whole store.
      expect(host.open('A') === a, 'A shown again').toBe(true)
      openReady('C')
      expect(b.isClosed).toBe(true)
      expect(a.isClosed).toBe(false)
    })

    // The count runs once the left session has been left, so the one on
    // screen before is a background one by then, and the one being opened is
    // still loading, the last tier: no session the count could choose loses
    // less, until 3b-ii keeps a loading one.
    it('at maxScenes 1 keeps only the session opened', () => {
      engineHost.setLimitsOverride({maxScenes: 1})
      openReady('A')
      const b = openReady('B')
      expect(b.isActive()).toBe(true)
      expect(host.sessions().map((row) => row.modelKey)).toEqual(['B'])
    })

    it('outside workspace every switch is a close, as at cap 1', () => {
      setSearch('')
      const a = openReady('A')
      openReady('B')
      expect(a.isClosed).toBe(true)
      expect(host.sessions()).toHaveLength(1)
    })

    it('outside workspace closes a left session that is still loading, its run given up', () => {
      setSearch('')
      const a = host.open('A')
      const job = a.beginLoad({isAbortable: true})
      openReady('B')
      expect(a.isClosed).toBe(true)
      expect(job.signal.aborted).toBe(true)
    })
  })

  // Slice 3b-ii, decision 12 (option D): a session left while it loads
  // finishes its load and GLB write in the background, then rests: engine
  // and scene dropped, state kept, a return a run of it from the artifact.
  describe('finish, cache, rest', () => {
    /**
     * Open `key` and start its run with an engine lease, as an IFC load does.
     *
     * @param {string} key
     * @return {Promise<{session: object, job: object, lease: object}>}
     */
    async function openLoading(key) {
      const session = host.open(key, {path: `/share/v/p/${key}.ifc`})
      const job = session.beginLoad({isAbortable: true})
      const lease = await job.enginePort().acquire({format: 'ifc'})
      addModelToRoot(session.root, new Mesh(new BufferGeometry(), new MeshBasicMaterial()))
      return {session, job, lease}
    }

    it('keeps a session left while it loads, its run going on, and the view stops waiting on it', async () => {
      const {session: a, job} = await openLoading('A')
      const leftView = jest.fn()
      a.whenLeftView().then(leftView)
      openReady('B')
      await flushMicrotasks()
      expect(leftView).toHaveBeenCalledTimes(1)
      expect(a.isClosed).toBe(false)
      expect(a.loadState).toBe(LoadState.LOADING)
      expect(job.isRunCurrent(), 'its run goes on').toBe(true)
      expect(job.signal.aborted).toBe(false)
    })

    it('turns the left run\'s reporter to the background, which the next run\'s holds the page for', async () => {
      const reports = []
      host.configure({makeReport: (options) => {
        const report = {...options, dispose: jest.fn(), toBackground: jest.fn(), toForeground: jest.fn()}
        reports.push(report)
        return report
      }})
      const {job} = await openLoading('A')
      job.beginReport({fileInfo: 'A'})
      expect(reports[0].isForeground).toBe(true)
      openReady('B')
      expect(reports[0].toBackground).toHaveBeenCalledTimes(1)
      expect(reports[0].dispose, 'still reporting its load').not.toHaveBeenCalled()
      // Back while it loads: the rejoined run holds the page again (codex on
      // #2446).
      expect(host.open('A').takeReturn()).toBe(ReturnKind.REJOIN)
      job.joinView()
      expect(reports[0].toForeground).toHaveBeenCalledTimes(1)
    })

    it('rests once its load and its GLB write are done: engine released, scene freed, state kept but the load\'s', async () => {
      const {session: a, job, lease} = await openLoading('A')
      job.set({selectedElements: ['7'], displayOverrides: {model: {scope: {kind: 'model'}, appearance: {shading: 'wireframe'}}}})
      openReady('B')
      // The view's finish, parked as its session left (LoadJob#whenShown).
      const finish = job.whenShown()
      // The loader hands the model over and schedules its writer.
      job.markLoaded()
      job.set({model: {name: 'A'}, isCacheWriteInFlight: true})
      await flushMicrotasks()
      expect(a.loadState, 'not while its writer runs').toBe(LoadState.LOADING)
      expect(host.sessions()[0].stage).toBe('caching')
      job.set({glbArtifact: {bytes: 1}})
      job.set({isCacheWriteInFlight: false})
      await flushMicrotasks()
      expect(a.loadState).toBe(LoadState.CACHED)
      expect(host.sessions()[0].stage).toBe('cached')
      expect(lease.state).toBe(LeaseState.RELEASED)
      expect(a.root.children).toHaveLength(0)
      expect(await finish, 'the view\'s finish, waiting for a return, unwinds').toBe(false)
      expect(a.state.get('model')).toBeNull()
      expect(a.state.get('selectedElements')).toEqual(['7'])
      expect(a.state.get('displayOverrides').model.appearance.shading).toBe('wireframe')
      // The return is a run of the same session, its state shown again.
      expect(host.open('A') === a).toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.RELOAD)
      expect(useStore.getState().selectedElements).toEqual(['7'])
    })

    it('does not rest on screen, without an artifact, or with an edit applied', async () => {
      engineHost.setLimitsOverride({maxScenes: 4})
      const shown = openReady('shown', {glbArtifact: {bytes: 1}})
      await flushMicrotasks()
      expect(shown.loadState, 'the active session').toBe(LoadState.READY)
      const meshOnly = openReady('meshOnly')
      const edited = openReady('edited', {glbArtifact: {bytes: 1}})
      const log = edited.state.get('editLog')
      edited.state.set({editLog: {...log, entries: [{op: {id: 1, kind: 'test'}}], cursor: 1}})
      openReady('last')
      await flushMicrotasks()
      expect(shown.loadState, 'left, with its artifact').toBe(LoadState.CACHED)
      expect(meshOnly.loadState, 'nothing to come back from').toBe(LoadState.READY)
      expect(edited.loadState, 'its edits live in its scene').toBe(LoadState.READY)
    })

    it('a return while it still loads shows the same run again; its view code goes on once the root is shown', async () => {
      const {session: a, job} = await openLoading('A')
      openReady('B')
      job.markLoaded()
      const finish = job.whenShown()
      expect(host.open('A') === a).toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.REJOIN)
      expect(a.job).toBe(job)
      // The parked code, and a checkpoint reached after the return: neither
      // goes on before the view shows the root again.
      const settled = jest.fn()
      finish.then(settled)
      const late = job.whenShown()
      late.then(settled)
      await flushMicrotasks()
      expect(settled, 'not before the view shows the root').not.toHaveBeenCalled()
      job.joinView()
      expect(await finish).toBe(true)
      expect(await late).toBe(true)
    })

    it('a session evicted while it loads in the background drops its run and scene; the return loads it again', async () => {
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const {session: a, job, lease} = await openLoading('A')
      const b = host.open('B')
      const finish = job.whenShown()
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      await flushMicrotasks()
      expect(lease.state).toBe(LeaseState.EVICTED)
      expect(a.loadState).toBe(LoadState.EVICTED)
      expect(job.signal.aborted).toBe(true)
      expect(a.root.children).toHaveLength(0)
      expect(await finish).toBe(false)
      expect(host.open('A') === a).toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.RELOAD)
      expect(a.takeRestartReason()).toBe(EvictReason.COUNT)
    })
  })


  describe('the drawer\'s surface', () => {
    it('lists A and B with the paths they were opened with and their load states, and tells a subscriber once per change', () => {
      const changes = jest.fn()
      host.subscribe(changes)
      openReady('A')
      changes.mockClear()
      const b = host.open('B', {path: '/share/v/p/B.ifc'})
      // Leaving A, then making B active: one call each.
      expect(changes).toHaveBeenCalledTimes(2)
      changes.mockClear()
      b.beginLoad({isAbortable: true})
      expect(changes).toHaveBeenCalledTimes(0)
      b.job.markReady()
      expect(changes).toHaveBeenCalledTimes(1)
      expect(host.sessions()).toEqual([
        {modelKey: 'A', path: '/share/v/p/A.glb', loadState: LoadState.READY, stage: 'ready', isActive: false},
        {modelKey: 'B', path: '/share/v/p/B.ifc', loadState: LoadState.READY, stage: 'ready', isActive: true},
      ])
    })

    it('close(A) removes A and releases its leases', async () => {
      const a = host.open('A')
      const job = a.beginLoad({isAbortable: true})
      const lease = await job.enginePort().acquire({format: 'ifc'})
      job.set({isModelReady: true})
      job.markReady()
      openReady('B')
      expect(lease.state).toBe(LeaseState.LIVE)
      expect(host.close('A')).toBe(true)
      expect(lease.state).toBe(LeaseState.RELEASED)
      expect(host.sessions().map((row) => row.modelKey)).toEqual(['B'])
    })

    it('foreground(A) makes A active without a new load, and the store shows its state again', () => {
      const a = openReady('A')
      a.job.set({selectedElements: ['7']})
      const jobOfA = a.job
      openReady('B')
      expect(useStore.getState().selectedElements).toEqual([])
      expect(host.foreground('A') === a, 'A, the session kept').toBe(true)
      expect(a.isActive()).toBe(true)
      expect(a.job, 'no new run').toBe(jobOfA)
      expect(a.takeReturn()).toBe(ReturnKind.RESUME)
      expect(useStore.getState().selectedElements).toEqual(['7'])
      expect(host.foreground('nothing')).toBeNull()
    })
  })

  describe('onEvict', () => {
    it('a kept session whose engine is evicted drops its scene; the return is a run of it again, with the reason', async () => {
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const a = host.open('A')
      const job = a.beginLoad({isAbortable: true})
      const lease = await job.enginePort().acquire({format: 'ifc'})
      job.set({isModelReady: true})
      job.markReady()
      const b = host.open('B')
      expect(lease.isForeground, 'told it left the screen').toBe(false)
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(lease.state).toBe(LeaseState.EVICTED)
      expect(a.loadState).toBe(LoadState.EVICTED)
      expect(a.isClosed, 'kept, to say why at the return').toBe(false)
      expect(host.snapshot().find((row) => row.modelKey === 'A').hasScene).toBe(false)
      const again = host.open('A')
      expect(again === a, 'the same session, its state kept').toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.RELOAD)
      expect(a.takeRestartReason()).toBe(EvictReason.COUNT)
    })

    it('a return while the evicted engine is still closing is a new session too, not the kept one', async () => {
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const a = host.open('A')
      const job = a.beginLoad({isAbortable: true})
      const lease = await job.enginePort().acquire({format: 'ifc'})
      // A polite close still waiting on the worker's reply: onEvict comes only
      // once it settles (EngineHost#end_), up to its timeout later.
      let finishClose
      lease.engine.close = jest.fn(() => new Promise((resolve) => {
        finishClose = resolve
      }))
      job.set({isModelReady: true})
      job.markReady()
      const b = host.open('B')
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      expect(lease.state).toBe(LeaseState.EVICTED)
      expect(a.evictedFor, 'onEvict not called yet').toBeNull()
      const again = host.open('A')
      expect(again === a, 'a new session, not A over a dead engine').toBe(false)
      expect(again.takeRestartReason()).toBe(EvictReason.COUNT)
      finishClose()
    })

    it('a session still loading whose engine is evicted gives its run up', async () => {
      const a = host.open('A')
      const job = a.beginLoad({isAbortable: true})
      const lease = await job.enginePort().acquire({format: 'ifc'})
      // What the entry gate does to a lease off screen (EngineHost#whenEntryFree).
      lease.update({isForeground: false})
      await engineHost.whenEntryFree('')
      expect(a.evictedFor).toBe(EvictReason.RESTAGE)
      expect(job.signal.aborted).toBe(true)
    })
  })
})
