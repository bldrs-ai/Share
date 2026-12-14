import React, {ReactElement, useRef, useState} from 'react'
import {Box, Paper} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import useStore from '../../store/useStore'
import {
  CHAT_WIDTH_DEFAULT,
  CHAT_WIDTH_MIN,
  PANEL_COLUMN_CHAT,
  PANEL_COLUMN_RIGHT,
  PANEL_WIDTH_MAX,
  PANEL_WIDTH_MIN,
} from '../../store/ShellSlice'
import PanelHeader from './PanelHeader'
import SplitHandle from './SplitHandle'
import {usePanelClose, usePanelEscape} from './panelClose'
import {PANELS, isLeftColumnPanel} from './panels'
import {PANEL_FLOAT_MARGIN, columnHeightOf, floatReserve, lowerMinOf, rightSplitOf, splitTopOf} from './panelSplit'
import {
  PANEL_HEADER_HEIGHT_DESKTOP,
  PANEL_SPLIT_MIN_HEIGHT,
  RESIZE_HANDLE_WIDTH,
  RESIZE_STEP,
  barHeights,
} from './shellLayout'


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
 * Two or more pinned panels open at once split the column (Follow-up X,
 * #2552; panelSplit.js#rightSplitOf): the first is as tall as the split
 * says and the rest share what is left, with a grab handle on the border
 * between them (SplitHandle). One pinned panel alone keeps its content's
 * height, as before.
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
  const storedSplit = useStore((state) => state.panelSplits[PANEL_COLUMN_RIGHT])
  const vh = useStore((state) => state.vh)
  // One list, one parent, keyed by id: pinning, unpinning, minimizing and
  // restoring only change a panel's props and its place in this order, so
  // React moves its element instead of unmounting it and the tenant keeps
  // its local state (a half-typed note, a chat draft). Two arrays, or a
  // body that stops rendering while minimized, would remount it. The sort is
  // stable: pinned first, each group in the order opened.
  const isPinnedId = (id) => pinnedPanels.includes(id)
  // A phone-only tenant (the chat and Apps, each drawn on a desktop as its
  // own frame or drawer) is never drawn here, even for the frame in which a
  // phone's sheet carried over a resize is still open
  // (ShellMounts#DesktopChatSync and #DesktopAppsSync close it).
  // The pinned tree is the left column's (LeftPanelHost.jsx).
  const shown = openPanels.filter((id) => PANELS[id] && !PANELS[id].isPhoneOnly && !isLeftColumnPanel(id))
  const stack = [...shown.filter(isPinnedId), ...shown.filter((id) => !isPinnedId(id))]
  const lastPinned = stack.filter(isPinnedId).at(-1)
  // Only panels the host draws take part: a disabled tenant draws nothing.
  // A string, so the selector's value compares equal while nothing changed.
  const enabledIds = useStore((state) => Object.keys(PANELS).filter((id) => PANELS[id].isEnabled(state)).join(' '))
  const drawnPinned = stack.filter((id) => isPinnedId(id) && enabledIds.split(' ').includes(id))
  const split = rightSplitOf(drawnPinned, minimizedPanels)
  // The split's column is the slot's height less what else sits in it: the
  // minimized pinned panels' headers, and room for the floating panels
  // drawn under the column (panelSplit.js#floatReserve), which a border at
  // its limit would otherwise push under the bottom bar.
  const minimizedCount = drawnPinned.filter((id) => minimizedPanels.includes(id)).length
  const floatingCount = stack.filter((id) => !isPinnedId(id) && enabledIds.split(' ').includes(id)).length
  const splitColumn = Math.max(0, columnHeightOf(vh, barHeights(false)) -
    (minimizedCount * PANEL_HEADER_HEIGHT_DESKTOP) - (split ? floatReserve(floatingCount) : 0))
  // Every open panel under the border needs its least, so with three
  // pinned the border stops two minimums short of the column's foot.
  const lowerCount = split ? split.lower.length : 1
  const splitTop = split ? splitTopOf(storedSplit, splitColumn, lowerCount) : null
  // In a short window the column is shared out evenly, and the lower
  // panels' floor drops with it (panelSplit.js#lowerMinOf).
  const lowerMin = split ? lowerMinOf(splitColumn, splitTop, lowerCount) : undefined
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
      {stack.map((id) => (
        <HostedPanel
          key={id}
          id={id}
          width={width}
          isPinned={isPinnedId(id)}
          isMinimized={isPinnedId(id) && minimizedPanels.includes(id)}
          isLastPinned={id === lastPinned}
          {...(split && id === split.upper ? {
            height: splitTop,
            splitHandle: (
              <SplitHandle
                column={PANEL_COLUMN_RIGHT}
                value={splitTop}
                columnHeight={splitColumn}
                lowerCount={lowerCount}
                label={`Resize ${PANELS[id].title} and ${PANELS[split.lower[0]].title}`}
              />
            ),
          } : {})}
          isFill={Boolean(split && split.lower.includes(id))}
          fillMinHeight={lowerMin}
        />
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
 * @property {number} [height] The panel's height in px, as the upper panel
 *   of a split (Follow-up X, #2552); its content's height otherwise
 * @property {boolean} [isFill] Under a split: share what the column has
 *   left, down to the split's least
 * @property {number} [fillMinHeight] The least height in px of a panel
 *   under a split (panelSplit.js#lowerMinOf); PANEL_SPLIT_MIN_HEIGHT when
 *   not given
 * @property {ReactElement} [splitHandle] The split's handle, drawn along
 *   the panel's foot (SplitHandle.jsx)
 * @property {string} [side] 'right' (the right-hand stack) or 'left' (the
 *   left column, LeftPanelHost.jsx): which edge is the column's inner
 *   edge, with the hairline and the width handle
 * @property {object} [bodyProps] Passed to the tenant's `render`: the left
 *   column's tree needs the shell's selection and path prefix
 * @return {ReactElement|null}
 */
export function HostedPanel({
  id, width, isPinned, isMinimized, isLastPinned = false,
  height, isFill = false, fillMinHeight = PANEL_SPLIT_MIN_HEIGHT, splitHandle = null, side = 'right', bodyProps,
}) {
  const theme = useTheme()
  const {title, render, isEnabled} = PANELS[id]
  const isOn = useStore(isEnabled)
  const [paper, setPaper] = useState(null)
  // The header's Close and, floating, Escape inside the panel are one close
  // (panelClose.js; Follow-up AH, #2596). A pinned panel is a column beside
  // the model and takes no Escape, as the pinned Apps column takes none;
  // Minimize and Unpin are its ways out.
  const close = usePanelClose(id, paper)
  usePanelEscape(paper, isPinned ? null : close)
  if (!isOn) {
    return null
  }
  const radius = `${theme.shape.borderRadius}px`
  const edge = `1px solid ${theme.palette.secondary.workspaceBorder}`
  const isLeft = side === 'left'
  let flex = '0 1 auto'
  if (height !== undefined) {
    flex = '0 0 auto'
  } else if (isFill) {
    flex = '1 1 0'
  }
  return (
    <Paper
      ref={setPaper}
      component='section'
      role='region'
      aria-label={title}
      tabIndex={-1}
      elevation={isPinned ? 0 : 3}
      sx={{
        position: 'relative',
        pointerEvents: 'auto',
        flex,
        height,
        minHeight: isFill ? fillMinHeight : PANEL_HEADER_HEIGHT_DESKTOP,
        width,
        maxWidth: (theme_) => `calc(100vw - ${theme_.spacing(2)})`,
        maxHeight: (theme_) => (isPinned ? '100%' : `calc(100% - ${theme_.spacing(2)})`),
        m: isPinned ? 0 : `${PANEL_FLOAT_MARGIN}px`,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        backgroundColor: theme.palette.secondary.workspacePaper,
        // Focusable only so Escape in a text field can leave it for the
        // panel (panelClose.js#usePanelEscape); not a control, no ring.
        outline: 'none',
        ...(isPinned ? {
          [isLeft ? 'borderRight' : 'borderLeft']: edge,
          borderBottom: edge,
          borderRadius: isLastPinned ? (isLeft ? `0 0 ${radius} 0` : `0 0 0 ${radius}`) : 0,
        } : {
          border: edge,
          borderRadius: radius,
        }),
      }}
      data-testid={`HostedPanel-${id}`}
      data-pinned={isPinned}
      data-minimized={isMinimized}
    >
      <PanelHeader id={id} title={title} isPinned={isPinned} isMinimized={isMinimized} onClose={close}/>
      {/* Hidden, not unmounted, while minimized: the tenant keeps its state. */}
      <Box hidden={isMinimized} sx={{flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: isMinimized ? 'none' : 'block'}}>
        {render(bodyProps)}
      </Box>
      {isLeft ? (
        // The left column's one width is the chat's (ShellSlice
        // PANEL_COLUMN_LEFT), sized from its right edge as the chat's is.
        <ResizeHandle
          title={title}
          column={PANEL_COLUMN_CHAT}
          edge='right'
          defaultWidth={CHAT_WIDTH_DEFAULT}
          minWidth={CHAT_WIDTH_MIN}
        />
      ) : (
        <ResizeHandle title={title}/>
      )}
      {splitHandle}
    </Paper>
  )
}


/**
 * A panel's resize handle: by default the right-hand stack's, on a panel's
 * left edge (the mocks' `resizer` with `sign` -1), where dragging it, or
 * focusing it and pressing Left, widens by RESIZE_STEP and Right narrows.
 * The chat (slice 7, ChatPanel.jsx) puts one on its right edge for its own
 * column (`column`, `edge: 'right'`), where the keys and the drag run the
 * other way. The Sessions drawer (right edge) and the Apps drawer (left
 * edge) put one on theirs for their own widths (Follow-up I, #2506). A
 * focusable separator (a `div`: a button can't carry the role) that
 * reports its width to assistive tech; ShellSlice clamps the width.
 *
 * Only the keys it handles are taken, on its own element (no global
 * listener, §3.4); every other key goes on as before.
 *
 * @property {string} title The panel's title, for the handle's name
 * @property {string} [column] The `panelWidths` key it sizes
 * @property {string} [edge] 'left' (the right-hand stack's) or 'right'
 * @property {number} [defaultWidth] The width while `panelWidths` has none
 *   for `column` yet
 * @property {number} [minWidth] The narrowest the store lets `column` be,
 *   for assistive tech (the chat's is CHAT_WIDTH_MIN)
 * @property {number} [maxWidth] The widest `column` may be
 * @property {boolean} [hasOwnLimits] Clamp to `minWidth` and `maxWidth`
 *   rather than the store's panel clamp: the Sessions and Apps drawers'
 *   handles (Follow-up I, #2506), whose limits are shellLayout.js's
 * @property {object} [sx] More style, merged last (the Apps drawer raises
 *   its handle over the app frame laid over its body, AppFrames.jsx)
 * @return {ReactElement}
 */
export function ResizeHandle({
  title, column = PANEL_COLUMN_RIGHT, edge = 'left', defaultWidth, minWidth = PANEL_WIDTH_MIN,
  maxWidth = PANEL_WIDTH_MAX, hasOwnLimits = false, sx,
}) {
  const theme = useTheme()
  const width = useStore((state) => state.panelWidths[column] ?? defaultWidth)
  // +1 where moving the handle right widens the panel (a right edge).
  const sign = edge === 'right' ? 1 : -1
  const setPanelWidthInStore = useStore((state) => state.setPanelWidth)
  const setPanelWidth = (id, px) => setPanelWidthInStore(id, px, hasOwnLimits ? {min: minWidth, max: maxWidth} : undefined)
  // The drag's start, while the pointer is down.
  const drag = useRef(null)

  const onPointerDown = (event) => {
    // Primary button only: a right or middle press must not start a drag.
    if (event.button !== 0) {
      return
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.current = {x: event.clientX, width}
  }
  const onPointerMove = (event) => {
    if (drag.current) {
      // On a left edge moving it left widens the panel; on a right edge, right.
      setPanelWidth(column, drag.current.width + (sign * (event.clientX - drag.current.x)))
    }
  }
  const onPointerEnd = () => {
    drag.current = null
  }
  const onKeyDown = (event) => {
    const steps = {ArrowLeft: -sign * RESIZE_STEP, ArrowRight: sign * RESIZE_STEP}
    if (event.key in steps) {
      event.preventDefault()
      setPanelWidth(column, width + steps[event.key])
    }
  }
  return (
    // ARIA 1.2's focusable separator (a window splitter) takes the value
    // attributes; the installed jsx-a11y table predates it.
    // eslint-disable-next-line jsx-a11y/role-supports-aria-props
    <Box
      role='separator'
      tabIndex={0}
      aria-orientation='vertical'
      aria-valuenow={width}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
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
        [edge]: 0,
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
        ...sx,
      }}
      data-testid={`ResizeHandle-${title}`}
    />
  )
}
