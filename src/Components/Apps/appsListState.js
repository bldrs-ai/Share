import AppsRegistry from './AppsRegistry.json'
import {matchesAppQuery} from './appsQuery'


/**
 * Conditions over the page's Apps state (store/AppsSlice.js): pure
 * functions of the store, for every view of Apps in either shell
 * (DESIGN.md §"Where code goes"). The old shell's listing and rail, the
 * new shell's drawer and app bar, and the `apps` link all read these, so a
 * rule about which apps are listed, docked or linked is written once.
 */


/**
 * A registry app by what a link carries for it: its `id`, the short name
 * the registry gives a listed app so its link stays compact
 * (`#apps:railing`). Whatever the case, since a link may be typed by hand,
 * and the app's `appName` is accepted too.
 *
 * An id never holds a `/`. That leaves the repo path form
 * (`#apps:owner/repo/app`) free for an app that is not in the registry,
 * which Share does not open yet (design/new/app-packaging.md §"An app's
 * link"): such a value names nothing here, and the link opens the listing.
 *
 * @param {string|undefined} idOrName
 * @param {Array<object>} [registry]
 * @return {object|null} the registry entry, or null for none or an unknown name
 */
export function findApp(idOrName, registry = AppsRegistry) {
  if (!idOrName) {
    return null
  }
  const lower = idOrName.toLowerCase()
  return registry.find((app) => app.id === lower) ??
    registry.find((app) => app.appName.toLowerCase() === lower) ??
    null
}


/**
 * @param {object} state Store state: `runningApps`
 * @param {string} appName
 * @return {boolean}
 */
export function isAppRunning(state, appName) {
  return state.runningApps.some((app) => app.appName === appName)
}


/**
 * The rows of a listing: the registry's apps that match the search, pinned
 * ones first in the order they were pinned, then the rest in the registry's
 * order. A pin is how a user keeps an app at hand, so it leads the list in
 * every shell and form factor, also where there is no Apps bar to dock it
 * on (a phone).
 *
 * @param {object} state Store state: `appsQuery`, `pinnedAppNames`,
 *   `runningApps`
 * @param {Array<object>} [registry]
 * @return {Array<{app: object, isPinned: boolean, isRunning: boolean}>}
 */
export function listedApps(state, registry = AppsRegistry) {
  const pinned = pinnedApps(state, registry)
  const rest = registry.filter((app) => !pinned.includes(app))
  return [...pinned, ...rest]
    .filter((app) => matchesAppQuery(app, state.appsQuery))
    .map((app) => ({
      app,
      isPinned: pinned.includes(app),
      isRunning: isAppRunning(state, app.appName),
    }))
}


/**
 * What an Apps bar docks: pinned apps first, in pin order, from the
 * registry (they may not have been opened this session, and a pin left by
 * a deploy that listed another app names nothing); then apps running this
 * session that aren't pinned.
 *
 * @param {object} state Store state: `pinnedAppNames`, `runningApps`
 * @param {Array<object>} [registry]
 * @return {Array<{app: object, isPinned: boolean}>}
 */
export function dockedApps(state, registry = AppsRegistry) {
  const pinned = pinnedApps(state, registry)
  const running = state.runningApps.filter((app) => !pinned.some((pin) => pin.appName === app.appName))
  return [
    ...pinned.map((app) => ({app, isPinned: true})),
    ...running.map((app) => ({app, isPinned: false})),
  ]
}


/**
 * Whether the user has an app pinned that this deploy lists: what gives a
 * desktop an Apps bar in either shell with Apps closed, so "Pin to the Apps
 * bar" always has a bar to pin to.
 *
 * @param {object} state Store state: `pinnedAppNames`
 * @param {Array<object>} [registry]
 * @return {boolean}
 */
export function hasPinnedApps(state, registry = AppsRegistry) {
  return pinnedApps(state, registry).length > 0
}


/**
 * The old shell's Apps bar (AppsRail.jsx; the new shell's is the collapsed
 * mode of Containers/Shell/appsState.js#appsMode). A desktop's, while Apps
 * is enabled (the kill switch: a pin left in localStorage from a deploy
 * that had Apps on must not bring a bar back) and its drawer is closed,
 * since the drawer is the bar's expanded form. Under `?feature=workspace`
 * it shows for anything docked (#1993); without it only for a pinned app,
 * so opening and closing an app doesn't change the page's layout for a
 * user who pinned nothing.
 *
 * @param {object} state Store state
 * @param {object} ctx
 * @param {boolean} ctx.isMobile
 * @param {boolean} ctx.isWorkspace `?feature=workspace` is on
 * @return {boolean}
 */
export function isAppsRailShown(state, {isMobile, isWorkspace}) {
  if (isMobile || !state.isAppsEnabled || state.isAppsVisible) {
    return false
  }
  return isWorkspace ? dockedApps(state).length > 0 : hasPinnedApps(state)
}


/**
 * What the `apps` link carries beside "Apps is open": the open app's name
 * id (`#apps:railing`), or nothing while the listing shows (`#apps:`).
 *
 * @param {object} state Store state: `selectedApp`
 * @return {string} '' for no app
 */
export function appsHashValue(state) {
  const app = state.selectedApp
  return app ? (app.id ?? app.appName) : ''
}


/**
 * @param {object} state Store state: `pinnedAppNames`
 * @param {Array<object>} registry
 * @return {Array<object>} registry entries, in pin order
 */
function pinnedApps(state, registry) {
  return state.pinnedAppNames
    .map((name) => registry.find((app) => app.appName === name))
    .filter(Boolean)
}
