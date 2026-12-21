import React, {ReactElement, useState} from 'react'
import {Box} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {appTitle} from './appInfo'


// The tile's corner as a share of its side: the theme's 10px on the
// listing's 40px tile, and in step with it at the header's and bar's sizes.
const CORNER_RATIO = 0.25
const INITIAL_RATIO = 0.5


/**
 * An app's icon as a square tile. The registry's `icon` is the app's own
 * file, often on the app's origin (design/new/app-packaging.md), so it can
 * be missing or fail to load; the tile then shows the app's initial, and
 * every app still has a mark of its own in the listing and on the bar.
 *
 * Decorative: whatever shows the tile names the app in text beside it or in
 * its control's label.
 *
 * @property {object} app A registry entry
 * @property {number} size The tile's side, in px
 * @return {ReactElement}
 */
export default function AppIcon({app, size}) {
  const theme = useTheme()
  const [failedSrc, setFailedSrc] = useState(null)
  const radius = Math.round(size * CORNER_RATIO)
  if (app.icon && failedSrc !== app.icon) {
    return (
      <Box
        component='img'
        src={app.icon}
        alt=''
        width={size}
        height={size}
        onError={() => setFailedSrc(app.icon)}
        sx={{flex: 'none', display: 'block', borderRadius: `${radius}px`}}
        data-testid={`AppIcon-${app.appName}`}
      />
    )
  }
  return (
    <Box
      aria-hidden
      sx={{
        flex: 'none',
        width: size,
        height: size,
        borderRadius: `${radius}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.palette.action.selected,
        color: theme.palette.text.primary,
        fontSize: Math.round(size * INITIAL_RATIO),
        fontWeight: 'fontWeightMedium',
        lineHeight: 1,
      }}
      data-testid={`AppIcon-${app.appName}`}
      data-fallback=''
    >
      {appTitle(app).charAt(0).toUpperCase()}
    </Box>
  )
}
