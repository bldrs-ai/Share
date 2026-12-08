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
  let worker = null
  let ready = null
  let loadMs = null
  let nextId = 1
  const pending = new Map()

  /**
   * Drop the worker and fail whatever was waiting on it.
   *
   * @param {Error} error what each waiting build rejects with
   */
  function reset(error) {
    if (worker) {
      worker.terminate()
    }
    worker = null
    ready = null
    for (const {reject, timer} of pending.values()) {
      clearTimeout(timer)
      reject(error)
    }
    pending.clear()
  }

  /** @return {Promise<void>} once the worker's kernel has loaded */
  function ensureWorker() {
    if (ready) {
      return ready
    }
    const started = now()
    const created = makeWorker()
    worker = created
    ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reset(new CadBuildError('The CAD kernel did not load in time.', 'load'))
        reject(new CadBuildError('The CAD kernel did not load in time.', 'load'))
      }, LOAD_TIMEOUT_MS)
      created.addEventListener('message', (event) => {
        const msg = event.data ?? {}
        if (msg.ready) {
          clearTimeout(timer)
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
        clearTimeout(timer)
        const error = new CadBuildError(`The CAD kernel failed: ${event?.message ?? 'unknown error'}`, 'load')
        reset(error)
        reject(error)
      })
    })
    return ready
  }

  return {
    /**
     * @param {object} tree a part tree (partTree.js)
     * @param {string} name the STEP product's name
     * @return {Promise<object>} buildPart.js#buildPartStep's result, plus
     *   `buildMs` and `loadMs` (the kernel's load, on the build that paid it; else null)
     */
    async build(tree, name) {
      const isFirst = ready === null
      await ensureWorker()
      const id = nextId++
      const started = now()
      const result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new CadBuildError(`The build ran past ${BUILD_TIMEOUT_MS / MS_PER_S} s and was stopped.`, 'timeout'))
          reset(new CadBuildError('The CAD kernel was restarted.', 'timeout'))
        }, BUILD_TIMEOUT_MS)
        pending.set(id, {resolve, reject, timer})
        worker.postMessage({id, tree, name})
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
