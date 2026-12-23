import AppsRegistry from './AppsRegistry.json'
import {formatAppsLink} from './appsLink'
import {matchesAppQuery} from './appsQuery'


/**
 * Conditions over the page's Apps state (store/AppsSlice.js): pure
 * functions of the store, for every view of Apps in either shell
 * (DESIGN.md §"Where code goes"). The old shell's listing and rail, the
 * new shell's drawer and app bar, and the `apps` link all read these, so a
 * rule about which apps are listed, docked or linked is written once.
 */


/**
 * @param {Array<object>} [toolbenchApps] AppsSlice#toolbenchApps
 * @return {Array<object>} every listed app: the built-ins
 *   (AppsRegistry.json) first, then the toolbench apps the page fetched
 */
export function mergeApps(toolbenchApps = []) {
  return toolbenchApps.length > 0 ? [...AppsRegistry, ...toolbenchApps] : AppsRegistry
}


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
 * The app whose live model the page shows (appModels.js), or null. That
 * model is made from the app's state, so for as long as it shows, the app
 * and its state stay in the link, Apps closed or the app stopped: a link
 * without them makes a recipient another model.
 *
 * @param {object} state Store state: `modelPath`
 * @return {object|null} its registry entry
 */
export function liveModelApp(state) {
  return state.modelPath?.isAppModel === true ? findApp(state.modelPath.appId) : null
}


/**
 * Whether the link carries its `apps` term: while Apps shows, and for as
 * long as the page shows an app's live model (appModels.js), Apps open or
 * not. That model is made from its app's state, which is in the term, so a
 * link copied with Apps closed must still hold it, or the recipient's app
 * starts from its defaults and makes another model.
 *
 * @param {object} state Store state: `isAppsVisible`, `modelPath`
 * @return {boolean}
 */
export function isAppsInLink(state) {
  return state.isAppsVisible === true || state.modelPath?.isAppModel === true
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
 *   `runningApps`, `toolbenchApps`
 * @param {Array<object>} [registry]
 * @return {Array<{app: object, isPinned: boolean, isRunning: boolean}>}
 */
export function listedApps(state, registry = mergeApps(state.toolbenchApps)) {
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
export function dockedApps(state, registry = mergeApps(state.toolbenchApps)) {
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
export function hasPinnedApps(state, registry = mergeApps(state.toolbenchApps)) {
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
 * What the `apps` link carries beside "Apps is open": the open app, the
 * other running apps, and each one's state (appsLink.js has the grammar):
 * `#apps:railing~<state>,events`, or nothing for the listing with nothing
 * running (`#apps:`).
 *
 * A link's apps that are waiting for a toolbench list
 * (`pendingAppLinks`) stay in the value, so the link isn't rewritten
 * without them while the list is on its way.
 *
 * @param {object} state Store state: `selectedApp`, `runningApps`,
 *   `appStates`, `pendingAppLinks`, `modelPath`
 * @return {string} '' for no app
 */
export function appsHashValue(state) {
  const open = state.selectedApp
  const others = state.runningApps.filter((app) => app.appName !== open?.appName)
  const entry = (app) => ({name: appLinkName(app), state: state.appStates[app.appName] ?? ''})
  const pendingOpen = pendingOpenLink(state)
  // The app of the live model on screen, when it was stopped: still named,
  // with the state its model was made from (AppsSlice#closeRunningApp keeps
  // it), behind whatever is open.
  const made = liveModelApp(state)
  const isMadeListed = made === null || made.appName === open?.appName ||
    others.some((app) => app.appName === made.appName)
  const behind = isMadeListed ? others : [...others, made]
  return formatAppsLink([
    open ? entry(open) : (pendingOpen ?? {name: '', state: ''}),
    ...behind.map(entry),
    ...(state.pendingAppLinks ?? []).filter((link) => link !== pendingOpen),
  ])
}


/**
 * The part of the `apps` link whose change is a step the user took, so a
 * history entry: which app Apps is open on. The rest of the value (an app's
 * state as it is typed into, an app stopped from its menu) is rewritten in
 * place, or Back would have to walk every keystroke
 * (hooks/useHashState.js `stepKey`).
 *
 * @param {object} state Store state: `selectedApp`, `pendingAppLinks`
 * @return {string} '' for no app
 */
export function appsHashStep(state) {
  // Lower-cased so a waiting `Xenobot` resolving to id `xenobot` is no step.
  const name = state.selectedApp ? appLinkName(state.selectedApp) : pendingOpenLink(state)?.name
  return (name ?? '').toLowerCase()
}


/**
 * @param {object} state Store state: `selectedApp`, `pendingAppLinks`
 * @return {object|null} the link's open app, still waiting to be listed
 */
function pendingOpenLink(state) {
  return state.selectedApp ? null : (state.pendingAppLinks ?? []).find((link) => link.isOpen) ?? null
}


/**
 * @param {object} app A registry entry
 * @return {string} the name a link carries for it
 */
function appLinkName(app) {
  return app.id ?? app.appName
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
