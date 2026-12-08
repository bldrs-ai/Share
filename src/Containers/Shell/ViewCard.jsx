import React, {ReactElement, useEffect, useState} from 'react'
import {Box, Paper, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {Close as CloseIcon} from '@mui/icons-material'
import {PANEL_COLUMN_RIGHT} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import ShellIconButton from './ShellIconButton'
import ViewCardBody from './ViewCardBody'
import {appsMode, appsOverlayWidth} from './appsState'
import {PANELS, isLeftColumnPanel, isPanelOn} from './panels'
import {BAR_BOTTOM, BAR_HANG_ATTR} from './presentModeState'
import {useViewMenuEdge} from './viewMenuEdge'
import {
  BAR_INSET,
  PANEL_BUTTON_DESKTOP,
  PANEL_HEADER_PAD_END,
  PANEL_HEADER_HEIGHT_DESKTOP,
  appsDrawerWidthOf,
  barHeights,
} from './shellLayout'


/**
 * The desktop's Cut or Display card (design/new/interface-shell.md §2.3,
 * Slice 4): a card above the bottom bar's right end, opened from the Vision
 * menu, titled, with Close. It stays open while the user works the canvas
 * (adding several planes, dragging one), so unlike a bar dropdown it does
 * not close on a pointer down outside it: Close or Escape inside it closes
 * it, and Escape gives focus back to the Vision eye. It moves left of the
 * right-hand panel stack while one is open, as the mocks' card does, and
 * left of a floating Apps drawer (slice 8; a pinned one already ends main,
 * appsState.js#appsOverlayWidth).
 *
 * Drawn in ShellRoot-Main (`pointer-events: none`), so the card turns them
 * back on for itself. A phone shows the same body as a sheet instead
 * (panels.jsx), which this draws nothing for.
 *
 * While it is open its edge is published for the ViewCube, which moves to
 * its left and back when it closes (Follow-up U; viewMenuEdge.js).
 *
 * In Present mode (slice 9) the card stays open where it is while the bar
 * under it hides: it is placed by the bar's height, and the bar moves by a
 * transform, not a reflow. It hangs from the bottom bar (BAR_HANG_ATTR), so
 * the pointer on it holds a peeked bar.
 *
 * @property {HTMLElement|null} returnFocusEl The Vision eye
 * @return {ReactElement|null}
 */
export default function ViewCard({returnFocusEl}) {
  const theme = useTheme()
  const viewCard = useStore((state) => state.viewCard)
  const setViewCard = useStore((state) => state.setViewCard)
  const panelWidth = useStore((state) => state.panelWidths[PANEL_COLUMN_RIGHT])
  // The pinned tree is the left column's, not in the stack (Follow-up W).
  const isPanelOpen = useStore((state) => state.openPanels.some((id) => isPanelOn(state, id) && !isLeftColumnPanel(id)))
  const appsWidth = useStore((state) => appsOverlayWidth(appsMode(state, false), appsDrawerWidthOf(state)))
  const [card, setCard] = useState(null)
  // The ViewCube moves left of the open card (Follow-up U, #2535).
  useViewMenuEdge(card)

  // Focus moves into the card as it opens, so Escape reaches it after a
  // menu pick too (the menu closing on a pick leaves focus nowhere).
  useEffect(() => {
    if (card && !card.contains(document.activeElement)) {
      card.focus()
    }
  }, [card, viewCard])

  // A native listener, not a React onKeyDown: Cut and Display's rows are
  // React children of ViewTools portalled into this card, and React's
  // synthetic events bubble along the React tree, so a key pressed on a
  // hosted row would never reach a handler on the card. A control that used
  // Escape itself (defaultPrevented) keeps it.
  useEffect(() => {
    if (!card) {
      return undefined
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.stopPropagation()
        event.preventDefault()
        setViewCard(null)
        returnFocusEl?.focus({preventScroll: true})
      }
    }
    card.addEventListener('keydown', onKeyDown)
    return () => card.removeEventListener('keydown', onKeyDown)
  }, [card, setViewCard, returnFocusEl])

  if (!viewCard) {
    return null
  }
  // The phone sheet's title too (panels.jsx), the mocks' `popTitles`.
  const title = PANELS[viewCard].title
  const close = () => setViewCard(null)
  return (
    <Paper
      ref={setCard}
      component='section'
      aria-label={title}
      tabIndex={-1}
      elevation={3}
      sx={{
        'position': 'absolute',
        'bottom': barHeights(false).bottom + BAR_INSET,
        'right': isPanelOpen ? `calc(${appsWidth + panelWidth}px + ${theme.spacing(2)})` : appsWidth + BAR_INSET,
        'pointerEvents': 'auto',
        'maxHeight': `calc(100% - ${barHeights(false).top + barHeights(false).bottom + (4 * BAR_INSET)}px)`,
        'display': 'flex',
        'flexDirection': 'column',
        'boxSizing': 'border-box',
        'overflow': 'hidden',
        'backgroundColor': theme.palette.secondary.workspacePaper,
        'border': `1px solid ${theme.palette.secondary.workspaceBorder}`,
        'borderRadius': `${theme.shape.borderRadius}px`,
        '&:focus': {outline: 'none'},
      }}
      {...{[BAR_HANG_ATTR]: BAR_BOTTOM}}
      data-testid={`ViewCard-${viewCard}`}
    >
      <Box
        sx={{
          flex: '0 0 auto',
          display: 'flex',
          alignItems: 'center',
          minHeight: PANEL_HEADER_HEIGHT_DESKTOP,
          pl: 1.5,
          pr: PANEL_HEADER_PAD_END,
        }}
      >
        <Typography
          variant='body1'
          component='h2'
          noWrap
          sx={{flex: '1 1 auto', minWidth: 0, fontWeight: 'fontWeightMedium'}}
        >
          {title}
        </Typography>
        <ShellIconButton label={`Close ${title}`} onClick={close} size={PANEL_BUTTON_DESKTOP}>
          <CloseIcon sx={{fontSize: theme.typography.body1.fontSize}}/>
        </ShellIconButton>
      </Box>
      <Box sx={{flex: '1 1 auto', minHeight: 0, overflow: 'auto'}}>
        <ViewCardBody card={viewCard}/>
      </Box>
    </Paper>
  )
}

