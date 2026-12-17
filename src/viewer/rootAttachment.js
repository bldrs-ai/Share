import {Vector3} from 'three'
import {LoadEvent, modelsOfRoot} from '../model/loadEvents'
import {LoadFollower} from './loadFollow'
import {requestPaint} from './three/renderDemand'
import debug, {WARN} from '../utils/debug'
import {NO_VISIBILITY, captureVisibility, restoreVisibility} from './three/visibilityState'


/**
 * One session root shown in one viewer, from `ShareViewer#attach` to
 * `#detach` (design/tracks/open-t200/layering.md §4.6, slice 2b;
 * engine-worker.md §5.2a has the table of what each side owns).
 *
 * The viewer takes a root, never a session: the binder in the UI
 * (Containers/rootBinding.js) makes the calls and holds what detach hands
 * back. A root is shown in at most one viewer at a time.
 *
 * **Attach** adds the root to the scene and makes it what a fit with no
 * target frames; follows its loads (viewer/loadFollow.js); points the
 * isolator at the caller's state port; registers the root's models for
 * picking (`ShareIfc#addIfcModel`), now and as a load adds them
 * (`modeladd`); runs the root's view resources' `attach` (a splat's
 * SparkRenderer) once; restores the camera from `viewState`, or with none
 * puts it where a new viewer's starts unless a `#c:` link pins it; and, for a root
 * that already holds its model, binds the isolator to it and puts back its
 * hides and isolation (`viewState.visibility`), its selection (from the state
 * port), its cut planes (`viewState.planes`) and its ground.
 *
 * **Detach** is the inverse and disposes nothing: it saves the camera, the
 * planes and the visibility, takes the hides, isolation and selection paint
 * back off the model (through a port of the isolator's own, so the model's
 * state is left as it was), lets go of every reference the viewer took to
 * the model, and takes the root out of the scene. The root leaves showing its
 * model as loaded; its content is the session's to free
 * (model/disposeRoot.js).
 *
 * In slice 2b a switch still builds a new viewer and attaches the new
 * session's root at its load's start, when it is empty: the load's follow and
 * CadView's placement (Containers/modelPlacement.js) frame it, and CadView
 * binds the isolator at the load's end. Attaching a root that is already
 * filled is the viewer half of `ModelSession#reload` (§4.6), which slice 4
 * builds, and of 2d's one viewer.
 */
export class RootAttachment {
  /**
   * @param {object} viewer the ShareViewer
   * @param {object} root a session's root (model/loadEvents.js)
   * @param {object} [options]
   * @param {object} [options.statePort] the attached model's state
   *   (session/statePort.js); the isolator keeps one of its own without it
   * @param {Function} [options.isCameraPinned] `() => boolean`, whether a
   *   `#c:` permalink pins the camera, so the load's follow leaves it; read at
   *   each load's start. The UI's to answer: the viewer does not read the URL
   */
  constructor(viewer, root, {statePort = null, isCameraPinned = () => false} = {}) {
    this.viewer = viewer
    this.root = root
    this.statePort = statePort
    this.isCameraPinned = isCameraPinned
    this.follower = null
    // The view resources whose attach ran (root.userData.view), so detach
    // runs that one's detach even if the root's view changed meanwhile.
    this.attachedView = null
    this.isDetached = false
    this.onModel = (event) => this.register_(event.model)
  }


