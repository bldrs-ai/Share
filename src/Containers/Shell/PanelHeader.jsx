import React, {ReactElement} from 'react'
import {Box, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  Close as CloseIcon,
  CropSquare as RestoreIcon,
  PushPin as PinnedIcon,
  PushPinOutlined as PinIcon,
  Remove as MinimizeIcon,
  UnfoldLess as HalfHeightIcon,
  UnfoldMore as FullHeightIcon,
} from '@mui/icons-material'
import {useIsMobile} from '../../Components/Hooks'
import useStore from '../../store/useStore'
import {SHEET_FULL, SHEET_HALF} from '../../store/ShellSlice'
import ShellIconButton from './ShellIconButton'
import {PANELS} from './panels'
import {PANEL_BUTTON_DESKTOP, PANEL_HEADER_HEIGHT_DESKTOP, TOUCH_TARGET} from './shellLayout'


/**
 * One header for every panel (design/new/interface-shell.md §2.4; the
 * mocks' `heads`): the title and two buttons.
 * - Floating (desktop): Pin, Close. The header carries the selected wash.
 * - Pinned (desktop): Minimize or Restore, Unpin. On the workspace paper,
 *   set off from the body by the edge hairline.
 * - A phone sheet: Full height or Half height, Close, 44px each.
 * A tenant's own buttons (its `actions` in panels.jsx: the chat's
 * Settings, Follow-up A) come first, at the header's button size.
 * The buttons act on store/ShellSlice.js by `id`; a panel's own visibility
 * flag follows through usePanelSync.
 *
 * @property {string} id The panel's registry id
 * @property {string} title The header's title, and the Close/Pin labels' noun
 * @property {boolean} isPinned In the pinned column (ignored on a phone)
 * @property {boolean} isMinimized Collapsed to this header (pinned only)
 * @property {Function} [onClose] The host's close (panelClose.js
 *   #usePanelClose), shared with a sheet's swipe and Escape so all three
 *   do the same; ShellSlice's `closePanel` alone when not given
 * @return {ReactElement}
 */
export default function PanelHeader({id, title, isPinned, isMinimized, onClose}) {
  const isMobile = useIsMobile()
  const theme = useTheme()
  const sheetHeight = useStore((state) => state.sheetHeight)
  const closePanel = useStore((state) => state.closePanel)
  const pinPanel = useStore((state) => state.pinPanel)
  const unpinPanel = useStore((state) => state.unpinPanel)
  const toggleMinimized = useStore((state) => state.toggleMinimized)
  const setSheetHeight = useStore((state) => state.setSheetHeight)

  const size = isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP
  const iconSx = {fontSize: isMobile ? theme.typography.h5.fontSize : theme.typography.body1.fontSize}
  const close = (
    <ShellIconButton label={`Close ${title}`} onClick={onClose ?? (() => closePanel(id))} size={size}>
      <CloseIcon sx={iconSx}/>
    </ShellIconButton>
  )
  let buttons
  if (isMobile) {
    const isFull = sheetHeight === SHEET_FULL
    buttons = (
      <>
        <ShellIconButton
          label={isFull ? 'Half height' : 'Full height'}
          isPressed={isFull}
          onClick={() => setSheetHeight(isFull ? SHEET_HALF : SHEET_FULL)}
          size={size}
        >
          {isFull ? <HalfHeightIcon sx={iconSx}/> : <FullHeightIcon sx={iconSx}/>}
        </ShellIconButton>
        {close}
      </>
    )
  } else if (isPinned) {
    buttons = (
      <>
        <ShellIconButton
          label={`${isMinimized ? 'Restore' : 'Minimize'} ${title}`}
          onClick={() => toggleMinimized(id)}
          size={size}
        >
          {isMinimized ? <RestoreIcon sx={iconSx}/> : <MinimizeIcon sx={iconSx}/>}
        </ShellIconButton>
        <ShellIconButton label={`Unpin ${title}`} isPressed onClick={() => unpinPanel(id)} size={size}>
          <PinnedIcon sx={iconSx}/>
        </ShellIconButton>
      </>
    )
  } else {
    buttons = (
      <>
        <ShellIconButton label={`Pin ${title}`} onClick={() => pinPanel(id)} size={size}>
          <PinIcon sx={iconSx}/>
        </ShellIconButton>
        {close}
      </>
    )
  }

  let backgroundColor = theme.palette.secondary.selected
  if (isMobile) {
    backgroundColor = 'transparent'
  } else if (isPinned) {
    backgroundColor = theme.palette.secondary.workspacePaper
  }
  return (
    <Box
      sx={{
        flex: '0 0 auto',
        display: 'flex',
        alignItems: 'center',
        gap: '2px',
        boxSizing: 'border-box',
        minHeight: isMobile ? TOUCH_TARGET : PANEL_HEADER_HEIGHT_DESKTOP,
        pl: 2,
        pr: isMobile ? '2px' : '6px',
        backgroundColor,
        ...((isPinned && !isMobile) ? {borderBottom: `1px solid ${theme.palette.secondary.workspaceEdge}`} : {}),
      }}
      data-testid={`PanelHeader-${id}`}
    >
      <Typography
        variant='body1'
        component='h2'
        noWrap
        sx={{flex: '1 1 auto', minWidth: 0, fontWeight: 'fontWeightMedium'}}
      >
        {title}
      </Typography>
      {PANELS[id]?.actions?.(size)}
      {buttons}
    </Box>
  )
}
