import React, {ReactElement, useState} from 'react'
import {Divider, ListItemText, MenuItem, MenuList} from '@mui/material'
import {LogoB} from '../../Components/Logo/Logo'
import {MARKETING_LINKS} from '../../Components/Workspace/LogoMenu'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import ShellIconButton from './ShellIconButton'
import {BAR_INSET, DRAWER_MENU_WIDTH, TOP_BAR_HEIGHT_DESKTOP, TOUCH_TARGET} from './shellLayout'
import PkgJson from '../../../package.json'


/** The menu's id, for the button's `aria-controls` */
const BLDRS_MENU_ID = 'BldrsMenu'


/**
 * The Bldrs mark menu at the foot of the Sessions drawer
 * (design/new/interface-shell.md §2.5, Slice 6, D7): About, Help and
 * Shortcuts, then the marketing pages, Pricing and News (LogoMenu's links,
 * opened in a new tab). The mark's tooltip carries the version, as
 * LogoMenu's and AboutControl's do.
 *
 * Every item only flips a store flag: the dialogs are ShellMounts', which
 * is always mounted, because this menu is drawn only while the drawer is
 * open (and a phone's drawer closes on a pick), and a cold `#about:` or
 * `#help:` link, or a first visit, has to open them with the drawer closed.
 *
 * No Sign up while signed out, though the mocks show one: sign-in goes
 * straight to a GitHub or Google connection, which skips Auth0's sign-up
 * screen, and the first sign-in already makes the account (§4, the Sign up
 * row), so a Sign up item would do what Sign in does.
 *
 * @property {boolean} isMobile Whether to size for a phone (44px targets)
 * @return {ReactElement}
 */
export default function BldrsMenu({isMobile}) {
  const setIsAboutVisible = useStore((state) => state.setIsAboutVisible)
  const setIsHelpVisible = useStore((state) => state.setIsHelpVisible)
  const setIsShortcutsVisible = useStore((state) => state.setIsShortcutsVisible)
  const [anchorEl, setAnchorEl] = useState(null)
  const [isOpen, setIsOpen] = useState(false)
  const close = () => setIsOpen(false)
  const openDialog = (setVisible) => () => {
    close()
    setVisible(true)
  }
  const itemSx = isMobile ? {minHeight: TOUCH_TARGET} : {}
  return (
    <>
      <ShellIconButton
        ref={setAnchorEl}
        label='Bldrs menu'
        title={`Bldrs ${PkgJson.version}`}
        isActive={isOpen}
        aria-haspopup='menu'
        aria-expanded={isOpen}
        aria-controls={isOpen ? BLDRS_MENU_ID : undefined}
        onClick={() => setIsOpen(!isOpen)}
        // A desktop's is the top bar's button size.
        size={isMobile ? TOUCH_TARGET : TOP_BAR_HEIGHT_DESKTOP - (2 * BAR_INSET)}
        data-testid='BldrsMenu-Button'
      >
        <LogoB/>
      </ShellIconButton>
      <BarDropdown
        anchorEl={anchorEl}
        open={isOpen}
        onClose={close}
        id={BLDRS_MENU_ID}
        role='presentation'
        placement='top-start'
        sx={{width: DRAWER_MENU_WIDTH}}
        data-testid='BldrsMenu'
      >
        <MenuList aria-label='Bldrs' autoFocusItem={isOpen} sx={{p: 0.5}}>
          <MenuItem onClick={openDialog(setIsAboutVisible)} sx={itemSx} data-testid='BldrsMenu-About'>
            <ListItemText>About</ListItemText>
          </MenuItem>
          <MenuItem onClick={openDialog(setIsHelpVisible)} sx={itemSx} data-testid='BldrsMenu-Help'>
            <ListItemText>Help</ListItemText>
          </MenuItem>
          <MenuItem onClick={openDialog(setIsShortcutsVisible)} sx={itemSx} data-testid='BldrsMenu-Shortcuts'>
            <ListItemText>Shortcuts</ListItemText>
          </MenuItem>
          <Divider/>
          {MARKETING_LINKS.map((link) => (
            <MenuItem
              key={link.label}
              component='a'
              href={link.href}
              target='_blank'
              rel='noopener noreferrer'
              onClick={close}
              sx={itemSx}
              data-testid={`BldrsMenu-${link.label}`}
            >
              <ListItemText>{link.label}</ListItemText>
            </MenuItem>
          ))}
        </MenuList>
      </BarDropdown>
    </>
  )
}
