import {occurrencePathKey} from '../../utils/occurrencePaths'


/**
 * Rooting the spatial tree at one of its nodes (NavTreePanel's `rootId`;
 * design/new/interface-shell.md §2.2, the path dropdown's element-rooted
 * tree with "Up to parent").
 *
 * A node is named by a key rather than by its expressID alone because a STEP
 * tree's ids repeat: a reused sub-assembly lists the same NAUO ids under
 * each of its occurrences, so only the occurrence path (root→leaf, ending in
 * the node's own id; design/new/step-occurrence-selection.md) says which one
 * is meant. An IFC node, and a STEP root, which has no path, is its
 * expressID.
 */


/** Prefix of a key made from an occurrence path, so it can't read as an id */
const OCCURRENCE_KEY_PREFIX = 'o:'


/**
 * @param {object} node A spatial-tree node (rootElement or a descendant)
 * @return {string} The key that names it among the tree's nodes
 */
export function treeNodeKey(node) {
  if (Array.isArray(node.occurrencePath) && node.occurrencePath.length > 0) {
    return `${OCCURRENCE_KEY_PREFIX}${occurrencePathKey(node.occurrencePath)}`
  }
  return String(node.expressID)
}


/**
 * The nodes from the tree's root down to the node `key` names, both ends
 * included. Depth first, so an id that repeats (a STEP key never does)
 * resolves to its first node in display order. Children without an
 * expressID are skipped, as NavTreePanel's mapSpatialNode skips them.
 *
 * An ephemeral solid that shares its part's path loses to the part, so a
 * path key names the part. But a body with a path of its own (an
 * individually addressable STEP body, conway#628; utils/occurrencePaths.js
 * `resolvePickedOccurrence` shape 1) is ephemeral too and no part has its
 * key, so an ephemeral match is kept as the fallback, the same preference
 * `findNodeByOccurrencePath` has. Without it a selected body rooted the
 * tree at the whole model (codex on #2475).
 *
 * @param {object|null} tree The spatial tree's root (store `rootElement`)
 * @param {string|null|undefined} key A treeNodeKey
 * @return {Array<object>|null} The path, or null if no node has that key
 */
export function findTreePath(tree, key) {
  if (!tree || key === null || key === undefined) {
    return null
  }
  const path = []
  let ephemeralPath = null
  const visit = (node) => {
    path.push(node)
    if (treeNodeKey(node) === key) {
      if (node.ephemeral !== true) {
        return true
      }
      ephemeralPath = ephemeralPath ?? [...path]
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && child.expressID !== undefined && visit(child)) {
          return true
        }
      }
    }
    path.pop()
    return false
  }
  return visit(tree) ? path : ephemeralPath
}


/**
 * The key of the node the tree roots at for the current selection: the
 * selected STEP occurrence, else the last element the user picked (the
 * anchors, not the descendants a container's selection adds for the scene;
 * NavTreeSlice#setSelectedAnchorIds), else nothing (the model's root).
 *
 * The last, not the first: it is the element the new shell's element crumb
 * names and Properties shows (CadView resolves `selectedElement` from the
 * last anchor, "Properties follow the last clicked element"), so after a
 * shift-click "Search in B" roots at B, not at the A picked before it
 * (Follow-up M review, #2517). Its callers are the new shell's path
 * dropdown (Containers/Shell/pathDropdownState.js) only; the old shell's
 * NavTree doesn't root at the selection.
 *
 * @param {object} state Store state
 * @return {string|null}
 */
export function selectionRootKey(state) {
  const path = state.selectedOccurrencePath
  if (Array.isArray(path) && path.length > 0) {
    return `${OCCURRENCE_KEY_PREFIX}${occurrencePathKey(path)}`
  }
  const anchors = state.selectedAnchorIds
  const ids = (anchors && anchors.length > 0) ? anchors : state.selectedElements
  if (!ids || ids.length === 0) {
    return null
  }
  const last = String(ids[ids.length - 1])
  // A multi-selection that carries its occurrences (#2531): the last
  // anchor's own occurrence, as its id alone names the first node in display
  // order that has it, which for a reused part can be the twin under another
  // parent.
  const rows = state.selectedOccurrenceRows
  if (Array.isArray(rows)) {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (String(rows[i].nodeId) === last) {
        return `${OCCURRENCE_KEY_PREFIX}${occurrencePathKey(rows[i].occurrencePath)}`
      }
    }
  }
  return last
}
