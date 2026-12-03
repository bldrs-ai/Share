// The engine host: the one owner of every engine on the page (open-205 #2031;
// design/tracks/open-t200/layering.md §4.1–§4.2, slice 1b; the internals are
// engine-worker.md §5.2). It spawns each `WorkerEngine` (in a worker, or in
// process) and constructs each `ConwayEngine`, and hands out LEASES: a session
// holds leases, never an engine, and the viewer owns none. Above the host only
// `lease.release()` ends an engine.
//
// What it replaced, the three ownership faults of layering.md §3:
//   - the viewer owning engines: `ShareIfc` constructed and closed its Conway
//     object and closed every registered model's engine at dispose, and aborted
//     the loads still parsing into it (`engineLoads`, `trackEngineLoad`);
//   - `spawnEngine.js`'s module-level `liveSessions`, which only Clear cache
//     read (`closeAllEngineSessions`);
//   - a `.bld` assembly's child engines, which only the viewer's dispose found.
//
// The host never calls up. It knows an `owner` id (a model session's id), not
// a session: what it needs to choose comes in the lease's meta and
// `lease.update`, and what it does to a holder goes out through
// `lease.onEvict`.
//
// Slice 1b was cap 1. Slice 3b builds cap N under `?feature=workspace`
// (utils/backgroundSessionsMode.js; engine-worker.md §5.2, §7 step 8 item 3):
// a switch may keep the left model's engines, and admission at every
// `acquire` holds two bounds, the count of owners holding a counted engine
// (`maxLiveOwners`) and the byte budget (`budgetBytes`, from the estimate). Past
// either it evicts a background owner, least loss first (the tiers of §5.2)
// and then the least recently foregrounded, never the owner on screen; the
// holder hears of it through `lease.onEvict` after the engine is gone, and the
// session acts on it (session/modelSession.js#onEngineEvicted). Count eviction
// runs at every cap, 1 included, now that a session can act on it (owner,
// 2026-12-01; engine-worker.md §8.1 item 14): at cap 1 the session host has
// closed the left session before the next load acquires, so there is
// normally no other owner to evict. Not built here (engine-worker.md §7 step 8
// item 3 lists them; the PR that built 3b says why each waited): admission on
// every estimate change, windowed-for-budget, backpressure (`paused`), and the
// worker's `heldSourceBytes`.
import {setEntryGate} from '../OPFS/entryGate'
import {backgroundSessionsMode, isBackgroundSessionsOn} from '../utils/backgroundSessionsMode'
import {LoadAbortedError, isAborted, raceLoadAbort} from '../utils/loadAbort'
import {ConwayEngine} from './ConwayEngine'
import {sizeClass} from '../utils/sizeClass'
import {ENGINE_CLOSE_TIMEOUT_MS} from './WorkerEngine'
import {
  ENGINE_BASE_JS_BYTES,
  ENGINE_FLOOR_BYTES,
  ENGINE_JS_BYTES_PER_SOURCE_BYTE,
  budgetLimits,
} from './engineBudget'
import {mainThreadEngineReason} from './engineRoute'
import {engineDeviceSnapshot, spawnWorkerEngine} from './spawnEngine'


/** A lease's state (layering.md §4.2). `paused` joins with backpressure (3b). */
export const LeaseState = Object.freeze({
  LIVE: 'live',
  EVICTED: 'evicted',
  RELEASED: 'released',
})


/**
 * Why the host ended a lease itself, for `lease.onEvict` (layering.md §4.2).
 */
export const EvictReason = Object.freeze({
  // The OPFS entry the lease reads is about to be replaced under it (§4.7).
  RESTAGE: 'restage',
  // Admission: one owner too many holds a counted engine (`maxLiveOwners`).
  COUNT: 'count',
  // Admission: the live estimates and the incoming load's are over the budget.
  BYTES: 'bytes',
})


/**
 * The LRU tiers (engine-worker.md §5.2, "Admission, backpressure, LRU"),
 * least loss first: an owner is evicted from the lowest tier that has one.
 * Read from the leases' `phase` and `hasArtifact`, which the session keeps
 * current (`lease.update`).
 */
