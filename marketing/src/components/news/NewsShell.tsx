'use client'
// Client: the sx callbacks below read theme.palette.shell, and functions
// can't cross the server→client boundary as props.
import {ReactNode} from 'react'
import Link from 'next/link'
import {Box, Button, Link as MuiLink, Stack, Typography} from '@mui/material'
import GitHubIcon from '@mui/icons-material/GitHub'
import MailOutlineIcon from '@mui/icons-material/MailOutline'
import RssFeedIcon from '@mui/icons-material/RssFeed'
import XIcon from '@mui/icons-material/X'
import ColorModeToggle from '../ColorModeToggle'
import LogoB from '../LogoB'
import {MONO_FONT_FAMILY} from '@/lib/theme'
import {SOCIAL, VIEWER_PATH} from '@/lib/site'


/**
 * Page chrome for the News pages (/blog, /blog/<slug>), drawn to match the
 * new app shell's landing page (`?feature=shell2`; design/new/
 * interface-shell.md §2.9, src/Containers/Shell/Landing.jsx), which links
 * here from its "News" item. The parts carried over, so a visitor who
 * clicks News from the landing page stays in the same place visually:
 *
 * - the top bar: the mark with its colour taken out, "BLDRS" letterspaced,
 *   plain text links, and the accent-filled primary action;
 * - the ground: the page background with the faint 48px sheet grid drawn
 *   in the shell's edge token (Landing.jsx's veil, without the model);
 * - mono uppercase overlines for small labels;
 * - the socials centred at the foot.
 *
 * The rest of the marketing site keeps PageShell/SiteNav for now. Colours
 * come from `theme.palette.shell` (src/lib/theme.ts), never literals.
 *
 * @param children Page content, laid out in a single reading column
 * @param wide Use the wider index column instead of the reading column
 */
export default function NewsShell({children, wide = false}: {children: ReactNode, wide?: boolean}) {
  return (
    <Box
      sx={{
        'position': 'relative',
        'minHeight': '100vh',
        'display': 'flex',
        'flexDirection': 'column',
        'backgroundColor': (theme) => theme.palette.shell.ground,
        'color': 'text.primary',
        // The sheet grid, on its own layer so it can be fainter than the
        // edge token it is drawn in (Landing.jsx: GRID_STRENGTH 0.4).
        '&::before': {
          content: '""',
          position: 'fixed',
          inset: 0,
          pointerEvents: 'none',
          opacity: 0.4,
          backgroundImage: (theme) =>
            `linear-gradient(${theme.palette.shell.edge} 1px, transparent 1px), ` +
            `linear-gradient(90deg, ${theme.palette.shell.edge} 1px, transparent 1px)`,
          backgroundSize: `${GRID_PX}px ${GRID_PX}px`,
        },
        '& > *': {position: 'relative'},
      }}
    >
      <NewsTopBar/>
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
      <NewsFooter/>
    </Box>
  )
}


/** The sheet grid's pitch (Landing.jsx#GRID_PX). */
const GRID_PX = 48

/** Post body column: a comfortable measure for 1.05rem body text. */
const READING_COLUMN = 760

/** The index's column, wide enough for two cards side by side. */
const INDEX_COLUMN = 1040

const TOP_BAR_HEIGHT = 56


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


const TOP_LINKS: ReadonlyArray<{label: string, href: string}> = [
  {label: 'News', href: '/blog'},
  {label: 'About', href: '/about'},
  {label: 'Pricing', href: '/pricing'},
]


