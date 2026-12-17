import React, {ReactElement} from 'react'
import useStore from '../../store/useStore'
import {ControlButton} from '../Buttons'
import {WidgetsOutlined as WidgetsIcon} from '@mui/icons-material'


/**
 * This button hosts the AppsDialog component and toggles it open and
 * closed.
 *
 * @return {ReactElement}
 */
export default function AppsControl() {
  const isAppsVisible = useStore((state) => state.isAppsVisible)
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)
  return (
    <ControlButton
      title='Apps'
      icon={<WidgetsIcon className='icon-apps'/>}
      isDialogDisplayed={isAppsVisible}
      setIsDialogDisplayed={setIsAppsVisible}
      placement='bottom'
    >
      <></>
    </ControlButton>
  )
}
