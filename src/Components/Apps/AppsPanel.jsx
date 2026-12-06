import React, {ReactElement} from 'react'
import useStore from '../../store/useStore'
import Panel from '../SideDrawer/Panel'
import AppsListing from './AppsListing'
import {removeHashParams} from './hashState'


/**
 * The apps listing in a titled panel, as the old shell's drawers show it.
 * The new shell's Apps drawer (Containers/Shell/AppsDrawer.jsx) has its own
 * header and close, and hosts it with `isHosted`: the listing alone, which
 * it filters by its search.
 *
 * @property {boolean} [isHosted] Draw the listing without the panel
 * @property {string} [query] With `isHosted`, the drawer's search
 * @return {ReactElement}
 */
export default function AppsPanel({isHosted = false, query = ''}) {
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)


  /** Hide panel and remove hash state */
  function onClose() {
    setIsAppsVisible(false)
    removeHashParams()
  }


  if (isHosted) {
    return <AppsListing query={query}/>
  }
  return (
    <Panel title='Apps' onClose={onClose} data-testid='AppsPanel'>
      <AppsListing/>
    </Panel>
  )
}
