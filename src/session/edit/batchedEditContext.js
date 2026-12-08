import {ElementStatus, makeBatchedEditBackend} from '../../model/batchedEditBackend'
import {RefStatus, ifcGlobalIdIndex, makeEditRefResolver} from './editApply'


/**
 * batchedEditContext — the `{backend, resolver}` pair EditSlice drives, for
 * one loaded batched model (create-300 L2, #1917;
 * design/new/model-edit.md §6c).
 *
 * The backend is the model layer's (`model/batchedEditBackend.js`). This
 * module adds the half that needs the session layer: turning an op's refs
 * into the backend's element ids.
 *
 * **`g` refs** (IFC, and every element the log creates):
 *
 * 1. A ref whose created element is live resolves to it, through the
 *    backend's own registry.
 * 2. Otherwise GlobalId → expressID through `ifcGlobalIdIndex` over the
 *    spatial tree (exact; model-edit.md §5.1). A ref the tree does not
 *    hold, which the log created and has since deleted, is proven absent,
 *    so the redo of an undone create is allowed. The source is asked before
 *    that answer is given because a create may reuse the ref of a deleted
 *    source element: with both undone, the registry still holds the ref
 *    for the create's redo, and the source element is the live one (codex
 *    on #2559).
 * 3. For a source element, expressID → instances in the backend:
 *    - instances live: live, and the expressID is the target;
 *    - deleted by this log: absent;
 *    - in the tree with nothing in the scene (a storey, a site, an element
 *      whose geometry failed): **unknown**. It exists, so it is not absent
 *      and a create must not take its GlobalId; it has nothing an op here
 *      could act on, so it is not live.
 *
 * **`o` and `n` refs** have no lookup yet, so they answer unknown and every
 * op that names one is refused before the backend is called. STEP
 * occurrences are the follow-up named in §6c.
 *
 * @param {object} model the loaded model root (decorated batches)
 * @param {object} [options]
 * @param {object|null} [options.spatialTree] the model's spatial tree
 *   root, with `GlobalId: {value}` on its nodes; without one no source
 *   element resolves
 * @return {object} `{backend, resolver}` (editApply.js)
 */
export function makeBatchedEditContext(model, {spatialTree = null} = {}) {
  const backend = makeBatchedEditBackend(model, {firstFreeElementId: firstFreeIdAfter(spatialTree)})
  const sourceByGlobalId = spatialTree ?
    ifcGlobalIdIndex(spatialTree) :
    () => ({status: RefStatus.UNKNOWN, reason: 'this model has no spatial tree to look a GlobalId up in'})
  const deletedAnswer = {status: RefStatus.ABSENT, reason: 'element is deleted'}

  const resolver = makeEditRefResolver({
    g: ({globalId}, ref) => {
      const createdId = backend.createdElementId(ref)
      if (createdId !== undefined && backend.elementStatus(createdId) === ElementStatus.LIVE) {
        return {status: RefStatus.LIVE, target: createdId}
      }
      const found = sourceByGlobalId(globalId)
      if (found.status !== RefStatus.LIVE) {
        // Not a source element: one the log made and then deleted, or
        // nothing this model knows.
        return createdId === undefined ? found : deletedAnswer
      }
      switch (backend.elementStatus(found.expressID)) {
        case ElementStatus.LIVE:
          return {status: RefStatus.LIVE, target: found.expressID}
        case ElementStatus.DELETED:
          return deletedAnswer
        default:
          return {
            status: RefStatus.UNKNOWN,
            reason: 'this element has no geometry in the scene, so there is nothing to edit',
          }
      }
    },
  })
  return {backend, resolver}
}


/**
 * One past the largest expressID in a spatial tree: where the ids minted
 * for created elements may start (`batchedEditBackend`), so one can never
 * equal a tree node's.
 *
 * @param {object|null} root
 * @return {number}
 */
function firstFreeIdAfter(root) {
  let max = -1
  const stack = root ? [root] : []
  while (stack.length > 0) {
    const node = stack.pop()
    if (Number.isInteger(node.expressID) && node.expressID > max) {
      max = node.expressID
    }
    for (const child of node.children ?? []) {
      stack.push(child)
    }
  }
  return max + 1
}
