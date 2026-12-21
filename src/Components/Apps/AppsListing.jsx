import React, {ReactElement} from 'react'
import {IconButton, InputBase, Stack, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  PushPin as PushPinIcon,
  PushPinOutlined as PushPinOutlinedIcon,
  Search as SearchIcon,
} from '@mui/icons-material'
import useStore from '../../store/useStore'
import AppRow from './AppRow'
import AppsRegistry from './AppsRegistry.json'
import {appTitle} from './appInfo'
import {matchesAppQuery} from './appsQuery'


const SEARCH_HEIGHT = 40


/**
 * The old shell's apps listing: a search, then every registry app as a row
 * (AppRow.jsx, which the new shell's drawer draws too, compact). Picking a
 * row opens the app; its pin keeps it on the workspace Apps bar across
 * reloads (#1993). The search text is the store's `appsQuery`, shared with
 * the new shell's drawer.
 *
 * @return {ReactElement}
 */
export default function AppsListing() {
  const theme = useTheme()
  const query = useStore((state) => state.appsQuery)
  const setQuery = useStore((state) => state.setAppsQuery)
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const runningApps = useStore((state) => state.runningApps)
  const pinnedAppNames = useStore((state) => state.pinnedAppNames)
  const togglePinnedApp = useStore((state) => state.togglePinnedApp)
  const apps = AppsRegistry.filter((app) => matchesAppQuery(app, query))
  return (
    <Stack sx={{gap: 1}} data-testid='AppsListing'>
      <InputBase
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder='Search apps'
        startAdornment={<SearchIcon fontSize='small' sx={{mr: 1, color: theme.palette.action.active}}/>}
        inputProps={{'aria-label': 'Search apps', 'data-testid': 'AppsListing-Search'}}
        sx={{
          'height': SEARCH_HEIGHT,
          'px': 1.25,
          'boxSizing': 'border-box',
          'backgroundColor': theme.palette.background.paper,
          'border': `1px solid ${theme.palette.divider}`,
          'borderRadius': `${theme.shape.borderRadius}px`,
          '& input': {p: 0, height: '100%'},
          '&.Mui-focused': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-1px'},
        }}
      />
      {apps.map((app) => {
        const isPinned = pinnedAppNames.includes(app.appName)
        return (
          <AppRow
            key={app.appName}
            app={app}
            isRunning={runningApps.some((running) => running.appName === app.appName)}
            onOpen={() => setSelectedApp(app)}
            actions={
              <IconButton
                aria-label={isPinned ? `Unpin ${appTitle(app)}` : `Pin ${appTitle(app)} to the Apps bar`}
                aria-pressed={isPinned}
                onClick={() => togglePinnedApp(app.appName)}
                sx={{m: 0}}
                data-testid={`app-pin-${app.appName}`}
              >
                {isPinned ? <PushPinIcon fontSize='small'/> : <PushPinOutlinedIcon fontSize='small'/>}
              </IconButton>
            }
            data-testid={`AppsListing-App-${app.appName}`}
          />
        )
      })}
      {apps.length === 0 &&
       <Typography color='text.secondary' sx={{px: 1}} data-testid='AppsListing-NoMatch'>No apps match.</Typography>}
    </Stack>
  )
}
