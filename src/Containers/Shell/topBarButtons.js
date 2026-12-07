import {useEffect, useRef} from 'react'
import {APPS_CLOSED, appsMode} from './appsState'


/**
 * Which drawer buttons the top bar draws (design/new/interface-shell.md
 * §2.1, Follow-up J, #2507): a drawer's button is not drawn while its drawer
 * is open, since the drawer's header has its own collapse or close button.
 * One definition each, for TopBar2 and its tests.
 */


/**
 * The Sessions toggle, on a desktop, only while the drawer is closed. A
 * phone's drawer is the whole screen and covers the bar (SessionsDrawer.jsx),
 * so the toggle under it would not show anyway; it stays mounted there, so
 * a pick that closes the drawer, or Add model before its dialog, can give
 * it focus at once (SessionsDrawer.jsx#closeOnPhone, #addModel).
 *
 * @param {object} state Store state: `isSessionsDrawerOpen`
 * @param {boolean} isMobile
 * @return {boolean}
 */
export function isSessionsToggleShown(state, isMobile) {
  return isMobile || !state.isSessionsDrawerOpen
}


/**
 * The top bar's Apps button: a desktop's, while Apps is enabled and closed.
 * Open, floating or pinned, the drawer's header has Close or Collapse;
 * collapsed, the app bar on the right edge holds the button
 * (AppsDrawer.jsx#AppBar). A phone has Apps in More.
 *
 * @param {object} state Store state: `isAppsEnabled`, `isAppsVisible`,
 *   `isAppsPinned`
 * @param {boolean} isMobile
 * @return {boolean}
 */
export function isTopBarAppsButtonShown(state, isMobile) {
  return !isMobile && state.isAppsEnabled && appsMode(state, false) === APPS_CLOSED
}


/**
 * Gives a drawer's button focus as it comes back, if focus was lost with the
 * drawer: the drawer's collapse or close button had it and was removed with
 * it, leaving focus on the page's body. The drawers' own close handlers ask
 * for the button by id as they close (SessionsToggle.jsx#focusSessionsToggle,
 * AppsDrawer.jsx), while it is not drawn yet, so this is what returns focus
 * there. Focus anywhere else (a click on the canvas, a field) is left where
 * it is, and so is a button drawn on the page's first render.
 *
 * @param {boolean} isShown Whether the button is drawn
 * @param {string} id The button's element id
 */
export function useFocusOnReturn(isShown, id) {
  const wasShown = useRef(isShown)
  useEffect(() => {
    const isBack = isShown && !wasShown.current
    wasShown.current = isShown
    if (!isBack) {
      return
    }
    const active = document.activeElement
    if (active === null || active === document.body) {
      document.getElementById(id)?.focus({preventScroll: true})
    }
  }, [isShown, id])
}