export const EvictTier = Object.freeze({
  // Ready, its GLB artifact written: reads fall back to the artifact.
  ARTIFACT: 'artifact',
  // Ready, no artifact (no cache key, the write failed, a model it skips).
  NO_ARTIFACT: 'noArtifact',
  // Ready, its GLB writer's capture still running: evicting skips the write.
  CAPTURING: 'capturing',
  // Still loading: evicting it cancels the load.
  LOADING: 'loading',
})
const TIER_ORDER = [EvictTier.ARTIFACT, EvictTier.NO_ARTIFACT, EvictTier.CAPTURING, EvictTier.LOADING]


// The kinds the host counts and may evict: the engines spawnWorkerEngine made.
// A `mainThread` engine is outside the count and the budget (layering.md
// §4.1): the host can neither measure it nor free it, and it holds no OPFS
// handle (sync access handles are a worker's).
const COUNTED_KINDS = new Set(['worker', 'inProcess'])

// What a lease's OPFS entry is, for whenEntryFree.
const ENTRY_NONE = Object.freeze({none: true})
const ENTRY_ANY = Object.freeze({any: true})

let lastLeaseId = 0


/**
 * A holder's claim on one engine (layering.md §4.2). The only way in is
 * `engine`; `kind` is the host's bookkeeping, which a caller does not branch
 * on (it asks `engine.capabilities`).
 */
export class EngineLease {
  /**
   * @param {EngineHost} host
   * @param {object} meta see {@link EngineHost#acquire}
   * @param {string|null} kind known at once for a main-thread lease, else
   *   once the engine is up
   */
  constructor(host, meta, kind) {
    this.id = ++lastLeaseId
    this.host = host
    this.owner = meta.owner
    this.modelKey = meta.modelKey ?? null
    this.entryHint = typeof meta.entryHint === 'string' ? meta.entryHint : null
    this.format = meta.format ?? null
    this.sourceBytes = Number.isFinite(meta.sourceBytes) ? meta.sourceBytes : 0
    this.purpose = meta.purpose ?? 'load'
    this.isUncounted = meta.isUncounted === true
    this.kind = kind
    /** @type {object|null} the Engine; null before it is up and once ended */
    this.engine = null
    this.state = LeaseState.LIVE
    // Until the engine is up: an ended lease's late engine is closed by
    // acquire, never handed out.
    this.isOpening = true
    // Set by admission when it chose windowed for the budget (3b); else null.
    this.sourceOverride = null
    this.isForeground = meta.isForeground !== false
    this.lastForegroundAt = this.isForeground ? host.now() : 0
    this.phase = 'loading'
    // A rehydrating lease (`purpose: 'rehydrate'`) is not evicted until its
    // holder first says it is ready (layering.md §4.2): evicting the engine
    // a read is waiting on would only start the rehydrate over.
    this.hasBeenReady = false
    this.hasArtifact = false
    this.queuedBytes = 0
    this.evictListeners = []
    /** @type {string|null} an EvictReason once evicted, set as the lease ends */
    this.endReason = null
    /** @type {Promise<void>|null} the engine's close, once ended */
    this.closing = null
  }

  /**
   * What the host needs to choose (engine-worker.md §5.2's table).
   *
   * @param {object} changes `{isForeground, phase, hasArtifact, queuedBytes}`
   */
  update({isForeground, phase, hasArtifact, queuedBytes} = {}) {
    if (typeof isForeground === 'boolean') {
      if (isForeground && !this.isForeground) {
        this.lastForegroundAt = this.host.now()
      }
      this.isForeground = isForeground
    }
    if (typeof phase === 'string') {
      const wasRehydrating = isRehydrating(this)
      this.phase = phase
      this.hasBeenReady = this.hasBeenReady || phase === 'ready'
      if (wasRehydrating && !isRehydrating(this)) {
        this.host.readmit_(this)
      }
    }
    if (typeof hasArtifact === 'boolean') {
      this.hasArtifact = hasArtifact
    }
    if (Number.isFinite(queuedBytes)) {
      this.queuedBytes = queuedBytes
    }
  }

  /**
   * Be told when the host ends this lease itself. Runs after the engine is
   * gone (its close settled, or timed out).
   *
   * @param {function({reason: string, tier: string}): void} cb
   */
  onEvict(cb) {
    if (typeof cb === 'function') {
      this.evictListeners.push(cb)
    }
  }

  /**
   * The holder is done. Idempotent: a second call returns the first's close.
   *
   * @return {Promise<void>} settles when the engine has let go of its OPFS
   *   entry (or its close timed out)
   */
  release() {
    return this.host.end_(this, LeaseState.RELEASED)
  }
}


