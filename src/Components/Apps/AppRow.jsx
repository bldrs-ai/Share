import React, {ReactElement, useId} from 'react'
import {Box, ButtonBase, Stack, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import AppIcon from './AppIcon'
import {appMeta, appTitle} from './appInfo'


/** The listing's two densities: the old shell's drawer and the new shell's. */
export const APP_ROW_COMFORTABLE = Object.freeze({
  iconSize: 40, nameSize: 16, nameLine: 24, detailSize: 14, detailLine: 20, metaSize: 12, pad: 1.25, gap: 1.5,
})
export const APP_ROW_COMPACT = Object.freeze({
  iconSize: 32, nameSize: 14, nameLine: 20, detailSize: 13, detailLine: 18, metaSize: 12, pad: 1, gap: 1.5,
})

const RUNNING_DOT = 6
// The pin's own padding puts its glyph on the name's line.
const ACTIONS_LIFT = 0.25


/**
 * One app in the Apps listing, in either shell: its icon tile, its name,
 * what it does, and where it comes from and what it may do (appInfo.js).
 * The row opens the app; `actions` are the controls after it (its pin).
 *
 * A running app says so beside its name. There is no Stop here: an app
 * keeps running until it is stopped from its own menu (AppMenu.jsx), so the
 * listing has one trailing control per row, and it is always the pin.
 *
 * The open button is named by the app's title alone and described by the
 * lines under it, so a screen reader's list of buttons reads as app names.
 *
 * @property {object} app A registry entry
 * @property {boolean} isRunning The app has a live frame
 * @property {Function} onOpen Called when the row is picked
 * @property {object} [density] APP_ROW_COMFORTABLE or APP_ROW_COMPACT
 * @property {ReactElement} [actions] Controls after the row's open button
 * @property {string} [data-testid] Set on the row
 * @return {ReactElement}
 */
export default function AppRow({app, isRunning, onOpen, density = APP_ROW_COMFORTABLE, actions = null, ...props}) {
  const theme = useTheme()
  const detailId = useId()
  const title = appTitle(app)
  const meta = appMeta(app)
  const d = density
  return (
    <Stack direction='row' alignItems='flex-start' sx={{gap: 0.5}} data-running={isRunning} {...props}>
      <ButtonBase
        onClick={onOpen}
        aria-label={title}
        aria-describedby={detailId}
        sx={{
          'flex': '1 1 auto',
          'minWidth': 0,
          'alignItems': 'flex-start',
          'justifyContent': 'flex-start',
          'textAlign': 'left',
          'gap': d.gap,
          'p': d.pad,
          'borderRadius': `${theme.shape.borderRadius}px`,
          '&:hover': {backgroundColor: theme.palette.action.hover},
          '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
        }}
      >
        <AppIcon app={app} size={d.iconSize}/>
        <Box sx={{flex: '1 1 auto', minWidth: 0}}>
          <Stack direction='row' alignItems='center' sx={{gap: 1, flexWrap: 'wrap'}}>
            <Typography
              component='span'
              sx={{fontSize: d.nameSize, lineHeight: `${d.nameLine}px`, fontWeight: 'fontWeightMedium'}}
            >
              {title}
            </Typography>
            {isRunning &&
             <Typography
               component='span'
               // The dot is decoration; the word carries it.
               sx={{
                 'display': 'inline-flex',
                 'alignItems': 'center',
                 'gap': 0.5,
                 'fontSize': d.metaSize,
                 'lineHeight': `${d.nameLine}px`,
                 'color': theme.palette.accent.main,
                 '&::before': {
                   content: '""',
                   width: RUNNING_DOT,
                   height: RUNNING_DOT,
                   borderRadius: '50%',
                   backgroundColor: 'currentColor',
                 },
               }}
               data-testid={`AppRow-Running-${app.appName}`}
             >
               Running
             </Typography>}
          </Stack>
          <Box id={detailId}>
            {app.description &&
             <Typography
               color='text.secondary'
               sx={{fontSize: d.detailSize, lineHeight: `${d.detailLine}px`}}
             >
               {app.description}
             </Typography>}
            {meta &&
             <Typography
               color='text.secondary'
               sx={{fontSize: d.metaSize, lineHeight: `${d.detailLine}px`}}
               data-testid={`AppRow-Meta-${app.appName}`}
             >
               {meta}
             </Typography>}
          </Box>
        </Box>
      </ButtonBase>
      {actions && <Box sx={{flex: 'none', pt: d.pad - ACTIONS_LIFT}}>{actions}</Box>}
    </Stack>
  )
}
