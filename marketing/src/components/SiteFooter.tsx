'use client'
// Client: the sx callbacks read theme.palette.shell.
import Link from 'next/link'
import {Link as MuiLink, Stack, Typography} from '@mui/material'
import GitHubIcon from '@mui/icons-material/GitHub'
import LinkedInIcon from '@mui/icons-material/LinkedIn'
import MailOutlineIcon from '@mui/icons-material/MailOutline'
import RssFeedIcon from '@mui/icons-material/RssFeed'
import XIcon from '@mui/icons-material/X'
import {NAV_ITEMS, SOCIAL} from '@/lib/site'


const SOCIALS = [
  {label: '@bldrs_ai', href: SOCIAL.twitter, Icon: XIcon},
  {label: 'Discord', href: SOCIAL.discord, Icon: null},
  {label: 'bldrs-ai', href: SOCIAL.github, Icon: GitHubIcon},
  {label: 'LinkedIn', href: SOCIAL.linkedin, Icon: LinkedInIcon},
  {label: 'info@bldrs.ai', href: SOCIAL.contact, Icon: MailOutlineIcon},
  {label: 'RSS', href: '/feed.xml', Icon: RssFeedIcon},
] as const


/**
 * The site footer, drawn to match the shell2 landing page's
 * (Landing.jsx#LandingFooter): small links in secondary ink, centred. The
 * site's pages and legal links on one row, the socials on the next.
 */
export default function SiteFooter() {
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
        {NAV_ITEMS.map((item) => (
          <MuiLink key={item.path} component={Link} href={item.path} underline="hover" sx={muted}>
            {item.label}
          </MuiLink>
        ))}
        <MuiLink component={Link} href="/tos" underline="hover" sx={muted}>Terms</MuiLink>
        <MuiLink component={Link} href="/privacy" underline="hover" sx={muted}>Privacy</MuiLink>
      </Stack>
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
      <Typography sx={{...muted, opacity: 0.8}}>© {year} Bldrs, Inc.</Typography>
    </Stack>
  )
}