  /**
   * @param {object} [options]
   * @param {object} [options.viewState] what a detach of this root returned
   * @return {Promise<void>} settles once a filled root's model is bound
   *   (the isolator reads its tree asynchronously); at once for an empty one
   */
  attach({viewState = null} = {}) {
    const {viewer, root} = this
    viewer.context.getScene().add(root)
    viewer.context.setModelRoot(root)
    this.follower = new LoadFollower(root, {
      // The legacy IfcContext's, as the follow read them when the load held
      // it, resolved per call because a load can start before they exist.
      getControls: () => viewer.IFC?.context?.ifcCamera?.cameraControls,
      getCamera: () => viewer.IFC?.context?.ifcCamera?.perspectiveCamera,
      getRenderDemand: () => viewer.IFC?.context?.renderDemand ?? null,
      isCameraPinned: this.isCameraPinned,
    })
    viewer.isolator?.setStatePort(this.statePort)
    root.addEventListener(LoadEvent.MODEL, this.onModel)
    const models = modelsOfRoot(root)
    models.forEach((model) => this.register_(model))
    this.attachView_()
    // A `#c:` link pins the camera whether the root comes back filled or
    // shown afresh: the UI applies the link's pose as it binds the root
    // (Containers/CadView.jsx#bindRoot, after the left model's leave), and
    // the kept pose must not overwrite it (a return through a link or a
    // history entry to a model kept in the background; codex on #2445,
    // rounds 2 and 6). The kept pose is for a return that names none.
    const isPinned = this.isCameraPinned()
    if (viewState?.camera && !isPinned) {
      restoreCamera(viewer, viewState.camera)
    } else if (!isPinned) {
      // A root shown afresh starts from the camera a new viewer has, as every
      // open did with a viewer per open. With one viewer for the page
      // (utils/singleViewerMode.js) the camera is the last model's, and the
      // load's follow and end-of-load fit (Containers/modelPlacement.js) keep
      // its direction: the next model was framed from wherever the user, or
      // a `#c:` link, had left the last one (a Back to a STEP assembly after
      // a sample's link pose showed it from below and behind, its cutaway
      // turned away).
      homeCamera(viewer)
    }
    requestPaint()
    return models.length === 0 ? Promise.resolve() : this.bindModel_(models[models.length - 1], viewState)
  }


  /**
   * @return {object} the view state, `{camera, planes, visibility}`: plain
   *   data, which the binder keeps for the next attach of this root
   */
  detach() {
    const {viewer, root} = this
    this.isDetached = true
    const isolator = viewer.isolator
    const models = modelsOfRoot(root)
    let viewState = {camera: null, planes: [], visibility: NO_VISIBILITY}
    // Each step on its own (`attempt`): detach runs on the way to freeing the
    // root (the session's `closing`), so one step's failure must not leave the
    // root in the scene, or the isolator on the model's state, when its
    // content is disposed (review of #2427). The last three always run.
    attempt('stop following', () => {
      root.removeEventListener(LoadEvent.MODEL, this.onModel)
      this.follower?.dispose()
      this.follower = null
    })
    attempt('save the view state', () => {
      viewState = {
        camera: captureCamera(viewer),
        planes: capturePlanes(viewer),
        // Nothing is hidden or isolated without a model (a root detached
        // mid-load).
        visibility: isolator?.ifcModel ? captureVisibility(isolator) : NO_VISIBILITY,
      }
    })
    // Its own port first, so taking the hides and isolation off the model
    // writes nothing to the model's state: the next attach puts them back
    // from `viewState.visibility`, and the state still says what they are.
    attempt('detach the state', () => isolator?.setStatePort(null))
    attempt('take the visibility off', () => {
      if (isolator?.ifcModel) {
        restoreVisibility(isolator, NO_VISIBILITY)
      }
    })
    attempt('take the paint off', () => viewer.forgetModelPaint(models))
    attempt('release the isolator', () => isolator?.setModel(null))
    // Its MeshClipper holds the model, and its arrows are in the scene.
    attempt('release the clipper', () => viewer.clipper?.setModel(null))
    attempt('unregister', () => models.forEach((model) => viewer.IFC?.removeIfcModel?.(model)))
    attempt('detach the view resources', () => this.attachedView?.detach?.(viewer))
    this.attachedView = null
    root.removeFromParent()
    viewer.context.setModelRoot(null)
    requestPaint()
    return viewState
  }


  /**
   * Register a model for picking, once; and with the model, the root's view
   * resources, which a loader sets just before it hands the model over.
   *
   * @param {object} model
   * @private
   */
  register_(model) {
    const ifc = this.viewer.IFC
    if (ifc && !ifc.context?.items?.ifcModels?.includes(model)) {
      ifc.addIfcModel(model)
    }
    this.attachView_()
  }


  /** @private */
  attachView_() {
    const view = this.root.userData?.view
    if (view && this.attachedView === null) {
      this.attachedView = view
      view.attach?.(this.viewer)
    }
  }


