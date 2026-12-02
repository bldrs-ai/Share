// The client half of one engine (design/new/engine-worker.md §5.1): the async
// read surface a model session talks to, whether its engine runs in a Web
// Worker or in process (`transports.js`). It is an `Engine` (Engine.js):
// `kind` is the transport's, `worker` or `inProcess`.
//
// Nothing on the main thread holds an `IfcAPI` through this, so no sync
// engine method can be reached: everything is a request with a reply, except
// the two things a load needs synchronously and the worker has already sent:
// each streamed batch's shapes, served through `geometry` while the batch's
// listeners run, and the static type table (`typeName`).
import {ENGINE_PROTOCOL_VERSION, Ev, Op, ProtocolMismatchError, deserializeError} from './protocol'
import {ENGINE_CLOSED, ifcTypeName, makePropertiesApi} from './Engine'
import {conwayDirectInfo, conwayDirectWarn} from './conwayDirectLog'


// Re-exported for the callers that matched on it before Engine.js held it.
export {ENGINE_CLOSED}

/* Column-major mat4 elements per placement. */
const MATRIX_ELEMENTS = 16
/* RGBA per placement. */
const COLOR_COMPONENTS = 4

/**
 * The geometry the worker copied out, served through the slice of conway's
 * IfcAPI that `incrementalBatchedBuilder` uses: a WorkerEngine's `geometry`
 * (Engine.js), as a ConwayEngine's is the wasm heap. Adapted from #1756's
 * `workerGeometryApi.js` (the geometry worker pool, draft): adapting the
 * input rather than teaching the builder a second shape keeps its geometry
 * cache, coincidence dedup, capacity growth and bounds accounting on one
 * code path for both engines.
 *
 * Unlike #1756's, entries are DROPPED once their batch has been appended
 * (`drop`): the builder copies every payload at delivery (the Share#1640
 * invariant) and caches by geometry id, so keeping the worker's copy too
 * would hold each shape twice — 337 MB extra on PSB (§3).
 *
 * The "pointer" the builder round-trips (`GetVertexData()` →
 * `GetVertexArray(ptr, size)`) is the geometry's express ID here.
 *
 * @return {object} `{api, put, drop, size}`
 */
export function makeGeometryStore() {
  const geometries = new Map()
  return {
    /** @param {object} geometry `{id, vertices, indices}` */
    put(geometry) {
      if (geometry?.id !== undefined && !geometries.has(geometry.id)) {
        geometries.set(geometry.id, geometry)
      }
    },
    /** @param {Array<object>} list the batch's geometries, once appended */
    drop(list) {
      for (const geometry of list) {
        geometries.delete(geometry.id)
      }
    },
    get size() {
      return geometries.size
    },
    api: {
      GetGeometry(_modelID, geometryExpressID) {
        const entry = geometries.get(geometryExpressID)
        if (entry === undefined) {
          // Never sent (the worker found it degenerate by the builder's own
          // rules), or already appended and cached by the builder.
          return null
        }
        return {
          GetVertexDataSize: () => entry.vertices.length,
          GetIndexDataSize: () => entry.indices.length,
          GetVertexData: () => geometryExpressID,
          GetIndexData: () => geometryExpressID,
        }
      },
      GetVertexArray: (token) => geometries.get(token).vertices,
      GetIndexArray: (token) => geometries.get(token).indices,
    },
  }
}


/**
 * Rebuild FlatMesh-shaped deltas from a batch's columns
 * (`engineStream.js#makeBatchEncoder`). Consecutive placements sharing a
 * parent are grouped into one entry, which changes nothing the builder
 * computes (it only sees `(parent, placement)` pairs). Adapted from #1756's
 * `decodePlacements`, plus the occurrence-path columns.
 *
 * @param {object} placements `{parents, geometryIds, transforms, colors,
 *   pathOffsets?, pathIds?, pathPresent?}`
 * @return {Array<object>}
 */