/** See the file header. One per page: {@link getEngineHost}. */
export class EngineHost {
  /**
   * @param {object} [options] the seams, for tests
   * @param {function(object): Promise<object>} [options.spawnWorker]
   *   spawnEngine.js#spawnWorkerEngine
   * @param {function(): object} [options.makeConwayEngine] a new ConwayEngine
   * @param {number} [options.closeTimeoutMs] whenEntryFree's bound on one close
   * @param {function(): number} [options.now]
   * @param {boolean} [options.installGate] register OPFS/entryGate.js's gate
   * @param {function(): object} [options.device] spawnEngine.js
   *   #engineDeviceSnapshot: `deviceMemory` and the form factor, for the limits
   */
  constructor({
    spawnWorker = spawnWorkerEngine,
    makeConwayEngine = () => new ConwayEngine(),
    closeTimeoutMs = ENGINE_CLOSE_TIMEOUT_MS,
    now = () => Date.now(),
    installGate = true,
    device = engineDeviceSnapshot,
  } = {}) {
    this.spawnWorker = spawnWorker
    this.makeConwayEngine = makeConwayEngine
    this.closeTimeoutMs = closeTimeoutMs
    this.now = now
    this.device = device
    // The test override of `limits()` (setLimitsOverride), or null.
    this.limitsOverride = null
    // How an eviction is counted (setEvictionReporter), or null.
    this.evictionReporter = null
    this.wasmPath = null
    /** @type {Map<number, EngineLease>} every lease not yet ended */
    this.leases = new Map()
    // Ended leases whose engine is still closing: only the close and the
    // entry it held, so a released main-thread engine is collectable as soon
    // as its close settles (modelSwitchMemory.spec.ts holds a WeakRef to it).
    /** @type {Set<{closing: Promise<void>, entry: object}>} */
    this.closingEntries = new Set()
    if (installGate) {
      setEntryGate((key) => this.whenEntryFree(key))
    }
  }

  /**
   * The directory Conway's wasm is served from, for every ConwayEngine the
   * host makes from now on (Containers/viewer.js#initViewer sets it).
   *
   * @param {string} path
   */
  setWasmPath(path) {
    this.wasmPath = path
  }

  /**
   * An engine for one load (layering.md §4.2). The route decides which:
   * a worker (`spawnWorkerEngine`, with its in-process fallback), unless
   * engine/engineRoute.js keeps loads on this thread or the load does not
   * stream into a builder, when it is a ConwayEngine of its own, so a load
   * that fails and closes its engine never reaches another's (1a's per-load
   * engine, review of #2373 round 1).
   *
   * Waits for no other engine's close: an earlier lease of the same owner and
   * model is released here, not awaited (§4.2), and Read-only sync handles on
   * one entry coexist. What must not overlap a handle is an OPFS write, which
   * waits in whenEntryFree.
   *
   * @param {object} meta
   * @param {*} meta.owner the holder's id (a model session's); leases are grouped by it
   * @param {string|null} [meta.modelKey] one engine per model per owner
   * @param {string|null} [meta.entryHint] the OPFS path prefix the load is
   *   about to open (§4.7); null when not from OPFS or not known
   * @param {string|null} [meta.format] 'ifc' | 'step': the estimate's allowance
   * @param {number} [meta.sourceBytes]
   * @param {string} [meta.purpose] 'load' | 'retry' | 'rehydrate'
   * @param {boolean} [meta.isForeground]
   * @param {boolean} [meta.isStreamed] the load feeds a streamed build, which
   *   is what a worker's batches need; false keeps it on this thread
   * @param {boolean} [meta.isUncounted] test-only: outside the count and the
   *   budget (the dev hook's engines, layering.md §7 1b)
   * @param {boolean} [meta.inProcess] test-only: the in-process transport
   * @param {AbortSignal} [meta.signal] gives up the wait for the spawn
   * @return {Promise<EngineLease>}
   */
  async acquire(meta) {
    if (meta?.owner === undefined || meta.owner === null) {
      throw new Error('EngineHost#acquire: an owner is required')
    }
    if (isAborted(meta.signal)) {
      throw new LoadAbortedError()
    }
    const onWorker = meta.isStreamed !== false && mainThreadEngineReason() === null
    const lease = new EngineLease(this, meta, onWorker ? null : 'mainThread')
    if (lease.modelKey !== null) {
      for (const other of this.leases.values()) {
        if (other.owner === lease.owner && other.modelKey === lease.modelKey) {
          // A new run supersedes the last one's engine (§4.2, the net under
          // ModelSession#beginLoad): released, not awaited.
          this.end_(other, LeaseState.RELEASED)
        }
      }
    }
    // Admission (engine-worker.md §5.2): room for this owner's engine, made
    // before the spawn, so the two heaps never coexist past the limits.
    if (!lease.isUncounted && lease.kind !== 'mainThread') {
      this.admit_(lease)
    }
    // In the table from here, so whenEntryFree sees a lease still opening.
    this.leases.set(lease.id, lease)
    let engine
    try {
      const making = onWorker ? this.spawnWorker({inProcess: meta.inProcess === true}) : this.initConwayEngine_()
      try {
        engine = await raceLoadAbort(making, meta.signal)
      } catch (e) {
        // A spawn cannot be cancelled: one that lands after the give-up is
        // closed here, never handed out.
        making.then((late) => late?.close?.(), () => null)
        throw e
      }
    } catch (e) {
      lease.isOpening = false
      this.leases.delete(lease.id)
      lease.state = lease.state === LeaseState.LIVE ? LeaseState.RELEASED : lease.state
      throw e
    }
    lease.isOpening = false
    if (lease.state !== LeaseState.LIVE) {
      // Ended while it was opening (superseded, released, evicted): its
      // close was the opening-time one, which had no engine to close.
      engine.close?.()
      throw new LoadAbortedError()
    }
    lease.engine = engine
    lease.kind = engine.kind ?? lease.kind
    return lease
  }

