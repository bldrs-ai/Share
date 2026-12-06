import {createContext, useContext} from 'react'
import {flushSync} from 'react-dom'
import useStore from '../../store/useStore'
import {SHELL_MOTION_MS} from './shellLayout'


/**
 * Present mode (design/new/interface-shell.md §2.8, Slice 9, #2469; the
 * owner's D1): one mode that hides both bars, entered from the Vision menu
 * (and a phone's More menu), left by Escape or by unticking the same row
 * on a peeked bar. The bars only move: panels, the Sessions drawer, the
 * chat, the Cut/Display card and Apps stay as they are.
 *
 * This module holds what the bars, their menus and PresentMode.jsx share:
 * the two edges, the context a bar gives its dropdowns, the hidden bar's
 * style, and entering and leaving.
 */


/** The top bar's edge, a `peekBars` key */
export const BAR_TOP = 'top'


/** The bottom bar's edge, a `peekBars` key */
export const BAR_BOTTOM = 'bottom'


/**
 * The attribute a bar's own element carries (`top` or `bottom`), so
 * useBarPeek can find it in main without a ref through every layer.
 */
export const BAR_ATTR = 'data-shell-bar'


/**
 * The attribute an open dropdown hanging from a bar carries (BarDropdown,
 * from BarEdgeContext): one in the page holds that bar's peek, and the
 * pointer or an input inside it does too. Dropdowns are portalled to
 * `body`, so they are not inside the bar's element.
 */
export const BAR_MENU_ATTR = 'data-shell-bar-menu'


/**
 * The attribute something hanging from a bar that is not a menu carries
 * (the desktop Cut/Display card): the pointer or an input inside it holds
 * the peek, but its being open does not, since it stays open while the
 * user works the canvas.
 */
export const BAR_HANG_ATTR = 'data-shell-bar-hang'


/** The keyCode a browser gives a key the IME is handling */
const IME_KEY_CODE = 229


/** The cue on entering, on a desktop (§2.8) */
export const PRESENT_CUE_DESKTOP = 'Press Esc to leave Present mode'


/** The cue on entering, on a phone (§2.8) */
export const PRESENT_CUE_PHONE = 'Tap a handle to bring the bars back'


/** The Vision and More menus' row */
export const PRESENT_MODE_LABEL = 'Present mode'


/**
 * The Vision eye's id: where focus goes when Escape leaves Present mode
 * (§2.8), since the row that entered it is gone with its menu.
 */
export const VISION_BUTTON_ID = 'BottomBar2-VisionButton'


/**
 * Which bar a component is in, for the dropdowns that hang from it
 * (BarDropdown). Null outside the bars (the Sessions drawer's menus), which
 * Present mode leaves alone.
 */
export const BarEdgeContext = createContext(null)


/** @return {string|null} BAR_TOP, BAR_BOTTOM, or null outside the bars */
export function useBarEdge() {
  return useContext(BarEdgeContext)
}


/**
 * @param {object} state Store state
 * @param {string} edge BAR_TOP or BAR_BOTTOM
 * @return {boolean} whether that bar is out of sight: in Present mode and
 *   not peeked
 */
export function isBarHidden(state, edge) {
  return state.isPresentMode && !state.peekBars[edge]
}


/**
 * @param {string} edge
 * @return {boolean} whether that bar is out of sight now
 */
export function useIsBarHidden(edge) {
  return useStore((state) => isBarHidden(state, edge))
}


/**
 * A bar's own element while hidden or not (§3.2). A transform rather than
 * `top`/`bottom` or `display`, so nothing reflows: the canvas keeps its
 * size and the floating chat, the Cut/Display card and the Apps drawer,
 * which are placed by the bars' heights, stay where they are.
 *
 * At rest the transform is `none`, not `translateY(0)`: any transform makes
 * the bar the containing block of a `position: fixed` descendant, and only
 * the bar's own element is ever transformed (an app's frame is fixed over
 * its slot, AppFrames.jsx, and no slot may sit under a transformed
 * ancestor). The browser interpolates `none` as the identity.
 *
 * `inert` while hidden takes the bar out of the tab order and the
 * accessibility tree, so neither a Tab nor a screen reader lands on a
 * control the user can't see. React 18 doesn't know the attribute and
 * warns on a boolean, so it is passed as the empty string, which it writes
 * as `inert=""`; undefined removes it.
 *
 * @param {string} edge BAR_TOP or BAR_BOTTOM
 * @param {boolean} isHidden
 * @param {object} theme The MUI theme
 * @return {{sx: object, attrs: object}} sx for the bar and its attributes
 */
