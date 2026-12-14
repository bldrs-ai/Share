import React, {ReactElement, useEffect, useRef, useState} from 'react'
import {Box, Paper} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import useStore from '../../store/useStore'
import {SHEET_FULL, VIEW_CARD_CUT, VIEW_CARD_DISPLAY} from '../../store/ShellSlice'
import PanelHeader from './PanelHeader'
import {SHEET_DRAG_CLOSE, panelSheetDragOutcome, panelSheetDragStyle, usePanelClose, usePanelEscape} from './panelClose'
import {PANELS, isLeftColumnPanel, isPanelOn} from './panels'
import {SHEET_HALF_HEIGHT, SHELL_MOTION_MS} from './shellLayout'
import {useViewMenuEdge} from './viewMenuEdge'


/**
 * The phone's panel host (design/new/interface-shell.md §2.4, Slice 2; the
 * Mobile board's sheet): one bottom sheet, at 46% or the full height of the
 * panel slot (between the bars), showing the newest open panel. ShellSlice
 * keeps a phone to one open panel; a desktop resized down to a phone shows
 * the newest of the several it had.
 *
 * Under the sheet's handle, the shared header with Full/Half height and
 * Close. The handle and the header are a drag target: up for full, down
 * for half, and down from half to close (Follow-up AH, #2596). Escape
 * closes it too. The header's buttons are the keyboard's and a screen
 * reader's way to each.
 *
 * @return {ReactElement|null}
 */
export default function PanelSheet() {
  // The newest panel the host would draw: a disabled tenant is skipped, so
  // it doesn't hide an older enabled one behind an empty sheet.
  // The left column's pinned tree (Follow-up X, #2552) is a desktop's
  // only: a phone keeps its sheets, and nothing is pinned there.
  const shown = useStore((state) => state.openPanels.filter((id) => isPanelOn(state, id) && !isLeftColumnPanel(id)).at(-1))
  return shown ? <Sheet key={shown} id={shown}/> : null
}


// The view menu's sheets: the ViewCube moves up above them (Follow-up U,
// #2535; Components/ViewCube/viewCubePlacement.js).
const VIEW_MENU_SHEETS = new Set([VIEW_CARD_CUT, VIEW_CARD_DISPLAY])


/**
 * What a drag starting on it leaves alone: the header's buttons keep their
 * taps and clicks.
 */
const NOT_A_DRAG = 'button, a, input, textarea, select, [role="slider"]'


/**
 * One sheet. Its grab bar and header row are one drag target (Follow-up
 * AH, #2596): the sheet follows the pointer, and a release past the
 * threshold closes it from half height, halves it from full height, or
 * makes it full from half height (panelClose.js#panelSheetDragOutcome); a
 * shorter drag snaps back. Pointer events with capture, so a finger that
 * leaves the bar is still followed; `touch-action: none` on that target
 * only, so the body keeps its own scroll. The header's buttons are not
 * drag starts, and stay the keyboard's and a screen reader's way to the
 * same ends (the bar itself is hidden from assistive tech).
 *
 * Escape inside the sheet closes it (panelClose.js#usePanelEscape), after
 * whatever is open inside has taken its own. The sheet takes focus as it
 * opens, unless something in it already did (the Apps search, the chat's
 * input), so that Escape reaches it without a click first. A swipe, Escape
 * and the header's Close are one close (panelClose.js#usePanelClose).
 *
 * @property {string} id The registry id of the panel shown
 * @return {ReactElement|null}
 */
