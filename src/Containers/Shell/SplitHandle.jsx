import React, {ReactElement, useRef} from 'react'
import {Box} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import useStore from '../../store/useStore'
import {clampSplit, splitKeyStep, splitMax} from './panelSplit'
import {PANEL_SPLIT_MIN_HEIGHT, PRESENT_HANDLE_HEIGHT, PRESENT_HANDLE_WIDTH, RESIZE_HANDLE_WIDTH} from './shellLayout'


/**
 * The grab handle on the border two stacked pinned panels share
 * (design/new/interface-shell.md §2.4, Follow-up X, #2552): drag it, or
 * focus it and press Up or Down (RESIZE_STEP, the width handle's step), to
 * move the border. One component for both columns: the left one's tree
 * over the chat (LeftPanelHost.jsx) and the right one's Properties over
 * Notes (PanelHost.jsx).
 *
 * Drawn inside the upper panel, along its foot, so it sits on the shared
 * border and the panel's `overflow: hidden` doesn't clip it. Its grip is
 * the phone sheet's (PanelSheet.jsx, PRESENT_HANDLE_*), centred, so the
 * border reads as one that moves (the owner's "grabby"). As the width
 * handle (PanelHost.jsx#ResizeHandle) it is ARIA 1.2's focusable
 * separator, horizontal here, reporting the upper panel's height; only the
 * keys it handles are taken, on its own element.
 *
 * @property {string} column The `panelSplits` key it sets
 * @property {number} value The upper panel's height as drawn, px
 * @property {number} columnHeight The column's height, px, for the clamp
 * @property {number} [lowerCount] The open panels under the border, each
 *   kept its least height (panelSplit.js#splitMax); one unless given
 * @property {string} label Its accessible name, naming both panels
 * @return {ReactElement}
 */
export default function SplitHandle({column, value, columnHeight, lowerCount = 1, label}) {
  const theme = useTheme()
  const setPanelSplit = useStore((state) => state.setPanelSplit)
  // The drag's start, while the pointer is down.
  const drag = useRef(null)
  const setTo = (px) => setPanelSplit(column, clampSplit(px, columnHeight, lowerCount))

  const onPointerDown = (event) => {
    // Primary button only, as the width handle.
    if (event.button !== 0) {
      return
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.current = {y: event.clientY, value}
  }
  const onPointerMove = (event) => {
    if (drag.current) {
      setTo(drag.current.value + (event.clientY - drag.current.y))
    }
  }
  const onPointerEnd = () => {
    drag.current = null
  }
  const onKeyDown = (event) => {
    const step = splitKeyStep(event.key)
    if (step !== null) {
      event.preventDefault()
      setTo(value + step)
    }
  }
  return (
    // ARIA 1.2's focusable separator takes the value attributes; the
    // installed jsx-a11y table predates it (PanelHost.jsx#ResizeHandle).
    // eslint-disable-next-line jsx-a11y/role-supports-aria-props
    <Box
      role='separator'
      tabIndex={0}
      aria-orientation='horizontal'
      aria-valuenow={value}
      aria-valuemin={PANEL_SPLIT_MIN_HEIGHT}
      aria-valuemax={splitMax(columnHeight, lowerCount)}
      aria-label={label}
      title='Drag, or press Up or Down, to resize'
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
      sx={{
        'position': 'absolute',
        'left': 0,
        'right': 0,
        'bottom': 0,
        'height': RESIZE_HANDLE_WIDTH,
        // Over the width handle where the two meet at the column's corner.
        'zIndex': 1,
        'cursor': 'ns-resize',
        'touchAction': 'none',
        'display': 'flex',
        'alignItems': 'center',
        'justifyContent': 'center',
        '&:focus-visible': {
          outline: `2px solid ${theme.palette.accent.main}`,
          outlineOffset: '-2px',
        },
      }}
      data-testid={`SplitHandle-${column}`}
    >
      <Box
        aria-hidden='true'
        sx={{
          width: PRESENT_HANDLE_WIDTH,
          height: PRESENT_HANDLE_HEIGHT,
          borderRadius: `${theme.shape.borderRadius}px`,
          backgroundColor: theme.palette.action.disabled,
        }}
      />
    </Box>
  )
}
