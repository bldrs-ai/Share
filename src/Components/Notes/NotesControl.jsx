import React, {ReactElement} from 'react'
import {ControlButtonWithHashState} from '../Buttons'
import {HASH_PREFIX_NOTES} from './hashState'
import useNotesSync from './useNotesSync'
import {ChatOutlined as ChatOutlinedIcon} from '@mui/icons-material'


/**
 * Toggles the visibility of Notes and sets/removes its URL state token.
 * The notes fetch, markers and hash selection it keeps running are
 * useNotesSync's.
 *
 * @return {ReactElement}
 */
export default function NotesControl() {
  const {isNotesVisible, setIsNotesVisible} = useNotesSync()
  return (
    <ControlButtonWithHashState
      title='Notes'
      icon={<ChatOutlinedIcon className='icon-share'/>}
      isDialogDisplayed={isNotesVisible}
      setIsDialogDisplayed={setIsNotesVisible}
      hashPrefix={HASH_PREFIX_NOTES}
      placement='left'
    />
  )
}
