import {useCallback, useEffect, useState} from 'react'
import useStore from '../../store/useStore'
import {SHEET_FULL, SHEET_HALF, VIEW_CARD_CUT, VIEW_CARD_DISPLAY} from '../../store/ShellSlice'
import {MORE_BUTTON_ID} from './MoreMenu'
import {PANEL_APPS, PANEL_NOTES} from './panels'
import {VISION_BUTTON_ID} from './presentModeState'
import {SHEET_DISMISS_THRESHOLD, SHEET_DRAG_THRESHOLD} from './shellLayout'


/**
 * Closing a hosted panel (design/new/interface-shell.md §2.4, §3.4;
 * Follow-up AH, #2596): one path for the header's Close, a phone sheet's
 * swipe down and Escape, so all three do the same thing. ShellSlice's
 * `closePanel` takes the panel out of the host; usePanelSync then turns the
 * tenant's own flag off, which drops its hash term (`#i:`, `#p:`, ...).
 * Focus goes back to what opened the panel.
 */


/**
 * Where focus goes when a panel closes and the element that had focus as
 * it opened is gone: a phone's sheets opened from a menu (the More menu's
 * Notes and Apps, the Vision menu's Cut and Display), whose row is
 * unmounted with its menu.
 */
const OPENER_FALLBACK_IDS = {
  [PANEL_NOTES]: MORE_BUTTON_ID,
  [PANEL_APPS]: MORE_BUTTON_ID,
  [VIEW_CARD_CUT]: VISION_BUTTON_ID,
  [VIEW_CARD_DISPLAY]: VISION_BUTTON_ID,
}


/** A swipe that ends here closes the sheet (panelSheetDragOutcome). */
export const SHEET_DRAG_CLOSE = 'close'


/**
 * What a drag of a phone sheet's grab bar or header ends in (Follow-up AH):
 * down from half height closes it and down from full height halves it; up
 * from half height makes it full. A drag shorter than its threshold snaps
 * back. Closing takes a longer drag than a change of height, since it is
 * the costlier one to do by mistake.
 *
 * @param {string} sheetHeight SHEET_HALF or SHEET_FULL
 * @param {number} dy px the pointer moved, down positive
 * @return {string|null} SHEET_DRAG_CLOSE, SHEET_HALF, SHEET_FULL, or null to
 *   snap back
 */
export function panelSheetDragOutcome(sheetHeight, dy) {
  if (sheetHeight === SHEET_FULL) {
    return dy >= SHEET_DRAG_THRESHOLD ? SHEET_HALF : null
  }
  if (dy >= SHEET_DISMISS_THRESHOLD) {
    return SHEET_DRAG_CLOSE
  }
  return dy <= -SHEET_DRAG_THRESHOLD ? SHEET_FULL : null
}


/**
 * How a sheet follows the pointer while it is dragged: down, the whole
 * sheet slides down by `dy`; up from half height, it grows by `-dy`, up to
 * the full height of the panel slot. Nothing moves up from full height.
 *
 * @param {string} sheetHeight SHEET_HALF or SHEET_FULL
 * @param {number} dy px the pointer moved, down positive
 * @param {string} halfHeight The half height as a CSS length
 * @return {{transform: string, height: (string|undefined)}} styles to lay
 *   over the sheet's own; height undefined keeps its own
 */
export function panelSheetDragStyle(sheetHeight, dy, halfHeight) {
  if (dy > 0) {
    return {transform: `translateY(${dy}px)`, height: undefined}
  }
  if (dy < 0 && sheetHeight === SHEET_HALF) {
    return {transform: 'none', height: `min(100%, calc(${halfHeight} + ${-dy}px))`}
  }
  return {transform: 'none', height: undefined}
}


/**
 * @param {EventTarget|null} target
 * @return {boolean} it takes typed text: an input, a textarea, a select or
 *   a contenteditable
 */
export function isTextEntry(target) {
  if (!target || typeof target.closest !== 'function') {
    return false
  }
  return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'))
}


/**
 * The panel's close, as the header's Close, a sheet's swipe and Escape all
 * call it. Remembers what had focus as the panel first rendered (the
 * button or menu row that opened it), and gives focus back to it on close,
 * or to OPENER_FALLBACK_IDS' button when that is gone. Focus is only moved
 * when it would otherwise be lost: when it is inside the panel being
 * closed, or nowhere (`body`). A swipe made while typing somewhere else
 * leaves it there.
 *
 * @param {string} id The panel's registry id
 * @param {HTMLElement|null} panelEl The panel's element
 * @return {Function} close()
 */
export function usePanelClose(id, panelEl) {
  const closePanel = useStore((state) => state.closePanel)
  // Read once, while the panel renders for the first time: the opener still
  // has focus then, before anything in the panel takes it.
  const [opener] = useState(() => (typeof document === 'undefined' ? null : document.activeElement))
  return useCallback(() => {
    const active = document.activeElement
    const isFocusHere = !active || active === document.body || Boolean(panelEl?.contains(active))
    closePanel(id)
    if (!isFocusHere) {
      return
    }
    const isOpenerUsable = opener && opener !== document.body && opener.isConnected && !panelEl?.contains(opener)
    const target = isOpenerUsable ? opener : document.getElementById(OPENER_FALLBACK_IDS[id] ?? '')
    target?.focus?.({preventScroll: true})
  }, [id, panelEl, opener, closePanel])
}


/**
 * A panel's step on the Escape ladder (§3.4), on a native listener on its
 * own element, as the chat's and the Apps drawer's are: it hears only keys
 * pressed while focus is inside the panel. Whatever is open inside it goes
 * first: a menu or a popup portalled to `body` is outside the panel and
 * takes its own Escape, and one that was only `preventDefault`ed is
 * skipped here. An Escape in a text field leaves the field (focus goes to
 * the panel) rather than closing the panel, so a half-typed note isn't
 * lost on one key; the next Escape closes it. The Escape this takes is
 * stopped, so Present mode's step on `document` and the canvas's
 * `window.onkeydown` never see it.
 *
 * @param {HTMLElement|null} panelEl The panel's element, focusable
 *   (tabIndex -1)
 * @param {Function|null} close usePanelClose's close; null takes no Escape
 *   (a pinned panel, a column beside the model, as the pinned Apps column)
 */
export function usePanelEscape(panelEl, close) {
  useEffect(() => {
    if (!panelEl || !close) {
      return undefined
    }
    const onKeyDown = (event) => {
      // 229: a key the IME is handling.
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === IME_KEY_CODE) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (isTextEntry(event.target) && event.target !== panelEl) {
        panelEl.focus({preventScroll: true})
        return
      }
      close()
    }
    panelEl.addEventListener('keydown', onKeyDown)
    return () => panelEl.removeEventListener('keydown', onKeyDown)
  }, [panelEl, close])
}


const IME_KEY_CODE = 229