  /**
   * An engine port over this host for one holder (layering.md §4.3's
   * `EnginePort`, `ctx.engine`): what a load acquires and releases through.
   * The session layer makes its own over this (modelSession.js#enginePort),
   * recording each lease as it lands; `child(key)` is a nested load's (a
   * `.bld` assembly's object), which acquires under its own model key so
   * siblings do not supersede each other (§4.2).
   *
   * @param {object} options
   * @param {*} options.owner
   * @param {string|null} [options.modelKey]
   * @param {function(EngineLease): void} [options.onLease] called with each
   *   lease as its acquire resolves
   * @return {{acquire: function(object): Promise<EngineLease>,
   *   release: function(EngineLease): Promise<void>, child: function(string): object}}
   */
  portFor({owner, modelKey = null, onLease = null}) {
    return {
      acquire: async (meta = {}) => {
        const lease = await this.acquire({...meta, owner, modelKey: meta.modelKey ?? modelKey})
        onLease?.(lease)
        if (lease.state !== LeaseState.LIVE) {
          // The holder released it as it landed: the run it was for has been
          // superseded (ModelSession#recordLease). The load gives up as an
          // abort, never with a null engine (review of #2417, N1).
          throw new LoadAbortedError()
        }
        return lease
      },
      release: (lease) => lease.release(),
      child: (childKey) => this.portFor({owner, modelKey: `${modelKey ?? ''}#${childKey}`, onLease}),
    }
  }

  /**
   * Whether an engine this host makes can open a model from a byte store
   * (`capabilities.openStream`), asked before there is one: Loader.js
   * #canOpenFromStore, on a page with one viewer, whose build has no idle
   * engine (open-t200 slice 2d). Both kinds answer alike: a worker runs the
   * page's own conway build.
   *
   * @return {boolean}
   */
  opensStream() {
    return ConwayEngine.opensStream
  }

  /**
   * The viewer's idle ConwayEngine, synchronously (layering.md §4.1, "The
   * main-thread lease"): Containers/viewer.js#initViewer acquires it and
   * disposeViewer releases it, one per viewer build, as ShareIfc's own
   * engine was until this slice. Outside the count and the budget.
   *
   * @param {*} owner
   * @return {EngineLease}
   */
  acquireMainThread(owner) {
    const lease = new EngineLease(this, {owner, isUncounted: true}, 'mainThread')
    lease.engine = this.makeConwayEngine_()
    lease.isOpening = false
    this.leases.set(lease.id, lease)
    return lease
  }

