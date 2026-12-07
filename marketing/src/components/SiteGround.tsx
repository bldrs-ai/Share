'use client'
// Client: the sx callbacks read theme.palette.shell, and functions can't
// cross the server→client boundary as props.
import {ReactNode} from 'react'
import {Box} from '@mui/material'


/** The sheet grid's pitch (Landing.jsx#GRID_PX). */
const GRID_PX = 48

/** How strong the grid is drawn over the edge token (Landing.jsx#GRID_STRENGTH). */
const GRID_STRENGTH = 0.4


/**
 * The page ground every marketing page sits on, drawn to match the new app
 * shell's landing page (`?feature=shell2`; design/new/interface-shell.md
 * §2.9, src/Containers/Shell/Landing.jsx): the shell's ground colour with
 * the faint 48px sheet grid in its edge token. The landing page draws the
 * same grid over the home model; here there is no model under it.
 *
 * A full-height flex column, so a page lays out SiteNav, its main and
 * SiteFooter as children.
 *
 * @param children The page
 */
export default function SiteGround({children}: {children: ReactNode}) {
  return (
    <Box
      sx={{
        'position': 'relative',
        'minHeight': '100vh',
        'display': 'flex',
        'flexDirection': 'column',
        'backgroundColor': (theme) => theme.palette.shell.ground,
        'color': 'text.primary',
        '&::before': {
          content: '""',
          position: 'fixed',
          inset: 0,
          pointerEvents: 'none',
          opacity: GRID_STRENGTH,
          backgroundImage: (theme) =>
            `linear-gradient(${theme.palette.shell.edge} 1px, transparent 1px), ` +
            `linear-gradient(90deg, ${theme.palette.shell.edge} 1px, transparent 1px)`,
          backgroundSize: `${GRID_PX}px ${GRID_PX}px`,
        },
        // Over the fixed grid layer.
        '& > *': {position: 'relative'},
      }}
    >
      {children}
    </Box>
  )
}
