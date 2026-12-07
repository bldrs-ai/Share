import React, {ReactElement} from 'react'
import useStore from '../../store/useStore'
import Panel from '../SideDrawer/Panel'
import AppsListing from './AppsListing'
import {removeHashParams} from './hashState'


/**
 * The apps listing in a titled panel, as the old shell's drawers show it.
 * The new shell's Apps drawer (Containers/Shell/AppsDrawer.jsx) lists the
 * apps in rows of its own (interface-shell.md "Follow-up I") and doesn't
 * draw this.
 *
 * @return {ReactElement}
 */
export default function AppsPanel() {
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)


  /** Hide panel and remove hash state */
  function onClose() {
    setIsAppsVisible(false)
    removeHashParams()
  }


  return (
    <Panel title='Apps' onClose={onClose} data-testid='AppsPanel'>
      <AppsListing/>
    </Panel>
  )
}