  /**
   * End a lease: by release (the holder is done) or by eviction (the host
   * needs the slot). Final either way; the lease's `engine` is null from here
   * and the lease leaves the table at once, so `snapshot()` never lists it.
   * Only the close and the entry the engine held are kept, until the close
   * settles.
   *
   * @param {EngineLease} lease
   * @param {string} state LeaseState.RELEASED or LeaseState.EVICTED
   * @param {string} [reason] an EvictReason, for an eviction
   * @param {string} [tier] the owner's EvictTier, for an eviction
   * @return {Promise<void>}
   */
  end_(lease, state, reason = undefined, tier = undefined) {
    if (lease.closing !== null) {
      return lease.closing
    }
    lease.state = state
    // Read now by a holder that must not wait for `onEvict`, which runs only
    // once the close settles (up to the close timeout): a kept session asked
    // to show its model again in between (ModelSession#evictionReason_).
    lease.endReason = reason ?? null
    const engine = lease.engine
    const entry = this.entryOf_(lease)
    lease.engine = null
    this.leases.delete(lease.id)
    // Closed now, not a task later: the out-of-memory retry releases the
    // failed lease and acquires at once, and the failed worker must be
    // terminated before the next one is made (engineModelLoad.js#parse).
    let closing
    try {
      closing = Promise.resolve(engine?.close?.())
    } catch (e) {
      closing = Promise.reject(e)
    }
    closing = closing.then(() => undefined, (e) => {
      console.warn('[engine] close failed:', e?.message ?? e)
    })
    lease.closing = closing
    const record = {closing, entry}
    this.closingEntries.add(record)
    closing.then(() => {
      this.closingEntries.delete(record)
      if (state === LeaseState.EVICTED) {
        for (const cb of lease.evictListeners) {
          try {
            cb({reason, tier: tier ?? tierOf([lease])})
          } catch (e) {
            console.warn('[engine] onEvict listener failed:', e)
          }
        }
      }
      lease.evictListeners = []
    })
    return closing
  }

  /**
   * Settle once no engine holds an OPFS entry under `entryKey` (layering.md
   * §4.7), the gate OPFS/utils.js's mutators wait on:
   *   1. a live lease on a matching entry whose holder is not on screen is
   *      evicted (`restage`): its source is about to be replaced under it. The
   *      foreground holder's own lease never is (its load is the one staging).
   *      At cap 1 there is none: a session releases its leases before its next
   *      run stages anything;
   *   2. every matching lease that is closing is waited for, each for at most
   *      the close timeout, after which the write goes ahead as it did before
   *      the gate (it meets the lock, and the caller falls back).
   * A lease still opening matches on its `entryHint` until the engine's
   * `open` reply names the exact entry; one with neither matches every key.
   *
   * @param {string} entryKey a path prefix under the OPFS root; '' for all
   * @return {Promise<void>}
   */
  async whenEntryFree(entryKey) {
    const key = String(entryKey ?? '')
    for (const lease of Array.from(this.leases.values())) {
      if (!lease.isForeground && COUNTED_KINDS.has(lease.kind) && entryMatches(this.entryOf_(lease), key)) {
        this.end_(lease, LeaseState.EVICTED, EvictReason.RESTAGE)
      }
    }
    const waits = []
    for (const record of this.closingEntries) {
      if (entryMatches(record.entry, key)) {
        waits.push(this.bounded_(record.closing))
      }
    }
    await Promise.all(waits)
  }

  /**
   * Close every engine that can hold an OPFS entry, and wait until each has
   * let go (Clear cache, ProfileControl.jsx). The page reloads after a clear,
   * so nothing is lost by closing the model on screen. A main-thread engine
   * holds no sync handle and is left alone, as `closeAllEngineSessions` left
   * the viewer's before this slice.
   *
   * @return {Promise<number>} how many engines were closed
   */
  async closeAll() {
    const ending = Array.from(this.leases.values()).filter((lease) => lease.kind !== 'mainThread')
    await Promise.all(ending.map((lease) => this.end_(lease, LeaseState.RELEASED)))
    return ending.length
  }

  /**
   * What a switch does to `owner`'s engines (engine-worker.md §5.2): kept in
   * the background only when the predicate allows it
   * (utils/backgroundSessionsMode.js: `workspace` on, no rollback) and none
   * of the owner's engines is one whose memory comes back only when it is
   * collected (`inProcess`, `mainThread`: owner, 2026-11-19). An owner with
   * no lease (a mesh model, a GLB cache hit) is kept by the predicate alone.
   *
   * @param {*} owner
   * @return {boolean}
   */
  mayKeepInBackground(owner) {
    if (!isBackgroundSessionsOn()) {
      return false
    }
    for (const lease of this.leases.values()) {
      if (lease.owner === owner && (lease.kind === 'inProcess' || lease.kind === 'mainThread')) {
        return false
      }
    }
    return true
  }

