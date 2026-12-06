import React, {ReactElement, forwardRef} from 'react'
import {Box, ButtonBase} from '@mui/material'
import {useTheme} from '@mui/material/styles'


/** A chip's height inside the desktop path capsule, from the mocks */
export const CHIP_HEIGHT = 20


/**
 * A small labelled chip in the path capsule (design/new/interface-shell.md
 * §2.1): the source and format chips. With `onClick` it is a real button
 * (named by `label`, the accent focus ring on keyboard focus, the selected
 * wash while `isActive`); without one it only names something and is not a
 * control, so it takes no focus and promises no action.
 *
 * @property {string} text What the chip shows
 * @property {string} label Its accessible name, also the tooltip
 * @property {Function} [onClick] Makes it a button
 * @property {boolean} [isActive] What it opens is open
 * @property {boolean} [disabled] A button that can't act yet (Disabled stage, §3.1)
 * @return {ReactElement}
 */
const ShellChip = forwardRef(function ShellChip(
  {text, label, onClick, isActive = false, disabled = false, sx = {}, ...props},
  ref,
) {
  const theme = useTheme()
  const look = {
    flex: '0 0 auto',
    boxSizing: 'border-box',
    height: CHIP_HEIGHT,
    px: 0.75,
    display: 'inline-flex',
    alignItems: 'center',
    borderRadius: `${theme.shape.borderRadius}px`,
    boxShadow: `inset 0 0 0 1px ${theme.palette.secondary.workspaceEdge}`,
    color: theme.palette.text.secondary,
    whiteSpace: 'nowrap',
    ...theme.typography.caption,
    ...sx,
  }
  if (!onClick) {
    return (
      <Box component='span' ref={ref} title={label} sx={look} {...props}>
        {text}
      </Box>
    )
  }
  return (
    <ButtonBase
      ref={ref}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      sx={{
        ...look,
        'backgroundColor': isActive ? theme.palette.secondary.selected : 'transparent',
        '&:hover': {
          backgroundColor: isActive ? theme.palette.secondary.selected : theme.palette.action.hover,
        },
        '&.Mui-focusVisible': {
          outline: `2px solid ${theme.palette.accent.main}`,
          outlineOffset: '1px',
        },
        '&.Mui-disabled': {opacity: theme.palette.action.disabledOpacity},
      }}
      {...props}
    >
      {text}
    </ButtonBase>
  )
})


export default ShellChip