export function decodePlacements(placements) {
  const {parents, geometryIds, transforms, colors, pathOffsets, pathIds, pathPresent} = placements
  const flatMeshes = []
  let current = null
  for (let i = 0; i < parents.length; i++) {
    const parent = parents[i]
    if (current === null || current.expressID !== parent) {
      current = {expressID: parent, geometries: []}
      flatMeshes.push(current)
    }
    const m = i * MATRIX_ELEMENTS
    const c = i * COLOR_COMPONENTS
    const placed = {
      geometryExpressID: geometryIds[i],
      // A plain Array, not a subarray: the builder reads it positionally
      // (`Matrix4.fromArray`, its coincidence key), and a copy keeps the
      // placement independent of the transferred buffer.
      flatTransformation: Array.from(transforms.subarray(m, m + MATRIX_ELEMENTS)),
    }
    if (!Number.isNaN(colors[c])) {
      // NaN is the encoder's "no colour" (engineStream.js); left unset, the
      // builder applies its DEFAULT_COLOR.
      placed.color = {x: colors[c], y: colors[c + 1], z: colors[c + 2], w: colors[c + 3]}
    }
    if (pathPresent && pathPresent[i] === 1) {
      // Present, and possibly EMPTY: `[]` is a STEP root-level instance, not
      // a missing path (engineStream.js#makeBatchEncoder says why it must
      // survive). A plain Array, as the builder and its consumers expect.
      placed.occurrencePath = Array.from(pathIds.subarray(pathOffsets[i], pathOffsets[i + 1]))
    }
    current.geometries.push(placed)
  }
  return flatMeshes
}


/**
 * How long `init` waits for a working engine: the worker's `hello` and then
 * the init reply, on one clock started when `init` is called, i.e. at
 * spawn (spawnEngine.js).
 *
 * What the clock covers on a worker: fetching and evaluating the worker
 * script (6.3 MB minified), then `Init()` (decoding and compiling the inline
 * wasm, 94–148 ms per instance in §3). 30 s leaves room for a slow phone on
 * a cold cache. When it runs out the load is not lost: spawnWorkerEngine
 * falls back to the in-process engine, so a stalled worker costs at most
 * this long, and never hangs the load. A version mismatch does not wait it
 * out: every v1+ engine announces its version in `hello` and echoes a
 * refusal, so a mismatch is refused at once.
 */
export const ENGINE_INIT_TIMEOUT_MS = 30_000


/**
 * How long close() waits for a sync-handle session's engine to release its
 * OPFS lock before terminating anyway. The release is CloseModel plus one
 * handle close, well under a frame; this bounds an engine that is wedged
 * mid-call, which termination then deals with as before.
 */
export const ENGINE_CLOSE_TIMEOUT_MS = 1_000


/**
 * One engine, seen from the page. See the file header.
 */
export class WorkerEngine {
  /**
   * @param {object} transport from `transports.js`
   * @param {object} [options]
   * @param {number} [options.epoch] stamped on every request; replies and
   *   events from any other epoch are dropped (§4)
   */
  constructor(transport, {epoch = 1} = {}) {
    this.transport = transport
    this.epoch = epoch
    this.kind = transport.kind
    this.closed = false
    this.modelID = -1
    this.capabilities = null
    // A spill awaiting its reply, as a promise that settles either way
    // (spill(), close()); null otherwise.
    this.spilling = null
    this.lastWasmBytes = 0
    // The OPFS entry this engine opened, from its `open` reply: a path under
    // the OPFS root, or null for a source not read from an OPFS entry.
    // Undefined until the reply, while the engine host matches the lease on
    // the load's hint instead (EngineHost#whenEntryFree, layering.md §4.7).
    this.entryPath = undefined
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
    let resolveIndexed
    let rejectIndexed
    /** Resolves with `{modelID, windowed}` at the model's index. */
    this.indexed = new Promise((resolve, reject) => {
      resolveIndexed = resolve
      rejectIndexed = reject
    })
    // An `indexed` nobody awaits must not surface as an unhandled
    // rejection when the session closes before any model opened.
    this.indexed.catch(() => null)
    this.resolveIndexed = resolveIndexed
    this.rejectIndexed = rejectIndexed
    // A worker posts `hello {v}` once its module has evaluated
    // (Engine.worker.js). `init` waits for it, on the same clock as the init
    // reply (ENGINE_INIT_TIMEOUT_MS), and refuses at once if it names
    // another protocol version. In process there is nothing to load, so no
    // hello is expected.
    this.expectsHello = transport.kind === 'worker'
    this.hello = new Promise((resolve, reject) => {
      this.resolveHello = resolve
      this.rejectHello = reject
    })
    this.hello.catch(() => null)
    // Each streamed batch's shapes, from the moment the batch arrives until
    // its listeners have run (`receive`): see makeGeometryStore.
    this.geometryStore = makeGeometryStore()
    transport.onMessage((msg) => this.receive(msg))
    transport.onCrash((error) => this.fail(error, 'crash'))
    this.propertiesApi = makePropertiesApi(this)
  }


