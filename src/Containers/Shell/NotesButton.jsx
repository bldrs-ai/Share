import React, {ReactElement} from 'react'
import {ChatOutlined as ChatOutlinedIcon} from '@mui/icons-material'
import useStore from '../../store/useStore'
import ShellIconButton from './ShellIconButton'


/**
 * The top bar's Notes button (design/new/interface-shell.md §2.1, Slice 2):
 * toggles Notes as NotesControl's button does, by its store flag. TopBar2
 * shows it only where OperationsGroup shows NotesControl (`isNotesEnabled`,
 * a GitHub model).
 *
 * The flag is all it touches. The panel follows through usePanelSync, and
 * the `i` hash through ShellMounts#NotesSync, the one place that writes it
 * in the new shell: a phone's Notes button moves into the More menu
 * (slice 3, #2463), which is mounted only while open, so the hash can't
 * live in the button the way ControlButtonWithHashState keeps it in the
 * old one.
 *
 * @property {number} size The button's size: the capsule's height
 * @return {ReactElement}
 */
export default function NotesButton({size}) {
  const isNotesVisible = useStore((state) => state.isNotesVisible)
  const setIsNotesVisible = useStore((state) => state.setIsNotesVisible)
  return (
    <ShellIconButton
      label='Notes'
      isActive={isNotesVisible}
      isPressed={isNotesVisible}
      onClick={() => setIsNotesVisible(!isNotesVisible)}
      size={size}
      data-testid='TopBar2-Notes'
    >
      <ChatOutlinedIcon className='icon-share'/>
    </ShellIconButton>
  )
}
