'use client'
import {createTheme, type Theme, type ThemeOptions} from '@mui/material/styles'


// Roboto is self-hosted via @fontsource/roboto, whose per-weight CSS is
// imported in src/app/layout.tsx. We deliberately avoid next/font/google here:
// it fetches the font from Google's servers at build time, which fails in the
// CI build sandbox (no outbound network) and breaks the marketing build (and
// the Playwright webServer that chains off it). Keep these weights in sync with
// the @fontsource/roboto/*.css imports in layout.tsx.
const ROBOTO_FONT_FAMILY = '"Roboto", "Helvetica", "Arial", sans-serif'


// Marketing brand accents — preserved in night mode. Day mode uses the SPA's
// muted tokens (grey/dark-blue) instead, per the design choice to "mirror
// the SPA's day palette" for visual continuity with the viewer.
export const LIME = '#00FF00'
export const LIME_HOVER = '#A0FF00'
export const CYAN = '#00F0FF'
export const CYAN_HOVER = '#00D4E0'

// SPA day tokens — values pulled from src/theme/Palette.js + src/theme/Colors.js
// so the marketing day mode reads the same as the viewer's day mode.
const SPA_DAY_PRIMARY = '#4444ff'      // colors.blue.darkest — SPA's accent.main
const SPA_DAY_PRIMARY_HOVER = '#2222cc' // accent.dark
const SPA_DAY_TEXT = '#101010'         // colors.grey.darkest
const SPA_DAY_BG = '#ffffff'
const SPA_DAY_PAPER = '#fafafa'


// The new app shell's tokens (`?feature=shell2`, design/new/interface-shell.md
// §3.3), mirrored from the SPA's src/theme/Palette.js so the News pages read
// like the shell2 landing page (src/Containers/Shell/Landing.jsx) they link
// from. Literal copies rather than an import: the marketing build stays
// self-contained (see LogoB.tsx). Keep in step with Palette.js's
// `secondary.workspace*`, `accent` and `primary.sceneHighlight`.
export interface ShellTokens {
  /** The page ground: the SPA's scene background. */
  ground: string
  /** Capsule and card fill (`secondary.workspacePaper`). */
  paper: string
  /** Hairlines and the sheet grid (`secondary.workspaceEdge`). */
  edge: string
  /** Primary actions and hover borders (`accent.main`). */
  accent: string
  accentContrast: string
  /** The selection cyan (`primary.sceneHighlight`). */
  highlight: string
  /** Selected / active wash (`secondary.selected`). */
  selected: string
}

declare module '@mui/material/styles' {
  interface Palette {
    shell: ShellTokens
  }
  interface PaletteOptions {
    shell?: ShellTokens
  }
}

const SHELL_DAY: ShellTokens = {
  ground: '#ffffff',
  paper: '#f5f5f5', // grey[100]
  edge: 'rgba(16, 16, 16, 0.12)',
  accent: '#5555ff',
  accentContrast: '#ffffff',
  highlight: '#00F0FF',
  selected: '#00F0FF40',
}

const SHELL_NIGHT: ShellTokens = {
  ground: '#000000',
  paper: '#162D25',
  edge: 'rgba(90, 230, 170, 0.3)',
  accent: '#a0a0ff', // colors.blue.medium
  accentContrast: '#000000',
  highlight: '#00F0FF',
  selected: '#00F0FF40',
}

/** The landing page's mono stack (Landing.jsx#MONO). */
export const MONO_FONT_FAMILY = '"Roboto Mono", ui-monospace, SFMono-Regular, Menlo, monospace'


const sharedTypography: ThemeOptions['typography'] = {
  fontFamily: ROBOTO_FONT_FAMILY,
  h1: {fontSize: 'clamp(2.2rem, 5vw, 3.5rem)', fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.15},
  h2: {fontSize: 'clamp(2rem, 4vw, 3.2rem)', fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.15},
  h3: {fontSize: 'clamp(1.5rem, 3vw, 2rem)', fontWeight: 700, letterSpacing: '-0.01em', lineHeight: 1.2},
  h4: {fontSize: '1.4rem', fontWeight: 700, lineHeight: 1.3},
  h5: {fontSize: '1.2rem', fontWeight: 700},
  h6: {fontSize: '1.05rem', fontWeight: 600},
  body1: {fontSize: '1.05rem', lineHeight: 1.7},
  body2: {fontSize: '0.95rem', lineHeight: 1.65},
  overline: {letterSpacing: 2, fontWeight: 700},
}


export const nightTheme: Theme = createTheme({
  palette: {
    mode: 'dark',
    primary: {main: LIME, contrastText: '#000000'},
    secondary: {main: CYAN, contrastText: '#000000'},
    background: {default: '#0A0A0A', paper: '#121212'},
    shell: SHELL_NIGHT,
  },
  typography: sharedTypography,
  shape: {borderRadius: 10},
  components: {
    MuiButton: {
      styleOverrides: {root: {textTransform: 'none', fontWeight: 600}},
    },
    MuiLink: {
      defaultProps: {underline: 'hover'},
      styleOverrides: {root: {color: LIME}},
    },
    MuiAppBar: {
      styleOverrides: {root: {backgroundColor: '#000000', color: '#ffffff'}},
    },
  },
})


export const dayTheme: Theme = createTheme({
  palette: {
    mode: 'light',
    primary: {main: SPA_DAY_PRIMARY, dark: SPA_DAY_PRIMARY_HOVER, contrastText: '#ffffff'},
    secondary: {main: CYAN, contrastText: SPA_DAY_TEXT},
    background: {default: SPA_DAY_BG, paper: SPA_DAY_PAPER},
    text: {primary: SPA_DAY_TEXT},
    shell: SHELL_DAY,
  },
  typography: sharedTypography,
  shape: {borderRadius: 10},
  components: {
    MuiButton: {
      styleOverrides: {root: {textTransform: 'none', fontWeight: 600}},
    },
    MuiLink: {
      defaultProps: {underline: 'hover'},
      styleOverrides: {root: {color: SPA_DAY_PRIMARY}},
    },
    MuiAppBar: {
      styleOverrides: {root: {backgroundColor: SPA_DAY_BG, color: SPA_DAY_TEXT}},
    },
  },
})
