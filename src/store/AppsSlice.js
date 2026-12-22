import {APP_STATE_MAX_CHARS} from '../Components/Apps/appsLink'
import {findApp, liveModelApp} from '../Components/Apps/appsListState'
import {
  appsLinkInitially,
  isVisibleInitially as appsIsVisibleInitially,
} from '../Components/Apps/hashState'
import {loadPinnedAppNames, savePinnedAppNames} from '../Components/Apps/pinnedApps'


const isAppsEnabled = process.env.APPS_IS_ENABLED


/**
 * Data stored in Zustand for Apps state.
 *
 * @param {Function} set
 * @param {Function} get
 * @return {object} Zustand slice
 */
export default function createAppsSlice(set, get) {
  // What a link says is open (`#apps:railing~<state>,events`) is open from
  // the page's start, in either shell: both draw the open app from
  // `selectedApp` and the running ones from `runningApps`, and the token
  // follows them from then on (app/panelHashTable.js). An unknown name is
  // dropped, so a link to one opens the listing.
  const linked = linkedApps(appsLinkInitially())
  return {
    isAppsEnabled: isAppsEnabled,

    isAppsVisible: appsIsVisibleInitially(),
    setIsAppsVisible: (is) => set(() => ({isAppsVisible: is})),

    selectedApp: linked.selectedApp,
    // Selecting an app also marks it running for the session (#1993), so
    // it docks on the workspace Apps bar until closed from there.
    setSelectedApp: (appInfo) => set((state) => ({
      selectedApp: appInfo,
      runningApps: appInfo && !state.runningApps.some((app) => app.appName === appInfo.appName) ?
        [...state.runningApps, appInfo] :
        state.runningApps,
    })),

    // Apps opened this session, in the order they were opened.
    runningApps: linked.runningApps,
    // Close an app from the Apps bar; if it is the one showing, the drawer
    // goes back to the listing.
    closeRunningApp: (appName) => set((state) => ({
      runningApps: state.runningApps.filter((app) => app.appName !== appName),
      selectedApp: state.selectedApp?.appName === appName ? null : state.selectedApp,
      // Kept while the page shows the model this app made from it: the
      // link still has to make that model (appsListState.js#liveModelApp).
      appStates: liveModelApp(state)?.appName === appName ? state.appStates : withoutKey(state.appStates, appName),
    })),
    // Each running app's own state, as the short text it last reported over
    // the bridge (AppsMessagesHandler.js `setState`), by app name. Share
    // never reads into it: it rides the link beside the app's name and is
    // handed back when the app's page starts, so a copied link reopens the
    // app where it was. Gone when the app is stopped, unless its live model
    // is the one on screen.
    appStates: linked.appStates,
    setAppState: (appName, appState) => set((state) => {
      if ((state.appStates[appName] ?? '') === appState) {
        return state
      }
      return {appStates: appState ? {...state.appStates, [appName]: appState} : withoutKey(state.appStates, appName)}
    }),

    // How many times each running app was reloaded from its menu
    // (AppMenu.jsx). Whatever renders an app's frame keys it on this, so a
    // bump replaces the iframe and with it the app's document and bridge.
    appReloads: {},
    reloadApp: (appName) => set((state) => ({
      appReloads: {...state.appReloads, [appName]: (state.appReloads[appName] ?? 0) + 1},
    })),

    // Bumped when an app replaces its live model while the page is already
    // on that model's address (Components/Apps/appModels.js#showAppModel):
    // no route change says so, so Share.jsx, the one writer of `modelPath`,
    // watches this and loads the model again.
    appModelReloads: 0,
    reloadAppModel: () => set((state) => ({appModelReloads: state.appModelReloads + 1})),
    // Apps the user pinned to the Apps bar, persisted across reloads.
    pinnedAppNames: loadPinnedAppNames(),
    togglePinnedApp: (appName) => set((state) => {
      const pinnedAppNames = state.pinnedAppNames.includes(appName) ?
        state.pinnedAppNames.filter((name) => name !== appName) :
        [...state.pinnedAppNames, appName]
      savePinnedAppNames(pinnedAppNames)
      return {pinnedAppNames}
    }),
  }
}


/**
 * @param {Array<object>} entries appsLink.js entries, the open app first
 * @return {object} `{selectedApp, runningApps, appStates}` for the slice
 */
function linkedApps(entries) {
  const runningApps = []
  const appStates = {}
  let selectedApp = null
  entries.forEach(({name, state}, index) => {
    const app = findApp(name)
    if (!app || runningApps.includes(app)) {
      return
    }
    runningApps.push(app)
    if (index === 0) {
      selectedApp = app
    }
    if (state && state.length <= APP_STATE_MAX_CHARS) {
      appStates[app.appName] = state
    }
  })
  return {selectedApp, runningApps, appStates}
}


/**
 * @param {object} obj
 * @param {string} key
 * @return {object} `obj` without `key`, itself when it has none
 */
function withoutKey(obj, key) {
  if (!(key in obj)) {
    return obj
  }
  const rest = {...obj}
  delete rest[key]
  return rest
}
