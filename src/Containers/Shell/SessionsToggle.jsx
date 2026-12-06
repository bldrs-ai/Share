import React, {ReactElement} from 'react'
import {ViewSidebarOutlined as ViewSidebarOutlinedIcon} from '@mui/icons-material'
import useStore from '../../store/useStore'
import ShellIconButton from './ShellIconButton'


/** The Sessions drawer's id, for the toggle's `aria-controls` */
export const SESSIONS_DRAWER_ID = 'SessionsDrawer'


/** The toggle's id: where focus goes back to when the drawer closes */
export const SESSIONS_TOGGLE_ID = 'SessionsToggle'


/**
 * Gives the toggle focus: where it goes when the drawer closes, by any way
 * but a pick that opens a dialog over it (that dialog takes focus, and hands
 * it back here on close; SessionsDrawer.jsx#addModel).
 */
export function focusSessionsToggle() {
  document.getElementById(SESSIONS_TOGGLE_ID)?.focus({preventScroll: true})
}


/**
 * The top bar's Sessions toggle (design/new/interface-shell.md §2.1, §2.5,
 * Slice 6): opens and closes the Sessions drawer, in the Active stage while
 * it is open. The mocks also put a tag for the current session beside it
 * while the drawer is closed; that needs sessions as data (§4 (c)), so there
 * is no tag yet.
 *
 * A disclosure button (§3.4): `aria-expanded` says whether the drawer is
 * open. Opening moves focus into the drawer (SessionsDrawer.jsx), and
 * Escape here closes an open drawer too, since the toggle comes after the
 * drawer in the DOM and the drawer's own Escape only hears keys from inside
 * it.
 *
 * @property {number} size The capsule's height: 32px on a desktop, the 44px
 *   target on a phone
 * @return {ReactElement}
 */
export default function SessionsToggle({size}) {
  const isOpen = useStore((state) => state.isSessionsDrawerOpen)
  const setIsOpen = useStore((state) => state.setIsSessionsDrawerOpen)
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && isOpen) {
      event.stopPropagation()
      setIsOpen(false)
    }
  }
  return (
    <ShellIconButton
      id={SESSIONS_TOGGLE_ID}
      label='Sessions'
      isActive={isOpen}
      aria-expanded={isOpen}
      // Only while open: the drawer is drawn only then (SessionsDrawer.jsx),
      // and aria-controls must name an element that is in the DOM.
      aria-controls={isOpen ? SESSIONS_DRAWER_ID : undefined}
      onClick={() => setIsOpen(!isOpen)}
      onKeyDown={onKeyDown}
      size={size}
      data-testid='TopBar2-SessionsToggle'
    >
      <ViewSidebarOutlinedIcon className='icon-share'/>
    </ShellIconButton>
  )
}