  /**
   * The host's limits, from the same predicate as mayKeepInBackground, so the
   * two cannot disagree (engineBudget.js#budgetLimits). `maxScenes` is the
   * session host's (layering.md §4.5, "The scene count is the session
   * host's"); `budgetBytes` is null outside `workspace`, where there is no
   * budget. A test build's override (`setLimitsOverride`) wins field by field.
   *
   * @return {{maxLiveOwners: number, maxScenes: number, budgetBytes: (number|null), mode: string}}
   */
  limits() {
    const device = this.device?.() ?? {}
    const computed = budgetLimits({
      isBackgroundOn: isBackgroundSessionsOn(),
      deviceMemoryGiB: device.deviceMemoryGiB ?? null,
      isMobile: device.isMobile === true,
    })
    return {...computed, ...(this.limitsOverride ?? {}), mode: backgroundSessionsMode()}
  }

  /**
   * Replace some of `limits()`'s numbers, for the eviction E2Es
   * (engine-worker.md §5.2: "a test-only override of all three numbers,
   * installed only outside production builds"): BaseRoutes.jsx exposes it on
   * the test build's `window.__bldrsEngineHost`, as it does `snapshot`. Null
   * clears it. The predicate is not overridden: a page outside `workspace`
   * keeps every switch a close whatever the numbers say.
   *
   * @param {object|null} override `{maxLiveOwners, maxScenes, budgetBytes}`, any of them
   */
  setLimitsOverride(override) {
    this.limitsOverride = override === null ? null : {...override}
  }

  /**
   * Set how an admission eviction is counted: `(params) => void`, with closed
   * params only (`{reason, tier, format, size_class, live_engines}`). Given
   * from above (Containers/useModelSessionHost.js sends it to GA as
   * `engine_evicted`) because the engine layer reaches no analytics or Sentry
   * SDK (session/sessionImports.test.js walks through here).
   *
   * @param {Function|null} reporter
   */
  setEvictionReporter(reporter) {
    this.evictionReporter = reporter
  }

  /**
   * Make room for `incoming`'s engine (engine-worker.md §5.2, "Admission,
   * backpressure, LRU"): while one owner too many would hold a counted engine,
   * or the live estimates and the incoming load's are over the budget, evict
   * a background owner by tier and then LRU. An owner is evicted as a unit (a
   * `.bld` assembly's engines go together). The foreground owner, and the
   * incoming load's own owner, are never chosen: when nothing else is left the
   * load goes ahead over the limit, as the owner on screen must load.
   *
   * The same pass runs again when a rehydrate first reports ready
   * (`EngineLease#update`), with that lease as `incoming`: a load let in over
   * the limits because the only owners left to evict were rehydrates still
   * opening (`isRehydrating`) is evicted down to them now, rather than at the
   * next acquire, which may never come (codex on #2448). The rehydrate itself
   * is not chosen then: its reads are what it was opened for. Once they have
   * settled, `reconcile()` runs it with no lease incoming and no owner spared
   * but the foreground (codex on #2448, round 2): a rehydrate a background
   * session's read asked for goes then, if it is what is over.
   *
   * @param {EngineLease|null} incoming the lease being admitted, not yet in
   *   the table; a live one, already counted, for the re-run; or null for
   *   `reconcile`
   */
  admit_(incoming) {
    const {maxLiveOwners, budgetBytes} = this.limits()
    const isCounted = incoming === null || this.leases.get(incoming.id) === incoming
    for (;;) {
      const owners = this.countedOwners_()
      const isNewOwner = incoming !== null && !owners.has(incoming.owner)
      const isOverCount = owners.size + (isNewOwner ? 1 : 0) > maxLiveOwners
      let reason = isOverCount ? EvictReason.COUNT : null
      if (reason === null && budgetBytes !== null) {
        let total = isCounted ? 0 : this.incomingEstimate_(incoming)
        for (const leases of owners.values()) {
          for (const lease of leases) {
            total += this.estimate_(lease) ?? 0
          }
        }
        reason = total > budgetBytes ? EvictReason.BYTES : null
      }
      if (reason === null) {
        return
      }
      const victim = this.chooseVictim_(owners, incoming?.owner)
      if (victim === null) {
        return
      }
      this.evictOwner_(victim, reason, owners.size)
    }
  }

