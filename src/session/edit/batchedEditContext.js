import {ElementStatus, makeBatchedEditBackend} from '../../model/batchedEditBackend'
import {occurrenceRef} from '../../model/visibilityRefs'
import {findNodeByOccurrencePath, occurrenceElementPathIds} from '../../utils/occurrencePaths'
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
 * **`o` refs** (STEP occurrences; model-edit.md §5.2). A STEP model is one
 * whose tree carries occurrence paths. Its source has no GlobalIds, so a
 * `g` ref there is only ever one the log created, and any other is proven
 * absent. An `o` ref goes to the backend's occurrence lookup
 * (batchedEditBackend#occurrenceElement):
 *
 * - rows live under its path: live, the occurrence's element id;
 * - deleted by this log, itself or an assembly above it: absent;
 * - a tree node with nothing in the scene: unknown, as for a storey;
 * - neither: absent, nothing at that path.
 *
 * An `o` ref is source-pinned: it names the same occurrence only in the
 * same source bytes. The saved log, not this resolver, answers for that
 * (editLogFile.js, `source`).
 *
 * **`n` refs** have no lookup yet, so they answer unknown and every op that
 * names one is refused before the backend is called.
 *
 * @param {object} model the loaded model root (decorated batches)
 * @param {object} [options]
 * @param {object|null} [options.spatialTree] the model's spatial tree
 *   root, with `GlobalId: {value}` on its nodes; without one no source
 *   element resolves
 * @return {object} `{backend, resolver, refOf, occurrenceRefOf,
 *   isOccurrenceModel, sourceTree}`: the pair editApply.js takes;
 *   `sourceTree`, the tree it was given, which stays the source's while
 *   the store's tree follows the log (editedTree.js); `refOf(elementId)`,
 *   the other direction, for a caller that holds an element id (a pick,
 *   the selection) and needs the ref an op names it by, null when the
 *   element has none (no GlobalId, a malformed one, or one another element
 *   shares; a STEP row, which only its occurrence names);
 *   `occurrenceRefOf(path, solidExpressId)`, the same for a STEP
 *   occurrence selection, null when nothing live is there; and
 *   `isOccurrenceModel`, whether this is such a model
 */
export function makeBatchedEditContext(model, {spatialTree = null} = {}) {
  const isOccurrenceModel = hasOccurrencePaths(spatialTree)
  const describeElement = (elementId) => describeNode(sourceNodeOf(elementId))
  const backend = makeBatchedEditBackend(model, {firstFreeElementId: firstFreeIdAfter(spatialTree), describeElement})
  let sourceByGlobalId
  if (isOccurrenceModel) {
    // STEP carries no GlobalIds: every one names something the log made.
    sourceByGlobalId = () => ({status: RefStatus.ABSENT, reason: 'no element with this GlobalId in the loaded model'})
  } else if (spatialTree) {
    sourceByGlobalId = ifcGlobalIdIndex(spatialTree)
  } else {
    sourceByGlobalId = () => ({status: RefStatus.UNKNOWN, reason: 'this model has no spatial tree to look a GlobalId up in'})
  }
  const deletedAnswer = {status: RefStatus.ABSENT, reason: 'element is deleted'}
  const noGeometryAnswer = {
    status: RefStatus.UNKNOWN,
    reason: 'this element has no geometry in the scene, so there is nothing to edit',
  }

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
          return noGeometryAnswer
      }
    },
    o: ({ids}) => {
      if (!isOccurrenceModel) {
        return {status: RefStatus.UNKNOWN, reason: 'o refs name STEP occurrences, and this model has none'}
      }
      const elementId = backend.occurrenceElement(ids)
      const status = elementId === null ? occurrenceStatusOf(ids) : backend.elementStatus(elementId)
      switch (status) {
        case ElementStatus.LIVE:
          return {status: RefStatus.LIVE, target: elementId}
        case ElementStatus.DELETED:
          return deletedAnswer
        default:
          return findNodeByOccurrencePath(spatialTree, ids) ? noGeometryAnswer :
            {status: RefStatus.ABSENT, reason: 'no occurrence at this path in the loaded model'}
      }
    },
  })

  /**
   * The status of an occurrence nothing has named yet: deleted when an
   * assembly above it was. Both readings of the ids, as the backend's
   * lookup tries them.
   *
   * @param {Array<number>} ids
   * @return {string} an ElementStatus
   */
  function occurrenceStatusOf(ids) {
    if (backend.occurrenceStatus(ids) === ElementStatus.DELETED) {
      return ElementStatus.DELETED
    }
    return ids.length > 1 ? backend.occurrenceStatus(ids.slice(0, -1), ids[ids.length - 1]) : ElementStatus.NONE
  }

  // expressID → tree node, for what a copy of a source element is called.
  // Built at the first ask, like the GlobalId map below. Occurrences are
  // looked up by path: their rows share a product's expressID.
  let nodeByExpressId = null
  /**
   * @param {number} elementId
   * @return {?object} the source tree node of an element of the source
   */
  function sourceNodeOf(elementId) {
    const occurrence = backend.occurrenceOf(elementId)
    if (occurrence) {
      const ids = occurrence.geometryId === null ? occurrence.path : [...occurrence.path, occurrence.geometryId]
      return findNodeByOccurrencePath(spatialTree, ids) ?? findNodeByOccurrencePath(spatialTree, occurrence.path)
    }
    if (nodeByExpressId === null) {
      nodeByExpressId = new Map()
      forEachNode(spatialTree, (node) => {
        if (Number.isInteger(node.expressID) && !nodeByExpressId.has(node.expressID)) {
          nodeByExpressId.set(node.expressID, node)
        }
      })
    }
    return nodeByExpressId.get(elementId) ?? null
  }

  /**
   * @param {Array<number>} path the occurrence path the selection holds
   * @param {?number} [solidExpressId] the selected body, if any
   * @return {?string} the `o` ref an op names it by, when it is live
   */
  const occurrenceRefOf = (path, solidExpressId = null) => {
    if (!isOccurrenceModel || !Array.isArray(path) || path.length === 0) {
      return null
    }
    const ref = occurrenceRef(occurrenceElementPathIds(0, path, solidExpressId ?? null).slice(1))
    return resolver.resolve(ref).status === RefStatus.LIVE ? ref : null
  }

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
    const occurrence = backend.occurrenceOf(elementId)
    if (occurrence) {
      return occurrenceRef(occurrence.geometryId === null ? occurrence.path : [...occurrence.path, occurrence.geometryId])
    }
    if (isOccurrenceModel) {
      // A STEP row's expressID is its product's, which every occurrence of
      // the product shares: no ref names one of them by it.
      return null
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
  return {backend, resolver, refOf, occurrenceRefOf, isOccurrenceModel, sourceTree: spatialTree}
}


/**
 * @param {object|null} root a spatial tree
 * @return {boolean} whether it is a STEP tree: its rows carry an
 *   `occurrencePath` array, empty at the top (tools/viewTools.js
 *   #wholeProductOccurrence)
 */
function hasOccurrencePaths(root) {
  let found = false
  forEachNode(root, (node) => {
    found = found || Array.isArray(node.occurrencePath)
  })
  return found
}


/**
 * @param {?object} node a tree node
 * @return {?object} `{Name, Type}` for a copy of it: what the tree calls it
 */
function describeNode(node) {
  if (!node) {
    return null
  }
  const name = node.Name?.value
  const props = {}
  if (typeof node.type === 'string' && node.type.length > 0) {
    props.Type = node.type
  }
  if (typeof name === 'string' && name.length > 0) {
    props.Name = name
  }
  return props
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