/** The landing page's top bar (Landing.jsx#LandingTopBar), as a site bar. */
function NewsTopBar() {
  return (
    <Stack
      component="header"
      direction="row"
      alignItems="center"
      justifyContent="space-between"
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: 10,
        height: TOP_BAR_HEIGHT,
        px: {xs: 2, sm: 3},
        borderBottom: 1,
        borderColor: (theme) => theme.palette.shell.edge,
        backgroundColor: (theme) => theme.palette.shell.ground,
      }}
    >
      <Stack
        component={Link}
        href="/blog"
        direction="row"
        alignItems="center"
        gap={1.25}
        sx={{color: 'inherit', textDecoration: 'none'}}
        aria-label="Bldrs News"
      >
        {/* The mark with its colour taken out, as on the landing page. */}
        <Box sx={{display: 'flex', filter: 'grayscale(1)'}}>
          <LogoB sx={{width: 26, height: 26}}/>
        </Box>
        <Typography
          sx={{fontSize: 14, letterSpacing: '0.24em', textTransform: 'uppercase', color: 'text.secondary'}}
        >
          Bldrs
        </Typography>
      </Stack>
      <Stack direction="row" alignItems="center" gap={{xs: 1, sm: 2.5}}>
        {TOP_LINKS.map((item, i) => (
          <MuiLink
            key={item.href}
            component={Link}
            href={item.href}
            underline="hover"
            sx={{
              fontSize: 14,
              color: 'text.primary',
              // Only News on a phone: the bar has room for the toggle and
              // the primary action beside it.
              display: {xs: i === 0 ? 'inline' : 'none', sm: 'inline'},
            }}
          >
            {item.label}
          </MuiLink>
        ))}
        <ColorModeToggle/>
        <Button
          component="a"
          href={VIEWER_PATH}
          variant="contained"
          size="small"
          disableElevation
          sx={{
            'backgroundColor': (theme) => theme.palette.shell.accent,
            'color': (theme) => theme.palette.shell.accentContrast,
            '&:hover': {backgroundColor: (theme) => theme.palette.shell.accent, opacity: 0.9},
          }}
        >
          Open Share
        </Button>
      </Stack>
    </Stack>
  )
}


const SOCIALS = [
  {label: '@bldrs_ai', href: SOCIAL.twitter, Icon: XIcon},
  {label: 'Discord', href: SOCIAL.discord, Icon: null},
  {label: 'bldrs-ai', href: SOCIAL.github, Icon: GitHubIcon},
  {label: 'info@bldrs.ai', href: SOCIAL.contact, Icon: MailOutlineIcon},
  {label: 'RSS', href: '/feed.xml', Icon: RssFeedIcon},
] as const


/** The landing page's footer: socials centred, small, secondary ink. */
function NewsFooter() {
  const year = new Date().getFullYear()
  const muted = {color: 'text.secondary', fontSize: 12}
  return (
    <Stack
      component="footer"
      alignItems="center"
      gap={1.5}
      sx={{
        px: {xs: 2, sm: 3},
        py: 3,
        borderTop: 1,
        borderColor: (theme) => theme.palette.shell.edge,
        backgroundColor: (theme) => theme.palette.shell.ground,
      }}
    >
      <Stack direction="row" alignItems="center" gap={2} flexWrap="wrap" justifyContent="center">
        {SOCIALS.map(({label, href, Icon}) => {
          const isExternal = /^https?:/.test(href)
          return (
            <MuiLink
              key={label}
              href={href}
              target={isExternal ? '_blank' : undefined}
              rel={isExternal ? 'noopener noreferrer' : undefined}
              underline="hover"
              sx={{display: 'inline-flex', alignItems: 'center', gap: 0.5, ...muted}}
            >
              {Icon && <Icon sx={{fontSize: 14}}/>}
              {label}
            </MuiLink>
          )
        })}
      </Stack>
      <Stack direction="row" gap={2} sx={{opacity: 0.8}}>
        <MuiLink component={Link} href="/tos" underline="hover" sx={muted}>Terms</MuiLink>
        <MuiLink component={Link} href="/privacy" underline="hover" sx={muted}>Privacy</MuiLink>
        <Typography sx={muted}>© {year} Bldrs, Inc.</Typography>
      </Stack>
    </Stack>
  )
}
