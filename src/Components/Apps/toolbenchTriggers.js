import AppsRegistry from './AppsRegistry.json'


/**
 * The conditions under which Share asks a toolbench for its apps.json, as
 * plain functions (design/tracks/apps-t300.md §"Toolbench sources"). A
 * toolbench is a third-party host (github.io today), so a fetch tells it
 * the visitor's IP: it happens only when there is a reason to show a
 * toolbench app, never on a plain page load (design/new/analytics-consent.md
 * keeps the page free of third-party requests nobody asked for).
 */

const BUILT_IN_NAMES = AppsRegistry.map((app) => app.appName)


/**
 * @param {string|undefined} hashParam The `apps:` hash term, e.g. `apps:Xenobot`
 *   (utils/location#getParams), or undefined without one
 * @return {string|null} The app the link names, or null for a bare `apps:`
 */
export function hashedAppName(hashParam) {
  if (typeof hashParam !== 'string') {
    return null
  }
  const raw = hashParam.substring(hashParam.indexOf(':') + 1)
  if (raw === '') {
    return null
  }
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}


/**
 * @param {string|null} name
 * @param {Array<string>} [builtInNames]
 * @return {boolean} Whether the name is an app that is not a built-in, so
 *   only a toolbench could supply it
 */
function isToolbenchName(name, builtInNames) {
  return typeof name === 'string' && name !== '' && !builtInNames.includes(name)
}


/**
 * Whether the page has a reason to fetch the toolbench lists now. The same
 * answer serves every way in: the user opening Apps (either shell), a link
 * opened cold with `#apps:<name>`, and a pinned app coming back after a
 * reload.
 *
 * @param {object} state
 * @param {boolean} state.isAppsEnabled
 * @param {boolean} state.isAppsVisible The Apps panel or drawer is open
 * @param {string|null} state.hashedAppName hashedAppName() of the link
 * @param {Array<string>} state.pinnedAppNames
 * @param {Array<string>} [builtInNames]
 * @return {boolean}
 */
export function shouldLoadToolbenchApps(
  {isAppsEnabled, isAppsVisible, hashedAppName: hashName, pinnedAppNames},
  builtInNames = BUILT_IN_NAMES,
) {
  if (!isAppsEnabled) {
    return false
  }
  return isAppsVisible ||
    isToolbenchName(hashName, builtInNames) ||
    pinnedAppNames.some((name) => isToolbenchName(name, builtInNames))
}


/**
 * @param {string|null} hashName
 * @param {Array<object>} apps Every app listed so far (built-ins and any toolbench apps)
 * @return {object|null} The app the link names, once it is listed; null
 *   while its toolbench list hasn't arrived (it waits, it doesn't error)
 */
export function appToOpenFromHash(hashName, apps) {
  return hashName ? apps.find((app) => app.appName === hashName) ?? null : null
}
