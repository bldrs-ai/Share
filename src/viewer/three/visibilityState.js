/**
 * Snapshot and restore of the isolator's hide / isolate state: the undo for
 * the assistant's `view.hide`, `view.isolate` and `view.showAll`
 * (tools/viewTools.js), and what a root's detach and attach carry in its view
 * state (`viewState.visibility`, viewer/rootAttachment.js). In the viewer
 * layer since slice 2b of layering.md §7, so the viewer's attach can use it.
 *
 * Undo restores the whole visibility state as it was before the call, rather
 * than reversing just the call's own delta. Hide and isolate don't compose
 * (`hideElementsById`'s UI is off during isolation, and `unHideAllElements`
 * is a no-op then), so "un-hide what this call hid" is only well defined in
 * the state the call ran in, and a snapshot is. Restore runs through the same
 * isolator entry points a `#d:` permalink applies with
 * (visibilityHash#applyVisibilityHash): clear, hide, isolate — so the store,
 * the NavTree eyes and the permalink writer all follow.
 *
 * One thing a snapshot does NOT bring back: a selection that a hide pruned
 * (`hideElementsById` drops hidden ids from `selectedElements`).
 *
 * STEP occurrences are kept by ref, not by instance id: their occurrence
 * path (with its solid), or a top-level product's row for its own geometry
 * (an empty path), resolved against the model bound when the snapshot is put
 * back (`IfcIsolator#keptOccurrenceInstanceIds`), as a `#d:` link's refs
 * are. Instance ids are per load: a load of the same file numbers its batches
 * in the order its geometry arrived, so ids kept from one load named other
 * parts on the next (a return that loads the model again, `ReturnKind.RELOAD`
 * with no artifact to read; review of #2448). Only an entry no ref names
 * exactly (`inexact`, or no path) keeps its ids: there is nothing else to
 * resolve it by. IFC hides and isolation are by element id, which every load
 * of the file shares.
 */


/**
 * @param {object} isolator IfcIsolator
 * @return {object} the visibility state, as plain data
 */
export function captureVisibility(isolator) {
  // Each entry as the isolator holds it. The path is kept as it is: an EMPTY
  // path is a top-level STEP product's own root-level geometry, which the
  // `#d:` link writes as `e<row>`, and none (null) an occurrence hidden
  // without one, which it can't write (`IfcIsolator#hideOccurrences`).
  // `inexact` keeps such an entry out of the link once restored (#2001).
  // Its instances only where it has no ref (see above).
  const hiddenOccurrences = [...isolator.hiddenOccurrencePaths.entries()].map(
    ([key, {nodeId, occurrencePath, solidExpressId, inexact}]) => ({
      nodeId,
      occurrencePath: occurrencePath ? [...occurrencePath] : null,
      solidExpressId,
      ...(hasExactRef({occurrencePath, inexact}) ? {} : {instanceIds: [...(isolator.hiddenOccurrences.get(key) ?? [])]}),
      ...(inexact === true ? {inexact: true} : {}),
    }))
  // Which rows each product hide hid with it: restoring the hides in one
  // call would otherwise count every one of them as hidden with the product,
  // and the product's eye would then show a row the user hid on its own.
  const productHideParts = typeof isolator.productHidePartsSnapshot === 'function' ?
    isolator.productHidePartsSnapshot() : []
  let isolation = null
  if (isolator.tempIsolationModeOn) {
    if (isolator.isolatedInstanceIds) {
      // An occurrence isolation's occurrences (`isolatedOccurrences`, what
      // the link is written from). A whole top-level STEP product is there
      // as its rows (`IfcIsolator#splitProductOccurrences`, #1924): its own
      // geometry as an empty-path entry carrying its instances, its children
      // by path. Every caller of `isolateOccurrences` passes a path, so
      // every isolated occurrence is in the list. Its instances only where it
      // has no ref, as for the hides.
      const occurrences = (isolator.isolatedOccurrences ?? []).map(({instanceIds, ...occurrence}) => ({
        ...occurrence,
        ...(Array.isArray(instanceIds) && !hasExactRef(occurrence) ? {instanceIds: [...instanceIds]} : {}),
      }))
      isolation = {occurrences}
    } else {
      isolation = {ids: [...isolator.isolatedIds]}
    }
  }
  return {hiddenIds: [...isolator.hiddenIds], hiddenOccurrences, productHideParts, isolation}
}


/**
 * @param {object} isolator IfcIsolator
 * @param {object} snapshot from {@link captureVisibility}
 */
export function restoreVisibility(isolator, snapshot) {
  // Isolation first: `unHideAllElements` is a no-op while isolating.
  isolator.resetTempIsolation()
  isolator.unHideAllElements()
  if (snapshot.hiddenIds.length > 0) {
    isolator.hideElementsById(snapshot.hiddenIds)
  }
  if (snapshot.hiddenOccurrences.length > 0) {
    isolator.hideOccurrences(snapshot.hiddenOccurrences.map((occurrence) => onBoundModel(isolator, occurrence)))
    if (typeof isolator.restoreProductHideParts === 'function') {
      isolator.restoreProductHideParts(snapshot.productHideParts)
    }
  }
  const isolation = snapshot.isolation
  if (!isolation) {
    return
  }
  if (isolation.ids) {
    isolator.isolateElementsById(isolation.ids)
    return
  }
  // Each occurrence's instances on the model bound now, by its ref.
  isolator.isolateOccurrences(isolation.occurrences.map((occurrence) => onBoundModel(isolator, occurrence)))
}


/**
 * @param {object} occurrence `{occurrencePath, inexact?}`
 * @return {boolean} whether a ref names exactly its instances: a path (an
 *   empty one is a top-level product's own geometry, by its row), and not
 *   `inexact`
 */
function hasExactRef({occurrencePath, inexact}) {
  return Array.isArray(occurrencePath) && inexact !== true
}


/**
 * @param {object} isolator IfcIsolator, bound to the model
 * @param {object} occurrence a snapshot's entry
 * @return {object} the entry with its instances on the model bound now
 */
function onBoundModel(isolator, occurrence) {
  if (typeof isolator.keptOccurrenceInstanceIds !== 'function') {
    return occurrence
  }
  return {...occurrence, instanceIds: isolator.keptOccurrenceInstanceIds(occurrence)}
}


/** Nothing hidden, nothing isolated: what {@link restoreVisibility} clears to. */
export const NO_VISIBILITY = Object.freeze({hiddenIds: [], hiddenOccurrences: [], productHideParts: [], isolation: null})
