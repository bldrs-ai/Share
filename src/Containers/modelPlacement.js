import {onHash} from '../Components/Camera/CameraControl'
import useStore from '../store/useStore'
import {robustBoundsFor} from '../model/robustBounds'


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
    report.framingExclusion(robustBoundsFor(loadedModel))
  }

  // §6e: apply the active render look's materials to the new model, so a
  // model opened while a non-default look is active still matches.
  viewer.applyLookToModel?.(loadedModel)
}


/**
 * Hide again what the user hid in this model before its viewer was rebuilt
 * (a theme change), by express id (moved out of CadView#onViewerInternal,
 * Share#2247). Hidden elements are keyed per model
 * (`claimHiddenElementsForModel`), so a new model starts with none.
 *
 * @param {object} viewer
 */
export function reapplyHiddenElements(viewer) {
  const hidden = Object.entries(useStore.getState().hiddenElements)
    .filter(([, value]) => value === true).map(([key]) => Number(key))
  if (hidden.length > 0) {
    viewer.isolator.unHideAllElements()
    viewer.isolator.hideElementsById(hidden)
  }
}
