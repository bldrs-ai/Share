// The read model a session swaps its model to when the engine host evicts its
// engine (open-t200 slice 4; design/tracks/open-t200/layering.md §7 "4",
// engine-worker.md §5.3 "Rehydrate, lazily" and §5.5).
//
// An eviction terminates the engine and keeps everything main-side: the
// scene, the tree, the selection, the refs. What is lost is what only the
// engine answers (a property read, a recursive read, the grid axes). The
// model keeps calling the same surface (`model.engine` and the closures
// model/engineModelReads.js#attachEngineReads hangs on it), so the session
// re-attaches those reads over this facade: an `Engine`-shaped object whose
// reads first ask the session for an engine (`ModelSession#ensureEngine`,
// which acquires one with `purpose: 'rehydrate'` and opens the model
// index-only, from its sidecar when the first load wrote one) and then ask
// it. Every read in flight shares one rehydrate, and a read whose engine is
// evicted under it is retried once on the next (§4.2, "a read … evicted").
//
// It stays the model's read handle after the rehydrate: the engine behind it
// is the session's live lease, so a second eviction needs no second swap,
// and a panel holding the handle (Properties' `isStale` guard compares it)
// keeps reading the same object.
//
// Not built (engine-worker.md §5.5): answering from the GLB artifact's
// `BLDRS_element_properties` records while the engine comes back. A read
// here waits for the rehydrate instead; the Properties panel shows its
// loading state meanwhile.
import {ENGINE_CLOSED, ifcTypeName, makePropertiesApi} from '../engine/Engine'
import {LoadAbortedError} from '../utils/loadAbort'


/** The engine's asynchronous reads, which wait for an engine (Engine.js). */
const READS = Object.freeze(['tree', 'properties', 'propertiesMany', 'propertySets', 'propertyTables',
  'itemsOfType', 'gridAxes'])


/**
 * @param {object} evicted the engine the model read before its eviction: what
 *   is copied from it is what never needed it alive (its kind, capabilities,
 *   version and `done` summary)
 * @param {function(): Promise<object>} ensureEngine `ModelSession#ensureEngine`:
 *   resolves to a live lease
 * @param {function(): void} [onReadsSettled] called each time the reads in
 *   flight through this read model have all settled: the session has the
 *   engine host evict down to its limits then (`EngineHost#reconcile`), since
 *   a rehydrate is spared while it is opened for them (codex on #2448)
 * @return {object} an Engine for reads only (no `open`, `pump` or `geometry`:
 *   the scene is already built)
 */
export function makeRehydratingEngine(evicted, ensureEngine, onReadsSettled = () => undefined) {
  const facade = {
    isRehydrating: true,
    kind: evicted?.kind ?? 'worker',
    // A rehydrated engine opens its model afresh, so its handle may differ;
    // no read takes one (Engine.js: an engine holds one model).
    modelID: evicted?.modelID ?? 0,
    info: evicted?.info ?? null,
    summary: evicted?.summary ?? null,
    capabilities: evicted?.capabilities ?? null,
    geometry: null,
    // Never closed from the model's side: a closed engine would turn its
    // readers away (gridMode.js#modelCanFetchGrid) where this one rehydrates.
    closed: false,
    typeName: (code) => ifcTypeName(code),
    // The load-end releases (CadView#onModel) are for the engine the load
    // ran on; a rehydrated one holds no entity cache worth dropping.
    release: () => Promise.resolve(),
    close: () => Promise.resolve(),
    on: () => () => undefined,
  }
  let inFlight = 0
  const settle = () => {
    inFlight--
    if (inFlight === 0) {
      try {
        onReadsSettled()
      } catch (e) {
        console.warn('[engine] settling reads failed:', e)
      }
    }
  }
  const tracked = (name, args) => {
    inFlight++
    const read = readOnLiveEngine(ensureEngine, name, args)
    read.then(settle, settle)
    return read
  }
  for (const name of READS) {
    facade[name] = (...args) => tracked(name, args)
  }
  facade.propertiesApi = makePropertiesApi(facade)
  return facade
}


/**
 * Run one read on the session's live engine, rehydrating it if there is none;
 * once more if the engine went while the read was in flight, or the
 * rehydrate it waited on was given up (evicted while it opened, say for its
 * entry's restage: the second ask is then told why, codex on #2448).
 *
 * @param {function(): Promise<object>} ensureEngine
 * @param {string} name
 * @param {Array} args
 * @return {Promise<*>}
 */
async function readOnLiveEngine(ensureEngine, name, args) {
  for (let attempt = 0; ; attempt++) {
    let engine = null
    try {
      const lease = await ensureEngine()
      engine = lease.engine
      if (engine === null) {
        throw new Error(ENGINE_CLOSED)
      }
      return await engine[name](...args)
    } catch (e) {
      if (attempt > 0 || !isEngineGoneError(e, engine)) {
        throw e
      }
    }
  }
}


/**
 * @param {*} error
 * @param {object|null} engine the engine the read ran on, or null when it
 *   never got one
 * @return {boolean} whether the read failed because its engine, or the
 *   rehydrate it waited on, went
 */
function isEngineGoneError(error, engine) {
  return error instanceof LoadAbortedError || engine?.closed === true ||
    String(error?.message ?? '').includes(ENGINE_CLOSED)
}
