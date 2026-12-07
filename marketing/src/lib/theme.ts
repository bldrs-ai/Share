'use client'
import {createTheme, type Theme, type ThemeOptions} from '@mui/material/styles'


// Roboto is self-hosted via @fontsource/roboto, whose per-weight CSS is
// imported in src/app/layout.tsx. We deliberately avoid next/font/google here:
// it fetches the font from Google's servers at build time, which fails in the
// CI build sandbox (no outbound network) and breaks the marketing build (and
// the Playwright webServer that chains off it). Keep these weights in sync with
// the @fontsource/roboto/*.css imports in layout.tsx.
const ROBOTO_FONT_FAMILY = '"Roboto", "Helvetica", "Arial", sans-serif'


// The whole site wears the new app shell's palette (the shell2 landing
// page, design/new/interface-shell.md §2.9 and §3.3), in both modes: the
// shell's accent is MUI's primary, its ground the page background and its
// paper the card fill. Pages reach the shell tokens through palette paths
// ('shell.accent', 'shell.edge', ...) so server components can use them.
// The old lime/cyan brand accents are retired with this change.
const SPA_DAY_TEXT = '#101010'         // colors.grey.darkest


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
  h1: {fontSize: 'clamp(2.2rem, 5vw, 3.5rem)', fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1.15},
  h2: {fontSize: 'clamp(2rem, 4vw, 3.2rem)', fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1.15},
  h3: {fontSize: 'clamp(1.5rem, 3vw, 2rem)', fontWeight: 700, letterSpacing: '-0.01em', lineHeight: 1.2},
  h4: {fontSize: '1.4rem', fontWeight: 700, lineHeight: 1.3},
  h5: {fontSize: '1.2rem', fontWeight: 700},
  h6: {fontSize: '1.05rem', fontWeight: 600},
  body1: {fontSize: '1.05rem', lineHeight: 1.7},
  body2: {fontSize: '0.95rem', lineHeight: 1.65},
  // The landing page's mono overline ("Fastest browser-based CAD").
  overline: {fontFamily: MONO_FONT_FAMILY, fontSize: 12, letterSpacing: '0.14em', fontWeight: 400, lineHeight: 1.6},
}


/**
 * One builder for both modes, so day and night differ only in the shell's
 * tokens: MUI's primary is the shell accent, the background is the shell
 * ground and paper (cards, drawers, menus) is the shell paper.
 *
 * @param mode MUI palette mode
 * @param shell The shell tokens for that mode
 * @return The MUI theme
 */
function buildTheme(mode: 'light' | 'dark', shell: ShellTokens): Theme {
  return createTheme({
    palette: {
      mode,
      primary: {main: shell.accent, contrastText: shell.accentContrast},
      secondary: {main: shell.highlight, contrastText: '#000000'},
      background: {default: shell.ground, paper: shell.paper},
      divider: shell.edge,
      ...(mode === 'light' ? {text: {primary: SPA_DAY_TEXT}} : {}),
      shell,
    },
    typography: sharedTypography,
    shape: {borderRadius: 10},
    components: {
      // Flat, like the shell's capsules and cards: surfaces are set off by
      // the edge hairline, never a shadow.
      MuiButton: {
        defaultProps: {disableElevation: true},
        styleOverrides: {root: {textTransform: 'none', fontWeight: 600}},
      },
      MuiCard: {
        defaultProps: {elevation: 0},
      },
      MuiLink: {
        defaultProps: {underline: 'hover'},
        styleOverrides: {root: {color: shell.accent}},
      },
      // A dark-mode Paper gets MUI's elevation overlay as a background
      // image, which would tint the shell paper. The shell draws its
      // surfaces flat, set off by the edge hairline instead.
      MuiPaper: {
        styleOverrides: {root: {backgroundImage: 'none'}},
      },
    },
  })
}


export const nightTheme: Theme = buildTheme('dark', SHELL_NIGHT)


export const dayTheme: Theme = buildTheme('light', SHELL_DAY)
