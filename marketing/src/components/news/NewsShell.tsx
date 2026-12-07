'use client'
// Client: MonoLabel is used from client components, and the frame composes
// client parts (SiteGround, SiteNav, SiteFooter).
import {ReactNode} from 'react'
import {Box, Typography} from '@mui/material'
import SiteFooter from '../SiteFooter'
import SiteGround from '../SiteGround'
import SiteNav from '../SiteNav'
import {MONO_FONT_FAMILY} from '@/lib/theme'


/**
 * Page chrome for the News pages (/blog, /blog/<slug>): the site's ground,
 * nav and footer (SiteGround, SiteNav, SiteFooter, all drawn to match the
 * shell2 landing page, design/new/interface-shell.md §2.9) around a single
 * column.
 *
 * @param children Page content
 * @param wide Use the wider index column instead of the reading column
 */
export default function NewsShell({children, wide = false}: {children: ReactNode, wide?: boolean}) {
  return (
    <SiteGround>
      <SiteNav/>
      <Box
        component="main"
        sx={{
          flex: '1 0 auto',
          width: '100%',
          maxWidth: wide ? INDEX_COLUMN : READING_COLUMN,
          mx: 'auto',
          px: {xs: 2, sm: 3},
          pt: {xs: 3, md: 6},
          pb: {xs: 6, md: 10},
          boxSizing: 'border-box',
        }}
      >
        {children}
      </Box>
      <SiteFooter/>
    </SiteGround>
  )
}


/** Post body column: a comfortable measure for 1.05rem body text. */
const READING_COLUMN = 760

/** The index's column, wide enough for two cards side by side. */
const INDEX_COLUMN = 1040


/**
 * Overline label: the landing page's mono, letterspaced caps
 * ("Fastest browser-based CAD", "Or start from a sample").
 *
 * @param children Label text
 * @param component Element to render
 */
export function MonoLabel({children, component = 'p', sx}: {
  children: ReactNode,
  component?: React.ElementType,
  sx?: object,
}) {
  return (
    <Typography
      component={component}
      sx={{
        fontFamily: MONO_FONT_FAMILY,
        fontSize: 12,
        letterSpacing: '0.14em',
        textTransform: 'uppercase',
        color: 'text.secondary',
        ...sx,
      }}
    >
      {children}
    </Typography>
  )
}
