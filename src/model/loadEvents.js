import {Group} from 'three'
import debug, {WARN} from '../utils/debug'
import {requestPaint, withoutPaintRequests} from '../utils/paintRequest'


/**
 * A session's scene root, and the events a load dispatches on it
 * (design/tracks/open-t200/layering.md §4.6, slice 2a).
 *
 * Everything a load adds to a scene goes under its session's root (the
 * preview group, the streaming batches, the model), never into a viewer's
 * scene directly. The loader does not see a viewer: it tells whoever is
 * listening about the load through events on the root, which is an
 * `Object3D` and so already an event dispatcher. The viewer that shows the
 * root listens (`viewer/loadFollow.js`): it follows the camera and paints. A
 * root nobody listens to (a load in the background, or headless) moves no
 * camera and asks for no paint, which is why the load context needs no view
 * port (§4.3).
 *
 * The first four are dispatched by `ProgressiveLoadSession`; `modeladd` by
 * whichever loader finished the model (`addModelToRoot`, below), for every
 * format:
 *
 * | Event | When | Fields |
 * |---|---|---|
 * | `loadstart` | the load starts streaming under the root | `load` |
 * | `loadbounds` | a preview mesh or durable batch lands; the preview's frame moves | `load`, `box`, `elements`, `reframe` |
 * | `firstmesh` | after the load's first geometry's `loadbounds` | `load` |
 * | `loadend` | at its finish or abort, once | `load` |
 * | `modeladd` | the finished model is put under the root | `model` |
 *
 * `load` names the load that sent it (its ProgressiveLoadSession). A root
 * outlives its runs (a theme change or the authed retry runs again into the
 * same session), and a run given up can still be unwinding, its `loadend`
 * among them, after the next one started: a follower takes events only from
 * the load whose `loadstart` it is following. `box` is the new geometry's
 * world bounds (null for a mesh with none),
 * `elements` the load's per-element box stores (model/robustBounds.js
 * #ElementBoxes) that the follow frames, and `reframe` says every preview
 * box moved (a coordination stamp).
 */


/** The event types a root dispatches. */
export const LoadEvent = Object.freeze({
  START: 'loadstart',
  BOUNDS: 'loadbounds',
  FIRST_MESH: 'firstmesh',
  END: 'loadend',
  MODEL: 'modeladd',
})


/** `userData` key that marks a session's root. */
export const MODEL_ROOT_KEY = 'bldrsModelRoot'


// `userData` key of the models a load finished under the root
// (addModelToRoot): what a viewer registers for picking at attach.
const ROOT_MODELS_KEY = 'bldrsRootModels'


/**
 * A session's root: an empty `Group` the session owns for its life, which a
 * viewer adds to its scene at attach (ShareViewer#attach). Its per-format view
 * resources, if any, are `userData.view` (`{attach(viewer), detach(viewer),
 * dispose()}`, layering.md §4.6): a splat's SparkRenderer is one.
 *
 * @return {Group}
 */
export function createModelRoot() {
  const root = new Group()
  root.name = MODEL_ROOT_KEY
  // (`userData` defaulted for the mocked three.js some suites load.)
  root.userData = root.userData ?? {}
  root.userData[MODEL_ROOT_KEY] = true
  return root
}


/**
 * @param {object|null|undefined} obj
 * @return {boolean} whether `obj` is a session's root
 */
export function isModelRoot(obj) {
  return obj?.userData?.[MODEL_ROOT_KEY] === true
}


/**
 * Tell the root's listeners about the load. Never throws into the load: a
 * listener's failure (a camera move against a disposed viewer) is the
 * listener's, and a load must not fail on it.
 *
 * @param {object|null} root the load's root; nothing is sent without one
 * @param {string} type a {@link LoadEvent}
 * @param {object} [fields] the event's fields
 */
export function emitLoadEvent(root, type, fields = undefined) {
  if (typeof root?.dispatchEvent !== 'function') {
    return
  }
  try {
    root.dispatchEvent(fields === undefined ? {type} : {type, ...fields})
  } catch (e) {
    debug(WARN).warn(`load event ${type}: a listener failed:`, e)
  }
}


