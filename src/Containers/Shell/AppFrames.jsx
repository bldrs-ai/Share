import React, {ReactElement, useLayoutEffect, useRef, useState} from 'react'
import {Box} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import AppIFrame from '../../Components/Apps/AppIFrame'
import {useIsMobile} from '../../Components/Hooks'
import useStore from '../../store/useStore'
import {useAppFrameHost} from './appFrameHost'
import {APPS_FLOATING, appsMode} from './appsState'


/**
 * Every running app's frame, each rendered once for as long as the app runs
 * (design/new/interface-shell.md §2.7, Slice 8, "As built"). Mounted by
 * ShellMounts#AppsMounts, outside every view of Apps, so closing, opening,
 * floating, pinning or collapsing the drawer, and crossing the phone
 * breakpoint, never remove a frame's element or move it to another parent:
 * an iframe reloads on either (appFrameHost.jsx says why that rules out the
 * chat's node move and the view cards' portals).
 *
 * The selected app's frame is laid over the slot the view showing it
 * registered (fixed, at the slot's box, kept in step as the slot resizes or
 * the window does); every other running app's frame, and the selected one
 * while no view shows it, is hidden with `visibility`, which keeps its
 * document running and takes it out of the tab order and the accessibility
 * tree. A frame goes when its app stops (AppsSlice#closeRunningApp); that,
 * and a reload of the page, are the only ways an app's document ends here.
 *
 * Painted after main and the Apps slot (ShellRoot), so the frame is over the
 * drawer that frames it; MUI's menus, poppers and dialogs, and a phone's
 * Sessions drawer, are on z-index layers above it.
 *
 * Each frame is today's AppIFrame, unchanged: its message channel (opened on
 * the frame's load, AppsMessagesHandler.js), its `src` and its lack of a
 * sandbox attribute are as the old shell has them (Track apps-t300 owns
 * changing those). The frame fills its slot edge to edge with no border of
 * its own: the header's hairline above it is the one edge between the shell
 * and the app, whose document is the app's, styled by the app. Laid over
 * the drawer from outside it, the frame isn't clipped by the floating
 * drawer's rounded corners, so there it rounds its own bottom corners to
 * sit inside them.
 *
 * @return {ReactElement}
 */
export default function AppFrames() {
  const runningApps = useStore((state) => state.runningApps)
  const selectedName = useStore((state) => state.selectedApp?.appName)
  const {slotEl} = useAppFrameHost()
  const rect = useSlotRect(slotEl)
  const isMobile = useIsMobile()
  const isFloating = useStore((state) => appsMode(state, isMobile) === APPS_FLOATING)
  return (
    <Box data-testid='AppFrames'>
      {runningApps.map((app) => (
        <AppFrame key={app.appName} app={app} rect={app.appName === selectedName ? rect : null} isFloating={isFloating}/>
      ))}
    </Box>
  )
}


/**
 * One running app's frame.
 *
 * @property {object} app The app's registry entry
 * @property {object|null} rect Where to show it (viewport px), or null to
 *   hide it
 * @property {boolean} isFloating The drawer showing it is the floating one
 * @return {ReactElement}
 */
function AppFrame({app, rect, isFloating}) {
  const theme = useTheme()
  const reloads = useStore((state) => state.appReloads[app.appName] ?? 0)
  // One less than the drawer's, whose 1px border the frame sits inside.
  const corner = isFloating ? `${theme.shape.borderRadius - 1}px` : 0
  // A hidden frame keeps the size it was last shown at, so hiding it doesn't
  // resize the app's document (a `resize` inside it) for nothing.
  const lastRect = useRef(null)
  if (rect) {
    lastRect.current = rect
  }
  const place = rect ?? lastRect.current ?? {left: 0, top: 0, width: 0, height: 0}
  const isShown = Boolean(rect)
  return (
    <Box
      sx={{
        position: 'fixed',
        left: place.left,
        top: place.top,
        width: place.width,
        height: place.height,
        overflow: 'hidden',
        borderRadius: `0 0 ${corner} ${corner}`,
        visibility: isShown ? 'visible' : 'hidden',
        pointerEvents: isShown ? 'auto' : 'none',
      }}
      data-testid={`AppFrame-${app.appName}`}
      data-shown={isShown}
    >
      {/* Keyed on the reload count: Reload (AppMenu) replaces the frame. */}
      <AppIFrame key={reloads} itemJson={app}/>
    </Box>
  )
}


/**
 * The slot's box in viewport px, or null while there is no slot, kept in
 * step as the slot resizes (a sheet's height, floating to pinned) and as the
 * window resizes (which is what moves a slot without resizing it: the
 * drawer and the column are against the window's right edge, the sheet its
 * bottom). A layout effect, so the frame is placed before the browser paints
 * the view that opened.
 *
 * @param {HTMLElement|null} el
 * @return {object|null} `{left, top, width, height}`
 */
function useSlotRect(el) {
  const [rect, setRect] = useState(null)
  useLayoutEffect(() => {
    if (!el) {
      setRect(null)
      return undefined
    }
    const measure = () => {
      const box = el.getBoundingClientRect()
      setRect((cur) => (
        (cur && cur.left === box.left && cur.top === box.top && cur.width === box.width && cur.height === box.height) ?
          cur :
          {left: box.left, top: box.top, width: box.width, height: box.height}))
    }
    measure()
    // jsdom has no ResizeObserver; the window's resize still runs there.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [el])
  return rect
}
