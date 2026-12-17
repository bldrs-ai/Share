import {noteUserDisplayChange} from './Share/viewLink'


/**
 * The element-visibility actions behind ElementsControl's buttons, shared
 * with the new shell's Vision menu, tool chips and selection chip
 * (Containers/Shell/, design/new/interface-shell.md §2.3, Slice 4), so
 * both shells drive the isolator the same way.
 *
 * Each one that changes what is shown is the user's own display change, so
 * it calls `noteUserDisplayChange()` after the isolator call: that is what
 * makes the live view link's display term (`#d:`, Share/viewLink.js,
 * design/new/model-display-controls.md §6.4) follow it. The keyboard's
 * I/H/U/R (app/shortcutKeys.js) do the same.
 */


/**
 * Isolate the selection, or leave isolation.
 *
 * @param {object} viewer The store's viewer
 */
export function toggleIsolation(viewer) {
  viewer.isolator.toggleIsolationMode()
  noteUserDisplayChange()
}


/**
 * End the isolation, whether it is drawn or switched off (#2609): the
 * Isolate tool chip's remove. Unlike {@link toggleIsolation} it never
 * isolates.
 *
 * @param {object} viewer
 */
export function endIsolation(viewer) {
  viewer.isolator.resetTempIsolation()
  noteUserDisplayChange()
}


/**
 * Switch the isolation off, keeping it, or back on as it was (#2609,
 * model-display-controls.md §6.3d): the Isolate tool chip's press.
 *
 * @param {object} viewer
 * @param {boolean} on
 */
export function setIsolationOn(viewer, on) {
  viewer.isolator.setIsolationOn(on)
  noteUserDisplayChange()
}


/**
 * Switch the user's hides off, keeping them, or back on as they were
 * (#2609): the Hidden tool chip's press.
 *
 * @param {object} viewer
 * @param {boolean} on
 */
export function setHidesOn(viewer, on) {
  viewer.isolator.setHidesOn(on)
  noteUserDisplayChange()
}


/**
 * Hide the selection, inside an isolation as outside it (#2546).
 *
 * @param {object} viewer
 */
export function hideSelected(viewer) {
  viewer.isolator.hideSelectedElements()
  noteUserDisplayChange()
}


/**
 * Show every hidden element: every hide and show rule goes, and the
 * isolation with them (#2546, model-display-controls.md §6.3d).
 *
 * @param {object} viewer
 */
export function unhideAll(viewer) {
  viewer.isolator.unHideAllElements()
  noteUserDisplayChange()
}


/**
 * Clear the selection, leaving isolation first if it is on: "deselect the
 * thing I isolated" is the natural read of Clear during isolation, and
 * isolation left with no selection that drove it is the invalid state
 * ElementsControl's Clear was changed to avoid.
 *
 * @param {object} viewer
 * @param {boolean} isTempIsolationModeOn The store's
 * @param {Function} deselectItems CadView's, as RootLandscape and ShellRoot
 *   receive it
 */
export function clearSelection(viewer, isTempIsolationModeOn, deselectItems) {
  if (isTempIsolationModeOn) {
    toggleIsolation(viewer)
  }
  deselectItems()
}


/**
 * `hiddenElements` is a sparse map keyed by expressID with `true` for
 * currently hidden, `false` for explicitly unhidden, missing for never
 * touched; `unHideAllElements` resets it to `{}`.
 *
 * @param {object} hiddenElements The store's
 * @return {boolean} whether any element is hidden now
 */
export function hasHiddenElements(hiddenElements) {
  return Object.values(hiddenElements).some(Boolean)
}


/**
 * What the element tools can do now, from the store's state. One reading
 * for ElementsControl and the new shell, so a button and its menu row are
 * offered under the same conditions.
 *
 * - The selection, not the selected element's properties, decides: a mesh
 *   model's element has no properties (`selectedElement` stays null) and
 *   still has an Isolate (loader/adf.spec.ts).
 * - Isolate and Hide also need the model: a selection made on a load's
 *   preview (#2043) comes before it, and the isolator has nothing to act on
 *   then (IfcIsolator#isolateElementsById). Clear needs only the selection.
 *
 * @param {object} state
 * @param {Array} state.selectedElements
 * @param {boolean} state.isModelReady
 * @return {{isSelected: boolean, canIsolateOrHide: boolean}}
 */
export function elementToolsState({selectedElements, isModelReady}) {
  const isSelected = (selectedElements?.length ?? 0) > 0
  return {isSelected, canIsolateOrHide: isSelected && isModelReady}
}
