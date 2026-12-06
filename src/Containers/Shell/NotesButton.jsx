import React, {ReactElement} from 'react'
import {AdjustOutlined as IssueIcon} from '@mui/icons-material'
import useStore from '../../store/useStore'
import ShellIconButton from './ShellIconButton'


/** The new shell's glyph for Notes: an issue's (GitHub's open-issue ring and dot) */
export const NotesIcon = IssueIcon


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
 * Its icon is an issue's (Follow-up A, #2484): Notes are GitHub issues, and
 * the speech bubble it had read as the chat. NotesIcon is the one glyph for
 * Notes in the new shell, so a phone's More menu row shows the same. The
 * old shell's NotesControl keeps its own.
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
      <NotesIcon className='icon-share'/>
    </ShellIconButton>
  )
}
