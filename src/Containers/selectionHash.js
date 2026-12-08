import {getHashParams, removeHashParams, setParamsToHash} from '../utils/location'
import {elementRef, occurrenceRef, parseRef, sceneGraphNamePaths} from '../model/visibilityRefs'
import {occurrenceElementPathIds, resolveElementPathOccurrence} from '../utils/occurrencePaths'


/**
 * selectionHash — a multi-selection in the permalink, as `#sel:<ref>,<ref>…`.
 *
 * A single selection rides the URL path (`…/index.ifc/81/621`, or a STEP
 * occurrence's path — see `selectItemsInScene`), and that carries exactly
 * one element, so a shared link used to reopen with only the first of a
 * multi-selection highlighted. This token lists every selected row, in the
 * ref vocabulary the `#d:` hide / isolate terms use (visibilityRefs.js):
 *
 *   #sel:e621,e396                          IFC elements, or STEP rows (NAUO ids)
 *   #sel:nUpper%20Jaw/teeth/Tooth_07,n…     scene-graph rows, by NavTree name path
 *
 * A STEP multi-selection that carries its occurrences (store
 * `selectedOccurrenceRows`, #2531: a shift-click, which is what writes this
 * token) is written by occurrence, as the `#d:` terms write one:
 *
 *   #sel:o20.30,o21.31                      STEP occurrences, by path (+ solid)
 *
 * A row's id can't be used for it: the copies of a reused sub-assembly share
 * their NAUO ids, so `e30` names the part under every parent and reopened
 * with every copy selected. A STEP row with no path (a top-level product)
 * and a STEP selection without rows (one made by id) are written by id as
 * before, and a link written before #2531 (`e` refs only) still reads by id.
 *
 * Written for two or more rows; one row is normally the path's job. The path
 * keeps naming the first pick, so a link still opens on something selected
 * where this token is dropped or doesn't resolve. A single row is written too
 * when the path names a different element — a shift-click that dropped the
 * path's own element from a multi-selection leaves the path on it — or the
 * path would win and restore the element that was deselected.
 */


/** The prefix for the selection token. */
export const HASH_PREFIX_SELECTION = 'sel'

/** Past this many characters the list is left out, and the path alone remains. */
export const SELECTION_MAX_CHARS = 1500


/**
 * @param {object} viewer ShareViewer
 * @return {object|null} name-path addressing for a scene-graph model, else null
 */
function namePaths(viewer) {
  const isolator = viewer?.isolator
  return isolator?.ifcModel && isolator._isSceneGraphModel() ?
    sceneGraphNamePaths(isolator.ifcModel) : null
}


/**
 * @param {Array<number|string>} anchorIds the selected rows
 * @param {object} viewer ShareViewer
 * @param {Array<object>|null} [occurrenceRows] the selection's own STEP
 *   occurrences (store `selectedOccurrenceRows`): an anchor with rows is
 *   written as an `o` ref per row, in the anchors' order
 * @return {Array<string>} a ref per row
 */
export function selectionRefs(anchorIds, viewer, occurrenceRows = null) {
  const names = namePaths(viewer)
  const rowsOf = new Map()
  for (const row of (Array.isArray(occurrenceRows) ? occurrenceRows : [])) {
    const id = Number(row.nodeId)
    rowsOf.set(id, [...(rowsOf.get(id) ?? []), row])
  }
  return anchorIds.map(Number).filter(Number.isFinite).flatMap((id) => {
    const rows = rowsOf.get(id)
    if (rows) {
      return rows.map(({occurrencePath, solidExpressId}) =>
        occurrenceRef(occurrenceElementPathIds(0, occurrencePath, solidExpressId ?? null).slice(1)))
    }
    return [names?.refOf(id) ?? elementRef(id)]
  })
}


/**
 * @param {Array<number|string>} anchorIds the selected rows
 * @param {object} viewer ShareViewer
 * @param {Array<object>|null} [occurrenceRows] as for selectionRefs
 * @return {boolean} whether their `#sel:` token fits a link
 */
export function selectionFitsLink(anchorIds, viewer, occurrenceRows = null) {
  return selectionRefs(anchorIds, viewer, occurrenceRows).join(',').length <= SELECTION_MAX_CHARS
}


/**
 * How many things a selection holds, as its `#sel:` token counts them: its
 * occurrences for an anchor that has rows (two copies of one reused part
 * are two, though one anchor), else its anchors.
 *
 * @param {Array<number|string>} anchorIds the selected rows
 * @param {Array<object>|null} [occurrenceRows] store `selectedOccurrenceRows`
 * @return {number}
 */
export function selectionCount(anchorIds, occurrenceRows = null) {
  const anchors = (anchorIds ?? []).map(Number)
  if (!Array.isArray(occurrenceRows) || occurrenceRows.length === 0) {
    return anchors.length
  }
  const withRows = new Set(occurrenceRows.map(({nodeId}) => Number(nodeId)))
  return occurrenceRows.length + anchors.filter((id) => !withRows.has(id)).length
}


