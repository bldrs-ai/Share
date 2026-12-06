import React, {ReactElement, useState} from 'react'
import {Divider, ListItemIcon, ListItemText, MenuItem, MenuList} from '@mui/material'
import {
  LoginOutlined as LoginOutlinedIcon,
  LogoutOutlined as LogoutOutlinedIcon,
  Check as CheckIcon,
  MoreVert as MoreVertIcon,
  SlideshowOutlined as PresentIcon,
  WidgetsOutlined as WidgetsIcon,
} from '@mui/icons-material'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import {startLogin} from '../../Auth0/gateLogin'
import {endSessionLogoutOptions} from '../../Auth0/logoutOptions'
import {TITLE_APPS} from '../../Components/Apps/component'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import {NotesIcon} from './NotesButton'
import ShellIconButton from './ShellIconButton'
import {PRESENT_MODE_LABEL, setPresentMode} from './presentModeState'
import {ICON_SIZE_MENU_PHONE, TOUCH_TARGET} from './shellLayout'


/** The More menu's width, from the Mobile board */
export const MORE_MENU_WIDTH = 220


/** The menu's id, for the button's `aria-controls` */
const MORE_MENU_ID = 'MoreMenu'


/**
 * The More button's id: where focus goes back to when a sheet opened from
 * the menu closes from inside (the Apps sheet, AppsDrawer.jsx#AppsDrawerBody)
 */
export const MORE_BUTTON_ID = 'TopBar2-MoreButton'


/**
 * The phone's More menu (design/new/interface-shell.md §2.1, Slice 3): what
 * a desktop's top bar shows that a phone's has no room for.
 *
 * - Notes, for a GitHub model (`isNotesEnabled`), as the desktop's Notes
 *   button. It flips `isNotesVisible` only; the sheet follows through
 *   usePanelSync and the `i` hash through ShellMounts#NotesSync, which is
 *   why neither lives here: this menu is mounted only while open.
 * - Sign in while signed out, Sign out while signed in (`isLoginEnabled`),
 *   the same actions as the Profile menu's Log in and Log out. Sign in
 *   opens ProfileControl's login dialog, which TopBar2 keeps mounted on a
 *   phone too.
 *
 * - Apps (slice 8, #2468), where Apps is enabled (`isAppsEnabled`, the Apps
 *   kill switch). It flips `isAppsVisible` only; the Apps sheet follows
 *   through ShellMounts#AppsMounts, which also writes the `apps` hash.
 *
 * - Present mode (slice 9, #2469), after a divider, as in the Vision menu:
 *   a toggle, ticked while on, that closes the menu. On a peeked top bar,
 *   unticking it brings both bars back.
 *
 * There is no Sign up: sign-in is a GitHub or Google connection straight
 * from the login dialog, so Auth0's sign-up screen is never shown, and the
 * first sign-in is the sign-up.
 *
 * Draws nothing while it would be empty but for Present mode.
 *
 * @return {ReactElement|null}
 */
