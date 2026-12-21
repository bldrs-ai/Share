import React, {ReactElement} from 'react'
import {Grid} from '@mui/material'
import useStore from '../../store/useStore'
import AppEntry from './AppEntry'
import useApps from './appsList'
import {matchesAppQuery} from './appsQuery'


/**
 * @property {string} [query] Show only the apps it matches (appsQuery.js);
 *   every app when absent, as the old shell's drawer lists them
 * @return {ReactElement}
 */
export default function AppsListing({query = ''}) {
  const apps = useApps()
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const pinnedAppNames = useStore((state) => state.pinnedAppNames)
  const togglePinnedApp = useStore((state) => state.togglePinnedApp)
  return (
    <Grid container spacing={1}>
      {apps.filter((itemJson) => matchesAppQuery(itemJson, query)).map((itemJson) => (
        <Grid key={itemJson.appName}>
          <AppEntry
            onClickCb={() => setSelectedApp(itemJson)}
            itemJson={itemJson}
            isPinned={pinnedAppNames.includes(itemJson.appName)}
            onTogglePin={() => togglePinnedApp(itemJson.appName)}
          />
        </Grid>
      ))}
    </Grid>
  )
}
