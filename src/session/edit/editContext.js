import {RefStatus} from './editApply'
import {globalIdRef} from './editRefs'
import {makeBatchedEditContext} from './batchedEditContext'
import {mintGlobalId} from './globalId'


// model root → its `{backend, resolver, refOf}`. One context per built scene
// for as long as the scene lives: the log is kept only while it is handed
// the same backend (editLogActions.js, "Which backend the log belongs to"),
// so a return to a kept model must get the context it had. Weak, so a model
// the page has let go takes its backend with it.
const contexts = new WeakMap()


/**
 * The edit context for a model, built on first ask: what a model session's
 * editing installs (modelEditing.js), handed to the session host by the view
 * (Containers/useModelSessionHost.js), and what the assistant's edit tools
 * ask to tell an uneditable model from one still starting.
 *
 * @param {object|null} model the session's model
 * @param {object|null} spatialTree the session's rootElement
 * @return {object|null} `{backend, resolver, refOf}`, or null for a model
 *   that cannot be edited here: not batched (a scene-graph format, a
 *   volume), or with a tree node that has no usable GlobalId
 */
export function editContextFor(model, spatialTree) {
  if (!model || !spatialTree) {
    return null
  }
  let context = contexts.get(model)
  if (context === undefined) {
    try {
      context = makeBatchedEditContext(model, {spatialTree})
    } catch (e) {
      // Not a decorated batched model. Remembered, so it is asked once.
      context = null
    }
    // A tree with a node that has no usable GlobalId (an artifact cached
    // before schema 0.27.0, model-edit.md §5.1; a malformed id) cannot say
    // whether any ref is taken, so every op on this model would be refused.
    // Asked with a ref nothing can hold: a covering index proves it absent.
    // Two elements sharing one GlobalId is not this case: the rest of the
    // model is editable, and `refOf` gives those two no ref.
    if (context && context.resolver.resolve(globalIdRef(mintGlobalId())).status === RefStatus.UNKNOWN) {
      context = null
    }
    contexts.set(model, context)
  }
  return context
}