export default function MoreMenu() {
  const isNotesEnabled = useStore((state) => state.isNotesEnabled)
  const isLoginEnabled = useStore((state) => state.isLoginEnabled)
  const isAppsEnabled = useStore((state) => state.isAppsEnabled)
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)
  const setIsNotesVisible = useStore((state) => state.setIsNotesVisible)
  const setIsLoginVisible = useStore((state) => state.setIsLoginVisible)
  const isPresentMode = useStore((state) => state.isPresentMode)
  const {isAuthenticated, logout} = useAuth0()
  const [anchorEl, setAnchorEl] = useState(null)
  const [isOpen, setIsOpen] = useState(false)
  // Present mode alone doesn't make the menu worth drawing: the Vision
  // menu offers it on a phone too.
  if (!isNotesEnabled && !isLoginEnabled && !isAppsEnabled) {
    return null
  }

  const close = () => setIsOpen(false)
  const onNotes = () => {
    close()
    setIsNotesVisible(true)
  }
  const onApps = () => {
    close()
    setIsAppsVisible(true)
  }
  // As ProfileControl's Log in: a sign-in started here is not a gate's
  // (Auth0/gateLogin.js).
  const onSignIn = () => {
    close()
    startLogin()
    setIsLoginVisible(true)
  }
  // As ProfileControl's Log out (Auth0/logoutOptions.js has why it ends
  // the Auth0 session too).
  const onSignOut = () => {
    close()
    logout(endSessionLogoutOptions())
  }
  const items = []
  if (isNotesEnabled) {
    items.push(
      <MenuItem key='notes' onClick={onNotes} sx={{minHeight: TOUCH_TARGET}} data-testid='MoreMenu-Notes'>
        <ListItemIcon><NotesIcon className='icon-share'/></ListItemIcon>
        <ListItemText>Notes</ListItemText>
      </MenuItem>,
    )
  }
  if (isAppsEnabled) {
    items.push(
      <MenuItem key='apps' onClick={onApps} sx={{minHeight: TOUCH_TARGET}} data-testid='MoreMenu-Apps'>
        <ListItemIcon><WidgetsIcon className='icon-share'/></ListItemIcon>
        <ListItemText>{TITLE_APPS}</ListItemText>
      </MenuItem>,
    )
  }
  if (isLoginEnabled) {
    items.push(isAuthenticated ?
      <MenuItem key='out' onClick={onSignOut} sx={{minHeight: TOUCH_TARGET}} data-testid='MoreMenu-SignOut'>
        <ListItemIcon><LogoutOutlinedIcon className='icon-share'/></ListItemIcon>
        <ListItemText>Sign out</ListItemText>
      </MenuItem> :
      <MenuItem key='in' onClick={onSignIn} sx={{minHeight: TOUCH_TARGET}} data-testid='MoreMenu-SignIn'>
        <ListItemIcon><LoginOutlinedIcon className='icon-share'/></ListItemIcon>
        <ListItemText>Sign in</ListItemText>
      </MenuItem>,
    )
  }
  const onPresentMode = () => {
    close()
    setPresentMode(!isPresentMode, true)
  }
  items.push(<Divider key='present-divider'/>)
  items.push(
    <MenuItem
      key='present'
      role='menuitemcheckbox'
      aria-checked={isPresentMode}
      onClick={onPresentMode}
      sx={{minHeight: TOUCH_TARGET}}
      data-testid='MoreMenu-PresentMode'
    >
      <ListItemIcon><PresentIcon className='icon-share'/></ListItemIcon>
      <ListItemText>{PRESENT_MODE_LABEL}</ListItemText>
      {isPresentMode && <CheckIcon fontSize='small' sx={{ml: 1}}/>}
    </MenuItem>,
  )
  return (
    <>
      <ShellIconButton
        ref={setAnchorEl}
        id={MORE_BUTTON_ID}
        label='More'
        isActive={isOpen}
        aria-haspopup='menu'
        aria-expanded={isOpen}
        aria-controls={isOpen ? MORE_MENU_ID : undefined}
        onClick={() => setIsOpen(!isOpen)}
        size={TOUCH_TARGET}
        data-testid='TopBar2-More'
      >
        <MoreVertIcon className='icon-share'/>
      </ShellIconButton>
      <BarDropdown
        anchorEl={anchorEl}
        open={isOpen}
        onClose={close}
        id={MORE_MENU_ID}
        role='presentation'
        placement='bottom-end'
        sx={{width: MORE_MENU_WIDTH}}
        data-testid='MoreMenu'
      >
        <MenuList
          aria-label='More'
          autoFocusItem={isOpen}
          // The rows' leading icons at the Mobile board's glyph and ink
          // (Follow-up A), over `.icon-share`'s 40px; the check mark keeps
          // its own size.
          sx={{
            'p': 0.5,
            '& .MuiListItemIcon-root svg': {
              width: ICON_SIZE_MENU_PHONE,
              height: ICON_SIZE_MENU_PHONE,
              fontSize: ICON_SIZE_MENU_PHONE,
              fill: 'currentColor',
              color: 'action.active',
            },
          }}
        >
          {items}
        </MenuList>
      </BarDropdown>
    </>
  )
}