/**
 * Put a load's finished model under its root and tell the root's listeners.
 * The one way a loader hands a model over, for IFC, STEP and every mesh
 * format: the viewer that shows the root registers the model for picking on
 * `modeladd`, and registers the root's models again at each attach
 * (`modelsOfRoot`), so the registry is the shown root's (layering.md §7 "2b").
 * A root nobody shows registers nothing.
 *
 * Adding a model that is already under the root (the incremental IFC path's
 * group) only moves it to the end of the root's children, and it is
 * recorded once.
 *
 * @param {object|null} root the load's root; without one (a bare parse) the
 *   model goes nowhere
 * @param {object} model the finished model (an `Object3D`)
 */
export function addModelToRoot(root, model) {
  if (!root) {
    return
  }
  root.add(model)
  const models = root.userData[ROOT_MODELS_KEY] ?? (root.userData[ROOT_MODELS_KEY] = [])
  if (!models.includes(model)) {
    models.push(model)
  }
  emitLoadEvent(root, LoadEvent.MODEL, {model})
}


/**
 * The models a load finished under `root` (addModelToRoot). Recorded rather
 * than read off the root's children: those hold previews and subsets too, and
 * a hide on the subset path takes the model out of the root for a while
 * (IfcIsolator#initHideOperationsSubset), when it must still be registered at
 * attach and disposed with the root.
 *
 * @param {object|null|undefined} root
 * @return {Array<object>} a copy
 */
export function modelsOfRoot(root) {
  return [...(root?.userData?.[ROOT_MODELS_KEY] ?? [])]
}


/**
 * Forget the models recorded under `root`: for `disposeModelRoot`, once
 * they are disposed.
 *
 * @param {object} root
 */
export function forgetRootModels(root) {
  if (root?.userData) {
    delete root.userData[ROOT_MODELS_KEY]
  }
}


/**
 * Whether no viewer shows `root`: a viewer's attach puts it in that viewer's
 * scene (viewer/rootAttachment.js) and its detach takes it out, so a root
 * with no parent is a background session's, or a headless one's. A missing
 * root (a bare parse) counts as shown, so nothing is silenced for it.
 *
 * @param {object|null} root
 * @return {boolean}
 */
export function isRootDetached(root) {
  return root !== null && root !== undefined && root.parent === null
}


/**
 * Run `fn`, work on `root`, with every paint ask silenced while no viewer
 * shows the root (utils/paintRequest.js#withoutPaintRequests; open-t200 slice
 * 3b, design/tracks/open-t200/layering.md §7 "3b"). What a load does to its
 * root goes through three's change hooks, which ask the page's viewer for a
 * paint whatever scene the object is in; a background session's batches
 * would otherwise repaint the model on screen for geometry it cannot show.
 * Read at each call, so a root attached mid-load paints from that step on.
 *
 * @param {object|null} root
 * @param {Function} fn
 * @return {*} what `fn` returns
 */
export function onRoot(root, fn) {
  return isRootDetached(root) ? withoutPaintRequests(fn) : fn()
}


/**
 * Whether `object` is under a session root that no viewer shows: walk up to
 * the top of its tree, which is a viewer's scene for a model on screen and a
 * session's root (`createModelRoot`) for one in the background. An object in
 * no session root (a viewer's own helpers, a tree not yet added anywhere)
 * answers false.
 *
 * @param {object|null} object
 * @return {boolean}
 */
export function isUnderDetachedRoot(object) {
  let top = object
  while (top?.parent) {
    top = top.parent
  }
  return top?.userData?.[MODEL_ROOT_KEY] === true
}


/**
 * `requestPaint()` for a change to `object`, unless the object is under a
 * session root that no viewer shows (`isUnderDetachedRoot`): the model's own
 * direct asks (ResidencyController, sceneGraphVisibility.js), which a change
 * made to a background model (an assistant tool's isolate or residency
 * budget) must not turn into a paint of the model on screen (open-t200 slice
 * 3b). Found from the object, since those callers hold a batch or a model
 * rather than its root; the render-on-demand hooks check the same for the
 * object they see mutated (viewer/three/renderDemandHooks.js).
 *
 * @param {object|null} object
 */
export function requestPaintOf(object) {
  if (!isUnderDetachedRoot(object)) {
    requestPaint()
  }
}
