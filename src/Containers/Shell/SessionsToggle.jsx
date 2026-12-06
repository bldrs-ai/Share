import React, {ReactElement} from 'react'
import {ViewSidebarOutlined as ViewSidebarOutlinedIcon} from '@mui/icons-material'
import useStore from '../../store/useStore'
import ShellIconButton from './ShellIconButton'


/** The Sessions drawer's id, for the toggle's `aria-controls` */
export const SESSIONS_DRAWER_ID = 'SessionsDrawer'


/** The toggle's id: where focus goes back to when the drawer closes from inside */
export const SESSIONS_TOGGLE_ID = 'SessionsToggle'


/**
 * The top bar's Sessions toggle (design/new/interface-shell.md §2.1, §2.5,
 * Slice 6): opens and closes the Sessions drawer, in the Active stage while
 * it is open. The mocks also put a tag for the current session beside it
 * while the drawer is closed; that needs sessions as data (§4 (c)), so there
 * is no tag yet.
 *
 * @property {number} size The capsule's height: 32px on a desktop, the 44px
 *   target on a phone
 * @return {ReactElement}
 */
export default function SessionsToggle({size}) {
  const isOpen = useStore((state) => state.isSessionsDrawerOpen)
  const setIsOpen = useStore((state) => state.setIsSessionsDrawerOpen)
  return (
    <ShellIconButton
      id={SESSIONS_TOGGLE_ID}
      label='Sessions'
      isActive={isOpen}
      isPressed={isOpen}
      aria-controls={isOpen ? SESSIONS_DRAWER_ID : undefined}
      onClick={() => setIsOpen(!isOpen)}
      size={size}
      data-testid='TopBar2-SessionsToggle'
    >
      <ViewSidebarOutlinedIcon className='icon-share'/>
    </ShellIconButton>
  )
}
