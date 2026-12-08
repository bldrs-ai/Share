/**
 * cadService — the page's side of `Cad.worker.js` (create-320 Tier 2;
 * design/new/create-engine.md §"Tier 2: SMLib").
 *
 * One worker for the page, made on the first build and kept: the kernel's
 * load (a 6 MB wasm) is paid once, and later builds are as fast as the
 * kernel. A build that runs past `BUILD_TIMEOUT_MS` terminates the
 * worker, since a synchronous kernel call cannot be interrupted any other
 * way, and the next build makes a new one.
 */


/** How long the kernel may take to load, on a slow connection included. */
export const LOAD_TIMEOUT_MS = 60000

/** How long one build may run. Booleans over hundreds of cutters take seconds (create-engine.md). */
export const BUILD_TIMEOUT_MS = 60000

const MS_PER_S = 1000


/** A build the worker could not finish, carrying the kernel's message. */
export class CadBuildError extends Error {
  /**
   * @param {string} message
   * @param {string} kind the error's name in the worker (ModelingError,
   *   TypeError, ...), or `timeout` / `load`
   */
  constructor(message, kind) {
    super(message)
    this.name = 'CadBuildError'
    this.kind = kind
  }
}


/**
 * `Cad.worker.js` is built beside the main bundle (tools/esbuild/build.js),
 * so it resolves relative to this module's URL, as the engine worker does
 * (engine/spawnEngine.js).
 *
 * @return {Worker}
 */
function defaultMakeWorker() {
  return new Worker(new URL('./Cad.worker.js', import.meta.url), {type: 'module'})
}


/**
 * @param {object} [options]
 * @param {Function} [options.makeWorker] makes the Worker; tests pass a fake
 * @param {Function} [options.now] a clock in ms
 * @return {object} `{build(tree, name), dispose()}`
 */
export function createCadService({makeWorker = defaultMakeWorker, now = () => performance.now()} = {}) {
  // The live worker's lifecycle, or null. Everything that can end it (its
  // load timer, its error event, a build's timeout, dispose) checks it is
  // still the current one first, so a callback from a worker already
  // replaced cannot end its replacement (codex on #2577).
  let current = null
  let loadMs = null
  let nextId = 1
  const pending = new Map()

  /**
   * End the current worker and fail everything waiting on it: a build
   * waiting for the kernel to load as well as builds already sent.
   *
   * @param {Error} error what each waiting build rejects with
   */
  function reset(error) {
    const ending = current
    current = null
    if (ending) {
      clearTimeout(ending.loadTimer)
      ending.worker.terminate()
      // Settles a load still in flight; a no-op on one that already resolved.
      ending.rejectReady(error)
    }
    for (const {reject, timer} of pending.values()) {
      clearTimeout(timer)
      reject(error)
    }
    pending.clear()
  }

  /** @return {object} the current lifecycle, made if there is none: `{worker, ready}` */
  function ensureWorker() {
    if (current) {
      return current
    }
    const started = now()
    const created = makeWorker()
    const life = {worker: created, ready: null, rejectReady: null, loadTimer: null}
    const isCurrent = () => current === life
    life.ready = new Promise((resolve, reject) => {
      life.rejectReady = reject
      life.loadTimer = setTimeout(() => {
        if (isCurrent()) {
          reset(new CadBuildError('The CAD kernel did not load in time.', 'load'))
        }
      }, LOAD_TIMEOUT_MS)
      created.addEventListener('message', (event) => {
        if (!isCurrent()) {
          return
        }
        const msg = event.data ?? {}
        if (msg.ready) {
          clearTimeout(life.loadTimer)
          loadMs = Math.round(now() - started)
          resolve()
          return
        }
        const entry = pending.get(msg.id)
        if (!entry) {
          return
        }
        pending.delete(msg.id)
        clearTimeout(entry.timer)
        if (msg.ok) {
          entry.resolve(msg.result)
        } else {
          entry.reject(new CadBuildError(msg.error?.message ?? 'The build failed.', msg.error?.name ?? 'Error'))
        }
      })
      created.addEventListener('error', (event) => {
        // A failed import (the wasm could not be fetched or compiled) lands
        // here, before `ready`; after it, an uncaught error in the worker.
        if (isCurrent()) {
          reset(new CadBuildError(`The CAD kernel failed: ${event?.message ?? 'unknown error'}`, 'load'))
        }
      })
    })
    // A load nobody is waiting for any more (disposed) must not surface as
    // an unhandled rejection; every build awaits `ready` itself.
    life.ready.catch(() => undefined)
    current = life
    return life
  }

  return {
    /**
     * @param {object} tree a part tree (partTree.js)
     * @param {string} name the STEP product's name
     * @return {Promise<object>} buildPart.js#buildPartStep's result, plus
     *   `buildMs` and `loadMs` (the kernel's load, on the build that paid it; else null)
     */
    async build(tree, name) {
      const isFirst = current === null
      const life = ensureWorker()
      await life.ready
      if (current !== life) {
        // Ended between its load and this build (dispose, another build's timeout).
        throw new CadBuildError('The CAD kernel was restarted.', 'disposed')
      }
      const id = nextId++
      const started = now()
      const result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new CadBuildError(`The build ran past ${BUILD_TIMEOUT_MS / MS_PER_S} s and was stopped.`, 'timeout'))
          if (current === life) {
            reset(new CadBuildError('The CAD kernel was restarted.', 'timeout'))
          }
        }, BUILD_TIMEOUT_MS)
        pending.set(id, {resolve, reject, timer})
        life.worker.postMessage({id, tree, name})
      })
      return {...result, buildMs: Math.round(now() - started), loadMs: isFirst ? loadMs : null}
    },

    /** Terminate the worker. */
    dispose() {
      reset(new CadBuildError('The CAD kernel was closed.', 'disposed'))
    },
  }
}


let shared = null


/** @return {object} the page's one CAD service */
export function cadService() {
  if (!shared) {
    shared = createCadService()
  }
  return shared
}
