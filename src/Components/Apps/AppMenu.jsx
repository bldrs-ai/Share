import React, {ReactElement, useState} from 'react'
import {ListItemIcon, ListItemText, Menu, MenuItem} from '@mui/material'
import {
  OpenInNew as OpenInNewIcon,
  Refresh as ReloadIcon,
  StopCircleOutlined as StopIcon,
} from '@mui/icons-material'
import useStore from '../../store/useStore'
import {appTitle} from './appInfo'


/**
 * An open app's menu, hung from the "more" button in its header, in either
 * shell: Reload, Open in a new tab, Stop.
 *
 * Stop lives here and nowhere in the listing: pinning is how a user keeps
 * or drops an app, and stopping one is the fix for an app that has gone
 * wrong, beside Reload, the other one. Stop ends the app's frame and
 * returns to the listing (AppsSlice#closeRunningApp); Reload replaces the
 * frame's document (AppsSlice#reloadApp). In a tab of its own the app has
 * no host, so it runs without the viewer's bridge.
 *
 * The shells draw their own icon buttons, so the trigger is theirs:
 * `renderTrigger` gets the props a menu button needs.
 *
 * @property {object} app The open app's registry entry
 * @property {Function} renderTrigger `({label, onClick, ...aria}) => ReactElement`
 * @return {ReactElement}
 */
export default function AppMenu({app, renderTrigger}) {
  const reloadApp = useStore((state) => state.reloadApp)
  const closeRunningApp = useStore((state) => state.closeRunningApp)
  const [anchor, setAnchor] = useState(null)
  const title = appTitle(app)
  const close = () => setAnchor(null)
  const pick = (action) => () => {
    close()
    action()
  }
  return (
    <>
      {renderTrigger({
        'label': `${title} options`,
        'onClick': (event) => setAnchor(event.currentTarget),
        'aria-haspopup': 'menu',
        'aria-expanded': Boolean(anchor),
        'data-testid': `AppMenu-Button-${app.appName}`,
      })}
      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={close}
        anchorOrigin={{vertical: 'bottom', horizontal: 'right'}}
        transformOrigin={{vertical: 'top', horizontal: 'right'}}
        data-testid={`AppMenu-${app.appName}`}
      >
        <MenuItem onClick={pick(() => reloadApp(app.appName))}>
          <ListItemIcon><ReloadIcon fontSize='small'/></ListItemIcon>
          <ListItemText>Reload</ListItemText>
        </MenuItem>
        <MenuItem onClick={pick(() => window.open(new URL(app.action, window.location.href).href, '_blank', 'noopener'))}>
          <ListItemIcon><OpenInNewIcon fontSize='small'/></ListItemIcon>
          <ListItemText>Open in a new tab</ListItemText>
        </MenuItem>
        <MenuItem onClick={pick(() => closeRunningApp(app.appName))}>
          <ListItemIcon><StopIcon fontSize='small'/></ListItemIcon>
          <ListItemText>Stop</ListItemText>
        </MenuItem>
      </Menu>
    </>
  )
}
