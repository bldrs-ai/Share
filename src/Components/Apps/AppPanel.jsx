import React, {ReactElement} from 'react'
import {Box, IconButton, Stack, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {MoreVert as MoreIcon} from '@mui/icons-material'
import useStore from '../../store/useStore'
import {BackButton, CloseButton} from '../Buttons'
import {useIsMobile} from '../Hooks'
import {PANEL_TITLE_HEIGHT} from '../SideDrawer/PanelTitle'
import AppIFrame from './AppIFrame'
import AppIcon from './AppIcon'
import AppMenu from './AppMenu'
import {appTitle} from './appInfo'
import {removeHashParams} from './hashState'


const HEADER_ICON_SIZE = 28


/**
 * An open app in the old shell's drawer: one header (Back to the listing,
 * the app's icon and name, its menu, Close) over the app's frame, which
 * fills the rest edge to edge. The app's page is its own document with its
 * own padding, so the drawer adds none and draws no card around it; the
 * hairline under the header is the only edge between Share and the app.
 *
 * Not a SideDrawer Panel: that one pads its body and titles it with a
 * plain string, and on a phone drops the title, which here is what says
 * which app is open.
 *
 * @property {object} itemJson The open app's registry entry
 * @return {ReactElement}
 */
export default function AppPanel({itemJson}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const reloads = useStore((state) => state.appReloads[itemJson.appName] ?? 0)
  const title = appTitle(itemJson)


  /** Hide panel and remove hash state */
  function onClose() {
    setIsAppsVisible(false)
    removeHashParams()
  }


  return (
    <Stack sx={{height: '100%', overflow: 'hidden'}} role='region' aria-label={title} data-testid='AppPanel'>
      <Stack
        direction='row'
        alignItems='center'
        sx={{
          flex: 'none',
          height: PANEL_TITLE_HEIGHT,
          gap: 0.5,
          borderBottom: `1px solid ${theme.palette.divider}`,
        }}
        data-testid='AppPanel-Header'
      >
        <BackButton onClick={() => setSelectedApp(null)}/>
        <AppIcon app={itemJson} size={HEADER_ICON_SIZE}/>
        <Typography variant='h2' component='h2' noWrap sx={{flex: '1 1 auto', minWidth: 0, pl: 0.75}}>
          {title}
        </Typography>
        <AppMenu
          app={itemJson}
          renderTrigger={({label, ...trigger}) => (
            <IconButton aria-label={label} title={label} {...trigger}><MoreIcon className='icon-share'/></IconButton>
          )}
        />
        {!isMobile && <CloseButton onCloseClick={onClose}/>}
      </Stack>
      <Box sx={{flex: '1 1 auto', minHeight: 0}}>
        <AppIFrame key={reloads} itemJson={itemJson}/>
      </Box>
    </Stack>
  )
}
