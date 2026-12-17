import {assertNumber} from './assert'
import debug from './debug'


/**
 * Generate a URL address fragment for the element.
 *
 * @param {object} elt IFC element.
 * @param {Function} getIdCb Instance of.
 * @return {Array} The element path array
 */
export function computeElementPathIds(elt, getIdCb) {
  if (elt === undefined || elt === null) {
    throw new Error('Illegal argument: elt undefined')
  }
  if (getIdCb === undefined || getIdCb === null) {
    throw new Error('Illegal argument: getIdCb undefined')
  }
  const id = getIdCb(elt)
  return elt.parent ? computeElementPathIds(elt.parent, getIdCb).concat(id) : [id]
}


/**
 * Returns the ids of descendents.
 *
 * @param {object} element
 * @return {Array<number>} expressIds
 */
export function getDescendantExpressIds(element) {
  const descendantIds = []
  visitTree(element, (elt, parent) => descendantIds.push(elt.expressID))
  return descendantIds
}


/**
 * Returns the ids of path parts from root to this elt in spatial
 * structure.
 *
 * @param {Map<number,object>} elementsById
 * @param {number} expressId
 * @return {Array} pathIds
 */
export function getParentPathIdsForElement(elementsById, expressId) {
  assertNumber(expressId)
  const lookupElt = elementsById[expressId]
  if (!lookupElt) {
    debug().error(`CadView#getParentPathIdsForElement(${expressId}) missing in table:`, elementsById)
    return undefined
  }
  const pathIds = computeElementPathIds(lookupElt, (elt) => elt.expressID)
  return pathIds
}


/**
 * Compute the NavTree expanded-node set after a selection: reveal the selected
 * node by opening the path to it, MERGED into what's already open so other
 * branches the user expanded stay open (a selection should add the path, not
 * reflow the whole tree to just that path).
 *
 * For a STEP occurrence, `occurrencePath` is the tree-node id chain (each entry
 * is an ancestor occurrence node's expressID) from the top occurrence down to
 * the selected leaf — the same key the scene↔tree highlight matches on, so it
 * lines up with the node that actually gets highlighted even when the geometry
 * owner id (a shared `product_definition_shape`) is not a tree node. `rootExpressId`
 * is prepended because the occurrence path omits the root. For a plain expressID
 * selection (IFC), pass `pathIds` from `getParentPathIdsForElement` instead.
 *
 * @param {object} args
 * @param {Array<string>} [args.prevExpanded] currently expanded node ids
 * @param {Array<number>} [args.occurrencePath] STEP occurrence path (NAUO ids)
 * @param {number} [args.rootExpressId] spatial-tree root expressID
 * @param {Array<number>} [args.pathIds] ancestor ids for the non-occurrence case
 * @return {Array<string>} merged, de-duplicated expanded node ids
 */
export function expandedIdsForSelection({prevExpanded, occurrencePath, rootExpressId, pathIds}) {
  const ancestorIds =
    Array.isArray(occurrencePath) && occurrencePath.length > 0 ?
      [rootExpressId, ...occurrencePath] :
      (Array.isArray(pathIds) ? pathIds : [])
  const add = ancestorIds
    .filter((n) => n !== undefined && n !== null)
    .map((n) => `${n}`)
  return [...new Set([...(prevExpanded ?? []), ...add])]
}


/**
 * Sets the `parent` link of every element under `rootElt`.
 *
 * This is the one mutation of the lookup's tree, so it is separate from
 * `lookupFor`: an installer calls it every time it puts a tree on screen,
 * including a tree it has shown before. An edited tree (session/edit/
 * editedTree.js) shares unchanged subtrees with the source tree and a later
 * install repoints their `parent` at the clone, so an undo that returns the
 * source tree must relink it even though its lookup is already cached.
 *
 * @param {object} rootElt Root IFC element.
 */
export function linkParents(rootElt) {
  visitTree(rootElt, (elt, parent) => {
    elt.parent = parent
  })
}


const EMPTY_LOOKUP = Object.freeze({})
const lookupsByTree = new WeakMap()


/**
 * The elements of a tree by expressID, derived from the tree itself.
 *
 * Memoised on the tree object, so the lookup follows whichever tree the
 * session holds as `rootElement`: a load, a return to a kept model and an
 * edited tree (a new root object) each get a fresh lookup, and a tree that
 * comes back (undo to the source tree) gets its own again. Nothing is cleared
 * or refilled by hand. Treat the result as read-only; it is shared by every
 * caller. A tree must not be mutated after its first lookup, which holds
 * because trees are replaced, never edited in place (editedTree.js is
 * copy-on-write).
 *
 * @param {object|null} rootElt Root element, or null before a tree is up.
 * @return {object} elements by expressID; empty for a null root
 */
export function lookupFor(rootElt) {
  if (!rootElt) {
    return EMPTY_LOOKUP
  }
  let lookup = lookupsByTree.get(rootElt)
  if (lookup === undefined) {
    lookup = {}
    // `visitTree` reports children only, so the root is registered directly.
    // A tree with NO children (a STEP part with no assembly structure)
    // otherwise never entered the table, and selecting its one row found
    // nothing to select or to build the element-path URL from (#1909).
    if (rootElt.expressID !== undefined) {
      lookup[rootElt.expressID] = rootElt
    }
    visitTree(rootElt, (elt, parent) => {
      lookup[parent.expressID] = parent
      lookup[elt.expressID] = elt
    })
    lookupsByTree.set(rootElt, lookup)
  }
  return lookup
}


/**
 * Recursively visit nodes if the node has children
 *
 * @param {object} elt tree element
 * @param {Function} observeCb Callback for each child/element pair:
 * observeCb(child, elt).
 */
export function visitTree(elt, observeCb) {
  if (elt && elt.children) {
    for (const child of elt.children) {
      observeCb(child, elt)
      visitTree(child, observeCb)
    }
  }
}
