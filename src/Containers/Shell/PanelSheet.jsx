import React, {ReactElement, useRef, useState} from 'react'
import {Box, Paper} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import useStore from '../../store/useStore'
import {SHEET_FULL, SHEET_HALF, VIEW_CARD_CUT, VIEW_CARD_DISPLAY} from '../../store/ShellSlice'
import PanelHeader from './PanelHeader'
import {PANELS, isLeftColumnPanel, isPanelOn} from './panels'
import {SHEET_DRAG_THRESHOLD, SHEET_HALF_HEIGHT, SHELL_MOTION_MS} from './shellLayout'
import {useViewMenuEdge} from './viewMenuEdge'


/**
 * The phone's panel host (design/new/interface-shell.md §2.4, Slice 2; the
 * Mobile board's sheet): one bottom sheet, at 46% or the full height of the
 * panel slot (between the bars), showing the newest open panel. ShellSlice
 * keeps a phone to one open panel; a desktop resized down to a phone shows
 * the newest of the several it had.
 *
 * Under the sheet's handle, the shared header with Full/Half height and
 * Close. The handle is also a drag target, up for full and down for half;
 * it is a pointer shortcut only (hidden from assistive tech), the header's
 * Full height button being its keyboard and screen-reader equivalent.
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
 * @property {string} id The registry id of the panel shown
 * @return {ReactElement|null}
 */
function Sheet({id}) {
  const theme = useTheme()
  const {title, render, isEnabled} = PANELS[id]
  const isOn = useStore(isEnabled)
  const sheetHeight = useStore((state) => state.sheetHeight)
  const setSheetHeight = useStore((state) => state.setSheetHeight)
  const dragY = useRef(null)
  const [sheetEl, setSheetEl] = useState(null)
  useViewMenuEdge(VIEW_MENU_SHEETS.has(id) && isOn ? sheetEl : null)
  if (!isOn) {
    return null
  }

  const onPointerDown = (event) => {
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragY.current = event.clientY
  }
  const onPointerUp = (event) => {
    if (dragY.current === null) {
      return
    }
    const dy = event.clientY - dragY.current
    dragY.current = null
    if (dy <= -SHEET_DRAG_THRESHOLD) {
      setSheetHeight(SHEET_FULL)
    } else if (dy >= SHEET_DRAG_THRESHOLD) {
      setSheetHeight(SHEET_HALF)
    }
  }
  const radius = `${theme.shape.borderRadius}px`
  return (
    <Paper
      ref={setSheetEl}
      component='section'
      role='region'
      aria-label={title}
      elevation={3}
      sx={{
        'position': 'absolute',
        'left': 0,
        'right': 0,
        'bottom': 0,
        'height': sheetHeight === SHEET_FULL ? '100%' : SHEET_HALF_HEIGHT,
        'boxSizing': 'border-box',
        'display': 'flex',
        'flexDirection': 'column',
        'overflow': 'hidden',
        'pointerEvents': 'auto',
        'backgroundColor': theme.palette.secondary.workspacePaper,
        'borderTop': `1px solid ${theme.palette.secondary.workspaceBorder}`,
        'borderRadius': `${radius} ${radius} 0 0`,
        'transition': theme.transitions.create('height', {
          duration: SHELL_MOTION_MS,
          easing: theme.transitions.easing.easeInOut,
        }),
        '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
      }}
      data-testid='PanelSheet'
      data-panel={id}
      data-sheet-height={sheetHeight}
    >
      <Box
        aria-hidden='true'
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          dragY.current = null
        }}
        sx={{flex: '0 0 auto', display: 'flex', justifyContent: 'center', py: '6px', touchAction: 'none'}}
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
      <PanelHeader id={id} title={title} isPinned={false} isMinimized={false}/>
      <Box sx={{flex: '1 1 auto', minHeight: 0, overflow: 'auto'}}>
        {render()}
      </Box>
    </Paper>
  )
}
