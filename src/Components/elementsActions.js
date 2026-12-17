import {noteUserDisplayChange} from './Share/viewLink'
import useStore from '../store/useStore'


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


/** Why Isolate and Hide can't act: they act on the selection */
export const HINT_SELECT_FIRST = 'Select an element first'


/** Why Cut can't act during isolation (ElementsControl leaves it out then) */
export const HINT_LEAVE_ISOLATION = 'Leave isolation first'


/** Why Isolate, Hide, Cut and Walk wait */
export const HINT_MODEL_NOT_READY = 'Once the model has loaded'


/**
 * Which view tools are offered now, one reading for every view of them: the
 * old shell's ElementsControl and CadView's ViewCube mount, and the new
 * shell's Vision menu, view card, tool chips (Containers/Shell/
 * viewToolsState.js#onTools) and selection chip. The rules were each
 * written in several places; a view that decides one itself can drift from
 * the others (#2616).
 *
 * - **Isolation hides Cut and the view cube**: cut-plane clipping would
 *   fight the isolation subset (which replaces the model's geometry slot);
 *   the cube would orbit the subset, not the whole model. An isolation
 *   switched off but kept (`isIsolationOff`, #2609) isn't drawn, so both
 *   are offered then. Hide and Show all stay live inside an isolation
 *   (#2546).
 * - **Isolate and Hide need a selection and the model** (see
 *   {@link elementToolsState}). Isolate stays offered while an isolation is
 *   held, drawn or off, the one way out of it (Esc or a deselect can leave
 *   nothing selected). Show all is offered whenever something is hidden.
 * - **Walk needs the model**, but a walk already begun can always be ended.
 * - **The view cube also goes while walking.**
 *
 * `showCut` is the old shell's rule for drawing its Cut button (outside
 * isolation only: CutPlaneMenu has no model gate of its own); `canCut`
 * adds the model, which is the new shell's row.
 *
 * `hints` say why a tool can't act, for the new shell's disabled rows;
 * null where it can. `hints.hide` is the Hide-the-selection reason: the
 * Vision menu's Hide row doubles as Show all and as the switch of held
 * hides, so it is enabled by `canHide || canShowAll || isHidingOff`.
 *
 * Whether Display is offered is displayState.js#isDisplayOffered's; the
 * view card and the Vision menu compose it with `canViewCube`.
 *
 * @param {object} state the store's `selectedElements`, `isModelReady`,
 *   `isTempIsolationModeOn`, `isIsolationOff`, `hiddenElements`,
 *   `walkMode`
 * @return {object} `{isSelected, canIsolate, canHide, canShowAll, showCut,
 *   canCut, canWalk, canViewCube, hints: {isolate, hide, cut, walk}}`
 */
export function viewToolsOffered({
  selectedElements, isModelReady, isTempIsolationModeOn, isIsolationOff, hiddenElements, walkMode,
}) {
  const {isSelected, canIsolateOrHide} = elementToolsState({selectedElements, isModelReady})
  const isIsolated = Boolean(isTempIsolationModeOn)
  const isWalkOff = walkMode === 'off'
  // Selected but the model not yet there reads as waiting, not as "select".
  const waitingHint = isSelected ? HINT_MODEL_NOT_READY : HINT_SELECT_FIRST
  const canIsolate = canIsolateOrHide || isIsolated || Boolean(isIsolationOff)
  const showCut = !isIsolated
  let cutHint = null
  if (isIsolated) {
    cutHint = HINT_LEAVE_ISOLATION
  } else if (!isModelReady) {
    cutHint = HINT_MODEL_NOT_READY
  }
  return {
    isSelected,
    canIsolate,
    canHide: canIsolateOrHide,
    canShowAll: hasHiddenElements(hiddenElements ?? {}),
    showCut,
    canCut: showCut && isModelReady,
    canWalk: isModelReady || !isWalkOff,
    canViewCube: !isIsolated && isWalkOff,
    hints: {
      isolate: canIsolate ? null : waitingHint,
      hide: canIsolateOrHide ? null : waitingHint,
      cut: cutHint,
      walk: (isModelReady || !isWalkOff) ? null : HINT_MODEL_NOT_READY,
    },
  }
}


/**
 * Show or hide the view cube widget (the store's ViewCubeSlice, persisted
 * to localStorage). Offered only where `viewToolsOffered().canViewCube`.
 */
export function toggleViewCube() {
  useStore.getState().toggleIsViewCubeVisible()
}
