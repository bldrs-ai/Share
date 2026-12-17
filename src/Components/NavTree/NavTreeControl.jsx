import React, {ReactElement} from 'react'
import useStore from '../../store/useStore'
import {ControlButton} from '../Buttons'
import {Segment as ListIcon} from '@mui/icons-material'


/**
 * Button and url hash state to control the NavTree
 *
 * @return {ReactElement}
 */
export default function NavTreeControl() {
  const isNavTreeVisible = useStore((state) => state.isNavTreeVisible)
  const setIsNavTreeVisible = useStore((state) => state.setIsNavTreeVisible)
  return (
    <ControlButton
      title='Navigation'
      icon={<ListIcon className='icon-share'/>}
      isDialogDisplayed={isNavTreeVisible}
      setIsDialogDisplayed={setIsNavTreeVisible}
      placement='right'
    />
  )
}
