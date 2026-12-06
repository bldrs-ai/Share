import React, {ReactElement, useEffect, useState} from 'react'
import {Box, Paper, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {Close as CloseIcon} from '@mui/icons-material'
import {PANEL_COLUMN_RIGHT} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import ShellIconButton from './ShellIconButton'
import ViewCardBody from './ViewCardBody'
import {PANELS, isPanelOn} from './panels'
import {BAR_INSET, PANEL_BUTTON_DESKTOP, PANEL_HEADER_HEIGHT_DESKTOP, barHeights} from './shellLayout'


/**
 * The desktop's Cut or Display card (design/new/interface-shell.md §2.3,
 * Slice 4): a card above the bottom bar's right end, opened from the Vision
 * menu, titled, with Close. It stays open while the user works the canvas
 * (adding several planes, dragging one), so unlike a bar dropdown it does
 * not close on a pointer down outside it: Close or Escape inside it closes
 * it, and Escape gives focus back to the Vision eye. It moves left of the
 * right-hand panel stack while one is open, as the mocks' card does.
 *
 * Drawn in ShellRoot-Main (`pointer-events: none`), so the card turns them
 * back on for itself. A phone shows the same body as a sheet instead
 * (panels.jsx), which this draws nothing for.
 *
 * @property {HTMLElement|null} returnFocusEl The Vision eye
 * @return {ReactElement|null}
 */
export default function ViewCard({returnFocusEl}) {
  const theme = useTheme()
  const viewCard = useStore((state) => state.viewCard)
  const setViewCard = useStore((state) => state.setViewCard)
  const panelWidth = useStore((state) => state.panelWidths[PANEL_COLUMN_RIGHT])
  const isPanelOpen = useStore((state) => state.openPanels.some((id) => isPanelOn(state, id)))
  const [card, setCard] = useState(null)

  // Focus moves into the card as it opens, so Escape reaches it after a
  // menu pick too (the menu closing on a pick leaves focus nowhere).
  useEffect(() => {
    if (card && !card.contains(document.activeElement)) {
      card.focus()
    }
  }, [card, viewCard])

  if (!viewCard) {
    return null
  }
  // The phone sheet's title too (panels.jsx), the mocks' `popTitles`.
  const title = PANELS[viewCard].title
  const close = () => setViewCard(null)
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      event.preventDefault()
      close()
      returnFocusEl?.focus()
    }
  }
  return (
    <Paper
      ref={setCard}
      component='section'
      aria-label={title}
      tabIndex={-1}
      elevation={3}
      onKeyDown={onKeyDown}
      sx={{
        'position': 'absolute',
        'bottom': barHeights(false).bottom + BAR_INSET,
        'right': isPanelOpen ? `calc(${panelWidth}px + ${theme.spacing(2)})` : BAR_INSET,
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
      data-testid={`ViewCard-${viewCard}`}
    >
      <Box
        sx={{
          flex: '0 0 auto',
          display: 'flex',
          alignItems: 'center',
          minHeight: PANEL_HEADER_HEIGHT_DESKTOP,
          pl: 1.5,
          pr: '6px',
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

