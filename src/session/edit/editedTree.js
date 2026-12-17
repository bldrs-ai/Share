import {ElementStatus} from '../../model/batchedEditBackend'
import {parseEditRef} from './editRefs'


/**
 * editedTree — the spatial tree as the op log has left it (create-300 L2,
 * #1917; design/new/model-edit.md §6e).
 *
 * The source's spatial tree is immutable, like the source: the edit context
 * indexes it by GlobalId and must keep seeing every source element. What
 * the NavTree, the element lookup (utils/TreeUtils.js#lookupFor, derived per tree) and the type groups show is this
 * projection of it instead:
 *
 * - **A deleted element's node is left out**, unless nodes under it
 *   survive (an element that aggregates parts): then it stays as their
 *   parent, since the tree has nowhere else to put them. In a STEP model
 *   the element is the occurrence, so deleting one nut takes out that
 *   nut's row and leaves the other nuts', and deleting a sub-assembly
 *   takes out every row under it.
 * - **A created element is a child of the root**, after the root's own
 *   children, in creation order. It has no place in the source's spatial
 *   structure; L3 can give it one when an op says which storey it is in.
 *
 * Copy-on-write: a node is cloned only when something under it changed, so
 * an untouched subtree is the source's own objects, and a log with nothing
 * to show answers the source root itself. Callers compare by identity to
 * know whether anything changed.
 *
 * Nodes carry a `parent` link that the installer writes
 * (utils/TreeUtils.js#linkParents). A clone copies its
 * source's; the installer must relink the tree it is given, which also
 * repoints shared subtrees at their new parents, and back again when an
 * undo returns the source tree.
 */


/** The `type` of handle a tree node's Name and GlobalId are (IFC label). */
const LABEL = 1


/**
 * @param {object|null} sourceRoot the source's spatial tree
 * @param {object} backend the model's edit backend
 *   (model/batchedEditBackend.js)
 * @return {object|null} `sourceRoot` itself when the log shows nothing,
 *   else a new root
 */
export function editedSpatialTree(sourceRoot, backend) {
  if (!sourceRoot) {
    return sourceRoot
  }
  const created = backend.createdElements()
  const kept = withoutDeleted(sourceRoot, backend)
  // The root is never left out: a tree needs one, and it is the project
  // or the file, not an element a delete can name.
  const pruned = kept ?? {...sourceRoot, children: []}
  if (pruned === sourceRoot && created.length === 0) {
    return sourceRoot
  }
  return {
    ...pruned,
    children: [...(pruned.children ?? []), ...created.map(({elementId, ref, props}) => createdNode(elementId, {ref, props}))],
  }
}


/**
 * @param {object} node
 * @param {object} backend
 * @return {object|null} `node` itself when nothing under it is deleted, a
 *   clone without what is, or null when the node goes too
 */
function withoutDeleted(node, backend) {
  const children = node.children ?? []
  let changed = false
  const keptChildren = []
  for (const child of children) {
    const kept = withoutDeleted(child, backend)
    if (kept !== child) {
      changed = true
    }
    if (kept !== null) {
      keptChildren.push(kept)
    }
  }
  if (keptChildren.length === 0 && statusOf(node, backend) === ElementStatus.DELETED) {
    return null
  }
  return changed ? {...node, children: keptChildren} : node
}


/**
 * A node's status in the scene. A STEP occurrence is asked by its path:
 * its expressID is its product's, which every occurrence of the product
 * shares, so the nut deleted at one path would read as live for as long as
 * any other nut was. A body (an ephemeral solid node) is narrowed to its
 * own geometry, as the scene's own lookups narrow it
 * (tools/viewTools.js#wholeProductOccurrence).
 *
 * @param {object} node
 * @param {object} backend
 * @return {string} an ElementStatus
 */
function statusOf(node, backend) {
  if (Array.isArray(node.occurrencePath) && node.occurrencePath.length > 0) {
    return backend.occurrenceStatus(node.occurrencePath, node.ephemeral === true ? node.expressID : null)
  }
  return backend.elementStatus(node.expressID)
}


/**
 * A created element as a spatial-tree node.
 *
 * @param {number} elementId
 * @param {object} created `{ref, props}` (batchedEditBackend#createdElement)
 * @return {object}
 */
export function createdNode(elementId, created) {
  return {...createdElementProperties(elementId, created), children: []}
}


/**
 * What Properties shows for a created element. Nothing in the source
 * describes it, so its class, name and GlobalId are all there is: the
 * node's own fields, without the tree's `children`.
 *
 * @param {number} elementId
 * @param {object} created `{ref, props}`
 * @return {object}
 */
export function createdElementProperties(elementId, {ref, props}) {
  const ifcClass = String(props.Type ?? 'IfcBuildingElementProxy')
  return {
    expressID: elementId,
    type: ifcClass.toUpperCase(),
    Name: {type: LABEL, value: String(props.Name ?? ifcClass)},
    GlobalId: {type: LABEL, value: parseEditRef(ref)?.globalId ?? ''},
  }
}