  /**
   * Bind a filled root's model as CadView's load does at its end, then put
   * back what the detach took off it.
   *
   * @param {object} model
   * @param {object|null} viewState
   * @private
   */
  async bindModel_(model, viewState) {
    const {viewer} = this
    const isolator = viewer.isolator
    if (isolator) {
      await isolator.setModel(model)
      // Detached meanwhile: the detach's `setModel(null)` superseded this
      // one, whose writes after its await were dropped (IfcIsolator#setModel).
      if (this.isDetached) {
        return
      }
      if (viewState?.visibility) {
        restoreKeptVisibility(isolator, viewState.visibility, this.statePort)
      }
      isolator.paintSelectionFromState()
    }
    restorePlanes(viewer, model, viewState?.planes)
    // The look's material settings, which a load applies at its end
    // (Containers/modelPlacement.js); a root attached already filled (slice
    // 4's reload, cap N's return to a model) skips that end, and the look may
    // have changed while it was away.
    viewer.applyLookToModel?.(model)
    viewer.groundModel?.(model)
    requestPaint()
  }
}


/**
 * Put the hides and isolation a detach kept back on the isolator's model:
 * what the attach of a filled root does, and what a load into a root
 * attached empty does at its end with its kept view state
 * (Containers/CadView.jsx#applyViewTerms, a return to a session at rest).
 *
 * The hides go back on the model through the isolator's hide, which drops a
 * hidden element from the selection, as a hide does. The state already says
 * what is selected: a selected element the user then hid with H stays
 * selected (H toggles it back), and putting the view back must leave the
 * state as the detach did (slice 3b: a return to a model kept in the
 * background).
 *
 * @param {object} isolator IfcIsolator, bound to the model
 * @param {object} visibility from a detach's view state
 * @param {object} [statePort] `{get, set}` over the model's state
 */
export function restoreKeptVisibility(isolator, visibility, statePort) {
  const selection = statePort?.get?.().selectedElements
  restoreVisibility(isolator, visibility)
  if (Array.isArray(selection)) {
    statePort.set({selectedElements: selection})
  }
}


/**
 * @param {object|null|undefined} visibility from a detach's view state
 * @return {boolean} whether it holds a hide or an isolation: a root detached
 *   before its model was in it keeps none (NO_VISIBILITY)
 */
export function hasKeptVisibility(visibility) {
  // A rule counts though it hides nothing now, and so does a loader's hide
  // taken away: Show all of a model that hides parts from load (ADF's
  // overlays) leaves no rule, and must not come back with them hidden
  // (#2546; visibilityState.js#captureVisibility).
  return Boolean(visibility) && (visibility.isolation !== null ||
    visibility.hiddenIds.length > 0 || visibility.hiddenOccurrences.length > 0 ||
    (visibility.elementRules?.length ?? 0) > 0 || (visibility.shownOccurrences?.length ?? 0) > 0 ||
    (visibility.removedDefaultHides?.length ?? 0) > 0)
}


/**
 * Put cut planes a detach kept back in the scene, on `model`: what the
 * attach of a filled root does, and what a load into a root attached empty
 * does at its end for the planes its kept view state holds
 * (Containers/CadView.jsx#applyViewTerms, a return to a session at rest).
 * World positions, as captured: the model comes back where it was.
 *
 * @param {object} viewer
 * @param {object} model
 * @param {Array<object>|null|undefined} planes from a detach's view state
 */
export function restorePlanes(viewer, model, planes) {
  if (!Array.isArray(planes) || planes.length === 0 || !viewer.clipper) {
    return
  }
  viewer.clipper.setModel(model)
  for (const {normal, point, direction, offset} of planes) {
    viewer.clipper.createFromNormalAndCoplanarPoint(
      new Vector3().fromArray(normal), new Vector3().fromArray(point), direction, offset)
  }
  // Planes on means their arrows drag: the cut-plane menu and the Q key
  // both turn interaction on with a plane (CutPlaneMenu.jsx, MeshClipper).
  viewer.clipper.setInteractionEnabled(true)
}


