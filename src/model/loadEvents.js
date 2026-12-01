import {Group} from 'three'
import debug, {WARN} from '../utils/debug'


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
 * All four are dispatched by `ProgressiveLoadSession`:
 *
 * | Event | When | Fields |
 * |---|---|---|
 * | `loadstart` | the load starts streaming under the root | `load` |
 * | `loadbounds` | a preview mesh or durable batch lands; the preview's frame moves | `load`, `box`, `elements`, `reframe` |
 * | `firstmesh` | after the load's first geometry's `loadbounds` | `load` |
 * | `loadend` | at its finish or abort, once | `load` |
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
})


/** `userData` key that marks a session's root. */
export const MODEL_ROOT_KEY = 'bldrsModelRoot'


/**
 * A session's root: an empty `Group` the session owns for its life, which a
 * viewer adds to its scene (2a: at the start of each load; 2b: at attach).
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
