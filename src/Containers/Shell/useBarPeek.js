import {useEffect} from 'react'
import useStore from '../../store/useStore'
import {BAR_ATTR, BAR_BOTTOM, BAR_HANG_ATTR, BAR_MENU_ATTR, BAR_TOP} from './presentModeState'
import {PEEK_EDGE_ZONE, PEEK_LEAVE_DELAY_MS} from './shellLayout'


const EDGES = [BAR_TOP, BAR_BOTTOM]


/**
 * @param {DOMRect|object} mainRect The shell's main area, `{top, bottom, left, right}`
 * @param {object} point The pointer, `{x, y}` in client px
 * @param {string} edge BAR_TOP or BAR_BOTTOM
 * @return {boolean} whether the pointer is in that edge's zone: inside main
 *   across, and within PEEK_EDGE_ZONE of its top or bottom
 */
export function isInEdgeZone(mainRect, point, edge) {
  if (point.x < mainRect.left || point.x > mainRect.right) {
    return false
  }
  return edge === BAR_TOP ?
    (point.y >= mainRect.top && point.y <= mainRect.top + PEEK_EDGE_ZONE) :
    (point.y <= mainRect.bottom && point.y >= mainRect.bottom - PEEK_EDGE_ZONE)
}


/**
 * @param {Element|null} el
 * @param {string} edge
 * @param {Element|null} barEl The bar's own element
 * @return {boolean} whether `el` is in the bar or in something hanging from it
 */
function isOfBar(el, edge, barEl) {
  if (!el || !el.closest) {
    return false
  }
  return Boolean((barEl && barEl.contains(el)) ||
    el.closest(`[${BAR_MENU_ATTR}="${edge}"], [${BAR_HANG_ATTR}="${edge}"]`))
}


/**
 * Whether a peeked bar must stay (§3.2): the pointer is on the bar or on
 * something hanging from it, a dropdown hanging from it is open, or an
 * input in either has focus.
 *
 * "On the bar" is the bar's layout box, not its capsules: the bar's row is
 * `pointer-events: none` (the canvas between capsules stays live), so the
 * event target there is the canvas. The layout box is read from offsets,
 * which a transform doesn't change, so a bar still sliding in counts.
 *
 * @param {string} edge BAR_TOP or BAR_BOTTOM
 * @param {object} args
 * @param {Element} args.mainEl The shell's main area
 * @param {object|null} args.pointer The last pointer position and what it
 *   was over, `{x, y, target}` in client px, or null
 * @return {boolean}
 */
export function isPeekHeld(edge, {mainEl, pointer}) {
  const barEl = mainEl.querySelector(`[${BAR_ATTR}="${edge}"]`)
  if (document.querySelector(`[${BAR_MENU_ATTR}="${edge}"]`)) {
    return true
  }
  const active = document.activeElement
  if (active && active.tagName === 'INPUT' && isOfBar(active, edge, barEl)) {
    return true
  }
  if (!pointer) {
    return false
  }
  if (isOfBar(pointer.target, edge, barEl)) {
    return true
  }
  if (barEl) {
    const mainRect = mainEl.getBoundingClientRect()
    const top = mainRect.top + barEl.offsetTop
    const bottom = top + barEl.offsetHeight
    const left = mainRect.left + barEl.offsetLeft
    const right = left + barEl.offsetWidth
    if (pointer.x >= left && pointer.x <= right && pointer.y >= top && pointer.y <= bottom) {
      return true
    }
  }
  return false
}


/**
 * A desktop's peek in Present mode (design/new/interface-shell.md §2.8,
 * §3.2, Slice 9): the pointer within PEEK_EDGE_ZONE of the top or bottom
 * edge of main peeks that bar. The peek holds while isPeekHeld says so; once
 * nothing holds it, it ends PEEK_LEAVE_DELAY_MS later, unless something
 * holds it again by then.
 *
 * Listens on `window` for `pointermove` only while Present mode is on and
 * `isEnabled` (a desktop; a phone peeks by its handles). The hold is
 * checked again when the delay runs out, since a menu can close or an input
 * lose focus without the pointer moving; while something still holds the
 * bar it waits another delay.
 *
 * @param {HTMLElement|null} mainEl The shell's main area (ShellRoot-Main)
 * @param {boolean} isEnabled A desktop
 */
export default function useBarPeek(mainEl, isEnabled) {
  const isPresentMode = useStore((state) => state.isPresentMode)
  useEffect(() => {
    if (!isPresentMode || !isEnabled || !mainEl) {
      return undefined
    }
    let pointer = null
    // Per edge: the pending leave, and whether it was set while the bar was
    // held. The delay runs from the last moment something held the bar, so
    // a leave set while held is replaced once the hold lets go.
    const timers = {}
    const cancel = (edge) => {
      if (timers[edge]) {
        clearTimeout(timers[edge].id)
        timers[edge] = null
      }
    }
    const scheduleLeave = (edge, isHeld) => {
      if (timers[edge] && !isHeld && !timers[edge].isHeld) {
        return
      }
      cancel(edge)
      const id = setTimeout(() => {
        timers[edge] = null
        if (isPeekHeld(edge, {mainEl, pointer})) {
          scheduleLeave(edge, true)
        } else {
          useStore.getState().setPeekBar(edge, false)
        }
      }, PEEK_LEAVE_DELAY_MS)
      timers[edge] = {id, isHeld}
    }
    const onPointerMove = (event) => {
      pointer = {x: event.clientX, y: event.clientY, target: event.target}
      const mainRect = mainEl.getBoundingClientRect()
      const state = useStore.getState()
      for (const edge of EDGES) {
        const isPeeked = state.peekBars[edge]
        // A drag (an orbit, a cut plane) that sweeps into the zone isn't a
        // reach for the bar: only a pointer with no button down peeks one.
        // A bar already peeked isn't dropped by a drag: the zone lies inside
        // the bar's own box, so the leave below finds it held.
        if (isInEdgeZone(mainRect, pointer, edge) && !event.buttons) {
          // Peeked; the leave starts once the pointer moves out.
          cancel(edge)
          state.setPeekBar(edge, true)
        } else if (isPeeked) {
          // A hold that isn't the pointer's (a menu, an input's focus) can
          // end without the pointer moving, so a held bar still gets a
          // leave, which looks again when it runs.
          scheduleLeave(edge, isPeekHeld(edge, {mainEl, pointer}))
        }
      }
    }
    window.addEventListener('pointermove', onPointerMove)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      EDGES.forEach(cancel)
    }
  }, [isPresentMode, isEnabled, mainEl])
}