function Sheet({id}) {
  const theme = useTheme()
  const {title, render, isEnabled} = PANELS[id]
  const isOn = useStore(isEnabled)
  const sheetHeight = useStore((state) => state.sheetHeight)
  const setSheetHeight = useStore((state) => state.setSheetHeight)
  // The drag under way: its pointer and where it started. A ref, read by
  // the pointer handlers; `dragDy` is what the render follows.
  const drag = useRef(null)
  const [dragDy, setDragDy] = useState(null)
  const [sheetEl, setSheetEl] = useState(null)
  useViewMenuEdge(VIEW_MENU_SHEETS.has(id) && isOn ? sheetEl : null)
  const close = usePanelClose(id, sheetEl)
  usePanelEscape(sheetEl, close)
  useEffect(() => {
    if (sheetEl && !sheetEl.contains(document.activeElement)) {
      sheetEl.focus({preventScroll: true})
    }
  }, [sheetEl])
  if (!isOn) {
    return null
  }

  const onPointerDown = (event) => {
    if (event.button !== 0 || event.target.closest?.(NOT_A_DRAG)) {
      return
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.current = {pointerId: event.pointerId, startY: event.clientY}
    setDragDy(0)
  }
  const onPointerMove = (event) => {
    if (drag.current?.pointerId === event.pointerId) {
      setDragDy(event.clientY - drag.current.startY)
    }
  }
  const onPointerUp = (event) => {
    if (drag.current?.pointerId !== event.pointerId) {
      return
    }
    const outcome = panelSheetDragOutcome(sheetHeight, event.clientY - drag.current.startY)
    drag.current = null
    setDragDy(null)
    if (outcome === SHEET_DRAG_CLOSE) {
      close()
    } else if (outcome) {
      setSheetHeight(outcome)
    }
  }
  const onPointerCancel = () => {
    drag.current = null
    setDragDy(null)
  }
  const isDragging = dragDy !== null
  const dragStyle = panelSheetDragStyle(sheetHeight, dragDy ?? 0, SHEET_HALF_HEIGHT)
  const radius = `${theme.shape.borderRadius}px`
  return (
    <Paper
      ref={setSheetEl}
      component='section'
      role='region'
      aria-label={title}
      tabIndex={-1}
      elevation={3}
      sx={{
        'position': 'absolute',
        'left': 0,
        'right': 0,
        'bottom': 0,
        'height': dragStyle.height ?? (sheetHeight === SHEET_FULL ? '100%' : SHEET_HALF_HEIGHT),
        'transform': dragStyle.transform,
        'boxSizing': 'border-box',
        'display': 'flex',
        'flexDirection': 'column',
        'overflow': 'hidden',
        'pointerEvents': 'auto',
        'backgroundColor': theme.palette.secondary.workspacePaper,
        'borderTop': `1px solid ${theme.palette.secondary.workspaceBorder}`,
        'borderRadius': `${radius} ${radius} 0 0`,
        // The sheet itself takes focus only to hear Escape; it is not a
        // control, so it draws no ring.
        '&:focus': {outline: 'none'},
        // Followed at once while dragged; the snap back or to a height is
        // the shell's motion, none under reduced motion.
        'transition': isDragging ? 'none' : theme.transitions.create(['height', 'transform'], {
          duration: SHELL_MOTION_MS,
          easing: theme.transitions.easing.easeInOut,
        }),
        '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
      }}
      data-testid='PanelSheet'
      data-panel={id}
      data-sheet-height={sheetHeight}
      data-dragging={isDragging}
    >
      <Box
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        sx={{
          flex: '0 0 auto',
          touchAction: 'none',
          // No text selection on the drag target: a drag that selected the
          // title would make the next one drag the selection, which the
          // browser starts as a native drag and cancels the pointer for.
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
        }}
        data-testid='PanelSheet-DragArea'
      >
        <Box
          aria-hidden='true'
          sx={{display: 'flex', justifyContent: 'center', py: '6px'}}
          data-testid='PanelSheet-Handle'
        >
          <Box
            sx={{
              width: '40px',
              height: '4px',
              borderRadius: radius,
              backgroundColor: theme.palette.action.disabled,
            }}
          />
        </Box>
        <PanelHeader id={id} title={title} isPinned={false} isMinimized={false} onClose={close}/>
      </Box>
      <Box sx={{flex: '1 1 auto', minHeight: 0, overflow: 'auto'}}>
        {render()}
      </Box>
    </Paper>
  )
}
