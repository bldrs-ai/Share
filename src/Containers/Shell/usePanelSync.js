import {useEffect, useRef} from 'react'
import {useIsMobile} from '../../Components/Hooks'
import useStore from '../../store/useStore'


/**
 * Keep a panel's own visibility flag (e.g. NotesSlice's `isNotesVisible`)
 * and the shell's `openPanels` (store/ShellSlice.js) in step, both ways
 * (design/new/interface-shell.md Slice 2).
 *
 * Both have to exist. The feature's flag is what the rest of Share reads
 * and writes: the notes fetch is keyed on it, the `i` hash follows it, a
 * `#i:` link sets it initially, a marker click or the first-visit About's
 * close sets it. The shell's list is what the host draws, in order, with
 * the phone's one-sheet rule. So whichever side changed since the last run
 * wins, as hooks/useHashState.js lets the state win over the hash:
 * - the feature's flag changed, or this is the first run (a cold `#i:`):
 *   the panel opens or closes in the shell;
 * - only the shell changed (the header's Close, or a phone sheet replaced
 *   by another): the feature's flag follows.
 * If both changed at once and disagree, the feature wins.
 *
 * Mount it once per tenant, beside whatever already runs that tenant's
 * work (for Notes, ShellMounts#NotesSync), so it runs while the panel is
 * closed too.
 *
 * @param {string} id The panel's registry id (Shell/panels.jsx)
 * @param {boolean} isVisible The feature's own visibility flag
 * @param {Function} setIsVisible The flag's setter
 */
export default function usePanelSync(id, isVisible, setIsVisible) {
  const isMobile = useIsMobile()
  const isOpen = useStore((state) => state.openPanels.includes(id))
  const openPanel = useStore((state) => state.openPanel)
  const closePanel = useStore((state) => state.closePanel)
  // What the last run saw, undefined before the first.
  const last = useRef({isOpen: undefined, isVisible: undefined})
  useEffect(() => {
    const prev = last.current
    last.current = {isOpen, isVisible}
    if (isOpen === isVisible) {
      return
    }
    const isOnlyShellChange = prev.isOpen !== isOpen && prev.isVisible === isVisible
    if (isOnlyShellChange) {
      setIsVisible(isOpen)
    } else if (isVisible) {
      openPanel(id, isMobile)
    } else {
      closePanel(id)
    }
  }, [id, isOpen, isVisible, isMobile, setIsVisible, openPanel, closePanel])
}
