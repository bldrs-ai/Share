import {EditDirection, EditInconsistentError, applyEditOp, revertEditOp} from './editApply'
import {
  EMPTY_EDIT_LOG,
  entryToRedo,
  entryToUndo,
  markClean,
  recordApplied,
  stepBack,
  stepForward,
} from './editLog'
import {editLogFields} from '../modelStateFields'


/**
 * The op log's actions over one model's state (create-300 L1, #1916;
 * design/new/model-edit.md §6b): install a context, apply, undo, redo, mark
 * clean, recover. One implementation, over a `{get, set}` port, for both of
 * the log's writers (#2624):
 *
 * - **the store** (`store/EditSlice.js`), over its own get/set: what the
 *   menu, the keys and the assistant's edit tools call. Its writes reach the
 *   bound `ModelSession`'s state through the projection
 *   (store/modelProjection.js), so the store's log IS the session's;
 * - **the model's session** (`session/edit/modelEditing.js`), over its own
 *   state (`ModelSession#writeState`): the install and the replay of saved
 *   edits, which it runs while the session is the one shown.
 *
 * The port holds no THREE and no model, so the actions are testable with
 * the fake in `editBackend.fixture.js`.
 *
 * **Fail-stop.** When the backend throws during an apply, undo or redo
 * (editApply.js#EditInconsistentError), the scene's state is unknown. The
 * error is rethrown, `isEditInconsistent` is set and the error kept in
 * `editInconsistency`, the cursor stays where it was, and every `applyEdit`
 * (view ops too), `undoEdit` and `redoEdit` refuses. The way back is to
 * rebuild the scene from the source, replay `appliedOps(editLog)` over it
 * and call `markEditsRecovered`, or to install a different model's context
 * (model-edit.md §6b, "When the backend throws").
 *
 * **Which backend the log belongs to.** `editLogBackend` is the backend the
 * log's undo records were captured against. `setEditContext` with that same
 * backend, or with null, is a lifecycle update and keeps the log and any
 * inconsistency; only a different backend object is a new model. Identity of
 * the backend is the signal because the backend IS the scene the undo
 * records describe: a model or session id would call a rebuilt scene of the
 * same model "the same", which is exactly the case that must not be, and the
 * context object is too fine, since a caller may build a fresh
 * `{backend, resolver}` around the same scene. The check cannot see a new
 * backend object wrapped around the old, broken scene; the EditBackend
 * contract (one backend per built scene, editApply.js) rules that out.
 */


// Every backend that has ever thrown, whichever writer saw it throw. Its
// scene is in an unknown state for good, so it is never installed again,
// whatever was installed in between (A fails, B is installed, A comes back:
// review of #2346). Module state, not per port: the store and the session
// drive the same backends, and a backend the replay broke must stay refused
// to the menu, and the reverse. Never cleared: a recovered scene is, by the
// EditBackend contract (editApply.js), a NEW backend object, so nothing in
// here ever becomes usable again. A WeakSet, so a failed scene can still be
// collected.
const failedBackends = new WeakSet()

const FAILED_BACKEND_REASON = 'this edit backend failed and its scene state is unknown; ' +
  'install a new backend over a rebuilt scene'
const NO_BACKEND = Object.freeze({ok: false, reason: 'no edit backend'})
const INCONSISTENT = Object.freeze({
  ok: false,
  reason: 'the edit log is inconsistent with the scene; rebuild from the source and replay its applied ops',
})
const CONSISTENT = Object.freeze({isEditInconsistent: false, editInconsistency: null})


/**
 * @param {object} context `{backend}`, or null
 * @return {boolean} whether `context`'s backend has thrown before
 */
export function isFailedBackend(context) {
  return context !== null && context !== undefined && failedBackends.has(context.backend)
}


/**
 * @param {object} port
 * @param {Function} port.get `() => state`: the model's fields, read-only
 * @param {Function} port.set `(partial) => void`: merge per-model fields in
 * @return {object} the actions: `setEditContext`, `markEditsRecovered`,
 *   `resetEdits`, `applyEdit`, `undoEdit`, `redoEdit`, `markEditsClean`
 */