  /** @return {object} the GeometrySource a batch listener reads (Engine.js) */
  get geometry() {
    return this.geometryStore.api
  }


  /**
   * Send one request.
   *
   * @param {string} op
   * @param {object} [args]
   * @param {Array} [transfer]
   * @return {Promise<*>} the reply's result
   */
  request(op, args = {}, transfer = []) {
    if (this.closed) {
      return Promise.reject(new Error(ENGINE_CLOSED))
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, {resolve, reject})
      try {
        this.transport.post({v: ENGINE_PROTOCOL_VERSION, epoch: this.epoch, id, op, args}, transfer)
      } catch (e) {
        // e.g. a DataCloneError on args that cannot cross: no reply will
        // ever come for this id, so it must not wait in `pending`.
        this.pending.delete(id)
        reject(e)
      }
    })
  }


  /**
   * Subscribe to engine events (`progress`, `modelInfo`, `indexed`,
   * `failed`).
   *
   * @param {string} ev
   * @param {function(object): void} cb
   * @return {function(): void} unsubscribe
   */
  on(ev, cb) {
    if (!this.listeners.has(ev)) {
      this.listeners.set(ev, new Set())
    }
    this.listeners.get(ev).add(cb)
    return () => this.listeners.get(ev)?.delete(cb)
  }


  /** @param {object} msg a reply or an event from the engine */
  receive(msg) {
    if (this.closed) {
      // A message the engine queued before terminate() can still be
      // dispatched in some browsers; a closed session acts on nothing.
      return
    }
    if (msg?.ev === Ev.HELLO) {
      // Before the version filter: a hello from another version is exactly
      // what `init` needs to see, to refuse at once.
      this.resolveHello(msg.v)
    }
    if (msg && msg.v !== ENGINE_PROTOCOL_VERSION && typeof msg.v === 'number') {
      // Remembered for `init`'s timeout: an engine that only ever speaks
      // another version is a mismatch, not a slow start.
      this.foreignVersion = msg.v
    }
    if (!msg || msg.v !== ENGINE_PROTOCOL_VERSION || msg.epoch !== this.epoch) {
      // A late message from an engine this session replaced (§4).
      return
    }
    // Live wasm bytes (§5.2): top-level on events, inside `result` on the
    // init and stats replies.
    const wasmBytes = typeof msg.wasmBytes === 'number' ? msg.wasmBytes : msg.result?.wasmBytes
    if (typeof wasmBytes === 'number') {
      this.lastWasmBytes = wasmBytes
    }
    if (typeof msg.re === 'number') {
      const slot = this.pending.get(msg.re)
      if (!slot) {
        return
      }
      this.pending.delete(msg.re)
      if (msg.ok) {
        slot.resolve(msg.result)
      } else if (msg.error?.name === 'ProtocolMismatchError') {
        slot.reject(new ProtocolMismatchError(ENGINE_PROTOCOL_VERSION, msg.error.engineVersion))
      } else {
        slot.reject(deserializeError(msg.error))
      }
      return
    }
    if (typeof msg.ev === 'string') {
      if (msg.ev === Ev.INDEXED) {
        this.modelID = msg.modelID
        this.resolveIndexed({modelID: msg.modelID, windowed: msg.windowed})
      }
      if (msg.ev === Ev.BATCH) {
        this.receiveBatch(msg)
        return
      }
      if (msg.ev === Ev.DONE) {
        logPump(msg.summary, this.openFormat)
      }
      this.dispatch(msg)
    }
  }


  /** @param {object} msg an event, to every listener of its name */
  dispatch(msg) {
    for (const cb of this.listeners.get(msg.ev) ?? []) {
      cb(msg)
    }
  }


  /**
   * One streamed batch: its columns decoded to the FlatMesh-shaped deltas
   * every engine's `batch` carries (Engine.js), and its shapes served through
   * `geometry` while the listeners run, then let go. The builder copies each
   * shape at delivery (the Share#1640 invariant) and caches it by id, so
   * keeping the worker's copy past the listener would hold it twice (§3).
   *
   * @param {object} msg a `batch` event: `{placements, geometries, progress}`
   */
  receiveBatch(msg) {
    for (const geometry of msg.geometries) {
      this.geometryStore.put(geometry)
    }
    try {
      msg.flatMeshes = decodePlacements(msg.placements)
      this.dispatch(msg)
    } finally {
      this.geometryStore.drop(msg.geometries)
    }
  }


  /**
   * Stand the engine up.
   *
   * @param {object} [options]
   * @param {boolean} [options.verbose] engine debug logging (`glbVerbose`)
   * @param {object} [options.flags] the engine-relevant feature flags,
   *   snapshotted: a worker cannot read the page's `?feature=` (§4 `init`)
   * @param {object|null} [options.device] spawnEngine.js#engineDeviceSnapshot,
   *   for the source policy's cap
   * @param {?number} [options.timeoutMs] see ENGINE_INIT_TIMEOUT_MS, covering
   *   the worker's hello too; rejects with a ProtocolMismatchError if all the
   *   engine sent was another version's. `null` waits as long as init takes:
   *   spawnEngine.js gives the in-process engine no clock, since it is the
   *   last resort and has nothing to fall back to
   * @return {Promise<object>} `{conwayVersion, capabilities, wasmBytes, initMs}`
   */
  async init({verbose = false, flags = {}, device = null, timeoutMs = ENGINE_INIT_TIMEOUT_MS} = {}) {
    // One clock from the start, covering the worker's hello as well as the
    // init reply: a worker script whose fetch stalls without an `error`
    // event never says hello, and a wait on hello alone would hang the load
    // with no fallback (review on #2058).
    let timer
    let helloSeen = !this.expectsHello
    const timeout = new Promise((resolve, reject) => {
      if (timeoutMs === null) {
        // No clock: the race below is then only against the engine itself.
        // (setTimeout would read Infinity as 0, not as never.)
        return
      }
      timer = setTimeout(() => reject(this.foreignVersion === undefined ?
        // Which half never came says where to look: no hello is the worker
        // script (fetch, evaluation); no reply is the engine's Init().
        new Error(`engine did not answer init within ${timeoutMs} ms ` +
          `(${helloSeen ? 'no init reply after hello' : 'no hello from the worker'})`) :
        new ProtocolMismatchError(ENGINE_PROTOCOL_VERSION, this.foreignVersion)), timeoutMs)
    })
    let result
    try {
      if (this.expectsHello) {
        const helloVersion = await Promise.race([this.hello, timeout])
        helloSeen = true
        if (helloVersion !== ENGINE_PROTOCOL_VERSION) {
          this.close()
          throw new ProtocolMismatchError(ENGINE_PROTOCOL_VERSION, helloVersion)
        }
      }
      result = await Promise.race([this.request(Op.INIT, {epoch: this.epoch, verbose, flags, device}), timeout])
    } finally {
      clearTimeout(timer)
    }
    // Two the handler does not report, because they are this class's: the
    // handler runs the source policy (sourcePolicy.js) on every open, and
    // `recapture` is the page's ConwayEngine's alone (a worker keeps no copy
    // of the stream to rebuild from, since it sends each shape once).
    this.capabilities = {...result.capabilities, sourcePolicy: true, recapture: false}
    /** `init`'s reply: `{conwayVersion, capabilities, wasmBytes, initMs}`. */
    this.info = result
    return result
  }


  /**
   * Open the session's one model. Resolves at the index, as `indexed` does.
   * Without `stream` that is the whole open (index only). With it, the
   * engine then streams `preview`, `batch` and `log` events and ends with
   * `done` or `failed` (§4): subscribe with {@link on} before calling.
   *
   * A failed open rejects with an Error whose `engineFailure` is the
   * engine's classification, `{code, refusedSchema, openFailure}`, for
   * `unsupportedSchema.js#openModelFailure` to turn into the user-facing
   * error.
   *
   * @param {object} source `{file}` (a File/Blob: windowed, and cloned by
   *   reference) or `{bytes}` (an ArrayBuffer: transferred, so the caller's
   *   buffer is detached)
   * @param {object} [options]
   * @param {'ifc'|'step'|null} [options.format] a label the engine echoes
   *   (engineHandler.js#openModel); conway reads the schema from the bytes
   * @param {object} [options.stream] `{previews, batchSize, startPaused}` to
   *   stream the geometry after the index; `startPaused` waits for
   *   {@link pump}`('run')` before the first batch
   * @param {object|null} [options.sourceOverride] `{windowed: true, failure}`
   *   for this open only: the windowed retry after a buffered open ran out
   *   of memory on an earlier engine (engineModelLoad.js#parse)
   * @return {Promise<object>} `{modelID, windowed, format, openMs, wasmBytes}`
   */
  async open(source, {format = null, stream = null, sourceOverride = null} = {}) {
    // The pump line's fallback when the `done` packet names none.
    this.openFormat = format
    const {source: sent, transfer} = transferableSource(source)
    try {
      const result = await this.request(Op.OPEN, {source: sent, format, stream, sourceOverride}, transfer)
      if (result.failure) {
        // The engine's classification, for unsupportedSchema.js#openModelFailure
        // to turn into the user-facing error, as the main-thread path does.
        const error = new Error(`engine: open failed (${result.failure.code})`)
        error.engineFailure = result.failure
        throw error
      }
      this.modelID = result.modelID
      this.entryPath = typeof result.entryPath === 'string' ? result.entryPath : null
      // `syncHandle` when the engine holds an OPFS lock for this session
      // (engineSources.js), which close() then releases politely.
      this.sourceKind = result.source?.kind ?? null
      return result
    } catch (e) {
      this.rejectIndexed(e)
      throw e
    }
  }


  /**
   * Backpressure (§5.2): pause the pump at its next batch boundary, or let
   * it run again. A paused load keeps its engine and its place. `'step'`
   * runs it until it has posted one batch and pauses it there (the page's
   * mid-pump test hold).
   *
   * @param {'pause'|'run'|'step'} mode
   * @return {Promise<{paused: boolean}>}
   */
  pump(mode) {
    return this.request(Op.PUMP, {mode})
  }


  /**
   * End a streamed load at its next batch boundary; it then emits
   * `failed{kind: 'aborted'}`.
   *
   * @return {Promise<boolean>}
   */
  abort() {
    return this.request(Op.ABORT)
  }


  /**
   * @param {object} [options]
   * @param {'names'|boolean} [options.mode]
   * @param {boolean} [options.includeSolids] STEP sub-solids
   * @return {Promise<object>} the spatial tree
   */
  tree({mode = 'names', includeSolids = false} = {}) {
    return this.request(Op.TREE, {mode, includeSolids})
  }


  /**
   * @param {number} id expressID
   * @param {object} [options]
   * @param {boolean} [options.recursive]
   * @return {Promise<object>} one property record
   */
  async properties(id, {recursive = false} = {}) {
    const [record] = await this.request(Op.PROPS, {ids: [id], recursive})
    return record
  }


  /**
   * One message for N ids (§4), records in `ids` order.
   *
   * @param {Array<number>} ids
   * @param {object} [options]
   * @param {boolean} [options.recursive]
   * @return {Promise<Array<object>>}
   */
  propertiesMany(ids, {recursive = false} = {}) {
    return this.request(Op.PROPS, {ids, recursive})
  }


  /**
   * The Properties panel's tables, resolved in the engine
   * (engine/propertyTable.js): one request for all of them.
   *
   * @param {Array<object>} tables `{record, isPset}` each
   * @return {Promise<Array<object>>} propertyTable.js `Node.TABLE`s, in order
   */
  propertyTables(tables) {
    return this.request(Op.PROPERTY_TABLES, {tables})
  }


  /**
   * @param {number} id
   * @param {object} [options]
   * @param {boolean} [options.recursive]
   * @return {Promise<Array<object>>}
   */
  propertySets(id, {recursive = false} = {}) {
    return this.request(Op.PROPERTY_SETS, {id, recursive})
  }


  /**
   * @param {number|string} type IFC type code or name
   * @param {object} [options]
   * @param {boolean} [options.verbose]
   * @return {Promise<Array>} ids, or records with `verbose`
   */
  itemsOfType(type, {verbose = false} = {}) {
    return this.request(Op.ITEMS_OF_TYPE, {type, verbose})
  }


  /**
   * The model's IfcGrid axes, as polylines in authored world space
   * (conway's `GetGridAxes`). Only when `capabilities.gridAxes`.
   *
   * @return {Promise<Array<object>>} conway `GridAxes` records
   */
  gridAxes() {
    return this.request(Op.GRID_AXES, {})
  }


  /**
   * Sync, and local: conway's static type table, not an engine call
   * (§2.1 row 37).
   *
   * @param {number} code IFC type code
   * @return {string|undefined}
   */
  typeName(code) {
    return ifcTypeName(code)
  }


  /**
   * The GLB writer's engine captures, as one job in the engine (§2.4 G2):
   * the shape `glbExport.js#exportAndCacheGlb` takes as its `capture`.
   *
   * @param {object} [options]
   * @param {Array<number>|null} [options.geometryExpressIds] ids whose
   *   geometry identities to resolve (STEP, merged layout)
   * @return {Promise<{spatialTree: (object|null), elementProperties:
   *   (Uint8Array|null), geometryItemIdentities: (object|null),
   *   captureMs: number, wasmBytes: number}>}
   */
  capture({geometryExpressIds = null} = {}) {
    return this.request(Op.CAPTURE, {geometryExpressIds})
  }


  /**
   * Release a resident source (a buffered open) to windows read from `file`,
   * the OPFS File it was parsed from. For a windowed session nothing is
   * spilled, but a Blob store's whole-file copy held for the load is let go
   * (`released`; engineSources.js#makeBlobStore, Share#2092).
   *
   * @param {File|Blob} file
   * @return {Promise<{spilled: boolean, reason: (string|null), released: (boolean|undefined), source: object}>}
   */
  spill(file) {
    if (this.closing) {
      // A spill sent after close() began could take a sync handle that the
      // close already decided it need not release.
      return Promise.reject(new Error(ENGINE_CLOSED))
    }
    // Until the reply lands, close() cannot know whether the engine now holds
    // a sync handle, so it waits for `settled` first (review on #2081).
    // Cleared in the reply's own handler, so a caller resuming from this
    // spill already sees it gone, and a later close() stays synchronous.
    const landed = () => {
      if (this.spilling === settled) {
        this.spilling = null
      }
    }
    const spilling = this.request(Op.SPILL, {file}).then((result) => {
      landed()
      if (result?.spilled && result.source?.kind) {
        // A spill through a sync access handle takes the entry's OPFS lock
        // for the session, as a windowed open does, so close() must release
        // it politely too (engine-worker.md §7 step 4).
        this.sourceKind = result.source.kind
      }
      return result
    }, (e) => {
      landed()
      throw e
    })
    // Settles either way, and after `sourceKind` is set: it hangs off
    // `spilling`.
    const settled = spilling.then(() => null, () => null)
    this.spilling = settled
    return spilling
  }


  /**
   * The two load-end releases (§2.1 rows 30, 31): CadView drops the entity
   * cache after its load-time reads, and Loader.js the native geometry once
   * the scene is built. Without them the worker kept both for the life of
   * the session (review on #2058).
   *
   * @param {object} what
   * @param {boolean} [what.entityCache]
   * @param {boolean} [what.geometry]
   * @return {Promise<boolean>} whether anything was released
   */
  release({entityCache = false, geometry = false} = {}) {
    return this.request(Op.RELEASE, {entityCache, geometry})
  }


  /** @return {Promise<{wasmBytes: number, modelID: number}>} */
  stats() {
    return this.request(Op.STATS)
  }


  /**
   * End the session, once: refuse everything still pending and every later
   * request, and terminate the engine. Idempotent.
   *
   * @param {Error} error
   * @param {string} kind `crash` | `closed`
   */
  fail(error, kind) {
    if (this.closed) {
      return
    }
    this.closed = true
    const pending = Array.from(this.pending.values())
    this.pending.clear()
    for (const slot of pending) {
      slot.reject(error)
    }
    this.rejectIndexed(error)
    this.rejectHello(error)
    // One teardown for every way a session ends. A worker that died with
    // `error` / `messageerror` is not necessarily gone (a `messageerror`
    // leaves it running), and until it is terminated it pins its whole heap
    // (§3: PSB's 2.2 GB). `close()` after this is a no-op.
    this.transport.terminate()
    // `failed` for a close too, not only a crash: a streamed load waiting on
    // `done` or `failed` would otherwise wait forever on a session closed
    // under it (eviction and close, steps 7 and 8).
    for (const cb of this.listeners.get(Ev.FAILED) ?? []) {
      cb({ev: Ev.FAILED, kind, message: error.message})
    }
    // Nothing is delivered after this, so nothing should stay reachable
    // from a closed session (the dev hook keeps closed sessions around).
    this.listeners.clear()
  }


  /**
   * End the session: terminate the engine and refuse whatever is pending.
   *
   * Usually no polite `close` request first: on a worker, `terminate()` frees
   * more than `CloseModel` ever could and does not wait on a busy engine; in
   * process, the transport's `terminate()` runs the same dispose the request
   * would. The exception is a session whose engine reads its source through
   * an OPFS sync access handle (engine-worker.md §7 step 4). That handle
   * locks the model's OPFS entry against removal, and terminate() lets it go
   * only some time after it returns, so whatever comes next (clearing the
   * cache, a re-stage, the next model's eviction of a stale entry) could
   * still find it locked. So `close` is sent and its reply awaited, for at
   * most ENGINE_CLOSE_TIMEOUT_MS, before terminating. A session whose spill
   * has not replied yet may be taking such a handle, so it waits for that
   * reply first ({@link closePolitely}).
   *
   * @return {Promise<void>} settles once the engine is gone and, for a
   *   sync-handle session, its lock released (or the wait timed out)
   */
  close() {
    if (this.closing) {
      return this.closing
    }
    if (this.closed || (this.sourceKind !== 'syncHandle' && !this.spilling)) {
      this.fail(new Error(ENGINE_CLOSED), 'closed')
      this.closing = Promise.resolve()
      return this.closing
    }
    this.closing = this.closePolitely()
    return this.closing
  }


  /**
   * close()'s slow path. A spill still in flight (the GLB writer's, for a
   * buffered STEP open) may be opening a sync access handle as this runs, and
   * only its reply says so; terminating before it lands is exactly the lock
   * left held that close() exists to prevent (review on #2081). So it waits
   * for that reply first, then for `close`'s, each bounded by
   * ENGINE_CLOSE_TIMEOUT_MS.
   *
   * @return {Promise<void>}
   */
  async closePolitely() {
    const bounded = (promise) => {
      let timer
      const timeout = new Promise((resolve) => {
        timer = setTimeout(resolve, ENGINE_CLOSE_TIMEOUT_MS)
      })
      return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
    }
    try {
      if (this.spilling) {
        await bounded(this.spilling)
      }
      if (this.sourceKind === 'syncHandle' && !this.closed) {
        await bounded(this.request(Op.CLOSE).catch(() => null))
      }
    } finally {
      this.fail(new Error(ENGINE_CLOSED), 'closed')
    }
  }
}


