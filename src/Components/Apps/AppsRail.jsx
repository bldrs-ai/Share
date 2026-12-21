import React, {ReactElement} from 'react'
import {Box, IconButton, Paper} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import useStore from '../../store/useStore'
import {TooltipIconButton} from '../Buttons'
import {ROW_PITCH} from '../../Containers/layoutConstants'
import AppIcon from './AppIcon'
import {appTitle} from './appInfo'
import useAppsRail from './useAppsRail'
import {Close as CloseIcon} from '@mui/icons-material'


// The close badge on a running app's cell: small, in the cell's top-right
// corner, shown on hover / keyboard focus so it doesn't crowd the icons.
const CLOSE_BADGE_SIZE = 18
const CLOSE_BADGE_INSET = 2
const RAIL_ICON_SIZE = 27


/**
 * The workspace Apps bar (#1993): the Apps drawer docked to the page's
 * right border, the way the ProjectsDrawer collapses to its rail. One
 * control cell wide, under the TopBar's Apps button. Lists pinned apps,
 * then apps running this session; clicking one opens the Apps drawer on
 * it. When it shows is useAppsRail's call — shared with the ViewCube,
 * which insets itself by the bar's width.
 *
 * @return {ReactElement|null}
 */
export default function AppsRail() {
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const closeRunningApp = useStore((state) => state.closeRunningApp)
  const {isVisible, docked} = useAppsRail()
  const theme = useTheme()

  if (!isVisible) {
    return null
  }

  return (
    <Paper
      elevation={0}
      sx={{
        // Positioned so it paints above the earlier-in-DOM canvas.
        position: 'relative',
        flexShrink: 0,
        width: `${ROW_PITCH}px`,
        height: '100%',
        borderRadius: 0,
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        backgroundColor: theme.palette.secondary.workspaceBackground,
        borderLeft: `1px solid ${theme.palette.secondary.workspaceBorder}`,
      }}
      data-testid='AppsRail'
    >
      {docked.map(({app, isPinned}) => (
        <Box
          key={app.appName}
          sx={{
            'position': 'relative',
            '& .apps-rail-close': {opacity: 0},
            '&:hover .apps-rail-close, &:focus-within .apps-rail-close': {opacity: 1},
          }}
          data-testid={`apps-rail-${app.appName}`}
        >
          <TooltipIconButton
            title={appTitle(app)}
            placement='left'
            icon={<AppIcon app={app} size={RAIL_ICON_SIZE}/>}
            onClick={() => {
              setSelectedApp(app)
              setIsAppsVisible(true)
            }}
            dataTestId={`apps-rail-open-${app.appName}`}
          />
          {!isPinned &&
           <IconButton
             className='apps-rail-close'
             aria-label={`Close ${appTitle(app)}`}
             onClick={() => closeRunningApp(app.appName)}
             sx={{
               position: 'absolute',
               top: CLOSE_BADGE_INSET,
               right: CLOSE_BADGE_INSET,
               width: CLOSE_BADGE_SIZE,
               height: CLOSE_BADGE_SIZE,
               minWidth: 0,
               margin: 0,
               padding: 0,
               fontSize: CLOSE_BADGE_SIZE - 4,
               backgroundColor: theme.palette.secondary.workspacePaper,
             }}
             data-testid={`apps-rail-close-${app.appName}`}
           >
             <CloseIcon fontSize='inherit'/>
           </IconButton>}
        </Box>
      ))}
    </Paper>
  )
}
