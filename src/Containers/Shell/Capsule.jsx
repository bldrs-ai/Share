import React, {ReactElement} from 'react'
import {Paper} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {CAPSULE_BORDER, CAPSULE_WASH_INSET} from './shellLayout'


/**
 * The class a control carries to be drawn as a capsule control (Follow-up
 * J, #2507): ShellIconButton always carries it, and so do the bars' other
 * capsule-high buttons (the path's crumbs, the bottom bar's chips). It does
 * nothing outside a Capsule, so a panel header's buttons are as they were.
 */
export const CAPSULE_CONTROL_CLASS = 'ShellCapsule-control'


/**
 * One floating capsule of the new shell's bars (design/new/interface-shell.md
 * §2.1, §2.3): the workspace paper, a hairline and the theme's radius
 * (§3.3), so it reads the same in Day and Night. The bar row under it is
 * `pointer-events: none` so the canvas between capsules stays live; the
 * capsule turns them back on for itself.
 *
 * Its controls (CAPSULE_CONTROL_CLASS) are drawn by capsuleControlSx, so an
 * Active control's wash sits evenly inside the hairline whichever control it
 * is, first, last or alone.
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
        border: `${CAPSULE_BORDER}px solid ${theme.palette.secondary.workspaceBorder}`,
        borderRadius: `${theme.shape.borderRadius}px`,
        [`& .${CAPSULE_CONTROL_CLASS}`]: capsuleControlSx(theme),
        ...sx,
      }}
      {...props}
    >
      {children}
    </Paper>
  )
}


/**
 * A capsule control's geometry (Follow-up J, #2507): its wash (the Active
 * stage's fill, an open menu's, hover's, the ripple) is kept
 * CAPSULE_WASH_INSET from the capsule's hairline on all four sides, with
 * the curve of the hairline's inner edge carried in by that inset, so the
 * wash is concentric with the capsule.
 *
 * A capsule control is as tall as the capsule, so a phone's keeps its 44px
 * touch target: it overlaps the hairline by CAPSULE_BORDER top and bottom.
 * Its wash is therefore inset by a transparent border, not by a smaller
 * box: CAPSULE_BORDER more at the top and bottom than at the sides, with
 * the background clipped to inside it. A border, not a pseudo-element, so
 * every state's fill follows without the control knowing about it, a
 * hosted MUI ToggleButton's own selected fill included (TopBar2.jsx
 * #hostedButtonSx). The theme's 5px button margin is dropped: the inset is
 * the space between a control and the hairline, and between two controls.
 *
 * Its radius is elliptical so that the clipped fill's corners are circles:
 * the outer radius less each side's border.
 *
 * @param {object} theme The MUI theme
 * @return {object} sx for a control inside a capsule
 */
export function capsuleControlSx(theme) {
  const side = CAPSULE_WASH_INSET
  const end = CAPSULE_WASH_INSET + CAPSULE_BORDER
  return {
    margin: 0,
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderWidth: `${end}px ${side}px`,
    backgroundClip: 'padding-box',
    borderRadius: `${capsuleWashRadius(theme) + side}px / ${capsuleWashRadius(theme) + end}px`,
  }
}


/**
 * @param {object} theme The MUI theme
 * @return {number} the radius of a capsule control's wash, in px: the
 *   capsule's inner curve (its radius less the hairline) less the inset
 */
export function capsuleWashRadius(theme) {
  return Math.max(0, theme.shape.borderRadius - CAPSULE_BORDER - CAPSULE_WASH_INSET)
}
