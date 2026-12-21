import {findApp} from '../Components/Apps/appsListState'
import {
  appNameInitially,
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
  // The app a link names (`#apps:railing`) is open, and so running, from
  // the page's start, in either shell: both draw the open app from
  // `selectedApp`, and the token follows it from then on
  // (app/panelHashTable.js). An unknown name opens the listing.
  const linkedApp = findApp(appNameInitially())
  return {
    isAppsEnabled: isAppsEnabled,

    isAppsVisible: appsIsVisibleInitially(),
    setIsAppsVisible: (is) => set(() => ({isAppsVisible: is})),

    selectedApp: linkedApp,
    // Selecting an app also marks it running for the session (#1993), so
    // it docks on the workspace Apps bar until closed from there.
    setSelectedApp: (appInfo) => set((state) => ({
      selectedApp: appInfo,
      runningApps: appInfo && !state.runningApps.some((app) => app.appName === appInfo.appName) ?
        [...state.runningApps, appInfo] :
        state.runningApps,
    })),

    // Apps opened this session, in the order they were opened.
    runningApps: linkedApp ? [linkedApp] : [],
    // Close an app from the Apps bar; if it is the one showing, the drawer
    // goes back to the listing.
    closeRunningApp: (appName) => set((state) => ({
      runningApps: state.runningApps.filter((app) => app.appName !== appName),
      selectedApp: state.selectedApp?.appName === appName ? null : state.selectedApp,
    })),

    // How many times each running app was reloaded from its menu
    // (AppMenu.jsx). Whatever renders an app's frame keys it on this, so a
    // bump replaces the iframe and with it the app's document and bridge.
    appReloads: {},
    reloadApp: (appName) => set((state) => ({
      appReloads: {...state.appReloads, [appName]: (state.appReloads[appName] ?? 0) + 1},
    })),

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
