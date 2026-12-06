import React, {ReactElement} from 'react'
import {Paper} from '@mui/material'
import {useTheme} from '@mui/material/styles'


/**
 * One floating capsule of the new shell's bars (design/new/interface-shell.md
 * §2.1, §2.3): the workspace paper, a hairline and the theme's radius
 * (§3.3), so it reads the same in Day and Night. The bar row under it is
 * `pointer-events: none` so the canvas between capsules stays live; the
 * capsule turns them back on for itself.
 *
 * @property {number} height The capsule's height, and its minimum width
 * @property {object} [sx] More styles
 * @property {ReactElement} [children] What the capsule holds; none in slice 1
 * @return {ReactElement}
 */
export default function Capsule({height, sx = {}, children, ...props}) {
  const theme = useTheme()
  return (
    <Paper
      elevation={0}
      sx={{
        pointerEvents: 'auto',
        boxSizing: 'border-box',
        height,
        minWidth: height,
        display: 'flex',
        alignItems: 'center',
        backgroundColor: theme.palette.secondary.workspacePaper,
        border: `1px solid ${theme.palette.secondary.workspaceBorder}`,
        borderRadius: `${theme.shape.borderRadius}px`,
        ...sx,
      }}
      {...props}
    >
      {children}
    </Paper>
  )
}
