import React, {ReactElement} from 'react'
import useExistInFeature from '../hooks/useExistInFeature'
import useHashState from '../hooks/useHashState'
import useNotesSync from '../Components/Notes/useNotesSync'
import useShell2 from '../Containers/Shell/useShell2'
import useStore from '../store/useStore'
import {PANEL_HASHES} from './panelHashTable'


/**
 * The connector for the page's panel hashes: each panel in `PANEL_HASHES`
 * has its token kept in step with its store flag, and the notes work that
 * rides on the `i` / `m` tokens runs once. Draws nothing. Mounted once by
 * Share.jsx, so neither shell's buttons nor mounts carry a binding of their
 * own (DESIGN.md §"Controllers are not components").
 *
 * It waits for the viewer, as the controls it replaces did: both shells'
 * controls are drawn only once there is one, and a token written before then
 * would be an extra history entry in the middle of a load.
 *
 * @return {ReactElement|null}
 */
export default function PanelHashes() {
  const viewer = useStore((state) => state.viewer)
  const isShell2 = useShell2()
  // `workspace` and `assist` through useExistInFeature start false and settle
  // in an effect, long before a viewer exists.
  const isWorkspace = useExistInFeature('workspace')
  const isAssist = useExistInFeature('assist')
  const isNotesBound = useStore((state) => !!viewer && state.isNotesEnabled)
  useNotesSync(isNotesBound)
  if (!viewer) {
    return null
  }
  const ctx = {isShell2, isWorkspace, isAssist}
  return PANEL_HASHES.map((entry) => <PanelHash key={entry.id} entry={entry} ctx={ctx}/>)
}


/**
 * One panel's binding: its own component, as hooks can't be called in a loop,
 * and so one panel's flag changing renders only itself.
 *
 * @property {object} entry A `PANEL_HASHES` entry
 * @property {object} ctx The page's `PanelHashContext`
 * @return {null}
 */
function PanelHash({entry, ctx}) {
  const isOpen = useStore((state) => !!entry.isOpen(state))
  const isBound = useStore((state) => !!entry.isBound(state, ctx))
  const value = useStore((state) => (entry.value ? entry.value(state) : undefined))
  const step = useStore((state) => (entry.step ? entry.step(state) : undefined))
  useHashState(entry.prefix, isOpen, isBound, value, step)
  return null
}