  /**
   * Admission again for a rehydrate that has just reported ready (`admit_`).
   *
   * @param {EngineLease} lease
   */
  readmit_(lease) {
    if (lease.state === LeaseState.LIVE && this.leases.get(lease.id) === lease && !lease.isUncounted &&
      lease.kind !== 'mainThread') {
      this.admit_(lease)
    }
  }

  /**
   * Evict down to the limits now, with nothing incoming (`admit_`): what a
   * holder calls once the reads a rehydrate was spared for have settled
   * (session/rehydratingEngine.js), so nothing it let in over the limits
   * stays over them.
   */
  reconcile() {
    this.admit_(null)
  }

  /**
   * @return {Map<*, Array<EngineLease>>} the live counted leases by owner:
   *   what the count and the budget hold
   */
  countedOwners_() {
    const owners = new Map()
    for (const lease of this.leases.values()) {
      if (lease.state === LeaseState.LIVE && !lease.isUncounted && lease.kind !== 'mainThread') {
        owners.set(lease.owner, [...(owners.get(lease.owner) ?? []), lease])
      }
    }
    return owners
  }

  /**
   * The background owner to evict: the lowest tier, then the least recently
   * on screen. Never an owner any of whose leases is in the foreground or a
   * rehydrate not yet ready (layering.md §4.2), and never `except` (the
   * incoming load's).
   *
   * @param {Map<*, Array<EngineLease>>} owners
   * @param {*} except
   * @return {{owner: *, leases: Array<EngineLease>, tier: string}|null}
   */
  chooseVictim_(owners, except) {
    let best = null
    for (const [owner, leases] of owners) {
      if (owner === except || leases.some((lease) => lease.isForeground || isRehydrating(lease))) {
        continue
      }
      const tier = tierOf(leases)
      const rank = TIER_ORDER.indexOf(tier)
      const lastForegroundAt = Math.max(...leases.map((lease) => lease.lastForegroundAt))
      if (best === null || rank < best.rank || (rank === best.rank && lastForegroundAt < best.lastForegroundAt)) {
        best = {owner, leases, tier, rank, lastForegroundAt}
      }
    }
    return best
  }

  /**
   * Evict every lease of one owner, and count it: expected and self-healing
   * (the session reopens on its return), so the eviction reporter (GA) only,
   * never Sentry (engine-worker.md §5.5's Reported Conditions; CLAUDE.md).
   * Closed params only.
   *
   * @param {{owner: *, leases: Array<EngineLease>, tier: string}} victim
   * @param {string} reason EvictReason.COUNT or EvictReason.BYTES
   * @param {number} liveOwners before the eviction
   */
  evictOwner_({leases, tier}, reason, liveOwners) {
    const sourceBytes = leases.reduce((sum, lease) => sum + lease.sourceBytes, 0)
    this.evictionReporter?.({
      reason,
      tier,
      format: leases[0].format ?? 'unknown',
      size_class: sizeClass(sourceBytes),
      live_engines: liveOwners,
    })
    for (const lease of leases) {
      this.end_(lease, LeaseState.EVICTED, reason, tier)
    }
  }

  /**
   * The incoming load's estimate, before its engine is up: the floor or its
   * source's allowance, whichever is larger (no wasm yet).
   *
   * @param {EngineLease} lease
   * @return {number}
   */
  incomingEstimate_(lease) {
    const perByte = ENGINE_JS_BYTES_PER_SOURCE_BYTE[lease.format] ?? ENGINE_JS_BYTES_PER_SOURCE_BYTE.ifc
    return Math.max(ENGINE_FLOOR_BYTES, ENGINE_BASE_JS_BYTES + (perByte * lease.sourceBytes))
  }

  /**
   * The live leases, as plain data (the dev hook `window.__bldrsEngineHost`,
   * E2E): one row per lease whose engine is up, ended leases never.
   *
   * @return {Array<object>} `[{leaseId, owner, kind, state, phase, hasArtifact,
   *   isForeground, estimate, lastForegroundAt}]`
   */
  snapshot() {
    const rows = []
    for (const lease of this.leases.values()) {
      if (lease.engine === null) {
        continue
      }
      rows.push({
        leaseId: lease.id,
        owner: lease.owner,
        kind: lease.kind,
        state: lease.state,
        phase: lease.phase,
        hasArtifact: lease.hasArtifact,
        isForeground: lease.isForeground,
        estimate: this.estimate_(lease),
        lastForegroundAt: lease.lastForegroundAt,
      })
    }
    return rows
  }

