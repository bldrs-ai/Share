import {BufferGeometry, Mesh, MeshBasicMaterial} from 'three'
import {EngineHost, EvictReason, LeaseState} from '../engine/EngineHost'
import {attachEngineReads} from '../model/engineModelReads'
import {addModelToRoot} from '../model/loadEvents'
import {LoadAbortedError} from '../utils/loadAbort'
import useStore from '../store/useStore'
import {storeProjection, unbindSession} from '../store/modelProjection'
import {loadedModelState} from './modelStateFields'
import {LoadState, ModelSessionHost, RehydrateUnavailableError, ReturnKind} from './modelSession'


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

  /** @return {object} an Engine double: what a rehydrate opens and reads, too */
  function makeFakeEngine() {
    const engine = {kind: 'worker', closed: false, capabilities: {gridAxes: true}}
    engine.close = jest.fn(() => {
      engine.closed = true
      return Promise.resolve()
    })
    engine.open = jest.fn(() => Promise.resolve({modelID: 0, sourceMode: {mode: 'windowed', reason: 'indexReopen'}}))
    engine.properties = jest.fn((id) => (engine.closed ?
      Promise.reject(new Error('engine session closed')) : Promise.resolve({expressID: id})))
    engine.spill = jest.fn(() => Promise.resolve({}))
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

  // Slice 4 (layering.md §7 "4"): past the count, the least-loss background
  // session goes dormant (`dropScene`: scene and engines dropped, state and
  // key kept), where 3b closed it ('the kill switch', below).
  describe('the scene count', () => {
    it('with maxScenes 2, three mesh sessions opened in turn leave two scenes, the first dormant with its root freed', () => {
      engineHost.setLimitsOverride({maxScenes: 2})
      const a = openReady('A')
      const b = openReady('B')
      expect(b.isActive()).toBe(true)
      expect(a.loadState, 'kept: under the count').toBe(LoadState.READY)
      const c = openReady('C')
      expect(a.loadState).toBe(LoadState.DORMANT)
      expect(a.isClosed, 'dormant, not closed').toBe(false)
      expect(a.root.children).toHaveLength(0)
      expect([b.isClosed, c.isClosed]).toEqual([false, false])
      expect(host.snapshot().filter((row) => row.hasScene)).toHaveLength(2)
      expect(host.sessions().map((row) => row.stage)).toEqual(['dormant', 'ready', 'ready'])
    })

    it('drops a ready session with no artifact before one still capturing, whichever was on screen last', () => {
      engineHost.setLimitsOverride({maxScenes: 3})
      const writing = openReady('writing', {isCacheWriteInFlight: true})
      const meshOnly = openReady('meshOnly')
      openReady('third')
      // `writing` was on screen first, so LRU alone would pick it.
      openReady('fourth')
      expect(meshOnly.loadState).toBe(LoadState.DORMANT)
      expect(writing.loadState).toBe(LoadState.READY)
    })

    it('does not count a session at rest or dormant, and counts it again when a return builds its scene', async () => {
      engineHost.setLimitsOverride({maxScenes: 3})
      const a = openReady('A', {glbArtifact: {bytes: 1}})
      const b = openReady('B')
      // A third model: A is no longer the one kept for a swap back, so it rests.
      const c = openReady('C')
      await flushMicrotasks()
      expect(a.loadState).toBe(LoadState.CACHED)
      const d = openReady('D')
      expect(a.isClosed, 'no scene to count').toBe(false)
      expect(b.loadState, 'none to drop either').toBe(LoadState.READY)
      expect(host.snapshot().filter((row) => row.hasScene)).toHaveLength(3)
      // Back to A: its run builds a scene again, so B, the oldest kept, goes
      // dormant.
      expect(host.open('A') === a).toBe(true)
      expect(b.loadState).toBe(LoadState.DORMANT)
      expect([c.loadState, d.loadState]).toEqual([LoadState.READY, LoadState.READY])
      expect(host.held.size, 'every session still held').toBe(4)
    })

    it('within a tier, drops the least recently on screen', () => {
      engineHost.setLimitsOverride({maxScenes: 2})
      const a = openReady('A')
      const b = openReady('B')
      // Back to A: B is the older one now. Sessions are compared by identity,
      // never diffed: a session reaches the whole store.
      expect(host.open('A') === a, 'A shown again').toBe(true)
      openReady('C')
      expect(b.loadState).toBe(LoadState.DORMANT)
      expect(a.loadState).toBe(LoadState.READY)
    })

    // The count runs once the left session has been left, so the one on
    // screen before is a background one by then, and the one being opened is
    // never chosen.
    it('at maxScenes 1 keeps a scene for only the session opened', () => {
      engineHost.setLimitsOverride({maxScenes: 1})
      openReady('A')
      const b = openReady('B')
      expect(b.isActive()).toBe(true)
      expect(host.sessions().map((row) => [row.modelKey, row.loadState]))
        .toEqual([['A', LoadState.DORMANT], ['B', LoadState.READY]])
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

    // The rest's dispose and worker terminate are main-thread work: at the
    // leave they landed on the next model's load (review on #2446). Red with
    // the rest on a microtask, as it first was: A rests while B still loads.
    // The drawer reads `stage` off `sessions()` when told of a change (codex
    // on #2446, round 2). Red without `noteStage_`: neither the run loading
    // nor its writer starting or ending tells the subscriber.
    it('tells a subscriber when the stage changes without a load state change', async () => {
      host.whenIdle = () => undefined
      const {job} = await openLoading('A')
      openReady('B', {})
      const changes = jest.fn()
      host.subscribe(changes)
      const stageOfA = () => host.sessions()[0].stage
      job.set({isCacheWriteInFlight: true})
      expect(changes, 'still loading: no change').toHaveBeenCalledTimes(0)
      job.markLoaded()
      expect(changes).toHaveBeenCalledTimes(1)
      expect(stageOfA()).toBe('caching')
      // A write that failed (no artifact): loaded, kept, never resting, and
      // never `loading` again; a return shows it without a load.
      job.set({isCacheWriteInFlight: false})
      expect(changes).toHaveBeenCalledTimes(2)
      expect(stageOfA(), 'ready without a cache').toBe(LoadState.READY)
      // A ready session's writer: ready → caching → ready.
      const b = host.active
      b.job.set({isCacheWriteInFlight: true})
      expect(changes).toHaveBeenCalledTimes(3)
      expect(host.sessions()[1].stage).toBe('caching')
      b.job.set({isCacheWriteInFlight: false})
      expect(changes).toHaveBeenCalledTimes(4)
      expect(host.sessions()[1].stage).toBe(LoadState.READY)
    })

    // Every view run starts through runView (Containers/viewRunGuard.test.js),
    // a rejoin's fallback included (codex on #2446, round 2). Red without its
    // end: the session stays LOADING, offered as rejoinable, its lease held.
    it('a view run that ends with no model loaded closes its session kept in the background', async () => {
      const {session: a, job, lease} = await openLoading('A')
      let fail
      const run = job.runView(() => new Promise((resolve, reject) => {
        fail = reject
      }))
      expect(job.viewRun).toBe(run)
      openReady('B')
      fail(new Error('a load that failed in the background'))
      await flushMicrotasks()
      expect(a.isClosed).toBe(true)
      expect(lease.state).toBe(LeaseState.RELEASED)
      expect(host.sessions().map((row) => row.modelKey)).toEqual(['B'])
    })

    it('a view run that ends with its model loaded, or on screen, leaves its session open', async () => {
      const {session: a, job} = await openLoading('A')
      job.runView(() => Promise.resolve())
      await flushMicrotasks()
      expect(a.isClosed, 'on screen').toBe(false)
      const {session: c, job: jobOfC} = await openLoading('C')
      jobOfC.markLoaded()
      let end
      jobOfC.runView(() => new Promise((resolve) => {
        end = resolve
      }))
      openReady('B')
      end()
      await flushMicrotasks()
      expect(c.isClosed, 'loaded: it finishes in the background').toBe(false)
    })

    // Share#2451: comparing two models back and forth. The one left just
    // before stays live, so each return is a resume, not a GLB cache-hit
    // reload. Red without `isKeptForSwap` in `scheduleRest_`: A rests at the
    // first switch and comes back as a RELOAD.
    it('keeps the model left just before live, so swapping back and forth resumes each way', async () => {
      const a = openReady('A', {glbArtifact: {bytes: 1}})
      const b = openReady('B', {glbArtifact: {bytes: 1}})
      for (const [shown, left] of [[b, a], [a, b], [b, a]]) {
        await flushMicrotasks()
        expect(left.loadState, `${left.modelKey} kept for the swap back`).toBe(LoadState.READY)
        expect(left.root.children, 'its scene kept').toHaveLength(1)
        expect(host.isKeptForSwap(left)).toBe(true)
        expect(host.open(left.modelKey) === left).toBe(true)
        expect(left.takeReturn()).toBe(ReturnKind.RESUME)
        expect(host.isKeptForSwap(shown), `${shown.modelKey} is now the one kept`).toBe(true)
      }
    })

    // Red without the rest asked again in `activate_`: A stays live behind
    // B and C, a scene the user is not swapping back to.
    it('lets the model kept for a swap rest once a third model comes to the front', async () => {
      const a = openReady('A', {glbArtifact: {bytes: 1}})
      const b = openReady('B', {glbArtifact: {bytes: 1}})
      await flushMicrotasks()
      expect(a.loadState, 'kept while B is on screen').toBe(LoadState.READY)
      openReady('C')
      await flushMicrotasks()
      expect(a.loadState).toBe(LoadState.CACHED)
      expect(a.root.children).toHaveLength(0)
      expect(b.loadState, 'B is the one kept now').toBe(LoadState.READY)
      expect(host.isKeptForSwap(b)).toBe(true)
      expect(host.isKeptForSwap(a)).toBe(false)
    })

    // The kill switch and prod rollback (FeatureFlags.js): every left model
    // rests, as slice 3b's did. Red if `isKeptForSwap` ignores the flag.
    it('with disableSwapKeep the model left just before rests too', async () => {
      setSearch('?feature=workspace,disableSwapKeep')
      const a = openReady('A', {glbArtifact: {bytes: 1}})
      openReady('B')
      await flushMicrotasks()
      expect(host.isKeptForSwap(a)).toBe(false)
      expect(a.loadState).toBe(LoadState.CACHED)
      expect(host.open('A') === a).toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.RELOAD)
    })

    it('rests only once the model on screen is up and the page is idle', async () => {
      const idle = []
      host.whenIdle = (fn) => idle.push(fn)
      const {session: a, job} = await openLoading('A')
      // B is the model kept for a swap back; C, the third, is what lets A rest.
      openReady('B')
      const c = host.open('C', {path: '/share/v/p/C.ifc'})
      const jobOfC = c.beginLoad({isAbortable: true})
      job.markLoaded()
      job.set({glbArtifact: {bytes: 1}, isCacheWriteInFlight: false})
      await flushMicrotasks()
      expect(a.loadState, 'not while C loads').toBe(LoadState.LOADING)
      expect(idle, 'not even asked for an idle slot').toHaveLength(0)
      jobOfC.set({isModelReady: true})
      jobOfC.markReady()
      await flushMicrotasks()
      expect(a.loadState, 'C up, the page not idle yet').toBe(LoadState.LOADING)
      expect(idle).toHaveLength(1)
      idle.shift()()
      expect(a.loadState).toBe(LoadState.CACHED)
    })

    // Already able to rest when a third model comes to the front, it asks
    // for its slot from inside `activate_`, before that model has loaded.
    // Red without the second ask when idle: A rests while C still loads.
    it('a model already able to rest waits for the next model\'s load too', async () => {
      const idle = []
      host.whenIdle = (fn) => idle.push(fn)
      const {session: a, job} = await openLoading('A')
      job.markLoaded()
      job.set({glbArtifact: {bytes: 1}, isCacheWriteInFlight: false, isModelReady: true})
      job.markReady()
      openReady('B')
      const c = host.open('C', {path: '/share/v/p/C.ifc'})
      const jobOfC = c.beginLoad({isAbortable: true})
      while (idle.length > 0) {
        idle.shift()()
      }
      expect(a.loadState, 'not while C loads').toBe(LoadState.READY)
      jobOfC.set({isModelReady: true})
      jobOfC.markReady()
      expect(idle).toHaveLength(1)
      idle.shift()()
      expect(a.loadState).toBe(LoadState.CACHED)
    })

    it('a session waiting to rest goes dormant, state kept, when the scene count needs its scene', async () => {
      engineHost.setLimitsOverride({maxScenes: 2})
      host.whenIdle = () => undefined
      const {session: a, job} = await openLoading('A')
      job.set({selectedElements: ['7']})
      const b = host.open('B', {path: '/share/v/p/B.ifc'})
      b.beginLoad({isAbortable: true})
      job.markLoaded()
      job.set({glbArtifact: {bytes: 1}, isCacheWriteInFlight: false})
      host.open('C', {path: '/share/v/p/C.ifc'})
      expect(a.isClosed, 'kept').toBe(false)
      expect(a.loadState).toBe(LoadState.DORMANT)
      expect(a.state.get('selectedElements')).toEqual(['7'])
    })

    it('rests once its load and its GLB write are done: engine released, scene freed, state kept but the load\'s', async () => {
      const {session: a, job, lease} = await openLoading('A')
      job.set({selectedElements: ['7'], displayOverrides: {model: {scope: {kind: 'model'}, appearance: {shading: 'wireframe'}}}})
      openReady('B')
      // A third model, so A is not the one kept for a swap back.
      openReady('C')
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

    it('a session evicted while it loads in the background is paused, its scene kept; the return loads it again', async () => {
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const {session: a, job, lease} = await openLoading('A')
      const b = host.open('B')
      const finish = job.whenShown()
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      await flushMicrotasks()
      expect(lease.state).toBe(LeaseState.EVICTED)
      expect(a.loadState).toBe(LoadState.PAUSED)
      expect(host.sessions()[0].stage).toBe('paused')
      expect(job.signal.aborted).toBe(true)
      expect(a.root.children, 'an eviction never drops a scene').toHaveLength(1)
      expect(await finish).toBe(false)
      expect(host.open('A') === a).toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.RELOAD)
      expect(a.takeRestartReason()).toBe(EvictReason.COUNT)
    })

    // Owner's preview test of #2448: a return mid-parse began the parse again
    // in a new session. Between the lease's eviction and `onEvict` (a polite
    // close waiting on the worker), the session was neither rejoinable nor
    // paused, so the return closed it. Red without the fix: a new session.
    it('a return while its evicted engine is still closing reloads the kept session, as a paused one', async () => {
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const {session: a, lease} = await openLoading('A')
      let finishClose
      lease.engine.close = jest.fn(() => new Promise((resolve) => {
        finishClose = resolve
      }))
      const b = host.open('B')
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      expect(lease.state).toBe(LeaseState.EVICTED)
      expect(a.loadState, 'onEvict not called yet').toBe(LoadState.LOADING)
      const again = host.open('A')
      expect(again === a, 'A, its state kept, not a new session').toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.RELOAD)
      expect(a.takeRestartReason()).toBe(EvictReason.COUNT)
      // The return's run, then the close settling: the late onEvict leaves
      // the new run alone.
      a.beginLoad({isAbortable: true})
      finishClose()
      await flushMicrotasks()
      expect(a.loadState, 'the return\'s run goes on').toBe(LoadState.LOADING)
    })
  })


  // Slice 4's own tests (layering.md §7 "4"): dormancy and eviction are two
  // things with two triggers, held apart here.
  describe('dormant, not closed', () => {
    /**
     * Open `key` with an engine lease and a scene, ready, as an IFC load ends.
     *
     * @param {string} key
     * @return {Promise<{session: object, lease: object}>}
     */
    async function openWithEngine(key) {
      const session = host.open(key, {path: `/share/v/p/${key}.ifc`})
      const job = session.beginLoad({isAbortable: true})
      const lease = await job.enginePort().acquire({format: 'ifc', sourceBytes: 1})
      addModelToRoot(session.root, new Mesh(new BufferGeometry(), new MeshBasicMaterial()))
      job.markLoaded()
      job.set({model: {name: key}, isModelReady: true})
      job.markReady()
      return {session, lease}
    }

    // Red with `dropScene()` not called: N+1 roots. Red with `close()` left in
    // its place: A is no longer held, and its return is a new session with
    // none of its state.
    it('with maxScenes N, N+1 opens leave N scenes and one session dormant, its leases released, root freed, state kept', async () => {
      const N = 2
      engineHost.setLimitsOverride({maxScenes: N, maxLiveOwners: N + 1})
      host.whenIdle = () => undefined
      const {session: a, lease: leaseOfA} = await openWithEngine('A')
      a.job.set({
        selectedElements: ['7'], hiddenElements: {9: true},
        displayOverrides: {model: {scope: {kind: 'model'}, appearance: {shading: 'wireframe'}}},
      })
      const keptViewState = {camera: {position: [1, 2, 3]}}
      a.viewState = keptViewState
      await openWithEngine('B')
      const before = a.state.all()
      await openWithEngine('C')
      expect(host.snapshot().filter((row) => row.hasScene)).toHaveLength(N)
      expect(a.loadState).toBe(LoadState.DORMANT)
      expect(leaseOfA.state).toBe(LeaseState.RELEASED)
      expect(a.leases.size).toBe(0)
      expect(a.root.children).toHaveLength(0)
      // Every field but the ones naming what the load brought up (the model,
      // its tree, its report): those would keep the dropped model reachable.
      expect(a.state.all()).toEqual({...before, ...loadedModelState()})
      expect(a.state.get('model')).toBeNull()
      expect(a.viewState).toBe(keptViewState)
      // The return is the same session, its state shown again by a run of it.
      expect(host.open('A') === a).toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.RELOAD)
      expect(useStore.getState().selectedElements).toEqual(['7'])
    })

    // Red if dormancy hangs off the engine host's count eviction (`dropScene()`
    // from `onEvict({reason: 'count'})`): A's engine is already gone, so no
    // count eviction fires and four roots stay.
    it('dormancy does not hang off eviction: an engine evicted for bytes keeps its root, and the count still drops one', async () => {
      engineHost.setLimitsOverride({maxScenes: 3, maxLiveOwners: 3})
      host.whenIdle = () => undefined
      const {session: a, lease: leaseOfA} = await openWithEngine('A')
      // B's open is over the byte budget: A, in the background, is evicted.
      engineHost.setLimitsOverride({maxScenes: 3, maxLiveOwners: 3, budgetBytes: 1})
      const {session: b} = await openWithEngine('B')
      await flushMicrotasks()
      expect(leaseOfA.state).toBe(LeaseState.EVICTED)
      expect(a.evictedFor).toBe(EvictReason.BYTES)
      expect(a.root.children, 'evicted for bytes: its root kept').toHaveLength(1)
      engineHost.setLimitsOverride({maxScenes: 3, maxLiveOwners: 3})
      const {session: c} = await openWithEngine('C')
      expect(engineHost.limits().maxLiveOwners - new Set(engineHost.snapshot().map((row) => row.owner)).size,
        'an engine slot to spare: nothing for the engine host to evict').toBeGreaterThan(0)
      const evictions = jest.fn()
      engineHost.setEvictionReporter(evictions)
      await openWithEngine('D')
      expect(evictions, 'no engine evicted for D').not.toHaveBeenCalled()
      expect(a.loadState, 'the least recently foregrounded').toBe(LoadState.DORMANT)
      expect(a.root.children).toHaveLength(0)
      expect([b, c].map((session) => session.root.children.length)).toEqual([1, 1])
      expect(host.snapshot().filter((row) => row.hasScene)).toHaveLength(3)
    })

    it('an onEvict of either reason leaves the session\'s root in place', async () => {
      engineHost.setLimitsOverride({maxScenes: 4, maxLiveOwners: 1})
      host.whenIdle = () => undefined
      const {session: a, lease: leaseOfA} = await openWithEngine('A')
      const {session: b, lease: leaseOfB} = await openWithEngine('B')
      await flushMicrotasks()
      expect(leaseOfA.state, 'over the count').toBe(LeaseState.EVICTED)
      expect(a.evictedFor).toBe(EvictReason.COUNT)
      engineHost.setLimitsOverride({maxScenes: 4, maxLiveOwners: 4, budgetBytes: 1})
      await openWithEngine('C')
      await flushMicrotasks()
      expect(leaseOfB.state, 'over the budget').toBe(LeaseState.EVICTED)
      expect(b.evictedFor).toBe(EvictReason.BYTES)
      expect([a, b].map((session) => [session.loadState, session.root.children.length]))
        .toEqual([[LoadState.READY, 1], [LoadState.READY, 1]])
    })

    it('reports the dormancy once, counted and never as an eviction', () => {
      const reported = []
      host.configure({reportEvent: (event, fields) => reported.push([event, fields])})
      engineHost.setLimitsOverride({maxScenes: 1})
      openReady('A', {glbArtifact: {bytes: 1}})
      openReady('B')
      expect(reported).toEqual([['session_dormant', {tier: 'artifact', format: 'other', size_class: 'unknown'}]])
    })
  })


  // `ModelSession#reload({keepState})` (layering.md §4.6), on `dropScene()`
  // and `load(source)`.
  describe('reload', () => {
    it('a reload of a ready IFC session leaves one lease and a refilled root, and keeps the state; ' +
      'the binder detaches before the dispose and attaches after ready', async () => {
      const loads = []
      host.configure({
        load: async (source, ctx) => {
          const lease = await ctx.engine.acquire({format: 'ifc', sourceBytes: 1})
          const model = new Mesh(new BufferGeometry(), new MeshBasicMaterial())
          addModelToRoot(ctx.root, model)
          loads.push({source, lease})
          return model
        },
      })
      const a = host.open('A', {path: '/share/v/p/A.ifc'})
      const source = {url: '/A.ifc'}
      const first = await a.load(source)
      a.state.set({selectedElements: ['7'], hiddenElements: {9: true}})
      const before = a.state.all()
      // A binder, as Containers/rootBinding.js is: detach at `closing`,
      // attach at `ready`.
      const binder = []
      a.onClosing(() => binder.push(['detach', a.root.children.length]))
      a.onReady(() => binder.push(['attach', a.root.children.length]))
      const second = await a.reload({keepState: true})
      expect(host.held.get(a.id) === a, 'the same session').toBe(true)
      expect(second).not.toBe(first)
      expect(loads.map((load) => load.source)).toEqual([source, source])
      expect(loads[0].lease.state).toBe(LeaseState.RELEASED)
      expect(a.leases.size).toBe(1)
      expect([...a.leases][0]).toBe(loads[1].lease)
      expect(a.root.children).toEqual([second])
      expect(binder[0], 'detached while the root was still filled').toEqual(['detach', 1])
      expect(binder[binder.length - 1], 'attached once refilled').toEqual(['attach', 1])
      const isLoaded = (key) => key in loadedModelState()
      const keptOf = (state) => Object.fromEntries(Object.entries(state).filter(([key]) => !isLoaded(key)))
      expect(keptOf(a.state.all())).toEqual(keptOf(before))
      expect(a.state.get('model')).toBe(second)
      expect(a.loadState).toBe(LoadState.READY)
    })

    it('without keepState the state goes back to a new session\'s', async () => {
      host.configure({load: (_source, ctx) => {
        const model = new Mesh(new BufferGeometry(), new MeshBasicMaterial())
        addModelToRoot(ctx.root, model)
        return Promise.resolve(model)
      }})
      const a = host.open('A')
      await a.load({url: '/A.ifc'})
      a.state.set({selectedElements: ['7']})
      await a.reload({keepState: false})
      expect(a.state.get('selectedElements')).toEqual([])
    })

    it('a session that loaded nothing through `load` has no source to reload', async () => {
      const a = openReady('A')
      await expect(a.reload()).rejects.toThrow('no source')
      expect(a.root.children, 'nothing dropped').toHaveLength(1)
    })
  })


  // `?feature=disableSessionEviction`: slice 3b's close past the count, and
  // its eviction that drops the scene, for one session.
  describe('the kill switch', () => {
    beforeEach(() => setSearch('?feature=workspace,disableSessionEviction'))

    it('closes the over-count session, its root freed, as 3b did', () => {
      engineHost.setLimitsOverride({maxScenes: 2})
      const a = openReady('A')
      openReady('B')
      openReady('C')
      expect(a.isClosed).toBe(true)
      expect(a.root.children).toHaveLength(0)
      expect(host.sessions().map((row) => row.modelKey)).toEqual(['B', 'C'])
    })

    it('a session waiting to rest rests, state kept, rather than being closed by the scene count', () => {
      engineHost.setLimitsOverride({maxScenes: 2})
      host.whenIdle = () => undefined
      const a = host.open('A', {path: '/share/v/p/A.ifc'})
      const job = a.beginLoad({isAbortable: true})
      job.set({selectedElements: ['7']})
      const b = host.open('B', {path: '/share/v/p/B.ifc'})
      b.beginLoad({isAbortable: true})
      job.markLoaded()
      job.set({glbArtifact: {bytes: 1}, isCacheWriteInFlight: false})
      host.open('C', {path: '/share/v/p/C.ifc'})
      expect(a.loadState).toBe(LoadState.CACHED)
      expect(a.state.get('selectedElements')).toEqual(['7'])
    })

    it('a kept session whose engine is evicted drops its scene; the return is a run of it again, with the reason', async () => {
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const a = host.open('A')
      const job = a.beginLoad({isAbortable: true})
      const lease = await job.enginePort().acquire({format: 'ifc'})
      job.set({isModelReady: true})
      job.markReady()
      const b = host.open('B')
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      await flushMicrotasks()
      expect(lease.state).toBe(LeaseState.EVICTED)
      expect(a.loadState).toBe(LoadState.EVICTED)
      expect(host.snapshot().find((row) => row.modelKey === 'A').hasScene).toBe(false)
      expect(host.open('A') === a).toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.RELOAD)
      expect(a.takeRestartReason()).toBe(EvictReason.COUNT)
    })

    it('a return while the evicted engine is still closing is a new session', async () => {
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const a = host.open('A')
      const job = a.beginLoad({isAbortable: true})
      const lease = await job.enginePort().acquire({format: 'ifc'})
      let finishClose
      lease.engine.close = jest.fn(() => new Promise((resolve) => {
        finishClose = resolve
      }))
      job.set({isModelReady: true})
      job.markReady()
      const b = host.open('B')
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      const again = host.open('A')
      expect(again === a).toBe(false)
      expect(again.takeRestartReason()).toBe(EvictReason.COUNT)
      finishClose()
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

    // #2455: the drawer's Remove of a model's last entry closes it, so its
    // next open is a new session with no kept state.
    it('closeRemoved closes a kept session: no longer held, its leases released, its reopen a new session',
      async () => {
        const a = host.open('A', {path: '/share/v/p/A.ifc'})
        const job = a.beginLoad({isAbortable: true})
        const lease = await job.enginePort().acquire({format: 'ifc'})
        job.set({isModelReady: true, selectedElements: ['7']})
        job.markReady()
        openReady('B')
        expect(host.closeRemoved('A'), 'not the one on screen').toBe(false)
        expect(a.isClosed).toBe(true)
        expect(lease.state).toBe(LeaseState.RELEASED)
        expect(host.sessions().map((row) => row.modelKey)).toEqual(['B'])
        const reopened = host.open('A', {path: '/share/v/p/A.ifc'})
        expect(reopened === a, 'a new session').toBe(false)
        expect(reopened.takeReturn(), 'no return: a load at the defaults').toBeNull()
        expect(useStore.getState().selectedElements).toEqual([])
      })

    it('closeRemoved marks the session on screen, which closes rather than being kept when it is left', () => {
      const a = openReady('A')
      a.job.set({selectedElements: ['7']})
      expect(host.closeRemoved('A'), 'the one on screen').toBe(true)
      expect(a.isClosed, 'not closed under the view').toBe(false)
      expect(a.isActive()).toBe(true)
      openReady('B')
      expect(a.isClosed, 'closed at its leave, not kept').toBe(true)
      expect(host.sessions().map((row) => row.modelKey)).toEqual(['B'])
      const reopened = host.open('A', {path: '/share/v/p/A.glb'})
      expect(reopened === a).toBe(false)
      expect(useStore.getState().selectedElements).toEqual([])
    })

    // Codex on #2456, round 2: the home model removed on screen; the drawer
    // lands on the same model, whose open must not take the marked session
    // over.
    it('an open of the marked session\'s own model closes it and builds a new one at the defaults', () => {
      const a = openReady('A')
      a.job.set({selectedElements: ['7']})
      expect(host.closeRemoved('A')).toBe(true)
      const reopened = host.open('A', {path: '/share/v/p/A.glb'})
      expect(reopened === a, 'a new session').toBe(false)
      expect(a.isClosed).toBe(true)
      expect(reopened.isActive()).toBe(true)
      expect(reopened.takeReturn(), 'no return: a load').toBeNull()
      expect(useStore.getState().selectedElements).toEqual([])
      expect(host.sessions().map((row) => row.modelKey)).toEqual(['A'])
    })

    it('closeRemoved leaves the other sessions, and says false for a key the host holds none of', () => {
      const a = openReady('A')
      const b = openReady('B')
      expect(host.closeRemoved('C')).toBe(false)
      expect(a.isClosed || b.isClosed).toBe(false)
      expect(host.sessions().map((row) => row.modelKey)).toEqual(['A', 'B'])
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
    /**
     * Open `key` as an IFC load does: a lease over its File in OPFS, a model
     * reading through that lease's engine, and the run ready.
     *
     * @param {string} key
     * @return {Promise<{session: object, lease: object, model: object}>}
     */
    async function openIfcReady(key) {
      const session = host.open(key, {path: `/share/v/p/${key}.ifc`})
      const job = session.beginLoad({isAbortable: true})
      const lease = await job.enginePort().acquire({
        format: 'ifc', sourceBytes: 1, entryHint: `opfs/${key}/`, source: new Blob(['ISO-10303-21;']),
      })
      const model = attachEngineReads(new Mesh(new BufferGeometry(), new MeshBasicMaterial()), lease.engine)
      addModelToRoot(session.root, model)
      job.markLoaded()
      job.set({model, isModelReady: true})
      job.markReady()
      return {session, lease, model}
    }

    // Slice 4: an eviction, of any reason, keeps the scene; the session
    // swaps its model's reads to one that rehydrates an engine on demand.
    it('a kept session whose engine is evicted keeps its scene; the return shows it as it is', async () => {
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const {session: a, lease, model} = await openIfcReady('A')
      const b = host.open('B')
      expect(lease.isForeground, 'told it left the screen').toBe(false)
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      await flushMicrotasks()
      expect(lease.state).toBe(LeaseState.EVICTED)
      expect(a.loadState, 'still ready').toBe(LoadState.READY)
      expect(host.sessions()[0].stage).toBe('evicted')
      expect(host.snapshot().find((row) => row.modelKey === 'A').hasScene, 'an eviction never drops a scene').toBe(true)
      expect(model.engine.isRehydrating, 'its reads swapped').toBe(true)
      const again = host.open('A')
      expect(again === a, 'the same session, its scene kept').toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.RESUME)
      expect(a.takeRestartReason(), 'nothing restarted').toBeNull()
    })

    it('a return while the evicted engine is still closing shows the kept session, its reads swapped', async () => {
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const {session: a, lease, model} = await openIfcReady('A')
      // A polite close still waiting on the worker's reply: onEvict comes only
      // once it settles (EngineHost#end_), up to its timeout later.
      let finishClose
      lease.engine.close = jest.fn(() => new Promise((resolve) => {
        finishClose = resolve
      }))
      const b = host.open('B')
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      expect(lease.state).toBe(LeaseState.EVICTED)
      expect(a.evictedFor, 'onEvict not called yet').toBeNull()
      const again = host.open('A')
      expect(again === a, 'A, not a new session').toBe(true)
      expect(a.takeReturn()).toBe(ReturnKind.RESUME)
      expect(model.engine.isRehydrating, 'never a read on the dead engine').toBe(true)
      finishClose()
    })

    // Codex on #2448, round 2: the rehydrate is spared while its reads run,
    // and the count is held again once they settle. Red without the
    // reconcile when the reads settle: two owners stay live at a cap of one.
    it('an evicted model\'s first read rehydrates one engine, index-only, however many reads ask at once; ' +
      'the count is held again once they settle', async () => {
      const reported = []
      host.configure({reportEvent: (event, fields) => reported.push([event, fields])})
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const {session: a, lease, model} = await openIfcReady('A')
      const b = host.open('B')
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      await flushMicrotasks()
      expect(lease.state).toBe(LeaseState.EVICTED)
      const engines = []
      const acquire = jest.spyOn(engineHost, 'acquire').mockImplementation(async (meta) => {
        const acquired = await EngineHost.prototype.acquire.call(engineHost, meta)
        engines.push(acquired.engine)
        return acquired
      })
      const liveOwners = () => [...new Set(engineHost.snapshot().map((row) => row.owner))]
      const answers = await Promise.all([model.getItemProperties(7), model.engine.properties(8)])
      expect(answers).toEqual([{expressID: 7}, {expressID: 8}])
      expect(acquire).toHaveBeenCalledTimes(1)
      expect(acquire.mock.calls[0][0]).toEqual(expect.objectContaining({
        owner: a.id, modelKey: 'A', purpose: 'rehydrate', format: 'ifc', entryHint: 'opfs/A/', isForeground: false,
      }))
      expect(engines[0].open).toHaveBeenCalledWith({file: expect.any(Blob)}, {format: 'ifc'})
      expect(engines[0].open.mock.calls[0][1].stream, 'index-only: nothing pumped').toBeUndefined()
      expect(reported).toEqual([['engine_rehydrated', expect.objectContaining({via: 'sidecar', format: 'ifc'})]])
      // A is in the background and B on screen: with A's reads answered, A's
      // rehydrate is what is over the count, and goes.
      expect(liveOwners(), 'back to the cap: B, on screen').toEqual([b.id])

      // Shown again: A's next read rehydrates on screen, B now the one over,
      // and the read after it goes to that live engine.
      host.open('A')
      await model.getItemProperties(9)
      expect(acquire).toHaveBeenCalledTimes(2)
      expect(liveOwners()).toEqual([a.id])
      expect(a.evictedFor).toBeNull()
      expect(host.sessions().find((row) => row.modelKey === 'A').stage).toBe('ready')
      await model.getItemProperties(10)
      expect(acquire, 'no third rehydrate').toHaveBeenCalledTimes(2)
    })

    it('a failed rehydrate is captured once, and the reads after it get its failure', async () => {
      const captured = jest.fn()
      host.configure({captureRehydrateFailure: captured})
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const {lease, model} = await openIfcReady('A')
      const b = host.open('B')
      await b.beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      await flushMicrotasks()
      expect(lease.state).toBe(LeaseState.EVICTED)
      const failure = Object.assign(new Error('engine: open failed (5)'), {
        engineFailure: {code: 'openFailure', sourceMode: {mode: 'windowed', reason: 'indexReopen'}},
      })
      jest.spyOn(engineHost, 'acquire').mockImplementationOnce(async (meta) => {
        const rehydrate = await EngineHost.prototype.acquire.call(engineHost, meta)
        rehydrate.engine.open = jest.fn(() => Promise.reject(failure))
        return rehydrate
      })
      await expect(model.getItemProperties(7)).rejects.toBe(failure)
      await expect(model.getItemProperties(8)).rejects.toBe(failure)
      expect(captured).toHaveBeenCalledTimes(1)
      expect(captured).toHaveBeenCalledWith(failure, {via: 'sidecar', kind: 'openFailure', source: 'windowed'})
      expect(engineHost.snapshot().filter((row) => row.owner === host.heldOf_('A').id), 'its lease released')
        .toHaveLength(0)
    })

    it('a model with no OPFS source cannot rehydrate: counted, never Sentry', async () => {
      const reported = []
      const captured = jest.fn()
      host.configure({reportEvent: (event, fields) => reported.push([event, fields]), captureRehydrateFailure: captured})
      const a = host.open('A')
      const job = a.beginLoad({isAbortable: true})
      // A buffered `{bytes}` open: no File rides on the acquire.
      const lease = await job.enginePort().acquire({format: 'ifc', sourceBytes: 1})
      const model = attachEngineReads({}, lease.engine)
      job.set({model})
      job.markReady()
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      await host.open('B').beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      await flushMicrotasks()
      expect(lease.state).toBe(LeaseState.EVICTED)
      await expect(model.getItemProperties(7)).rejects.toBeInstanceOf(RehydrateUnavailableError)
      expect(reported).toEqual([['engine_rehydrate_unavailable', {why: 'noSource'}]])
      expect(captured).not.toHaveBeenCalled()
    })

    // Codex on #2448: the entry gate (EngineHost#whenEntryFree) evicts a
    // rehydrate still opening, as it does any engine off screen on the entry,
    // and is not held for it (layering.md §4.7). Red with the read's
    // `ensureEngine` outside its retry: the read fails with the abort. Red
    // without the restage ending the source: a second rehydrate opens the
    // File the restage replaced.
    it('a rehydrate evicted for its entry\'s restage: the read is told the source is gone, counted, never Sentry',
      async () => {
        const reported = []
        const captured = jest.fn()
        host.configure({reportEvent: (event, fields) => reported.push([event, fields]), captureRehydrateFailure: captured})
        engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
        const {lease, model} = await openIfcReady('A')
        await host.open('B').beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
        await flushMicrotasks()
        expect(lease.state).toBe(LeaseState.EVICTED)
        let opening
        const acquire = jest.spyOn(engineHost, 'acquire').mockImplementation(async (meta) => {
          const rehydrate = await EngineHost.prototype.acquire.call(engineHost, meta)
          rehydrate.engine.open = jest.fn(() => new Promise((resolve) => {
            opening = resolve
          }))
          return rehydrate
        })
        const read = model.getItemProperties(7)
        await flushMicrotasks()
        expect(acquire).toHaveBeenCalledTimes(1)
        await engineHost.whenEntryFree('opfs/A/')
        opening({modelID: 0, sourceMode: {mode: 'windowed', reason: 'indexReopen'}})
        await expect(read).rejects.toBeInstanceOf(RehydrateUnavailableError)
        expect(acquire, 'no second open of the replaced File').toHaveBeenCalledTimes(1)
        expect(reported).toEqual([['engine_rehydrate_unavailable', {why: 'entryGone'}]])
        expect(captured).not.toHaveBeenCalled()
      })

    it('a live engine evicted for its entry\'s restage leaves nothing to rehydrate from', async () => {
      const reported = []
      host.configure({reportEvent: (event, fields) => reported.push([event, fields])})
      const {lease, model} = await openIfcReady('A')
      openReady('B')
      await engineHost.whenEntryFree('opfs/A/')
      await flushMicrotasks()
      expect(lease.state).toBe(LeaseState.EVICTED)
      const acquire = jest.spyOn(engineHost, 'acquire')
      await expect(model.getItemProperties(7)).rejects.toBeInstanceOf(RehydrateUnavailableError)
      expect(acquire).not.toHaveBeenCalled()
      expect(reported).toEqual([['engine_rehydrate_unavailable', {why: 'entryGone'}]])
    })

    // Codex on #2448 (r4793318413): a rehydrate released while its open was
    // pending (dropScene, beginLoad) has that open rejected with a plain
    // `Error(ENGINE_CLOSED)` (WorkerEngine#close), which was taken for a failed
    // rehydrate: cached as the session's failure after forgetRehydrate_ had
    // cleared it, so the next scene's reads got it, and sent to Sentry. Red
    // without the cancellation in rehydrate_ and the stale check in
    // ensureEngine.
    it.each(['dropScene', 'beginLoad'])('a rehydrate released by %s while its open is pending is given up: ' +
      'nothing cached, never Sentry', async (release) => {
      const captured = jest.fn()
      host.configure({captureRehydrateFailure: captured})
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const {session: a, lease, model} = await openIfcReady('A')
      await host.open('B').beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      await flushMicrotasks()
      expect(lease.state).toBe(LeaseState.EVICTED)
      let failOpen
      jest.spyOn(engineHost, 'acquire').mockImplementationOnce(async (meta) => {
        const rehydrate = await EngineHost.prototype.acquire.call(engineHost, meta)
        rehydrate.engine.open = jest.fn(() => new Promise((resolve, reject) => {
          failOpen = reject
        }))
        return rehydrate
      })
      const read = model.getItemProperties(7)
      read.catch(() => null)
      await flushMicrotasks()
      expect(failOpen, 'the rehydrate is opening').toBeDefined()
      if (release === 'dropScene') {
        a.dropScene()
      } else {
        a.beginLoad({isAbortable: true})
      }
      // What WorkerEngine#close does to an open still waiting on the worker.
      failOpen(new Error('engine closed'))
      await expect(read).rejects.toBeInstanceOf(LoadAbortedError)
      expect(captured, 'never Sentry').not.toHaveBeenCalled()
      expect(a.rehydrateFailure_, 'nothing cached for the next scene').toBeNull()
    })

    it('a read from a scene since dropped is given up, not rehydrated or counted', async () => {
      const reported = []
      host.configure({reportEvent: (event, fields) => reported.push([event, fields])})
      engineHost.setLimitsOverride({maxLiveOwners: 1, maxScenes: 3})
      const {session: a, lease, model} = await openIfcReady('A')
      await host.open('B').beginLoad({isAbortable: true}).enginePort().acquire({format: 'ifc'})
      await flushMicrotasks()
      expect(lease.state).toBe(LeaseState.EVICTED)
      const reads = model.engine
      a.dropScene()
      const acquire = jest.spyOn(engineHost, 'acquire')
      await expect(reads.properties(7)).rejects.toBeInstanceOf(LoadAbortedError)
      expect(acquire).not.toHaveBeenCalled()
      expect(reported).toEqual([])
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