export function makeEditLogActions({get, set}) {
  /**
   * Run an edit and its log update, marking the log inconsistent if either
   * throws. editApply.js turns every backend throw into an
   * EditInconsistentError; anything else that throws here is a bug past the
   * point where the backend may have changed, so it fail-stops too.
   *
   * @param {Function} edit
   * @return {*} what `edit` returns
   */
  const guarded = (edit) => {
    try {
      return edit()
    } catch (error) {
      failedBackends.add(get().editContext.backend)
      set({isEditInconsistent: true, editInconsistency: error})
      throw error
    }
  }

  /** @return {object|null} the refusal for the current state, if any */
  const refusal = () => {
    const state = get()
    if (state.isEditInconsistent) {
      return INCONSISTENT
    }
    return state.editContext ? null : NO_BACKEND
  }

  return {
    /**
     * Install the backend and resolver for a loaded model, or null to remove
     * them.
     *
     * - A backend other than `editLogBackend` is a new model: the log is
     *   reset and the state is consistent again, since the old log's undo
     *   records hold another scene's per-load state.
     * - The same backend (a resolver swapped, a context object rebuilt), or
     *   null, keeps the log and its consistency as they are. So clearing the
     *   context does not clear an inconsistency: only `markEditsRecovered`
     *   does that.
     * - A backend that has ever failed is refused, and nothing changes: not
     *   the one that failed last, nor one that failed before another model
     *   was installed.
     *
     * @param {object|null} context `{backend, resolver}` (editApply.js)
     * @return {object} `{ok, reason?}`
     */
    setEditContext: (context) => {
      if (isFailedBackend(context)) {
        return {ok: false, reason: FAILED_BACKEND_REASON}
      }
      if (context === null || context.backend === get().editLogBackend) {
        set({editContext: context})
        return {ok: true}
      }
      set({editContext: context, editLogBackend: context.backend, ...editLogFields(EMPTY_EDIT_LOG), ...CONSISTENT})
      return {ok: true}
    },

    /**
     * Leave the inconsistent state: the scene has been rebuilt from the
     * immutable source and `appliedOps(editLog)` replayed over it. `log` is
     * the log that replay built, whose undo records belong to the rebuilt
     * scene.
     *
     * Refused unless the log is inconsistent, and refused for any backend
     * that has failed: a rebuilt scene comes with a new backend object
     * (editApply.js#EditBackend), so a failed one means nothing was rebuilt.
     *
     * @param {object} context `{backend, resolver}` over the rebuilt scene
     * @param {object} log the replayed log (editLog.js)
     * @return {object} `{ok, reason?}`
     */
    markEditsRecovered: (context, log) => {
      if (!get().isEditInconsistent) {
        return {ok: false, reason: 'the edit log is not inconsistent; nothing to recover'}
      }
      if (!context?.backend || isFailedBackend(context)) {
        return {ok: false, reason: `recovery needs a backend over a rebuilt scene: ${FAILED_BACKEND_REASON}`}
      }
      set({editContext: context, editLogBackend: context.backend, ...editLogFields(log), ...CONSISTENT})
      return {ok: true}
    },

    /**
     * Drop the log. Keeps the context, and an inconsistent state too: the
     * scene is as broken without its history as with it.
     */
    resetEdits: () => {
      set(editLogFields(EMPTY_EDIT_LOG))
    },

    /**
     * Apply an op. A document op is recorded (truncating any redo tail) and
     * dirties the model; a view op is applied and leaves the log untouched.
     *
     * @param {object} op editOps.js#makeEditOp
     * @return {object} `{ok, reason?, unresolved?}`
     * @throws {Error} editApply.js#EditInconsistentError when the backend
     *   throws; the log is then inconsistent (above)
     */
    applyEdit: (op) => {
      const refused = refusal()
      if (refused) {
        return refused
      }
      const {editContext, editLog} = get()
      return guarded(() => {
        const result = applyEditOp(op, editContext, EditDirection.APPLY)
        if (!result.ok) {
          return result
        }
        // `result.op` is the canonical copy that was applied; recording it,
        // not the caller's `op`, keeps the two one object.
        set(editLogFields(recordApplied(editLog, result.op, result.undo)))
        return {ok: true}
      })
    },

    /**
     * Revert the op before the cursor.
     *
     * @return {object} `{ok, reason?, unresolved?}`
     * @throws {Error} as `applyEdit`
     */
    undoEdit: () => {
      const refused = refusal()
      if (refused) {
        return refused
      }
      const {editContext, editLog} = get()
      const entry = entryToUndo(editLog)
      if (!entry) {
        return {ok: false, reason: 'nothing to undo'}
      }
      return guarded(() => {
        const result = revertEditOp(entry.op, entry.undo, editContext)
        if (result.ok) {
          set(editLogFields(stepBack(editLog)))
        }
        return result
      })
    },

    /**
     * Re-apply the op after the cursor. Its undo record is captured afresh:
     * the state it reverts to is the state now, not the one at first apply.
     *
     * @return {object} `{ok, reason?, unresolved?}`
     * @throws {Error} as `applyEdit`
     */
    redoEdit: () => {
      const refused = refusal()
      if (refused) {
        return refused
      }
      const {editContext, editLog} = get()
      const entry = entryToRedo(editLog)
      if (!entry) {
        return {ok: false, reason: 'nothing to redo'}
      }
      return guarded(() => {
        const result = applyEditOp(entry.op, editContext, EditDirection.REDO)
        if (!result.ok) {
          return result
        }
        set(editLogFields(stepForward(editLog, result.undo)))
        return {ok: true}
      })
    },

    /** Mark the applied ops as saved (L3, #1918). */
    markEditsClean: () => {
      set(editLogFields(markClean(get().editLog)))
    },
  }
}


/** What the alert says when the backend throws. A constant: it is counted. */
export const EDIT_FAILED_MESSAGE =
  'An edit failed part way and the model may be in a wrong state. Reload the page to continue editing.'


/**
 * The alert for a backend throw. One constant message, with the backend's
 * own error as the cause, so Sentry groups them and still has the stack.
 * Shared by the actions' callers (Components/Edit/editActions.js,
 * tools/editTools.js) and the session's replay (editPersistence.js).
 *
 * @param {Error} error what the log's actions threw
 * @return {Error} the Error to hand `setAlert`
 */
export function editFailure(error) {
  const failure = new Error(EDIT_FAILED_MESSAGE, {
    cause: error instanceof EditInconsistentError ? (error.cause ?? error) : error,
  })
  failure.name = 'EditFailedError'
  return failure
}
