import {sourceHashOf} from '../../model/sourceHash'
import {loadEditLogText, saveEditLogText} from '../../workspace/persistence'
import {appliedOps} from './editLog'
import {editFailure} from './editLogActions'
import {editFrameOf, parseEditLog, replayEditLog, serializeEditLog} from './editLogFile'


/**
 * Saving a model's edits on this device and putting them back when the
 * model is opened again (create-300 L3, #1918; design/new/model-edit.md
 * §6f). Behind `?feature=edit`, like the model's editing that calls it
 * (modelEditing.js).
 *
 * - **Saved on every change.** Each change to the log (an edit, an undo, a
 *   redo) writes its applied ops, and the log is then clean (`isEditDirty`).
 *   There is no Save button and nothing to warn about on leaving the page.
 * - **Restored once per built scene.** The saved ops are replayed through
 *   the log's `applyEdit` (editLogActions.js), the same door a user's edit
 *   takes, so they are in the log with fresh undo records and can be undone.
 * - **The model itself is never saved edited.** What is cached in OPFS is
 *   the source's artifact (model-edit.md §7): the restore waits for the
 *   cache write of a first load ({@link isRestoreWaiting}), so a model with
 *   saved edits still gets its source cached, and a later open is a cache
 *   hit with the edits replayed over it.
 *
 * The functions here take what they write through as arguments: `edits`,
 * the log's actions over the session's state, and `write`, the session's
 * own writer (`ModelSession#writeState`) for what the user is told. The
 * session layer imports no store.
 */


// Backends whose saved log has been dealt with: replayed, refused or found
// absent. One replay per built scene, by backend object, like the log
// (editLogActions.js): an isolation turning editing off and on, and a
// return to a kept model, ask again over the same backend. Module state,
// not the session's: a backend is one scene's, so this can only ever be
// asked about by the session that holds that scene.
const restored = new WeakSet()

// backend → the key its log is saved under (the session's model key,
// routes/modelIdentity.ts), taken at the restore. A backend with none saves
// nothing: no restore ran for it, or the replay threw and dropped the file.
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
 * @param {boolean} isCacheWriteInFlight the session's
 * @return {boolean} whether the context should not be installed yet: the
 *   model has saved edits to replay, and its source is still being written
 *   to the cache. The writer declines an edited model (glbExport.js), so a
 *   replay now would leave this source uncached for as long as it has saved
 *   edits, and every open of it a full parse.
 */
export function isRestoreWaiting(context, modelKey, isCacheWriteInFlight) {
  return isCacheWriteInFlight === true && modelKey !== null && !restored.has(context.backend) &&
    loadEditLogText(modelKey) !== null
}


/**
 * @param {object} context
 * @return {boolean} whether this context's scene has had its saved edits
 *   dealt with (`restoreSavedEdits` ran for its backend)
 */
export function isRestored(context) {
  return restored.has(context.backend)
}


/**
 * Replay the model's saved edits over its freshly built scene. Call right
 * after the context is installed; a second call for the same backend does
 * nothing.
 *
 * @param {object} context the installed edit context
 * @param {?string} modelKey the model's identity, or null to save nothing
 * @param {object} model the loaded model
 * @param {object} io
 * @param {object} io.edits the log's actions over the model's state
 *   (editLogActions.js): `applyEdit`, `markEditsClean`
 * @param {Function} io.write `(partial) => void`: the session's writer, for
 *   `snackMessage` and `alert`
 * @return {object|null} `{applied, skipped}`, or null when nothing was
 *   replayed
 */
export function restoreSavedEdits(context, modelKey, model, {edits, write}) {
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
  const saved = parseEditLog(text)
  if (!saved.ok) {
    // The text stays where it is until the next edit replaces it.
    write({snackMessage: SAVED_EDITS_UNREADABLE_MESSAGE})
    return null
  }
  let result
  try {
    result = replayEditLog(saved, {apply: edits.applyEdit, frame: editFrameOf(model), source: sourceHashOf(model)})
  } catch (error) {
    // The scene is in an unknown state and editing is off until a reload
    // (model-edit.md §6b). A reload would replay the same text into the
    // same throw, on every open of this model, with no way for the user to
    // get the model back. So the saved edits are dropped: the next open
    // shows the source. Nothing is saved for this scene from here on
    // (`saveEditLog` finds no key).
    saveEditLogText(modelKey, null)
    modelKeys.delete(backend)
    write({alert: editFailure(error)})
    return null
  }
  // What is in the log now is what storage holds, less anything skipped.
  // Clean, so a replay with skips does not rewrite the file: the skipped
  // ops stay saved until the user's next edit, which saves what is applied.
  edits.markEditsClean()
  if (result.skipped.length > 0) {
    write({snackMessage: skippedMessage(result.skipped.length, saved.ops.length)})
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
 * Save the model's log, if it has changes to save: call after each change
 * of the log, never during a replay (a replay in progress must not be
 * written back one op at a time). Writes the applied ops, or removes the
 * file once every edit is undone, and marks the log clean; on a refused
 * write the log stays dirty and the user is told, once per scene.
 *
 * @param {object} state the model's fields (`editLog`, `editLogBackend`,
 *   `isEditDirty`)
 * @param {object} model the loaded model whose scene the log describes
 * @param {object} io as `restoreSavedEdits`'s
 * @return {boolean|null} whether it was saved, or null when there was
 *   nothing to save (clean, or a scene the restore keyed nothing for)
 */
export function saveEditLog(state, model, {edits, write}) {
  const backend = state.editLogBackend
  const modelKey = backend ? modelKeys.get(backend) : undefined
  // No key: a scene the restore was told to save nothing for.
  if (modelKey === undefined || !state.isEditDirty) {
    return null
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
    edits.markEditsClean()
  } else if (!saveFailureTold.has(backend)) {
    saveFailureTold.add(backend)
    write({snackMessage: EDITS_NOT_SAVED_MESSAGE})
  }
  return isSaved
}
