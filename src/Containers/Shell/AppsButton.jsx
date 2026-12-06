import React, {ReactElement, forwardRef} from 'react'
import {WidgetsOutlined as WidgetsIcon} from '@mui/icons-material'
import {TITLE_APPS} from '../../Components/Apps/component'
import useStore from '../../store/useStore'
import ShellIconButton from './ShellIconButton'


/** The Apps drawer's id, for the Apps button's `aria-controls` */
export const APPS_DRAWER_ID = 'ShellAppsDrawer'


/** The top bar's Apps button's id: where focus goes back to when the floating drawer closes */
export const APPS_BUTTON_ID = 'ShellAppsButton'


/** The app bar's Apps button's id: where focus goes when the pinned column collapses */
export const APP_BAR_BUTTON_ID = 'ShellAppBarAppsButton'


/**
 * The Apps button (design/new/interface-shell.md §2.1, §2.7, Slice 8): opens
 * and closes Apps, in the Active stage while it is open, as AppsControl's
 * button does in the old shell. It flips `isAppsVisible` only; the `apps`
 * hash follows through ShellMounts#AppsMounts, the one place that writes it
 * in the new shell, so a closed drawer, a collapsed bar or a phone (where
 * Apps is in the More menu, mounted only while open) keep it all the same.
 *
 * Drawn in the top bar's right capsule, last, and in the app bar while the
 * pinned drawer is collapsed (AppsDrawer.jsx#AppBar), which then holds it
 * instead of the top bar. While the pinned column is open, a click
 * collapses it to that bar; while it is collapsed, a click opens it.
 * Forwards its ref to the button.
 * Callers draw it only where Apps is enabled (`isAppsEnabled`, the Apps kill
 * switch, as TopBar and OperationsGroup gate AppsControl).
 *
 * @property {number} size The button's size: the capsule's height, or the
 *   app bar's button size
 * @property {string} [id] APPS_BUTTON_ID in the top bar, APP_BAR_BUTTON_ID
 *   in the app bar
 * @return {ReactElement}
 */
const AppsButton = forwardRef(function AppsButton({size, id = APPS_BUTTON_ID, ...props}, ref) {
  const isAppsVisible = useStore((state) => state.isAppsVisible)
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)
  return (
    <ShellIconButton
      ref={ref}
      id={id}
      label={TITLE_APPS}
      isActive={isAppsVisible}
      aria-expanded={isAppsVisible}
      aria-controls={isAppsVisible ? APPS_DRAWER_ID : undefined}
      onClick={() => setIsAppsVisible(!isAppsVisible)}
      size={size}
      {...props}
    >
      <WidgetsIcon className='icon-share'/>
    </ShellIconButton>
  )
})


export default AppsButton
