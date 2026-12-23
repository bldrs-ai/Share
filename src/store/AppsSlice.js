import {APP_STATE_MAX_CHARS} from '../Components/Apps/appsLink'
import {findApp, liveModelApp, mergeApps} from '../Components/Apps/appsListState'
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
  // follows them from then on (app/panelHashTable.js). A name that isn't
  // built in waits for the toolbench lists (`pendingAppLinks`); one they
  // don't have either is dropped, so a link to it opens the listing.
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
      // The user chose: a link's app still on its way no longer opens.
      pendingAppLinks: state.pendingAppLinks.map((link) => (link.isOpen ? {...link, isOpen: false} : link)),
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
      declinedApps: withoutKey(state.declinedApps, appName),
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
      declinedApps: withoutKey(state.declinedApps, appName),
    })),

    // Apps listed by the toolbench sources (Components/Apps/toolbenches.js),
    // fetched lazily, once per page, when there is a reason to show them
    // (toolbenchTriggers.js, useToolbenchApps); [] until then and when every
    // source is unreachable. The built-ins stay in AppsRegistry.json.
    toolbenchApps: [],
    // 'idle' until a trigger, then 'loading', then 'loaded' or 'failed' (a
    // failed load is retried by the next drawer open).
    toolbenchStatus: 'idle',
    // With no list to come, a link's waiting app is dropped, as an unknown
    // name is, rather than left in the URL.
    setToolbenchStatus: (toolbenchStatus) => set(() => (toolbenchStatus === 'failed' ?
      {toolbenchStatus, pendingAppLinks: []} :
      {toolbenchStatus})),
    setToolbenchApps: (toolbenchApps) => set((state) => ({
      toolbenchApps,
      ...resolveLinks(state, mergeApps(toolbenchApps)),
    })),
    // What the page's link named that isn't built in: `{name, state,
    // isOpen}`, until the toolbench lists answer.
    pendingAppLinks: linked.pendingAppLinks,

    // The models each app has opened this page, by app name, and the app
    // waiting to be told whether it may replace the open one
    // (Components/Apps/openModelGate.js).
    appModelIds: {},
    // A live model is recorded at every edit, under the same address.
    recordAppModel: (appName, id) => set((state) => {
      const ids = state.appModelIds[appName] ?? []
      return ids.includes(id) ? state : {appModelIds: {...state.appModelIds, [appName]: [...ids, id]}}
    }),
    forgetAppModels: (appName) => set((state) => ({appModelIds: withoutKey(state.appModelIds, appName)})),
    appOpenRequest: null,
    setAppOpenRequest: (appOpenRequest) => set(() => ({appOpenRequest})),
    // Apps the user said no to, by name: their live models are refused
    // without asking again. Lifted by the app menu's Reload or Stop, by a
    // yes to a later question from it (a plain open still asks), and with
    // the page.
    declinedApps: {},
    setAppDeclined: (appName, isDeclined) => set((state) => ({
      declinedApps: isDeclined ? {...state.declinedApps, [appName]: true} : withoutKey(state.declinedApps, appName),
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
 * @return {object} `{selectedApp, runningApps, appStates, pendingAppLinks}`
 *   for the slice
 */
function linkedApps(entries) {
  const links = entries.map(({name, state}, index) => ({name, state, isOpen: index === 0}))
  const resolved = resolveLinks(
    {selectedApp: null, runningApps: [], appStates: {}, pendingAppLinks: links}, mergeApps())
  return {...resolved, pendingAppLinks: links.filter((link) => link.name && !findApp(link.name))}
}


/**
 * Start the link's apps that are now listed; the rest are dropped.
 *
 * @param {object} state `{selectedApp, runningApps, appStates, pendingAppLinks}`
 * @param {Array<object>} registry
 * @return {object} the same four fields
 */
function resolveLinks(state, registry) {
  let {selectedApp} = state
  const runningApps = [...state.runningApps]
  const appStates = {...state.appStates}
  state.pendingAppLinks.forEach(({name, state: appState, isOpen}) => {
    const app = findApp(name, registry)
    if (!app || runningApps.some((running) => running.appName === app.appName)) {
      return
    }
    runningApps.push(app)
    if (isOpen && !selectedApp) {
      selectedApp = app
    }
    if (appState && appState.length <= APP_STATE_MAX_CHARS) {
      appStates[app.appName] = appState
    }
  })
  return {selectedApp, runningApps, appStates, pendingAppLinks: []}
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
