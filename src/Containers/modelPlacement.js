import {onHash} from '../Components/Camera/cameraActions'
import useStore from '../store/useStore'
import {robustBoundsFor} from '../model/robustBounds'
import {diffHidden} from '../model/visibilityRefs'


/**
 * Frame a loaded model and finish its placement (moved out of
 * CadView#loadModel, Share#2247). The model is already in the scene: the load
 * put it under its session's root, which the viewer showed at the load's
 * start (layering.md §7 "2a"). The single-viewer step's attach goes here
 * (design/new/in-app-model-switch.md §4.10).
 *
 * @param {object} viewer the ShareViewer the load streamed into
 * @param {object} loadedModel
 * @param {object} options
 * @param {object} options.location the router location, for a `#c:` camera
 * @param {boolean} options.isCameraTakenDuringLoad the user drove the camera
 *   while the model streamed in (open-205 #2043), so it is not re-framed
 * @param {object} options.report the load's reporter (loader/loadProgress.js#LoadReporter)
 */
export function placeModelInScene(viewer, loadedModel, {location, isCameraTakenDuringLoad, report}) {
  // First geometry in the scene, for formats with no progressive preview
  // (and GLB cache hits): their one-shot arrival is their first mesh. A
  // no-op when ProgressiveLoadSession already recorded an earlier one.
  report.firstMesh()

  // Size the dolly range + near/far clip planes to the model *before*
  // any camera pose is applied, so the first frame is already drawn
  // with the right frustum. fitModelToFrame does this too, but a
  // permalink with a `#c:` camera hash skips the fit — and then the
  // model renders against the default far = 2000 plane and the first
  // user input clamps the restored distance to maxDistance = 300
  // (#1652).
  viewer.context.fitCameraLimitsToModel(loadedModel)

  const isCamHashSet = onHash(location, viewer.context.getCameraControls())
  // A user who drove the camera while the model streamed in (open-205
  // #2043: orbit and zoom are live from the first preview mesh) is looking
  // at something; framing the whole model now would yank it away. The
  // limits above are still sized, so the model draws and dollies right.
  // design/new/in-app-model-switch.md §4.2a.
  if (!isCamHashSet && !isCameraTakenDuringLoad) {
    // Framing target passed explicitly: the no-arg fallback frames the whole
    // root, which can hold more than the model (a merged model's subsets).
    viewer.context.fitModelToFrame(loadedModel)
  }

  // §6e: fit the contact-shadow ground + shadow frustum to the model's
  // bounds (valid now it's added + framed). Optional-chained: the Jest
  // viewer mock doesn't define it.
  viewer.groundModel?.(loadedModel)

  // Framing just ran on outlier-robust bounds (robustBounds.js), and
  // this repeats that cached measurement. If strays were excluded, say
  // so: Health line + console warning + grace-snackbar note. After the
  // report's end by design — it amends the published loadResult.
  // The traverse guard skips the Jest MockModel, which isn't an
  // Object3D.
  if (typeof loadedModel.traverse === 'function') {
    const bounds = robustBoundsFor(loadedModel)
    // The report's Bounds line (#2550): the whole model's extent, strays
    // included (`exactBox`), since it reports the model's size rather than
    // what the camera fits; the Health line below says when the two differ.
    report.bounds(bounds?.exactBox, {unit: sceneUnitOf(loadedModel)})
    report.framingExclusion(bounds)
  }

  // §6e: apply the active render look's materials to the new model, so a
  // model opened while a non-default look is active still matches.
  viewer.applyLookToModel?.(loadedModel)
}


/**
 * Loader types whose scene is in metres: conway's world space (IFC and
 * STEP: the IFC coordination matrix and the STEP root transform both scale
 * the file's unit to metres) and glTF's (metres by its spec), which is also
 * every GLB cache hit's. Loader.js stamps the loader type on `model.type`.
 */
const METRE_SCENE_TYPES = new Set(['ifc', 'ifczip', 'step', 'stp', 'glb', 'gltf'])


/**
 * @param {object} loadedModel
 * @return {string|undefined} 'm' for a scene in metres, else undefined (the
 *   format's numbers have no unit: OBJ, STL, …)
 */
export function sceneUnitOf(loadedModel) {
  return METRE_SCENE_TYPES.has(String(loadedModel?.type ?? '').toLowerCase()) ? 'm' : undefined
}


/**
 * Hide again what the user hid in this model before its viewer was rebuilt
 * (a theme change), by express id (moved out of CadView#onViewerInternal,
 * Share#2247). Hidden elements are keyed per model
 * (`claimHiddenElementsForModel`), so a new model starts with none.
 *
 * Put back as the hide and show rules that draw exactly that set
 * (`diffHidden`), through the one entry point a link and a kept state use:
 * as hide rules alone, a part shown under its hidden container was hidden
 * again (review of #2604, P3.4). A hide nested under another hide draws
 * nothing of its own, so the hidden set can't tell it from none.
 *
 * @param {object} viewer
 */
export function reapplyHiddenElements(viewer) {
  const {hiddenElements, isHidingOff} = useStore.getState()
  // Hides switched off (#2609) are not in the store's hidden set, which says
  // what is drawn, so a rebuilt viewer can't put them back: they are lost
  // with the old one. Say so, or the Hidden chip would stay, off, with
  // nothing to switch on. Only without one viewer for the page
  // (`disableSingleViewer`); a kept model's return carries them
  // (visibilityState.js).
  if (isHidingOff === true && viewer.isolator.areHidesOff?.() !== true) {
    useStore.setState({isHidingOff: false})
  }
  const hidden = Object.entries(hiddenElements ?? {})
    .filter(([, value]) => value === true).map(([key]) => Number(key))
  if (hidden.length > 0) {
    viewer.isolator.applyVisibilityRules(diffHidden({childrenOf: viewer.isolator.spatialStructure, hiddenIds: hidden}))
  }
}
