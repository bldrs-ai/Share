import React, {ReactElement} from 'react'
import Panel from '../SideDrawer/Panel'
import AppsListing from './AppsListing'
import {closeApps} from './appsActions'


/**
 * The apps listing in a titled panel, as the old shell's drawers show it.
 * The new shell's Apps drawer (Containers/Shell/AppsDrawer.jsx) draws the
 * same list (AppsList.jsx) under its own header. Closing only flips the
 * flag: the `apps` token follows it (app/panelHashTable.js).
 *
 * @return {ReactElement}
 */
export default function AppsPanel() {
  return (
    <Panel title='Apps' onClose={closeApps} data-testid='AppsPanel'>
      <AppsListing/>
    </Panel>
  )
}
