import React, {ReactElement, forwardRef} from 'react'
import {IconButton} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {CAPSULE_CONTROL_CLASS} from './Capsule'
import {shellIconSize} from './shellLayout'


/**
 * The shell's one icon button (design/new/interface-shell.md §3.1, §3.4): a
 * real button with an `aria-label` (also its tooltip, via `title`), the
 * theme's radius, the accent focus ring on keyboard focus (the mocks'
 * ring), and the Active stage's selected wash while `isActive`. When
 * `isPressed` is given it is a toggle and says so with `aria-pressed`.
 * Forwards its ref to the button, for a dropdown to hang from
 * (BarDropdown).
 *
 * Its icon is sized and inked here, per control group (Follow-up A, #2484):
 * the mocks' glyph for its size (shellLayout.js#shellIconSize) in the
 * theme's `action.active` ink, which is the mocks' icon colour in Day and
 * the matching one in Night. Most of the shell's icons carry the global
 * `.icon-share` class (Styles.jsx: 40px, `primary.contrastText`), which the
 * old shell's buttons are drawn with and which stays as it is; the rule
 * here is more specific than that class, so it wins only inside these
 * buttons. While `isActive` the ink is left as it was, so an open panel's
 * button keeps its current colour.
 *
 * Inside a Capsule it is a capsule control (Capsule.jsx#capsuleControlSx,
 * Follow-up J, #2507): its wash sits evenly inside the capsule's hairline,
 * and the theme's 5px button margin is dropped there. Elsewhere (a panel or
 * the chat's header) it is drawn as before.
 *
 * @property {string} label The accessible name and tooltip
 * @property {Function} onClick Called on click, Enter or Space
 * @property {number} size Its width and height in px; 44 on a phone
 * @property {boolean} [isActive] Its panel or tool is open
 * @property {boolean} [isPressed] For a toggle, whether it is on
 * @property {number} [iconSize] The icon's size in px, when not its group's
 * @property {ReactElement} children The icon
 * @return {ReactElement}
 */
const ShellIconButton = forwardRef(function ShellIconButton({
  label,
  onClick,
  size,
  isActive = false,
  isPressed,
  iconSize,
  children,
  className,
  sx = {},
  ...props
}, ref) {
  const theme = useTheme()
  const glyph = iconSize ?? shellIconSize(size)
  return (
    <IconButton
      ref={ref}
      aria-label={label}
      title={label}
      aria-pressed={isPressed}
      onClick={onClick}
      disableFocusRipple
      className={className ? `${CAPSULE_CONTROL_CLASS} ${className}` : CAPSULE_CONTROL_CLASS}
      sx={{
        'width': size,
        'height': size,
        'flex': '0 0 auto',
        'borderRadius': `${theme.shape.borderRadius}px`,
        '& svg': {
          width: glyph,
          height: glyph,
          fontSize: glyph,
          ...(isActive ? {} : {fill: 'currentColor', color: theme.palette.action.active}),
        },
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