  /**
   * engine-worker.md §5.2's estimate, for a counted engine; null for a
   * main-thread one, which is not budgeted. `heldSourceBytes` is not reported
   * by the worker yet (slice 3b adds it to `open`, `spill`, `done`, `stats`),
   * so a buffered open reads low by the file until then.
   *
   * @param {EngineLease} lease
   * @return {number|null}
   */
  estimate_(lease) {
    if (!COUNTED_KINDS.has(lease.kind)) {
      return null
    }
    const wasm = lease.engine?.lastWasmBytes ?? 0
    const perByte = ENGINE_JS_BYTES_PER_SOURCE_BYTE[lease.format] ?? ENGINE_JS_BYTES_PER_SOURCE_BYTE.ifc
    return Math.max(ENGINE_FLOOR_BYTES, wasm + ENGINE_BASE_JS_BYTES + (perByte * lease.sourceBytes)) +
      lease.queuedBytes
  }

  /**
   * The OPFS entry a lease reads: the engine's own answer once its `open` has
   * replied (`engine.entryPath`, a path or null for a source not from OPFS),
   * else the load's hint, else any entry. A main-thread engine holds none.
   *
   * @param {EngineLease} lease
   * @return {object}
   */
  entryOf_(lease) {
    if (lease.kind === 'mainThread') {
      return ENTRY_NONE
    }
    const opened = lease.engine?.entryPath
    if (opened !== undefined) {
      return typeof opened === 'string' ? {path: opened} : ENTRY_NONE
    }
    return lease.entryHint !== null ? {path: lease.entryHint} : ENTRY_ANY
  }

  /**
   * @param {Promise<void>} closing
   * @return {Promise<void>} the close, or the timeout, whichever first
   */
  bounded_(closing) {
    let timer
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, this.closeTimeoutMs)
    })
    return Promise.race([closing, timeout]).finally(() => clearTimeout(timer))
  }

  /** @return {object} a ConwayEngine with the page's wasm path */
  makeConwayEngine_() {
    const engine = this.makeConwayEngine()
    if (this.wasmPath !== null) {
      engine.setWasmPath?.(this.wasmPath)
    }
    return engine
  }

  /** @return {Promise<object>} a ConwayEngine, `Init`ed, for one load */
  async initConwayEngine_() {
    const engine = this.makeConwayEngine_()
    try {
      await engine.init()
    } catch (e) {
      engine.close?.()
      throw e
    }
    return engine
  }
}


/**
 * @param {EngineLease} lease
 * @return {boolean} a rehydrate whose holder has not said it is ready
 */
function isRehydrating(lease) {
  return lease.purpose === 'rehydrate' && !lease.hasBeenReady
}


/**
 * An owner's tier (EvictTier): the most its leases would lose, so a `.bld`
 * assembly with one object still loading is a loading owner.
 *
 * @param {Array<EngineLease>} leases
 * @return {string}
 */
function tierOf(leases) {
  let rank = 0
  for (const lease of leases) {
    const tier = lease.phase === 'loading' ? EvictTier.LOADING :
      lease.phase === 'capturing' ? EvictTier.CAPTURING :
        lease.hasArtifact ? EvictTier.ARTIFACT : EvictTier.NO_ARTIFACT
    rank = Math.max(rank, TIER_ORDER.indexOf(tier))
  }
  return TIER_ORDER[rank]
}


/**
 * Whether an entry falls under a key: the key is a prefix of the entry's path,
 * so a key naming a file (OPFS/entryGate.js#modelEntryKey, no commit) matches
 * a lease on any version of it, and the empty key every lease. Hints and keys
 * are both file-shaped, so the prefix runs one way. Waiting for one engine too
 * many costs at most its close.
 *
 * @param {object} entry from EngineHost#entryOf_
 * @param {string} key
 * @return {boolean}
 */
function entryMatches(entry, key) {
  if (entry.none) {
    return false
  }
  if (entry.any || key === '') {
    return true
  }
  return entry.path.startsWith(key)
}


let pageHost = null


/** @return {EngineHost} the page's host, made on first use */
export function getEngineHost() {
  if (pageHost === null) {
    pageHost = new EngineHost()
  }
  return pageHost
}


/**
 * Tests only: replace the page's host (null to make a fresh default one on
 * next use) and return the one replaced.
 *
 * @param {EngineHost|null} host
 * @return {EngineHost|null}
 */
export function setEngineHostForTests(host) {
  const was = pageHost
  pageHost = host
  if (host === null) {
    setEntryGate(null)
  }
  return was
}
