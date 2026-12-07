import {Vector3} from 'three'
import {requestPaint} from '../../viewer/three/renderDemand'


/**
 * The landing page's camera sweep over the home model (design/new/
 * interface-shell.md §2.9): the model starts pulled back and lifted, so it
 * sits behind the hero text and clear of the prompt box, then moves in to
 * a close framing while it turns slowly.
 *
 * Every move here is programmatic, with no `controlstart`, so the live
 * `#c:` link stays dormant (model-display-controls.md §6.4): the sweep
 * never writes a camera into the URL.
 */


/** How far back the model starts, as a multiple of its framed distance. */
const PULL_BACK = 1.6


/**
 * Where the move in ends: closer than the model's own framing, so it is
 * large behind the prompt box. `stop` puts the framing back.
 */
const MOVE_IN = 0.75


/** The move in, in ms, eased at both ends. */
const ZOOM_MS = 5000


/** The turn, in radians per second: one revolution in about three minutes. */
const TURN_RATE = 0.035


/**
 * How far the model is lifted on screen while pulled back, as a fraction
 * of the half-height of the view. It eases to LIFT_END with the zoom.
 */
const LIFT_START = 0.42


/** The lift once moved in: the model is then partly behind the prompt box. */
const LIFT_END = 0.12


/** Radians per degree. */
const HALF_TURN_DEG = 180
const DEG = Math.PI / HALF_TURN_DEG


/**
 * The dive as another model opens: the camera rushes in to this fraction
 * of the framed distance while the veil closes over it.
 */
const DIVE_TO = 0.3


/** The dive's length, in ms: the veil's own closing time. */
export const DIVE_MS = 420


const HALF = 0.5
const MS_PER_S = 1000


/** The stop of a sweep that never started. */
function noop() {
  // Nothing to undo.
}


/**
 * @param {number} t 0..1
 * @return {number} 0..1, slow at both ends
 */
export function easeInOut(t) {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - (2 * c))
}


/**
 * The sweep's pose at a time, apart from the turn.
 *
 * @param {number} elapsedMs since the sweep began
 * @param {number} framedDistance the camera's distance at the model's own framing
 * @param {number} fovDeg the camera's vertical field of view
 * @return {{distance: number, offsetY: number}} camera distance, and the
 *   focal offset (world units, positive moves the model up the screen)
 */
export function sweepPose(elapsedMs, framedDistance, fovDeg) {
  const k = easeInOut(elapsedMs / ZOOM_MS)
  const distance = framedDistance * (PULL_BACK + ((MOVE_IN - PULL_BACK) * k))
  const lift = LIFT_START + ((LIFT_END - LIFT_START) * k)
  const halfHeight = distance * Math.tan(fovDeg * DEG * HALF)
  return {distance, offsetY: lift * halfHeight}
}


/**
 * Start the sweep on a viewer whose model is framed.
 *
 * @param {object} viewer the page's viewer
 * @return {{stop: Function, dive: Function}} `stop(isImmediate)` ends the
 *   sweep and puts the camera back on the model's framing with no offset:
 *   eased, so a workspace on this model opens on a normal view, or at once
 *   when another model is about to be framed under the closed veil.
 *   `dive()` turns the move in into a rush at the model, for the moment the
 *   veil closes.
 */
export function startLandingSweep(viewer) {
  const controls = viewer?.context?.getCameraControls?.()
  if (!controls) {
    return {stop: noop, dive: noop}
  }
  // The end values, not the current ones: the load's own framing tween may
  // still be in flight when the model reports ready.
  const position = controls.getPosition(new Vector3(), true)
  const target = controls.getTarget(new Vector3(), true)
  const framedDistance = position.distanceTo(target)
  const fovDeg = controls.camera?.fov ?? 0
  const renderDemand = viewer.context.getRenderDemand?.() ?? null
  let frame = 0
  let last = null
  let elapsed = 0
  let dive = null
  const tick = (now) => {
    const dt = last === null ? 0 : now - last
    last = now
    elapsed += dt
    const pose = sweepPose(elapsed, framedDistance, fovDeg)
    let {distance} = pose
    if (dive !== null) {
      const k = easeInOut((now - dive.at) / DIVE_MS)
      distance = dive.from + (((framedDistance * DIVE_TO) - dive.from) * k)
    }
    const offsetY = pose.offsetY
    const move = () => {
      controls.dollyTo(distance, false)
      controls.setFocalOffset(0, offsetY, 0, false)
      controls.rotate((TURN_RATE * dt) / MS_PER_S, 0, false)
      controls.update(0)
    }
    // Not a gesture: a camera `update` outside this call starts motion
    // residency and drops AO (MotionResidency.js, motionAO.js), which under
    // a sweep that never rests would leave the model cut down and flat for
    // as long as the page shows. The load's camera follow has the same
    // need, and this is its seam: updates made inside `runFollowMove` are
    // nobody's gesture.
    if (renderDemand?.runFollowMove) {
      renderDemand.runFollowMove(move)
    } else {
      move()
    }
    requestPaint()
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return {
    stop: (isImmediate = false) => {
      cancelAnimationFrame(frame)
      controls.dollyTo(framedDistance, !isImmediate)
      controls.setFocalOffset(0, 0, 0, !isImmediate)
      requestPaint()
    },
    dive: () => {
      if (dive === null) {
        dive = {at: performance.now(), from: sweepPose(elapsed, framedDistance, fovDeg).distance}
      }
    },
  }
}
