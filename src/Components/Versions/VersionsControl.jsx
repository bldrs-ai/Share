import React, {ReactElement} from 'react'
import useStore from '../../store/useStore'
import {ControlButton} from '../Buttons'
import {VERSIONS_TITLE} from './component'
import {History as HistoryIcon} from '@mui/icons-material'


/**
 * ControlButton that toggles VersionsPanel, with nav state
 *
 * @return {ReactElement}
 */
export default function VersionsControl() {
  const isVersionsVisible = useStore((state) => state.isVersionsVisible)
  const setIsVersionsVisible = useStore((state) => state.setIsVersionsVisible)
  return (
    <ControlButton
      title={VERSIONS_TITLE}
      icon={<HistoryIcon className='icon-share'/>}
      isDialogDisplayed={isVersionsVisible}
      setIsDialogDisplayed={setIsVersionsVisible}
      placement='right'
    />
  )
}
