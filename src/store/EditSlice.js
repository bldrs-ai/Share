import {makeEditLogActions} from '../session/edit/editLogActions'
import {editModelState} from '../session/modelStateFields'


/**
 * EditSlice — the create-300 op log, its undo cursor and `dirty`
 * (L1, #1916; design/new/model-edit.md §6b), as the store shows it.
 *
 * State is the log (`session/edit/editLog.js`, immutable) plus the booleans
 * derived from it, kept in step on every change so a component can select
 * one without re-deriving it. The actions (install a context, apply, undo,
 * redo, mark clean, recover, and the fail-stop that refuses a backend that
 * threw) are the session layer's (`session/edit/editLogActions.js`), run
 * here over the store's get/set. The menu, the keys and the assistant's
 * edit tools call them through the store.
 *
 * **The session's log, projected** (open-t200 slice 3a;
 * design/tracks/open-t200/layering.md §4.5, "One op log per `ModelSession`").
 * The log, its derived booleans, the inconsistent state, `editContext` and
 * `editLogBackend` are per-model fields (session/modelStateFields.js
 * #editModelState): every `set` here writes the bound model session's state
 * and the store together (store/modelProjection.js), and binding another
 * session shows its log. The context itself is installed by the model's
 * session (`session/edit/modelEditing.js`, #2624), not from here: nothing in
 * the app calls `setEditContext` but tests.
 *
 * @param {Function} set
 * @param {Function} get
 * @return {object} Zustand slice
 */
export default function createEditSlice(set, get) {
  return {
    ...editModelState(),
    ...makeEditLogActions({get, set: (partial) => set(() => partial)}),
  }
}
