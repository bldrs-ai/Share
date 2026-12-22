import React, {ReactElement} from 'react'
import {InputBase, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  PushPin as PinnedIcon,
  PushPinOutlined as PinIcon,
  Search as SearchIcon,
} from '@mui/icons-material'
import useStore from '../../store/useStore'
import AppRow from './AppRow'
import {appTitle} from './appInfo'
import {openApp, toggleAppPin} from './appsActions'
import {listedApps} from './appsListState'


/**
 * The apps, as both shells list them: the search, then one row per app
 * (AppRow.jsx), pinned apps first (appsListState.js#listedApps). Picking a
 * row opens the app; a row ends in one control, its pin, which keeps the
 * app first in this list and docked on the Apps bar across reloads. A
 * running app says so on its row; stopping one is in the open app's menu
 * (AppMenu.jsx).
 *
 * One component for the old shell's panel (AppsListing.jsx) and the new
 * shell's drawer (Containers/Shell/AppsDrawer.jsx), which differ only in
 * what they pass: the density, the search field's size and the icon button
 * each shell draws. The search text is the store's `appsQuery`, so it is
 * the same in either.
 *
 * @property {string} testIdPrefix `AppsListing` or `AppsDrawer`: the rows are
 *   `<prefix>-App-<appName>`, the search `<prefix>-Search`, the empty state
 *   `<prefix>-NoMatch`, and `<prefix>-Loading` while the toolbench lists
 *   are on their way
 * @property {Function} renderPin `({label, isPressed, onClick, 'data-testid',
 *   children}) => ReactElement`: the shell's icon button for a row's pin
 * @property {string} [density] An AppRow density
 * @property {number} searchHeight The search field's height, in px
 * @property {object} [searchRef] A ref for the search's input
 * @property {object} [searchSx] The shell's own look for the search field
 * @property {object} [noMatchSx] and for the empty state's text
 * @return {ReactElement}
 */
export default function AppsList({testIdPrefix, renderPin, density, searchHeight, searchRef, searchSx, noMatchSx}) {
  const theme = useTheme()
  const query = useStore((state) => state.appsQuery)
  const setQuery = useStore((state) => state.setAppsQuery)
  // The fields listedApps reads, each stable between changes.
  const pinnedAppNames = useStore((state) => state.pinnedAppNames)
  const runningApps = useStore((state) => state.runningApps)
  const toolbenchApps = useStore((state) => state.toolbenchApps)
  const isLoadingToolbench = useStore((state) => state.toolbenchStatus === 'loading')
  const rows = listedApps({appsQuery: query, pinnedAppNames, runningApps, toolbenchApps})
  return (
    <>
      <InputBase
        inputRef={searchRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder='Search apps'
        startAdornment={<SearchIcon fontSize='small' sx={{mr: 1, color: theme.palette.action.active}}/>}
        inputProps={{'aria-label': 'Search apps', 'data-testid': `${testIdPrefix}-Search`}}
        sx={{
          'display': 'flex',
          'height': searchHeight,
          'px': 1.25,
          'boxSizing': 'border-box',
          'backgroundColor': theme.palette.background.paper,
          'border': `1px solid ${theme.palette.divider}`,
          'borderRadius': `${theme.shape.borderRadius}px`,
          '& input': {p: 0, height: '100%'},
          '&.Mui-focused': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-1px'},
          ...searchSx,
        }}
      />
      {rows.map(({app, isPinned, isRunning}) => (
        <AppRow
          key={app.appName}
          app={app}
          isRunning={isRunning}
          onOpen={() => openApp(app)}
          density={density}
          actions={renderPin({
            'label': isPinned ? `Unpin ${appTitle(app)}` : `Pin ${appTitle(app)} to the Apps bar`,
            'isPressed': isPinned,
            'onClick': () => toggleAppPin(app.appName),
            'data-testid': `app-pin-${app.appName}`,
            'children': isPinned ? <PinnedIcon fontSize='small'/> : <PinIcon fontSize='small'/>,
          })}
          data-testid={`${testIdPrefix}-App-${app.appName}`}
          data-pinned={isPinned}
        />
      ))}
      {rows.length === 0 &&
       <Typography color='text.secondary' sx={{px: 1, ...noMatchSx}} data-testid={`${testIdPrefix}-NoMatch`}>
         No apps match.
       </Typography>}
      {isLoadingToolbench &&
       <Typography variant='caption' role='status' sx={{px: 1}} data-testid={`${testIdPrefix}-Loading`}>
         Loading more apps...
       </Typography>}
    </>
  )
}
