import {hasPinnedApps} from '../../Components/Apps/appsListState'
import {APPS_DRAWER_WIDTH, APP_BAR_WIDTH, BAR_INSET} from './shellLayout'


/**
 * Where the new shell draws Apps (design/new/interface-shell.md §2.7, Slice
 * 8), from the store and the form factor. One definition for the drawer, the
 * top bar's Apps button, the slot in ShellRoot's row and the overlays that
 * must stay clear of it (the panel slot, the Cut/Display card), so they
 * can't disagree.
 *
 * - `closed`: nothing drawn (Apps closed and not pinned, or the Apps kill
 *   switch, `isAppsEnabled`, off).
 * - `floating`: the drawer (280px until resized) hanging from the Apps
 *   button, between the bars, over the canvas's right edge.
 * - `pinned`: a full-height column of the drawer's width on the right
 *   edge; the bars and the panel stack end left of it.
 * - `collapsed`: closed, with something pinned: the drawer itself, or an
 *   app (a row's pin, Components/Apps/appsListState.js#hasPinnedApps). The
 *   46px app bar on the right edge, holding the Apps button and the docked
 *   apps (the old shell's Apps rail is its drawer's collapsed form the same
 *   way, appsListState.js#isAppsRailShown). A pinned app's bar opens the
 *   drawer floating; a pinned drawer's opens the column.
 * - `sheet`: a phone's Apps sheet in the panel host.
 *
 * Open or closed is AppsSlice's `isAppsVisible`, the `apps` hash's flag in
 * both shells; pinned is ShellSlice's `isAppsPinned`, per page.
 */
export const APPS_CLOSED = 'closed'
export const APPS_FLOATING = 'floating'
export const APPS_PINNED = 'pinned'
export const APPS_COLLAPSED = 'collapsed'
export const APPS_SHEET = 'sheet'


/**
 * @param {object} state Store state: `isAppsEnabled`, `isAppsVisible`,
 *   `isAppsPinned`, `pinnedAppNames`
 * @param {boolean} isMobile
 * @return {string} one of the modes above
 */
export function appsMode(state, isMobile) {
  if (!state.isAppsEnabled) {
    return APPS_CLOSED
  }
  if (isMobile) {
    return state.isAppsVisible ? APPS_SHEET : APPS_CLOSED
  }
  if (state.isAppsPinned) {
    return state.isAppsVisible ? APPS_PINNED : APPS_COLLAPSED
  }
  if (state.isAppsVisible) {
    return APPS_FLOATING
  }
  return hasPinnedApps(state) ? APPS_COLLAPSED : APPS_CLOSED
}


/**
 * @param {string} mode An `appsMode`
 * @param {number} [drawerWidth] The drawer's width (shellLayout.js
 *   #appsDrawerWidthOf, which the user resizes, Follow-up I)
 * @return {number} the width the Apps slot takes in ShellRoot's row, beside
 *   main, in px: the pinned column or the app bar; else none
 */
export function appsSlotWidth(mode, drawerWidth = APPS_DRAWER_WIDTH) {
  if (mode === APPS_PINNED) {
    return drawerWidth
  }
  return mode === APPS_COLLAPSED ? APP_BAR_WIDTH : 0
}


/**
 * The rule for the right edge (Slice 8, "As built"): Apps is nearest it. A
 * pinned column or app bar is a slot in the row, so main, and everything in
 * it, already ends left of it. A floating drawer is drawn over main's right
 * edge, so the right-hand panel stack and the Cut/Display card move left by
 * this much while it is open, and sit beside it rather than under it.
 *
 * @param {string} mode An `appsMode`
 * @param {number} [drawerWidth] The drawer's width (shellLayout.js
 *   #appsDrawerWidthOf, which the user resizes, Follow-up I)
 * @return {number} px to keep clear at main's right edge
 */
export function appsOverlayWidth(mode, drawerWidth = APPS_DRAWER_WIDTH) {
  return mode === APPS_FLOATING ? drawerWidth + BAR_INSET : 0
}


/**
 * How far the ViewCube (Components/ViewCube/ViewCube.jsx) moves in from the
 * right edge for the new shell's Apps drawer, on a desktop: the drawer's
 * real width, which the user resizes (Follow-up I, #2506), so a drawer
 * dragged wide never covers the cube. Pinned, the column's width; floating,
 * that and its gap to the edge (appsOverlayWidth). Collapsed adds nothing
 * here: the app bar is counted by the cube through useAppsRail's
 * `isVisible`, as in the old shell. The old shell keeps its own
 * `appsDrawerWidth` rule.
 *
 * @param {string} mode An `appsMode`
 * @param {number} drawerWidth The drawer's width (shellLayout.js#appsDrawerWidthOf)
 * @return {number} px the cube keeps clear for Apps
 */
export function appsViewCubeInset(mode, drawerWidth) {
  if (mode === APPS_PINNED) {
    return drawerWidth
  }
  return appsOverlayWidth(mode, drawerWidth)
}
