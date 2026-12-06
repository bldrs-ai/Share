import React, {ReactElement, useRef} from 'react'
import {Box, Paper} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import useStore from '../../store/useStore'
import {PANEL_COLUMN_RIGHT} from '../../store/ShellSlice'
import PanelHeader from './PanelHeader'
import {PANELS} from './panels'
import {PANEL_HEADER_HEIGHT_DESKTOP, RESIZE_HANDLE_WIDTH, RESIZE_STEP} from './shellLayout'


/**
 * The desktop panel host (design/new/interface-shell.md §2.4, Slice 2),
 * drawn in ShellRoot's panel slot, between the bars on the right.
 *
 * One stack down the right edge, all of one width (the mocks' `wRight`,
 * ShellSlice's PANEL_COLUMN_RIGHT): the pinned panels first, flush with
 * the edge and each other as one column, then the floating ones, inset
 * and raised. A minimized pinned panel collapses to its header. Every
 * panel's left edge is a resize handle for the stack.
 *
 * The stack is drawn over the canvas's right edge; the canvas is not
 * resized. CadView keeps the viewer at the window's size on purpose ("Do
 * not resize the 3D canvas when drawers open/resize"), and the viewer only
 * follows window resizes (its renderer and post-processing read the window
 * or the container on `resize`), so narrowing the model area for a pinned
 * column is viewer work, left out of this slice (spec §2.4).
 *
 * The slot is in ShellRoot-Main, which is `pointer-events: none`; this
 * turns them back on for the panels only, so the canvas beside them keeps
 * the pointer.
 *
 * @return {ReactElement}
 */
export default function PanelHost() {
  const openPanels = useStore((state) => state.openPanels)
  const pinnedPanels = useStore((state) => state.pinnedPanels)
  const minimizedPanels = useStore((state) => state.minimizedPanels)
  const width = useStore((state) => state.panelWidths[PANEL_COLUMN_RIGHT])
  const pinned = pinnedPanels.filter((id) => openPanels.includes(id) && PANELS[id])
  const floating = openPanels.filter((id) => !pinnedPanels.includes(id) && PANELS[id])
  return (
    <Box
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        pointerEvents: 'none',
      }}
      data-testid='PanelHost'
    >
      {pinned.map((id, i) => (
        <HostedPanel
          key={id}
          id={id}
          width={width}
          isPinned={true}
          isMinimized={minimizedPanels.includes(id)}
          isLastPinned={i === pinned.length - 1}
        />
      ))}
      {floating.map((id) => (
        <HostedPanel key={id} id={id} width={width} isPinned={false} isMinimized={false}/>
      ))}
    </Box>
  )
}


/**
 * One panel in the stack: the shared header, the tenant's body and the
 * resize handle. Draws nothing while the tenant is disabled
 * (panels.jsx#isEnabled).
 *
 * @property {string} id The panel's registry id
 * @property {number} width The stack's width in px
 * @property {boolean} isPinned In the pinned column
 * @property {boolean} isMinimized Collapsed to its header
 * @property {boolean} [isLastPinned] The column's foot, which takes the
 *   rounded corner
 * @return {ReactElement|null}
 */
function HostedPanel({id, width, isPinned, isMinimized, isLastPinned = false}) {
  const theme = useTheme()
  const {title, render, isEnabled} = PANELS[id]
  const isOn = useStore(isEnabled)
  if (!isOn) {
    return null
  }
  const radius = `${theme.shape.borderRadius}px`
  const edge = `1px solid ${theme.palette.secondary.workspaceBorder}`
  return (
    <Paper
      component='section'
      role='region'
      aria-label={title}
      elevation={isPinned ? 0 : 3}
      sx={{
        position: 'relative',
        pointerEvents: 'auto',
        flex: '0 1 auto',
        minHeight: PANEL_HEADER_HEIGHT_DESKTOP,
        width,
        maxWidth: (theme_) => `calc(100vw - ${theme_.spacing(2)})`,
        maxHeight: (theme_) => (isPinned ? '100%' : `calc(100% - ${theme_.spacing(2)})`),
        m: isPinned ? 0 : 1,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        backgroundColor: theme.palette.secondary.workspacePaper,
        ...(isPinned ? {
          borderLeft: edge,
          borderBottom: edge,
          borderRadius: isLastPinned ? `0 0 0 ${radius}` : 0,
        } : {
          border: edge,
          borderRadius: radius,
        }),
      }}
      data-testid={`HostedPanel-${id}`}
      data-pinned={isPinned}
      data-minimized={isMinimized}
    >
      <PanelHeader id={id} title={title} isPinned={isPinned} isMinimized={isMinimized}/>
      {!isMinimized && (
        <Box sx={{flex: '1 1 auto', minHeight: 0, overflow: 'auto'}}>
          {render()}
        </Box>
      )}
      <ResizeHandle title={title}/>
    </Paper>
  )
}


/**
 * The stack's resize handle, on a panel's left edge (the mocks' `resizer`
 * with `sign` -1): drag it, or focus it and press Left to widen or Right to
 * narrow by RESIZE_STEP. A button, so it is in the Tab order and has a
 * name; ShellSlice clamps the width.
 *
 * Only the keys it handles are taken, on its own element (no global
 * listener, §3.4); every other key goes on as before.
 *
 * @property {string} title The panel's title, for the handle's name
 * @return {ReactElement}
 */
function ResizeHandle({title}) {
  const theme = useTheme()
  const width = useStore((state) => state.panelWidths[PANEL_COLUMN_RIGHT])
  const setPanelWidth = useStore((state) => state.setPanelWidth)
  // The drag's start, while the pointer is down.
  const drag = useRef(null)

  const onPointerDown = (event) => {
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.current = {x: event.clientX, width}
  }
  const onPointerMove = (event) => {
    if (drag.current) {
      // The handle is on the left edge: moving it left widens the stack.
      setPanelWidth(PANEL_COLUMN_RIGHT, drag.current.width - (event.clientX - drag.current.x))
    }
  }
  const onPointerEnd = () => {
    drag.current = null
  }
  const onKeyDown = (event) => {
    const steps = {ArrowLeft: RESIZE_STEP, ArrowRight: -RESIZE_STEP}
    if (event.key in steps) {
      event.preventDefault()
      setPanelWidth(PANEL_COLUMN_RIGHT, width + steps[event.key])
    }
  }
  return (
    <Box
      component='button'
      type='button'
      aria-label={`Resize ${title}`}
      title='Drag, or press Left or Right, to resize'
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
      sx={{
        'position': 'absolute',
        'top': 0,
        'left': 0,
        'width': RESIZE_HANDLE_WIDTH,
        'height': '100%',
        'p': 0,
        'border': 0,
        'background': 'transparent',
        'cursor': 'ew-resize',
        'touchAction': 'none',
        '&:focus-visible': {
          outline: `2px solid ${theme.palette.accent.main}`,
          outlineOffset: '-2px',
        },
      }}
      data-testid={`ResizeHandle-${title}`}
    />
  )
}
