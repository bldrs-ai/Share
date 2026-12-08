import {ElementStatus, makeBatchedEditBackend} from '../../model/batchedEditBackend'
import {RefStatus, ifcGlobalIdIndex, makeEditRefResolver} from './editApply'
import {globalIdRef} from './editRefs'
import {isGlobalId} from './globalId'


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
 * @return {object} `{backend, resolver, refOf, sourceTree}`: the pair
 *   editApply.js takes; `sourceTree`, the tree it was given, which stays
 *   the source's while the store's tree follows the log (editedTree.js);
 *   and `refOf(elementId)`, the other direction, for a caller that
 *   holds an element id (a pick, the selection) and needs the ref an op
 *   names it by; null when the element has none (no GlobalId, a
 *   malformed one, or one another element shares)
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

  // expressID → GlobalId over the tree, built at the first ask: only a
  // session that edits pays for the walk. An element whose GlobalId another
  // shares has no entry: the resolver answers unknown for that id (it names
  // neither), so a ref built from it could only be refused.
  let globalIdByExpressId = null
  const refOf = (elementId) => {
    const created = backend.createdElement(elementId)
    if (created) {
      return created.ref
    }
    if (globalIdByExpressId === null) {
      globalIdByExpressId = new Map()
      const holders = new Map()
      forEachNode(spatialTree, (node) => {
        const globalId = node.GlobalId?.value
        if (isGlobalId(globalId) && Number.isInteger(node.expressID)) {
          globalIdByExpressId.set(node.expressID, globalId)
          holders.set(globalId, (holders.get(globalId) ?? new Set()).add(node.expressID))
        }
      })
      for (const [expressID, globalId] of [...globalIdByExpressId]) {
        if (holders.get(globalId).size > 1) {
          globalIdByExpressId.delete(expressID)
        }
      }
    }
    const globalId = globalIdByExpressId.get(elementId)
    return globalId === undefined ? null : globalIdRef(globalId)
  }
  return {backend, resolver, refOf, sourceTree: spatialTree}
}


/**
 * @param {object|null} root a spatial tree
 * @param {function(object): void} visit called with every node
 */
function forEachNode(root, visit) {
  const stack = root ? [root] : []
  while (stack.length > 0) {
    const node = stack.pop()
    visit(node)
    for (const child of node.children ?? []) {
      stack.push(child)
    }
  }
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
  forEachNode(root, (node) => {
    if (Number.isInteger(node.expressID) && node.expressID > max) {
      max = node.expressID
    }
  })
  return max + 1
}