/**
 * A source ready to post: bytes are TRANSFERRED, never cloned, so a large
 * buffered open does not hold the file twice across the boundary. A
 * Uint8Array covering its whole buffer gives up that buffer; a view into a
 * larger one is copied out first, since transferring would detach the rest
 * of it for the caller.
 *
 * @param {object} source `{file}` or `{bytes}`
 * @return {{source: object, transfer: Array}}
 */
function transferableSource(source) {
  const bytes = source?.bytes
  if (bytes === undefined || bytes === null) {
    return {source, transfer: []}
  }
  if (ArrayBuffer.isView(bytes)) {
    const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    const owned = whole ? bytes : bytes.slice()
    return {source: {...source, bytes: owned}, transfer: [owned.buffer]}
  }
  return {source, transfer: [bytes]}
}


/**
 * The integration-boundary line for a worker load's pump (Share#1744), the
 * twin of the `[conwayDirect] demand pump:` line a ConwayEngine prints. Named
 * differently on purpose: E2E specs tell the two engines apart by which line
 * appears (tests/e2e/engineWorker.ts). Page-side, since the worker's console
 * is its own.
 *
 * @param {object|undefined} done the `done` summary
 * @param {string|null} [format] the open's label, if the packet has none
 */
function logPump(done, format = null) {
  if (!done) {
    return
  }
  // `format` is what the suffix named (part21Formats.js), said as such: the
  // bytes may be the other schema, and conway opened whatever they are.
  conwayDirectInfo(`engine worker pump: format=${done.format ?? format ?? 'unknown'} (by suffix) ` +
    `batches=${done.batches} meshes=${done.meshes} ` +
    `geometries=${done.geometries} windowed=${done.windowed ? 'yes' : 'no'}`)
  if (done.meshes === 0) {
    conwayDirectWarn('engine worker pump produced no meshes; the model has nothing to draw')
  }
}
