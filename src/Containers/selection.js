import debug from '../utils/debug'
import useStore from '../store/useStore'
import {getDescendantExpressIds} from '../utils/TreeUtils'
import {selectedOccurrences, toggleOccurrenceRow} from '../utils/occurrencePaths'


/**
 * Select/Deselect items in the scene using shift+click
 *
 * @param {object} viewer
 * @param {Map<number,object>} elementsById Express elts by their expressID
 * @param {Function} selectItemsInScene
 * @param {boolean} isShiftKeyDown the click event
 * @param {number} expressId the express id of the element
 * @param {object|null} [occurrence] the STEP occurrence clicked, when the
 *   source knows it (a NavTree row, a scene pick): `{occurrencePath,
 *   solidExpressId}`. A shift-click then adds or removes that occurrence,
 *   not every node with its id (#2531). Null for IFC, scene graphs, a
 *   top-level product's row (its path is empty) and a plain click.
 */
export function elementSelection(viewer, elementsById, selectItemsInScene, isShiftKeyDown, expressId, occurrence = null) {
  // NavTree click handlers pass `node.expressID.toString()` (a string)
  // while scene picks pass a numeric `mesh.expressID`. Normalise to a
  // number so the Set-membership test (shift toggle, below) and the
  // isolator's numeric `Array.includes` checks behave identically
  // regardless of which surface initiated the selection — otherwise a
  // string id silently fails `selectedInViewer.has(expressId)` and
  // `isolatedIds.includes(expressId)`.
  expressId = Number(expressId)
  if (!Number.isFinite(expressId)) {
    return
  }
  if (!viewer.isolator.canBePickedInScene(expressId)) {
    return
  }
  const selectedElt = elementsById[expressId]
  if (!selectedElt) {
    debug().error(`selection#getParentPathIdsForElement(${expressId}) missing in table:`, elementsById)
    return
  }
  const descendantIds = getDescendantExpressIds(selectedElt)
  let updateNav = false
  let selectedInViewer = new Set(viewer.getSelectedIds())
  // Anchors are the ids the user actually clicked. The viewer set also
  // carries their descendants, because a container's geometry lives in
  // its children and must highlight in the scene — but treating that
  // whole set as "the selection" made every child row look selected in
  // NavTree, and left Properties and the breadcrumb showing whichever
  // descendant happened to land last in the set.
  let anchors = new Set(
    (useStore.getState().selectedAnchorIds || []).map(Number).filter(Number.isFinite))
  // A single STEP occurrence selection is keyed by its occurrence path, and
  // after a scene pick by the geometry's shared product_definition_shape id,
  // which is no tree row. A multi-selection is rows, so re-express it as its
  // row before adding to it, or the first pick drops out of the highlight.
  const {selectedOccurrencePath: path, selectedSolidExpressId: solid} = useStore.getState()
  if (isShiftKeyDown && Array.isArray(path) && path.length > 0) {
    const row = Number(solid ?? path[path.length - 1])
    const rowElt = elementsById[row]
    selectedInViewer = new Set([row, ...(rowElt ? getDescendantExpressIds(rowElt) : [])])
    anchors = new Set([row])
  }
  // A STEP multi-selection's own occurrences (#2531): the rows held, or,
  // for a selection that carries none yet, the occurrences it lights now
  // (the single occurrence above, or every node of its anchors' ids), so
  // the click changes one occurrence and keeps the others as they show.
  const clicked = (isShiftKeyDown && Array.isArray(occurrence?.occurrencePath) &&
    occurrence.occurrencePath.length > 0) ?
    {nodeId: expressId, occurrencePath: occurrence.occurrencePath, solidExpressId: occurrence.solidExpressId ?? null} :
    null
  let rows = isShiftKeyDown ? heldOccurrenceRows([...anchors]) : null
  let isRowAdded = null
  if (clicked) {
    const toggled = toggleOccurrenceRow(rows, clicked)
    rows = toggled.rows
    isRowAdded = toggled.isAdded
  }
  if (isShiftKeyDown && clicked && rows.some(({nodeId}) => Number(nodeId) === expressId)) {
    // Another occurrence of the clicked id stays selected (or this one
    // joined): the id stays an anchor, re-added last so Properties and the
    // crumb show the newest pick when it is this one.
    if (isRowAdded) {
      anchors.delete(expressId)
    }
    anchors.add(expressId)
    selectedInViewer.add(expressId)
    descendantIds.forEach((id) => selectedInViewer.add(id))
  } else if (isShiftKeyDown) {
    // Selected means a viewer id OR an anchor: a scene pick of a STEP shell
    // anchors on the root row while the viewer holds the shell's owner id, so
    // the visibly selected row is in no viewer set (#1909). A clicked
    // occurrence that left the rows, with none of its id's left, is
    // selected here and goes.
    if (isRowAdded === false || (isRowAdded === null &&
        (selectedInViewer.has(expressId) || anchors.has(expressId)))) {
      const descendantIdsToRemove = getDescendantExpressIds(selectedElt)
      descendantIdsToRemove.forEach((descendantId) => selectedInViewer.delete(descendantId))
      selectedInViewer.delete(expressId)
      anchors.delete(expressId)
      // A descendant that is an anchor of its own stays selected, with its
      // ids: a STEP occurrence shift-clicked under a selected sub-assembly
      // (#2531), or a child selected before its container. Taking the parent
      // out took the child's ids above; left that way the funnel gets an
      // anchor with no ids, resolves no instances for it, and the scene and
      // Properties clear while the tree still marks the row. Only anchors are
      // put back: a descendant that is no anchor goes with its parent.
      const removedIds = new Set(descendantIdsToRemove.map(Number))
      for (const anchor of anchors) {
        if (removedIds.has(anchor)) {
          selectedInViewer.add(anchor)
          const anchorElt = elementsById[anchor]
          if (anchorElt) {
            getDescendantExpressIds(anchorElt).forEach((id) => selectedInViewer.add(id))
          }
        }
      }
      // A source that named no occurrence takes the id's rows with it, so
      // no row stays lit without its anchor.
      rows = rows?.filter(({nodeId}) => Number(nodeId) !== expressId) ?? null
    } else {
      selectedInViewer.add(expressId)
      descendantIds.forEach((id) => selectedInViewer.add(id))
      // Re-added last so shift-click keeps showing the newest pick.
      anchors.delete(expressId)
      anchors.add(expressId)
      // A source that named no occurrence adds every one of the id, as
      // resolving it by id would; otherwise rows held would leave it unlit.
      if (rows !== null && rows.length > 0 && clicked === null) {
        for (const row of selectedOccurrences({rootNode: useStore.getState().rootElement, anchorIds: [expressId]})) {
          const toggled = toggleOccurrenceRow(rows, row)
          if (toggled.isAdded) {
            rows = toggled.rows
          }
        }
      }
    }
  } else {
    selectedInViewer.clear()
    selectedInViewer.add(expressId)
    descendantIds.forEach((descendantId) => selectedInViewer.add(descendantId))
    anchors.clear()
    anchors.add(expressId)
    updateNav = true
  }
  // The seventh argument: a shift-click keeps the root-level shells already
  // picked (see `rootLevelSelectionForAnchors`); a plain click means the whole row.
  // The options only when there are rows to hand over: without them the
  // funnel's default (none) is the call IFC and every plain click make.
  const args = [Array.from(selectedInViewer), updateNav, [], null, null, Array.from(anchors), isShiftKeyDown]
  if (rows !== null && rows.length > 0) {
    args.push({occurrenceRows: rows})
  }
  selectItemsInScene(...args)
}


/**
 * The occurrence rows a selection holds, for a shift-click to change: the
 * store's rows; else a single occurrence selection as its one row; else, on
 * a STEP tree, the occurrences its anchors light by id, so what was lit
 * before the click stays lit. Empty for IFC and scene graphs.
 *
 * @param {Array<number>} anchors the selection's anchors, as the caller holds
 *   them (a single occurrence already re-expressed as its row)
 * @return {Array<object>}
 */
function heldOccurrenceRows(anchors) {
  const state = useStore.getState()
  const held = state.selectedOccurrenceRows
  if (Array.isArray(held) && held.length > 0) {
    return held
  }
  return selectedOccurrences({
    rootNode: state.rootElement,
    anchorIds: anchors,
    occurrencePath: state.selectedOccurrencePath ?? null,
    solidExpressId: state.selectedSolidExpressId ?? null,
  })
}
