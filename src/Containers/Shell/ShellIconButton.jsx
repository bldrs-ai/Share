import React, {ReactElement, forwardRef} from 'react'
import {IconButton} from '@mui/material'
import {useTheme} from '@mui/material/styles'


/**
 * The shell's one icon button (design/new/interface-shell.md §3.1, §3.4): a
 * real button with an `aria-label` (also its tooltip, via `title`), the
 * theme's radius, the accent focus ring on keyboard focus (the mocks'
 * ring), and the Active stage's selected wash while `isActive`. When
 * `isPressed` is given it is a toggle and says so with `aria-pressed`.
 * Forwards its ref to the button, for a dropdown to hang from
 * (BarDropdown).
 *
 * @property {string} label The accessible name and tooltip
 * @property {Function} onClick Called on click, Enter or Space
 * @property {number} size Its width and height in px; 44 on a phone
 * @property {boolean} [isActive] Its panel or tool is open
 * @property {boolean} [isPressed] For a toggle, whether it is on
 * @property {ReactElement} children The icon
 * @return {ReactElement}
 */
const ShellIconButton = forwardRef(function ShellIconButton({
  label,
  onClick,
  size,
  isActive = false,
  isPressed,
  children,
  sx = {},
  ...props
}, ref) {
  const theme = useTheme()
  return (
    <IconButton
      ref={ref}
      aria-label={label}
      title={label}
      aria-pressed={isPressed}
      onClick={onClick}
      disableFocusRipple
      sx={{
        'width': size,
        'height': size,
        'flex': '0 0 auto',
        'borderRadius': `${theme.shape.borderRadius}px`,
        'backgroundColor': isActive ? theme.palette.secondary.selected : 'transparent',
        '&:hover': {
          backgroundColor: isActive ? theme.palette.secondary.selected : theme.palette.action.hover,
        },
        '&.Mui-focusVisible': {
          outline: `2px solid ${theme.palette.accent.main}`,
          outlineOffset: '-2px',
        },
        ...sx,
      }}
      {...props}
    >
      {children}
    </IconButton>
  )
})


export default ShellIconButton
