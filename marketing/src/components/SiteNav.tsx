'use client'
import {useState} from 'react'
import Link from 'next/link'
import {usePathname} from 'next/navigation'
import {
  Box,
  Button,
  Drawer,
  IconButton,
  Link as MuiLink,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Stack,
  Typography,
} from '@mui/material'
import MenuIcon from '@mui/icons-material/Menu'
import ColorModeToggle from './ColorModeToggle'
import LogoB from './LogoB'
import {NAV_ITEMS, VIEWER_PATH} from '@/lib/site'


const TOP_BAR_HEIGHT = 56


/**
 * The site's top bar, drawn to match the shell2 landing page's
 * (Landing.jsx#LandingTopBar): the mark with its colour taken out and
 * "BLDRS" letterspaced, plain text links, the colour-mode toggle and the
 * accent-filled primary action. Sticky, on the page ground, with an edge
 * hairline under it. A phone keeps the mark, the toggle and the action,
 * and puts the links in a drawer.
 *
 * Client: the active-route highlight reads usePathname, and the sx
 * callbacks read theme.palette.shell.
 */
export default function SiteNav() {
  const pathname = usePathname()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const isActive = (path: string) => pathname === path || pathname.startsWith(`${path}/`)

  return (
    <Stack
      component="nav"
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
        href="/about"
        direction="row"
        alignItems="center"
        gap={1.25}
        sx={{color: 'inherit', textDecoration: 'none'}}
        aria-label="Bldrs home"
      >
        {/* The mark with its colour taken out, as on the landing page. */}
        <Box sx={{display: 'flex', filter: 'grayscale(1)'}}>
          <LogoB sx={{width: 26, height: 26}}/>
        </Box>
        <Typography sx={{fontSize: 14, letterSpacing: '0.24em', textTransform: 'uppercase', color: 'text.secondary'}}>
          Bldrs
        </Typography>
      </Stack>

      <Stack direction="row" alignItems="center" gap={{xs: 0.5, md: 2.5}}>
        {NAV_ITEMS.map((item) => (
          <MuiLink
            key={item.path}
            component={Link}
            href={item.path}
            underline="hover"
            aria-current={isActive(item.path) ? 'page' : undefined}
            sx={{
              display: {xs: 'none', md: 'inline'},
              fontSize: 14,
              color: isActive(item.path) ? (theme) => theme.palette.shell.accent : 'text.primary',
              fontWeight: isActive(item.path) ? 600 : 400,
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
            'ml': {xs: 0.5, md: 0},
            'backgroundColor': (theme) => theme.palette.shell.accent,
            'color': (theme) => theme.palette.shell.accentContrast,
            '&:hover': {backgroundColor: (theme) => theme.palette.shell.accent, opacity: 0.9},
          }}
        >
          Open Share
        </Button>
        <IconButton
          color="inherit"
          aria-label="Open navigation menu"
          onClick={() => setDrawerOpen(true)}
          sx={{display: {xs: 'inline-flex', md: 'none'}}}
        >
          <MenuIcon/>
        </IconButton>
      </Stack>

      <Drawer
        anchor="right"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        PaperProps={{sx: {backgroundColor: (theme) => theme.palette.shell.ground, backgroundImage: 'none'}}}
      >
        <Box sx={{width: 240, pt: 2}} role="presentation">
          <List>
            {NAV_ITEMS.map((item) => (
              <ListItem key={item.path} disablePadding>
                <ListItemButton
                  component={Link}
                  href={item.path}
                  onClick={() => setDrawerOpen(false)}
                  selected={isActive(item.path)}
                >
                  <ListItemText primary={item.label}/>
                </ListItemButton>
              </ListItem>
            ))}
          </List>
        </Box>
      </Drawer>
    </Stack>
  )
}
