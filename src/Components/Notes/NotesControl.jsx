import React, {ReactElement} from 'react'
import {ControlButton} from '../Buttons'
import useStore from '../../store/useStore'
import {ChatOutlined as ChatOutlinedIcon} from '@mui/icons-material'


/**
 * Toggles the visibility of Notes. The `i` hash, the notes fetch, the markers
 * and the hash selection follow the flag from app/PanelHashes.jsx, once for
 * the page.
 *
 * @return {ReactElement}
 */
export default function NotesControl() {
  const isNotesVisible = useStore((state) => state.isNotesVisible)
  const setIsNotesVisible = useStore((state) => state.setIsNotesVisible)
  return (
    <ControlButton
      title='Notes'
      icon={<ChatOutlinedIcon className='icon-share'/>}
      isDialogDisplayed={isNotesVisible}
      setIsDialogDisplayed={setIsNotesVisible}
      placement='left'
    />
  )
}