/**
 * Write the selection's rows to `#sel:`, or drop the token when the path
 * carries the selection (or it's too long to fit). A no-op until the isolator
 * has a model, so an incoming link's token isn't stripped before it was read.
 *
 * @param {object} location window.location
 * @param {object} viewer ShareViewer
 * @param {Array<number|string>} anchorIds the selected rows
 * @param {boolean} [pathNamesSelection] whether the URL path names a single
 *   selection's row (then the token isn't needed for it)
 * @param {Array<object>|null} [occurrenceRows] the selection's own STEP
 *   occurrences, written as `o` refs (selectionRefs)
 */
export function writeSelectionHash(location, viewer, anchorIds, pathNamesSelection = true, occurrenceRows = null) {
  if (!viewer?.isolator?.ifcModel) {
    return
  }
  const count = selectionCount(anchorIds, occurrenceRows)
  const needed = count >= 2 || (count === 1 && !pathNamesSelection)
  const refs = needed ? selectionRefs(anchorIds, viewer, occurrenceRows) : []
  if (refs.length === 0 || refs.join(',').length > SELECTION_MAX_CHARS) {
    if (getHashParams(location, HASH_PREFIX_SELECTION)) {
      removeHashParams(location, HASH_PREFIX_SELECTION)
    }
    return
  }
  // Positional params (no names): the refs, comma-joined.
  const hash = setParamsToHash(
    location.hash, HASH_PREFIX_SELECTION, Object.fromEntries(refs.map((ref, i) => [i, ref])))
  if (hash !== location.hash) {
    location.hash = hash
  }
}


/**
 * @param {object} location window.location
 * @return {Array<string>|null} the token's refs, or null without one
 */
export function readSelectionHash(location) {
  const token = getHashParams(location, HASH_PREFIX_SELECTION)
  if (!token) {
    return null
  }
  const refs = token.substring(`${HASH_PREFIX_SELECTION}:`.length).split(',').filter(Boolean)
  return refs.length > 0 ? refs : null
}


/**
 * One `o` ref's STEP occurrence, by the tree alone
 * (`resolveElementPathOccurrence`, the selection permalink's reader). A ref
 * the tree doesn't have has none, nor does one naming an anonymous geometry
 * piece, which has no row to select.
 *
 * @param {object|null} ref a parsed ref
 * @param {object|null} rootElement the spatial tree
 * @return {object|null} `{nodeId, occurrencePath, solidExpressId}`, or null
 */
function occurrenceOfRef(ref, rootElement) {
  if (ref?.kind !== 'o' || !rootElement) {
    return null
  }
  const {node, occurrencePath, solidExpressId} = resolveElementPathOccurrence({
    rootNode: rootElement,
    eltPathIds: ref.ids,
    hasGeometryAtPath: () => false,
  })
  return node && occurrencePath ?
    {nodeId: Number(solidExpressId ?? node.expressID), occurrencePath, solidExpressId} : null
}


/**
 * @param {object|null} ref a parsed ref
 * @param {object|null} names name-path addressing (`namePaths`), for `n` refs
 * @return {number|null} the row id an `e` or `n` ref names, or null
 */
function idOfRef(ref, names) {
  const id = ref?.kind === 'e' ? ref.id : (ref?.kind === 'n' && names ? names.idOf(ref.segments) : null)
  return id ?? null
}


/**
 * Resolve the whole token to the selection it was written from: the anchors
 * (row ids on the loaded model) in the token's own order, each once, and the
 * occurrences its `o` refs name (`{nodeId, occurrencePath, solidExpressId}`,
 * the identity a multi-selection's rows have). A ref that doesn't resolve is
 * dropped.
 *
 * The order is the selection's. A STEP selection can mix a top-level product
 * (no path, so an `e` ref) with occurrences, and its last anchor is the
 * active element: Properties shows it and the element crumb and search scope
 * are rooted on it. Resolving the two kinds apart and joining the lists moved
 * every occurrence ahead of every id, so `#sel:e1,o20` reopened with the
 * product active where the link was written with the occurrence active.
 *
 * @param {Array<string>} refs
 * @param {object} viewer ShareViewer
 * @param {object|null} rootElement the spatial tree
 * @param {Function} [hasRow] `(id) => boolean`, whether the tree has the row;
 *   a ref whose row it lacks is dropped
 * @return {{anchors: Array<number>, occurrenceRows: Array<object>}}
 */
export function resolveSelection(refs, viewer, rootElement, hasRow = () => true) {
  const names = namePaths(viewer)
  const anchors = new Set()
  const occurrenceRows = []
  for (const text of refs) {
    const ref = parseRef(text)
    const row = occurrenceOfRef(ref, rootElement)
    const id = row ? row.nodeId : idOfRef(ref, names)
    if (id === null || !hasRow(id)) {
      continue
    }
    if (row) {
      occurrenceRows.push(row)
    }
    anchors.add(id)
  }
  return {anchors: [...anchors], occurrenceRows}
}
