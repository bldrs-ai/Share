import {BufferGeometry, Mesh, MeshBasicMaterial} from 'three'
import {EngineHost, EvictReason, LeaseState} from '../engine/EngineHost'
import {addModelToRoot} from '../model/loadEvents'
import useStore from '../store/useStore'
import {storeProjection, unbindSession} from '../store/modelProjection'
import {LoadState, ModelSessionHost} from './modelSession'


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
    job.set({isModelReady: true, ...state})
    job.markReady()
    return session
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

    it('closes a ready session with an artifact before one still capturing, whichever was on screen last', () => {
      engineHost.setLimitsOverride({maxScenes: 3})
      const writing = openReady('writing', {isCacheWriteInFlight: true})
      const cached = openReady('cached', {glbArtifact: {bytes: 1}})
      openReady('third')
      // `writing` was on screen first, so LRU alone would pick it.
      openReady('fourth')
      expect(cached.isClosed).toBe(true)
      expect(writing.isClosed).toBe(false)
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

    it('closes a left session that is still loading: finishing in the background is 3b-ii\'s', () => {
      const a = host.open('A')
      a.beginLoad({isAbortable: true})
      openReady('B')
      expect(a.isClosed).toBe(true)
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
        {modelKey: 'A', path: '/share/v/p/A.glb', loadState: LoadState.READY, isActive: false},
        {modelKey: 'B', path: '/share/v/p/B.ifc', loadState: LoadState.READY, isActive: true},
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
      expect(a.takeResume()).toBe(true)
      expect(useStore.getState().selectedElements).toEqual(['7'])
      expect(host.foreground('nothing')).toBeNull()
    })
  })

  describe('onEvict', () => {
    it('a kept session whose engine is evicted is not shown again: the return is a new session, with the reason', async () => {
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
      expect(a.evictedFor).toBe(EvictReason.COUNT)
      expect(a.isClosed, 'the scene stays').toBe(false)
      const again = host.open('A')
      expect(again === a, 'a new session').toBe(false)
      expect(a.isClosed).toBe(true)
      expect(again.takeRestartReason()).toBe(EvictReason.COUNT)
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
