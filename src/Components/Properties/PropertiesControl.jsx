import React, {ReactElement} from 'react'
import useStore from '../../store/useStore'
import {ControlButton} from '../Buttons'
import {FormatListBulleted as PropertiesIcon} from '@mui/icons-material'


/**
 * Toggles the visibility of Properties and sets/removes its URL state token
 *
 * @return {ReactElement}
 */
export default function PropertiesControl() {
  const isPropertiesVisible = useStore((state) => state.isPropertiesVisible)
  const setIsPropertiesVisible = useStore((state) => state.setIsPropertiesVisible)
  return (
    <ControlButton
      title='Properties'
      icon={<PropertiesIcon className='icon-share'/>}
      isDialogDisplayed={isPropertiesVisible}
      setIsDialogDisplayed={setIsPropertiesVisible}
      placement='left'
    />
  )
}
