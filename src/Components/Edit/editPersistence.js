import {appliedOps} from '../../session/edit/editLog'
import {
  editFrameOf,
  parseEditLog,
  replayEditLog,
  serializeEditLog,
} from '../../session/edit/editLogFile'
import {sourceHashOf} from '../../model/sourceHash'
import useStore from '../../store/useStore'
import {loadEditLogText, saveEditLogText} from '../../workspace/persistence'
import {editFailure} from './editActions'


/**
 * Saving a model's edits on this device and putting them back when the
 * model is opened again (create-300 L3, #1918; design/new/model-edit.md
 * §6f). Behind `?feature=edit`, like the edit session that calls it (useModelEditSession.js).
 *
 * - **Saved on every change.** Each change to the log (an edit, an undo, a
 *   redo) writes its applied ops, and the log is then clean (`isEditDirty`).
 *   There is no Save button and nothing to warn about on leaving the page.
 * - **Restored once per built scene.** The saved ops are replayed through
 *   the store's `applyEdit`, the same door a user's edit takes, so they are
 *   in the log with fresh undo records and can be undone.
 * - **The model itself is never saved edited.** What is cached in OPFS is
 *   the source's artifact (model-edit.md §7): the restore waits for the
 *   cache write of a first load ({@link isRestoreWaiting}), so a model with
 *   saved edits still gets its source cached, and a later open is a cache
 *   hit with the edits replayed over it.
 */


// Backends whose saved log has been dealt with: replayed, refused or found
// absent. One replay per built scene: the edit session runs its effect
// again over the same model (an isolation turns editing off and on), and
// the slice has kept that backend's log.
const restored = new WeakSet()

// backend → the key its log is saved under (session/edit/editLogKey.js),
// taken at the restore.
const modelKeys = new WeakMap()

// Backends already told that saving failed, so the user is told once.
const saveFailureTold = new WeakSet()

// Each message below stays until the user closes it, so it is handed to
// the snackbar as a plain string: a message object must auto-dismiss, and
// AlertDialogAndSnackbar asserts that, so `{autoDismiss: false}` threw in
// render and took the page down with it.

/** Shown when a change could not be stored. */
export const EDITS_NOT_SAVED_MESSAGE =
  'Your edits could not be saved on this device. They will be lost when the page is reloaded.'

/** Shown when the saved text is not a log this build reads. */
export const SAVED_EDITS_UNREADABLE_MESSAGE =
  'The edits saved for this model could not be read, so the model is shown without them.'


/**
 * @param {object} context the model's edit context
 * @param {?string} modelKey the model's identity (routes/modelIdentity.ts)
 * @param {boolean} isCacheWriteInFlight the store's
 * @return {boolean} whether the context should not be installed yet: the
 *   model has saved edits to replay, and its source is still being written
 *   to the cache. The writer declines an edited model (glbExport.js), so a
 *   replay now would leave this source uncached for as long as it has saved
 *   edits, and every open of it a full parse.
 */
export function isRestoreWaiting(context, modelKey, isCacheWriteInFlight) {
  return isCacheWriteInFlight && modelKey !== null && !restored.has(context.backend) &&
    loadEditLogText(modelKey) !== null
}


/**
 * Replay the model's saved edits over its freshly built scene. Call right
 * after the context is installed in the store; a second call for the same
 * backend does nothing.
 *
 * @param {object} context the installed edit context
 * @param {?string} modelKey the model's identity, or null to save nothing
 * @param {object} model the loaded model
 * @return {object|null} `{applied, skipped}`, or null when nothing was
 *   replayed
 */
export function restoreSavedEdits(context, modelKey, model) {
  const {backend} = context
  if (restored.has(backend)) {
    return null
  }
  restored.add(backend)
  if (modelKey === null) {
    return null
  }
  modelKeys.set(backend, modelKey)
  const text = loadEditLogText(modelKey)
  if (text === null) {
    return null
  }
  const {applyEdit, markEditsClean, setSnackMessage, setAlert} = useStore.getState()
  const saved = parseEditLog(text)
  if (!saved.ok) {
    // The text stays where it is until the next edit replaces it.
    setSnackMessage(SAVED_EDITS_UNREADABLE_MESSAGE)
    return null
  }
  let result
  try {
    result = replayEditLog(saved, {apply: applyEdit, frame: editFrameOf(model), source: sourceHashOf(model)})
  } catch (error) {
    // The scene is in an unknown state and editing is off until a reload
    // (model-edit.md §6b). A reload would replay the same text into the
    // same throw, on every open of this model, with no way for the user to
    // get the model back. So the saved edits are dropped: the next open
    // shows the source. Nothing is saved for this scene from here on
    // (followEditLog finds no key).
    saveEditLogText(modelKey, null)
    modelKeys.delete(backend)
    setAlert(editFailure(error))
    return null
  }
  // What is in the log now is what storage holds, less anything skipped.
  // Clean, so a replay with skips does not rewrite the file: the skipped
  // ops stay saved until the user's next edit, which saves what is applied.
  markEditsClean()
  if (result.skipped.length > 0) {
    setSnackMessage(skippedMessage(result.skipped.length, saved.ops.length))
  }
  return result
}


/**
 * @param {number} skipped
 * @param {number} total
 * @return {string} what the user is told about saved edits that did not apply
 */
export function skippedMessage(skipped, total) {
  return `${skipped} of ${total} saved edits no longer apply to this model and were left out.`
}


/**
 * Save the model's log whenever it changes. Start it after
 * {@link restoreSavedEdits}: a replay in progress must not be written back
 * one op at a time.
 *
 * @param {object} context the installed edit context
 * @param {object} model the loaded model
 * @return {function(): void} stop saving
 */
export function followEditLog(context, model) {
  const {backend} = context
  const modelKey = modelKeys.get(backend)
  return useStore.subscribe((state, prev) => {
    // No key: a model the restore was told to save nothing for.
    if (modelKey === undefined) {
      return
    }
    if (state.editLog === prev.editLog || state.editLogBackend !== backend || !state.isEditDirty) {
      return
    }
    const ops = appliedOps(state.editLog)
    let isSaved
    if (ops.length === 0) {
      isSaved = saveEditLogText(modelKey, null)
    } else {
      const serialized = serializeEditLog(ops, editFrameOf(model), sourceHashOf(model))
      isSaved = serialized.ok && saveEditLogText(modelKey, serialized.text)
    }
    if (isSaved) {
      state.markEditsClean()
    } else if (!saveFailureTold.has(backend)) {
      saveFailureTold.add(backend)
      state.setSnackMessage(EDITS_NOT_SAVED_MESSAGE)
    }
  })
}
