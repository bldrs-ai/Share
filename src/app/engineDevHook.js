import {getEngineHost} from '../engine/EngineHost'


/**
 * Install `window.__bldrsEngine`, for Playwright and the console to drive
 * engine sessions before any load goes through them (engine-worker.md §7
 * step 2). Page connectors install it only when the URL names `?feature=engineWorker`
 * (the flag itself is on by default since §7 step 9).
 *
 * Its engines are leases of the page's engine host, the one owner of every
 * engine (design/tracks/open-t200/layering.md slice 1b), acquired as owner
 * `devHook` with `isUncounted`, a test-only flag that keeps them out of the
 * count and the budget, so a spec's extra engine does not evict the model on
 * screen at cap 1. The leases stay in this module, keyed by a small integer
 * handle, because a lease cannot cross `page.evaluate`; every result here is
 * plain data.
 *
 *   spawn({inProcess})           → {handle, kind, conwayVersion, capabilities, wasmBytes}
 *   open(handle, url)            → {modelID, windowed, openMs}  (fetched as a Blob,
 *                                  so the open is windowed where it can be)
 *   tree(handle, {mode, includeSolids})
 *   properties(handle, id, {recursive})
 *   propertySets(handle, id)
 *   stats(handle)                → {wasmBytes, modelID}
 *   close(handle)                → true
 *
 * @param {object} [target] where to install (the window)
 * @param {object} [host] the engine host (engine/EngineHost.js)
 * @return {Function} uninstall, which also releases every lease
 */
export function installEngineDevHook(target = window, host = getEngineHost()) {
  // handle → {lease, engine}: the engine kept beside its lease, so a read
  // after `close` meets the closed engine's own rejection (see close below).
  const sessions = new Map()
  let nextHandle = 1
  const sessionFor = (handle) => {
    const session = sessions.get(handle)?.engine
    if (!session) {
      throw new Error(`__bldrsEngine: no session ${handle}`)
    }
    return session
  }
  target.__bldrsEngine = {
    async spawn({inProcess = false} = {}) {
      const handle = nextHandle++
      const lease = await host.acquire({owner: 'devHook', modelKey: `devHook:${handle}`, isUncounted: true, inProcess})
      const session = lease.engine
      sessions.set(handle, {lease, engine: session})
      const stats = await session.stats()
      return {
        handle,
        kind: session.kind,
        capabilities: session.capabilities,
        wasmBytes: stats.wasmBytes,
      }
    },
    async open(handle, url) {
      const response = await fetch(url)
      if (!response.ok) {
        throw new Error(`__bldrsEngine: fetch ${url} → ${response.status}`)
      }
      return await sessionFor(handle).open({file: await response.blob()})
    },
    tree: (handle, opts) => sessionFor(handle).tree(opts),
    properties: (handle, id, opts) => sessionFor(handle).properties(id, opts),
    propertySets: (handle, id) => sessionFor(handle).propertySets(id),
    stats: (handle) => sessionFor(handle).stats(),
    close(handle) {
      // Kept in the map, closed: a later read then fails the way a real
      // consumer's would (`engine session closed`), which is what a test of
      // close wants to see, rather than with this hook's own lookup error.
      // A closed session holds no engine.
      sessionFor(handle)
      sessions.get(handle).lease.release()
      return true
    },
  }
  return () => {
    for (const {lease} of sessions.values()) {
      lease.release()
    }
    sessions.clear()
    delete target.__bldrsEngine
  }
}
