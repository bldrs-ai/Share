import {useEffect, useMemo} from 'react'
import {editLogKeyOf} from '../../session/edit/editLogKey'
import useStore from '../../store/useStore'
import {editContextFor, followElementChanges} from './editActions'
import {followEditLog, isRestoreWaiting, restoreSavedEdits} from './editPersistence'


/**
 * The model's edit session: create-300's per-model lifecycle
 * (design/new/model-edit.md §6d, §6f), with no UI. EditSession.jsx mounts
 * it once for the page, under `?feature=edit`, whichever shell draws the
 * controls. It used to live in EditControl, the old shell's Edit button,
 * and the new shell (`?feature=shell2`), which draws no such button, never
 * had an edit context: every edit, the assistant's included, was refused
 * there (#2606). The controls only read the context and dispatch actions;
 * DESIGN.md §"Controllers are not components" is the rule.
 *
 * What it does:
 *
 * 1. **Installs the model's edit context.** When a model with a spatial tree
 *    is ready, its `{backend, resolver}` goes into EditSlice, which is what
 *    makes the menu, the keys and the assistant's edit tools do anything. A
 *    model the backend cannot edit (a scene-graph format, a volume) gets
 *    none. The context is removed when this unmounts or the model goes; the
 *    model's log stays with its session (EditSlice.js).
 * 2. **Replays the model's saved edits** once per built scene
 *    (editPersistence.js), after the source's cache write when one is in
 *    flight, and saves the log at every change from then on.
 * 3. **Keeps derived views in step** with the backend's element changes
 *    (editActions.js#followElementChanges).
 *
 * While an isolation is on (`isTempIsolationModeOn`) editing is off: the
 * context goes in only for the replay and straight back out, so a link
 * that opens a model isolated still shows it as the user left it, not its
 * source with a deleted wall back in place.
 */
export default function useModelEditSession() {
  const model = useStore((state) => state.model)
  const viewer = useStore((state) => state.viewer)
  const rootElement = useStore((state) => state.rootElement)
  const isModelReady = useStore((state) => state.isModelReady)
  const setEditContext = useStore((state) => state.setEditContext)
  const isCacheWriteInFlight = useStore((state) => state.isCacheWriteInFlight)
  const isHidden = useStore((state) => state.isTempIsolationModeOn)

  // One context per model, whatever tree it is asked with: the store's tree
  // follows the log once there are edits (editedTree.js), and the context
  // keeps the source's. So the effect below runs per model, not per edit.
  const context = useMemo(
    () => (isModelReady ? editContextFor(model, rootElement) : null), [model, rootElement, isModelReady])
  // The context goes in only once its saved edits can be replayed
  // (editPersistence.js#isRestoreWaiting), so the menu and the keys cannot
  // edit a model whose saved edits are still to come.
  // The key the load recorded for this model, never one derived from the
  // store's `modelPath`, which is already the next model's during a switch
  // (session/edit/editLogKey.js).
  const modelKey = editLogKeyOf(model)
  // Memoised: the answer reads the saved text from storage.
  const isWaiting = useMemo(
    () => context !== null && isRestoreWaiting(context, modelKey, isCacheWriteInFlight),
    [context, modelKey, isCacheWriteInFlight])
  useEffect(() => {
    if (context === null || isWaiting) {
      return undefined
    }
    setEditContext(context)
    restoreSavedEdits(context, modelKey, model)
    if (isHidden) {
      // Installed only for the replay, which goes through the store's
      // `applyEdit`. Editing is off while hidden, so the context comes
      // straight back out; the slice keeps this backend's log for when the
      // isolation ends.
      setEditContext(null)
      return undefined
    }
    const stopFollowing = followElementChanges(context.backend, viewer)
    const stopSaving = followEditLog(context, model)
    return () => {
      stopSaving()
      stopFollowing()
      // Only if it is still this model's: the next model's effect may have
      // installed its own before this cleanup runs.
      if (useStore.getState().editContext === context) {
        setEditContext(null)
      }
    }
  // Not `modelKey` or `model`: a context is one model's, and so are they.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context, viewer, setEditContext, isWaiting, isHidden])
}