export function barHideProps(edge, isHidden, theme) {
  let transform = 'none'
  if (isHidden) {
    transform = edge === BAR_TOP ? 'translateY(-100%)' : 'translateY(100%)'
  }
  return {
    sx: {
      'transform': transform,
      'transition': theme.transitions.create('transform', {
        duration: SHELL_MOTION_MS,
        easing: theme.transitions.easing.easeInOut,
      }),
      '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
    },
    attrs: {
      [BAR_ATTR]: edge,
      'inert': isHidden ? '' : undefined,
      'data-hidden': isHidden,
    },
  }
}


/**
 * Turn Present mode on or off from a menu row (the Vision menu, a phone's
 * More), which closes its menu first. Focus was on the row, so it goes to
 * the body with the menu, as after any of the shell's menu picks; nothing
 * in a bar keeps it. Entering says once how to get back, through the app's
 * snackbar.
 *
 * @param {boolean} is
 * @param {boolean} isMobile
 */
export function setPresentMode(is, isMobile) {
  const state = useStore.getState()
  if (state.isPresentMode === is) {
    return
  }
  state.setIsPresentMode(is)
  if (is) {
    state.setSnackMessage({text: isMobile ? PRESENT_CUE_PHONE : PRESENT_CUE_DESKTOP, autoDismiss: true})
  }
}


/**
 * Present mode's step on the Escape ladder (§3.4): the last before the
 * canvas's own. Listened for on `document` (PresentMode.jsx), in the
 * bubble phase, which places it exactly there:
 * - every earlier step (a dropdown, the Cut/Display card, the chat, the
 *   floating Apps drawer, a dialog) listens on its own element, below
 *   `document`, and stops the Escape it takes, so this never sees it; one
 *   that was only `preventDefault`ed is skipped here too;
 * - the canvas's handler is `window.onkeydown` (app/shortcutKeys.js), and
 *   `window` is the last stop of a bubbling event, after `document`, so
 *   stopping the event here keeps it from deselecting. A listener on
 *   `window` itself would run after `onkeydown`, which was registered at
 *   app start, and a capturing one would run before every element's step.
 *
 * One earlier step is on `window` itself: a desktop chat in full scene
 * leaves full scene on an Escape that reached `window` untaken
 * (ChatPanel.jsx#DesktopChat), so it is answered even with focus on the
 * body. That step comes before this one on the ladder, so while it is
 * listening this one stands aside; the next Escape is Present mode's.
 *
 * Leaving gives focus to the Vision eye; the render is flushed first, or
 * the eye would still be in an inert bar and refuse it.
 *
 * @param {KeyboardEvent} event a native keydown
 * @param {boolean} isMobile A phone draws no full scene
 * @return {boolean} whether it was Present mode's
 */
export function handlePresentEscape(event, isMobile) {
  // An Escape that ends an IME composition is the composition's; 229 is
  // what some browsers send for keys that go to the IME.
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === IME_KEY_CODE) {
    return false
  }
  const state = useStore.getState()
  if (!state.isPresentMode) {
    return false
  }
  if (!isMobile && state.isBotVisible && state.isChatFullScene) {
    return false
  }
  event.preventDefault()
  event.stopPropagation()
  flushSync(() => state.setIsPresentMode(false))
  // preventScroll: the eye is still translated below the root's bottom
  // edge, sliding back, and focusing it would make the browser scroll the
  // root (overflow: hidden, but still scrollable by focus) to show it,
  // jumping every panel up a bar's height for the length of the slide.
  document.getElementById(VISION_BUTTON_ID)?.focus({preventScroll: true})
  return true
}
