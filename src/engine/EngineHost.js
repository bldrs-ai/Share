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
// Slice 1b is cap 1: one live owner, which is the in-app switch's close as
// Phase 1a built it. The session host closes the left session before the next
// load acquires (session/modelSession.js#open), so the host evicts nothing for
// the count and an `acquire` leaves another owner's lease alone: a session
// evicted for the count has to close itself, which needs the session's
// `onEvict` handling of slice 3b (owner, 2026-12-01; engine-worker.md §8.1
// item 14). Admission
// against a byte budget, backpressure and the LRU tiers are slice 3b too
// (`IS_CAP_N_BUILT`), and nothing in this slice widens the cap.
import {setEntryGate} from '../OPFS/entryGate'
import {backgroundSessionsMode, isBackgroundSessionsOn} from '../utils/backgroundSessionsMode'
import {LoadAbortedError, isAborted, raceLoadAbort} from '../utils/loadAbort'
import {ConwayEngine} from './ConwayEngine'
import {ENGINE_CLOSE_TIMEOUT_MS} from './WorkerEngine'
import {
  ENGINE_BASE_JS_BYTES,
  ENGINE_FLOOR_BYTES,
  ENGINE_JS_BYTES_PER_SOURCE_BYTE,
  MAX_LIVE_OWNERS_SINGLE,
} from './engineBudget'
import {mainThreadEngineReason} from './engineRoute'
import {spawnWorkerEngine} from './spawnEngine'


/**
 * Whether cap N is built. False until slice 3b: until then the host holds one
 * live owner however `utils/backgroundSessionsMode.js` reads, so declaring the
 * predicate widens nothing.
 */
export const IS_CAP_N_BUILT = false


/** A lease's state (layering.md §4.2). `paused` joins with backpressure (3b). */
export const LeaseState = Object.freeze({
  LIVE: 'live',
  EVICTED: 'evicted',
  RELEASED: 'released',
})


/**
 * Why the host ended a lease itself, for `lease.onEvict` (layering.md §4.2).
 * `count` and `bytes` join with cap N's admission (slice 3b).
 */
export const EvictReason = Object.freeze({
  // The OPFS entry the lease reads is about to be replaced under it (§4.7).
  RESTAGE: 'restage',
})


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
    this.hasArtifact = false
    this.queuedBytes = 0
    this.evictListeners = []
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
      this.phase = phase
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
   * @param {function({reason: string}): void} cb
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
   */
  constructor({
    spawnWorker = spawnWorkerEngine,
    makeConwayEngine = () => new ConwayEngine(),
    closeTimeoutMs = ENGINE_CLOSE_TIMEOUT_MS,
    now = () => Date.now(),
    installGate = true,
  } = {}) {
    this.spawnWorker = spawnWorker
    this.makeConwayEngine = makeConwayEngine
    this.closeTimeoutMs = closeTimeoutMs
    this.now = now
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
   * @return {Promise<void>}
   */
  end_(lease, state, reason = undefined) {
    if (lease.closing !== null) {
      return lease.closing
    }
    lease.state = state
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
            cb({reason})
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
   * the background only when cap N is built, the predicate allows it, and
   * none of the owner's engines is one whose memory comes back only when it
   * is collected (`inProcess`, `mainThread`: owner, 2026-11-19).
   *
   * @param {*} owner
   * @return {boolean}
   */
  mayKeepInBackground(owner) {
    if (!IS_CAP_N_BUILT || !isBackgroundSessionsOn()) {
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
   * two cannot disagree. `maxScenes` is the session host's (layering.md
   * §4.5); `budgetBytes` is null while there is no budget (cap 1).
   *
   * @return {{maxLiveOwners: number, maxScenes: number, budgetBytes: (number|null), mode: string}}
   */
  limits() {
    return {
      maxLiveOwners: MAX_LIVE_OWNERS_SINGLE,
      maxScenes: MAX_LIVE_OWNERS_SINGLE,
      budgetBytes: null,
      mode: IS_CAP_N_BUILT ? backgroundSessionsMode() : `off:capNotBuilt(${backgroundSessionsMode()})`,
    }
  }

  /**
   * The live leases, as plain data (the dev hook `window.__bldrsEngineHost`,
   * E2E): one row per lease whose engine is up, ended leases never.
   *
   * @return {Array<object>} `[{leaseId, owner, kind, state, phase, estimate, lastForegroundAt}]`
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
