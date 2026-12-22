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
 * naming an app that isn't built in, and a pinned app coming back after a
 * reload.
 *
 * @param {object} state
 * @param {boolean} state.isAppsEnabled
 * @param {boolean} state.isAppsVisible The Apps panel or drawer is open
 * @param {Array<object>} state.pendingAppLinks AppsSlice's
 * @param {Array<string>} state.pinnedAppNames
 * @param {Array<string>} [builtInNames]
 * @return {boolean}
 */
export function shouldLoadToolbenchApps(
  {isAppsEnabled, isAppsVisible, pendingAppLinks, pinnedAppNames},
  builtInNames = BUILT_IN_NAMES,
) {
  if (!isAppsEnabled) {
    return false
  }
  return isAppsVisible ||
    pendingAppLinks.length > 0 ||
    pinnedAppNames.some((name) => isToolbenchName(name, builtInNames))
}
