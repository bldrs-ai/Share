import {useEffect} from 'react'
import useExistInFeature from '../../hooks/useExistInFeature'
import {getModelSessionHost} from '../../session/modelSession'
import useStore from '../../store/useStore'
import {followElementChanges} from './editActions'


/**
 * The connector between the page and its model sessions' editing (#2624;
 * DESIGN.md §"Controllers are not components", "Connector"). It decides
 * nothing about a model: each `ModelSession` makes, installs and replays its
 * own edit context (session/edit/modelEditing.js), and the store shows the
 * bound session's. This only hands the owner what is the page's:
 *
 * 1. **Whether editing is on**, `?feature=edit`: held on the page's session
 *    host (`ModelSessionHost#enableEditing`) while the flag is in the URL.
 *    Off, every session takes its context out and keeps its log.
 * 2. **The viewer**, for the element changes the isolator must follow
 *    (editActions.js#followElementChanges): while the store shows a
 *    context, its backend's added and removed elements go to the viewer's
 *    isolator. The store has no context while an isolation is on, which is
 *    when the session has editing off.
 *
 * EditSession.jsx mounts it once, from CadView, for both shells.
 */
export default function useModelEditSession() {
  const isEditEnabled = useExistInFeature('edit')
  useEffect(() => (isEditEnabled ? getModelSessionHost().enableEditing() : undefined), [isEditEnabled])

  const backend = useStore((state) => state.editContext?.backend ?? null)
  const viewer = useStore((state) => state.viewer)
  useEffect(() => (backend ? followElementChanges(backend, viewer) : undefined), [backend, viewer])
}
