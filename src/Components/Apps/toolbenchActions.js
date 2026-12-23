import {manifestsToEntries, namespaceCollisions} from './toolbenchManifest'
import {TOOLBENCH_SOURCES} from './toolbenches'
import AppsRegistry from './AppsRegistry.json'


// A toolbench that doesn't answer in this long is left out for the session;
// a hung host must not hold the listing open.
export const TOOLBENCH_FETCH_TIMEOUT_MS = 8000


/**
 * Fetch one toolbench's apps.json and map it.
 *
 * Never throws. A toolbench that is down, blocked, slow or serving junk
 * lists no apps, and the rest of the registry is unaffected. It is not
 * reported to Sentry: a visitor's offline network or a blocker is the usual
 * cause and nobody could act on it, and browser GA is off
 * (design/tracks/apps-t300.md §"Reported conditions"). The console keeps it.
 *
 * @param {{id: string, base: string}} source
 * @param {Function} [fetchFn] fetch, injectable for tests
 * @return {Promise<Array<object>>} the source's entries, [] on any failure
 */
export async function fetchToolbenchEntries(source, fetchFn = globalThis.fetch) {
  return (await fetchToolbenchResult(source, fetchFn)).entries
}


/**
 * fetchToolbenchEntries, saying whether the source answered, so the loader
 * can tell an empty toolbench from an unreachable one (only the latter is
 * worth retrying on the next drawer open).
 *
 * @param {{id: string, base: string}} source
 * @param {Function} fetchFn
 * @return {Promise<{entries: Array<object>, isFailed: boolean}>}
 */
async function fetchToolbenchResult(source, fetchFn) {
  // An AbortController, not AbortSignal.timeout: jsdom (the unit tests) has
  // no AbortSignal.timeout.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TOOLBENCH_FETCH_TIMEOUT_MS)
  try {
    const response = await fetchFn(`${source.base}apps.json`, {
      // No cookies or Authorization go to a third-party static host.
      credentials: 'omit',
      signal: controller.signal,
    })
    if (!response.ok) {
      console.warn(`Toolbench ${source.id}: apps.json answered ${response.status}`)
      return {entries: [], isFailed: true}
    }
    const {entries, rejected} = manifestsToEntries(source, await response.json())
    if (rejected > 0) {
      console.warn(`Toolbench ${source.id}: skipped ${rejected} invalid app manifest(s)`)
    }
    return {entries, isFailed: false}
  } catch (e) {
    console.warn(`Toolbench ${source.id}: apps.json unavailable:`, e?.message ?? e)
    return {entries: [], isFailed: true}
  } finally {
    clearTimeout(timer)
  }
}


/**
 * Fetch every source and hand the merged, name-unique entries to `setApps`.
 * Sources load in parallel; the order of the result is the order of the
 * list, not of arrival, so a name collision resolves the same way each time.
 *
 * @param {object} deps
 * @param {Function} deps.setApps The store's `setToolbenchApps`
 * @param {Array<object>} [deps.sources]
 * @param {Function} [deps.fetchFn]
 * @param {Array<object>} [deps.builtIns] Entries listed ahead of them
 * @return {Promise<boolean>} false when every source failed (nothing is set)
 */
export async function loadToolbenchApps({
  setApps,
  sources = TOOLBENCH_SOURCES,
  fetchFn = globalThis.fetch,
  builtIns = AppsRegistry,
}) {
  const results = await Promise.all(sources.map((source) => fetchToolbenchResult(source, fetchFn)))
  if (sources.length > 0 && results.every((result) => result.isFailed)) {
    return false
  }
  setApps(namespaceCollisions(builtIns, results.flatMap((result) => result.entries)))
  return true
}


/**
 * The page's one toolbench load, started by whichever trigger comes first
 * (toolbenchTriggers.js) and shared by the rest: while it is loading or has
 * finished, asking again does nothing, so repeated drawer opens, a hash and
 * a pin make one request per source between them. A load that failed
 * everywhere is asked again by the next trigger (the next drawer open), not
 * in a loop.
 *
 * @param {object} deps
 * @param {Function} deps.getStatus The store's `toolbenchStatus`
 * @param {Function} deps.setStatus The store's `setToolbenchStatus`
 * @param {Function} deps.setApps The store's `setToolbenchApps`
 * @param {Array<object>} [deps.sources]
 * @param {Function} [deps.fetchFn]
 * @return {Promise<void>}
 */
export async function ensureToolbenchApps({getStatus, setStatus, setApps, sources, fetchFn}) {
  const status = getStatus()
  if (status === 'loading' || status === 'loaded') {
    return
  }
  // Synchronously, before the first await: a second trigger in the same
  // tick must see 'loading'.
  setStatus('loading')
  const isOk = await loadToolbenchApps({setApps, sources, fetchFn})
  setStatus(isOk ? 'loaded' : 'failed')
}
