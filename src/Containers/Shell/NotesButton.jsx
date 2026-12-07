import React, {ReactElement} from 'react'
import {Place as PlacemarkIcon} from '@mui/icons-material'
import useStore from '../../store/useStore'
import ShellIconButton from './ShellIconButton'


/**
 * The new shell's glyph for Notes: the placemark, the pin a note puts on the
 * model (MUI's Place, which the old shell's note card, the hosted Notes
 * panel's placemark chip and the scene's marker texture all draw;
 * NoteFooter.jsx, Infrastructure/PlaceMark.js)
 */
export const NotesIcon = PlacemarkIcon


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
 * Its icon is the placemark (Follow-up J, #2507: the owner reversed
 * Follow-up A's issue icon, #2484). NotesIcon is the one glyph for Notes in
 * the new shell, so a phone's More menu row shows the same. The old shell's
 * NotesControl keeps its own. On a desktop it is a capsule of its own,
 * before the Profile and Share capsule (TopBar2).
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
