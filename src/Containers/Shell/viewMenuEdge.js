import {useEffect, useLayoutEffect} from 'react'
import useStore from '../../store/useStore'


/**
 * The open view menu's edge, for the ViewCube to keep clear of (design/new/
 * interface-shell.md "Follow-up U", #2535; the rule is Components/ViewCube/
 * viewCubePlacement.js).
 *
 * @param {DOMRect|{left: number, top: number}} rect The menu's box, in the
 *   window's coordinates
 * @param {number} innerWidth The window's width
 * @param {number} innerHeight The window's height
 * @return {{fromRight: number, fromBottom: number}} how far the menu reaches
 *   in from the window's right and bottom edges, in whole px
 */
export function menuEdgeOf(rect, innerWidth, innerHeight) {
  return {
    fromRight: Math.ceil(innerWidth - rect.left),
    fromBottom: Math.ceil(innerHeight - rect.top),
  }
}


/**
 * Publish `el`'s edge as ShellSlice's `viewMenuEdge` while it is drawn, and
 * null once it is gone. Measured, never assumed: the desktop card's width is
 * its rows' (and moves left of a panel or a floating Apps drawer), and the
 * phone sheet's height is half or full and tweens between them.
 *
 * Measured after every render of the caller (a move left of a panel is a
 * re-render, not a resize), on a size change of `el` (its rows growing, the
 * sheet's height tween) and on a window resize. An equal edge is not
 * stored again (ShellSlice#setViewMenuEdge), so this costs the cube nothing
 * when nothing moved.
 *
 * Mount it in the one element that is the open view menu: ViewCard on a
 * desktop, a Cut or Display sheet on a phone. Only one of them is drawn at a
 * time.
 *
 * @param {HTMLElement|null} el The card or sheet
 */
export function useViewMenuEdge(el) {
  const setViewMenuEdge = useStore((state) => state.setViewMenuEdge)
  // Every render: the card is placed by store state (a panel opening moves
  // it), which re-renders it without resizing it.
  useLayoutEffect(() => {
    if (el) {
      setViewMenuEdge(menuEdgeOf(el.getBoundingClientRect(), window.innerWidth, window.innerHeight))
    }
  })
  useEffect(() => {
    if (!el) {
      return undefined
    }
    const measure = () => setViewMenuEdge(menuEdgeOf(el.getBoundingClientRect(), window.innerWidth, window.innerHeight))
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      setViewMenuEdge(null)
    }
  }, [el, setViewMenuEdge])
}
