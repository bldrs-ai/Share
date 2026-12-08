// model → the key its edit log is saved under (workspace/persistence.ts).
// Weak, so a model the page has let go takes its entry with it.
const keys = new WeakMap()


/**
 * Record which model a loaded scene is, for saving its edits (create-300
 * L3, design/new/model-edit.md §6f). Called by the load that built the
 * scene, with its session's key.
 *
 * The key has to travel with the model. The store's `modelPath` is the
 * page's and moves to the next model BEFORE the store stops showing this
 * one (CadView's `[modelPath]` effect runs after its children's), so a key
 * derived from it at render can be the next model's: this model's edits
 * would then be saved under, and later replayed over, another model.
 *
 * @param {object} model the loaded model
 * @param {string} modelKey routes/modelIdentity.ts's key, as the model's
 *   session holds it
 */
export function noteEditLogKey(model, modelKey) {
  keys.set(model, modelKey)
}


/**
 * @param {?object} model
 * @return {?string} the key to save the model's edits under, or null for a
 *   model no load recorded one for: its edits are then not saved
 */
export function editLogKeyOf(model) {
  return (model && keys.get(model)) ?? null
}
