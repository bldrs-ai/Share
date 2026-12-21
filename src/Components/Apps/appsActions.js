import useStore from '../../store/useStore'


/**
 * What a user does with Apps, as plain functions over the page's Apps state
 * (store/AppsSlice.js; DESIGN.md §"Where code goes", rule 4). Every way in
 * calls these: the old shell's listing, panel and rail, the new shell's
 * drawer and app bar, and a test, so opening an app from a row, from the
 * bar or from a link is one behaviour, and a new surface adds only a view.
 *
 * None of them touches the URL: the `apps` token follows the store
 * (app/panelHashTable.js), so a view that closes Apps only says so here.
 */


/**
 * Open an app: Apps shows, on this app, which starts it if it wasn't
 * running (AppsSlice#setSelectedApp).
 *
 * @param {object} app The app's registry entry
 */
export function openApp(app) {
  const {setSelectedApp, setIsAppsVisible} = useStore.getState()
  setSelectedApp(app)
  setIsAppsVisible(true)
}


/** Back from the open app to the listing; the app keeps running. */
export function backToApps() {
  useStore.getState().setSelectedApp(null)
}


/** Close Apps; what is running, and which app is open, stay as they are. */
export function closeApps() {
  useStore.getState().setIsAppsVisible(false)
}


/**
 * Pin or unpin an app: kept across reloads, listed first and docked on the
 * Apps bar.
 *
 * @param {string} appName
 */
export function toggleAppPin(appName) {
  useStore.getState().togglePinnedApp(appName)
}


/**
 * Replace a running app's document.
 *
 * @param {string} appName
 */
export function reloadApp(appName) {
  useStore.getState().reloadApp(appName)
}


/**
 * End a running app; if it is the one showing, Apps goes back to the
 * listing.
 *
 * @param {string} appName
 */
export function stopApp(appName) {
  useStore.getState().closeRunningApp(appName)
}


/**
 * The app's page in a tab of its own, where it has no host and so runs
 * without the viewer's bridge.
 *
 * @param {object} app The app's registry entry
 */
export function openAppInNewTab(app) {
  window.open(new URL(app.action, window.location.href).href, '_blank', 'noopener')
}
