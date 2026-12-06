import React, {ReactElement} from 'react'
import {useTheme} from '@mui/material/styles'
import ShellIconButton from '../../Containers/Shell/ShellIconButton'


/**
 * The new shell's filled accent button in a Notes composer (design/new/
 * interface-shell.md, "Follow-up B"): the mocks' blue square at the end of
 * the composer. Two uses: the blue + that starts a new issue (the owner's
 * change to the mock, which drew a send there), and a comment composer's
 * send. ShellIconButton's label, focus ring and radius, on the theme's
 * accent fill.
 *
 * @property {string} label The accessible name and tooltip
 * @property {Function} onClick Called on click, Enter or Space
 * @property {number} size Its width and height in px; 44 on a phone
 * @property {boolean} [isDisabled] Greyed and inert, e.g. nothing typed yet
 * @property {ReactElement} children The icon
 * @return {ReactElement}
 */
export default function NoteAccentButton({label, onClick, size, isDisabled = false, children, ...props}) {
  const theme = useTheme()
  return (
    <ShellIconButton
      label={label}
      onClick={onClick}
      size={size}
      disabled={isDisabled}
      sx={{
        'backgroundColor': theme.palette.accent.main,
        'color': theme.palette.accent.contrastText,
        '&:hover': {backgroundColor: theme.palette.accent.dark},
        '&.Mui-disabled': {
          backgroundColor: theme.palette.action.disabledBackground,
          color: theme.palette.action.disabled,
        },
      }}
      {...props}
    >
      {children}
    </ShellIconButton>
  )
}
