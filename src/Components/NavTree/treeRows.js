import {reifyName} from '@bldrs-ai/ifclib'
import {prettyType} from '../../utils/ifc'
import {occurrencePathKey} from '../../utils/occurrencePaths'


/**
 * One spatial node's tree row, shared by the two ways NavTreePanel lists
 * rows: the old flatten (NavTreePanel.jsx#getVisibleNodes, the whole tree
 * mapped at once) and the new shell's paged tree (pagedTree.js, a page of
 * rows at a time). Both map a node through these, so a row's name, kind,
 * occurrence identity, transient pieces and "N more…" row are one rule.
 */


// An IFC entity's type name, in either case the managers use ('IFCWALL',
// 'IfcWall'): the only `type` a row's `kind` names.
const IFC_TYPE = /^ifc/i


/**
 * Display-order comparator for scenegraph-tree siblings: plain UTF-16
 * ordinal comparison on the label, i.e. lexicographic with capitals
 * first (uppercase < '_' < lowercase in ASCII). On authored GLBs this
 * ranks real names above underscore-prefixed exporter scaffolding —
 * e.g. NASA's ISS model (#1595) lists "ECOStress", "OCO3", … above
 * "_root" and the lowercase panel/hinge noise, matching how the
 * three.js editor presents it. Deliberately NOT localeCompare: locale
 * collation is case-insensitive-ish and locale-dependent, which would
 * lose the caps-first property and make order vary per user.
 *
 * @param {object} a mapped node with a `label`
 * @param {object} b mapped node with a `label`
 * @return {number}
 */
export function compareNodeLabels(a, b) {
  const la = typeof a?.label === 'string' ? a.label : ''
  const lb = typeof b?.label === 'string' ? b.label : ''
  if (la < lb) {
    return -1
  }
  return la > lb ? 1 : 0
}


/**
 * Children with undefined `expressID` are left out of the tree (they can't
 * be addressed by URL / selection anyway). Spotted on a deploy-preview
 * cache-hit GLB whose `BLDRS_spatial_tree` extension was written during a
 * transient capture failure; rather than crashing the whole panel with
 * `Cannot read properties of undefined`, the tree renders without the
 * malformed nodes and the user can still interact with the rest.
 *
 * @param {object} node A spatial node
 * @return {Array<object>} Its children the tree draws, in the node's order
 */
export function spatialChildren(node) {
  return Array.isArray(node.children) ?
    node.children.filter((c) => c && c.expressID !== undefined) :
    []
}


/**
 * A spatial node's row, without its children: its id, name, kind and the
 * STEP identity the selection matches on.
 *
 * @param {object} node A spatial node
 * @param {object} model The model, for the name (reifyName)
 * @param {boolean} hasKinds Give the row a `kind`, the text the new shell's
 *   tree draws after its name (Follow-up C): an IFC element's prettified
 *   type. A STEP or scene-graph node's `type`, where it has one, is not a
 *   name a user knows, so it gets none.
 * @return {object} `{nodeId, label, expressID, kind?, occurrencePath?, ephemeral?}`
 */
export function spatialRowFields(node, model, hasKinds) {
  const mapped = {
    nodeId: node.expressID.toString(),
    label: reifyName({properties: model}, node),
    expressID: node.expressID,
  }
  if (hasKinds && typeof node.type === 'string' && IFC_TYPE.test(node.type)) {
    mapped.kind = prettyType(node.type)
  }
  // Preserve the STEP occurrence path (NAUO express ids) so RenderRow's
  // `isSelected` and the scroll effect can distinguish a reused part's
  // occurrences — the scalar `expressID` collides across them, so without
  // this a single-node click / pick highlights every reuse. Absent for IFC.
  if (Array.isArray(node.occurrencePath)) {
    mapped.occurrencePath = node.occurrencePath
  }
  // Preserve the ephemeral-solid marker (a multibody part's named body).
  // `isSelected`, the scroll effect, and the click funnel need it to tell
  // "the part" from "one body inside it" — decisive for a pre-conway#628
  // solid row and a transient piece row, which carry their part's own path.
  // Absent for products and IFC.
  if (node.ephemeral === true) {
    mapped.ephemeral = true
  }
  return mapped
}


/**
 * The rows a STEP part gets beyond its tree children (conway#387), both
 * session-only and reconstructed on the fly — nothing here persists to the
 * cache:
 *
 * - Transient rows: pieces a pick / permalink / "more" expansion
 *   materialized under this part. Rendered as ephemeral solid rows —
 *   (path, geometry id) drives highlight/scroll/eye exactly like the
 *   engine-emitted solid nodes — with a path-scoped nodeId so reused parts
 *   don't alias expansion state. A piece the tree already carries as a
 *   child is not repeated.
 * - A "N more…" row: the engine reported suppressed solids
 *   (`droppedSolids`) that have no nodes; clicking materializes the next
 *   batch from the instance map. The remaining count is advisory — the
 *   enumeration can also surface face pieces the solid count never
 *   included — and the row retires when it reaches zero.
 *
 * The `ephemeral` guard keeps the injection at the part: a transient row
 * carries its part's path, so without it every such row (and every
 * pre-conway#628 solid row, which also shares that path) would re-inject the
 * same rows the part already carries.
 *
 * @param {object} node A spatial node
 * @param {Array<number>} childIds The express ids of its tree children
 * @param {object} transientTreeNodes Store `transientTreeNodes`
 * @return {Array<object>} The rows to append after its children, mapped
 */
export function spatialExtraRows(node, childIds, transientTreeNodes) {
  if (!Array.isArray(node.occurrencePath) || node.occurrencePath.length === 0 || node.ephemeral === true) {
    return []
  }
  const pathKey = occurrencePathKey(node.occurrencePath)
  const transientRows = (transientTreeNodes[pathKey] ?? [])
    .filter((row) => !childIds.includes(row.expressID))
    .map((row) => ({
      nodeId: `${pathKey}:${row.expressID}`,
      label: row.label,
      expressID: row.expressID,
      hasChildren: false,
      children: [],
      occurrencePath: node.occurrencePath,
      ephemeral: true,
      transient: true,
    }))
  const remaining = Math.max((node.droppedSolids ?? 0) - transientRows.length, 0)
  if (remaining === 0) {
    return transientRows
  }
  return [...transientRows, {
    nodeId: `${pathKey}:__more`,
    isMoreRow: true,
    remaining,
    parentPath: node.occurrencePath,
    knownIds: [...childIds, ...transientRows.map((row) => row.expressID)],
    hasChildren: false,
    children: [],
  }]
}