/**
 * @param {object} viewer
 * @return {object|null} `{position, target, zoom, projection, limits}`, each
 *   vector as an array; null without camera controls (a viewer torn down)
 */
function captureCamera(viewer) {
  const controls = viewer.context.getCameraControls()
  if (!controls) {
    return null
  }
  // Read into the out vectors, not off the return: camera-controls fills and
  // returns the one it is handed.
  const position = new Vector3()
  const target = new Vector3()
  controls.getPosition(position)
  controls.getTarget(target)
  return {
    position: position.toArray(),
    target: target.toArray(),
    zoom: viewer.context.getCamera?.()?.zoom ?? 1,
    projection: viewer.IFC?.context?.ifcCamera?.projection ?? null,
    limits: captureLimits(controls, viewer.IFC?.context?.ifcCamera?.perspectiveCamera),
  }
}


/**
 * The dolly range and clip planes the model's fit sized
 * (three/cameraLimits.js#applyCameraLimits writes them on the perspective
 * camera and the controls). They belong with the pose: the viewer's camera is
 * the page's (single viewer), so by a return the next model's fit, or
 * `goHome`'s defaults (1–300, near/far 1/2000), are on it. A return that
 * runs no placement (CadView#resumeSession) would otherwise show the kept
 * pose against another model's range: from a small model to a large one, the
 * kept pose sits past `far`, and the first wheel step clamps the dolly to
 * `maxDistance`, deep inside the model (owner's preview test of #2448: the
 * jet-engine sample after the robot-hand sample's link pose).
 *
 * @param {object} controls camera-controls
 * @param {object} [camera] the perspective camera
 * @return {object|null} `{minDistance, maxDistance, near, far}`, or null
 *   when they can't be read (a test double)
 */
function captureLimits(controls, camera) {
  const limits = {
    minDistance: controls.minDistance,
    maxDistance: controls.maxDistance,
    near: camera?.near,
    far: camera?.far,
  }
  return Object.values(limits).every(Number.isFinite) ? limits : null
}


/**
 * @param {object} viewer
 * @param {object} camera from {@link captureCamera}
 */
function restoreCamera(viewer, camera) {
  const ifcCamera = viewer.IFC?.context?.ifcCamera
  // Before the pose: a projection change moves the camera to match.
  if (camera.projection !== null && ifcCamera && ifcCamera.projection !== camera.projection) {
    ifcCamera.projection = camera.projection
  }
  const controls = viewer.context.getCameraControls()
  if (!controls) {
    return
  }
  // Before the pose, as goHome and the fits do: camera-controls clamps the
  // dolly to the range on the next user input, not at setLookAt.
  const perspective = ifcCamera?.perspectiveCamera
  if (camera.limits) {
    controls.minDistance = camera.limits.minDistance
    controls.maxDistance = camera.limits.maxDistance
    if (perspective) {
      perspective.near = camera.limits.near
      perspective.far = camera.limits.far
      perspective.updateProjectionMatrix?.()
    }
  }
  controls.setLookAt(...camera.position, ...camera.target, false)
  controls.zoomTo?.(camera.zoom, false)
}


/**
 * @param {object} viewer
 */
function homeCamera(viewer) {
  viewer.IFC?.context?.ifcCamera?.goHome?.()
}


/**
 * @param {object} viewer
 * @return {Array<object>} `{normal, point, direction, offset}` per cut plane,
 *   vectors as arrays: what `Clipper#createFromNormalAndCoplanarPoint`
 *   rebuilds it from. A dragged plane has moved its `point` and `offset`
 *   (MeshClipper's drag), so this is where it is now
 */
function capturePlanes(viewer) {
  return (viewer.clipper?.planes ?? []).map(({normal, point, direction, offset}) => ({
    normal: normal.toArray(), point: point.toArray(), direction, offset,
  }))
}


/**
 * Run one step of a detach, logging rather than throwing its failure.
 *
 * @param {string} step what it does, for the log
 * @param {Function} fn
 */
function attempt(step, fn) {
  try {
    fn()
  } catch (e) {
    debug(WARN).warn(`ShareViewer#detach: could not ${step}:`, e)
  }
}
