import {createLiveTerm} from '../Share/viewLink'
import {getHashParams, removeHashParamsInPlace, replaceHashParams} from '../../utils/location'


/**
 * The walk's term in the page's link, `#w:x,y,z,yaw,pitch` (view-250,
 * #2433): the walker's feet in scene units and its heading and pitch in
 * degrees. A link with it opens walking there (owner, 2026-12-02: in v0,
 * because it makes walking testable from a URL).
 *
 * It follows the live view link's rule (Share/viewLink.js): entering walk
 * mode is the user's own change, so the term is written at once, then after
 * each settle while walking, and removed on leaving. It rides the Share
 * dialog's camera switch (store `isCameraInUrl`): it is where the camera is.
 * `#c:` stays the orbit pose to go back to.
 */


/** The hash prefix of the walk term. */
export const HASH_PREFIX_WALK = 'w'


// Feet to the millimetre at scale 1, and angles to a tenth of a degree.
const POSITION_DIGITS = 3
const ANGLE_DIGITS = 1
const HALF_TURN_DEGREES = 180
const DEGREES_PER_RADIAN = HALF_TURN_DEGREES / Math.PI
const POSE_FIELDS = 5


/**
 * @param {object} pose `{x, y, z, yaw, pitch}`, angles in radians
 * @return {Array<number>} the term's values
 */
export function encodeWalkPose({x, y, z, yaw, pitch}) {
  return [
    round(x, POSITION_DIGITS),
    round(y, POSITION_DIGITS),
    round(z, POSITION_DIGITS),
    round(normalizeDegrees(yaw * DEGREES_PER_RADIAN), ANGLE_DIGITS),
    round(pitch * DEGREES_PER_RADIAN, ANGLE_DIGITS),
  ]
}


/**
 * @param {string|undefined} encoded the term as getHashParams returns it, `w:1,2,3,90,0`
 * @return {object|null} `{x, y, z, yaw, pitch}`, angles in radians, or null
 *   for a missing or malformed term
 */
export function parseWalkTerm(encoded) {
  if (typeof encoded !== 'string') {
    return null
  }
  const body = encoded.startsWith(`${HASH_PREFIX_WALK}:`) ? encoded.substring(HASH_PREFIX_WALK.length + 1) : encoded
  const values = body.split(',').map((v) => Number(v))
  if (values.length < 3 || values.length > POSE_FIELDS || values.some((v) => !Number.isFinite(v))) {
    return null
  }
  const [x, y, z, yawDeg = 0, pitchDeg = 0] = values
  return {x, y, z, yaw: yawDeg / DEGREES_PER_RADIAN, pitch: pitchDeg / DEGREES_PER_RADIAN}
}


/**
 * @param {Location|object} [location]
 * @return {object|null} the walk pose in the page's link, if any
 */
export function getWalkPoseFromLocation(location = window.location) {
  return parseWalkTerm(getHashParams(location, HASH_PREFIX_WALK))
}


/**
 * The live walk term: `start` it on entering walk mode, `changed` on each
 * move, `stop` on leaving.
 *
 * @param {function(): object|null} getPose the walker's pose
 * @param {function(): boolean} isEnabled the camera switch
 * @param {number} [waitMs]
 * @return {{start: function(): void, changed: function(): void, stop: function(): void, dispose: function(): void}}
 */
export function createWalkTerm(getPose, isEnabled, waitMs) {
  const term = createLiveTerm({
    write: () => {
      const pose = getPose()
      if (pose) {
        replaceHashParams(window.location, HASH_PREFIX_WALK, encodeWalkPose(pose))
      }
    },
    isEnabled,
    waitMs,
  })
  return {
    start: () => term.commit(),
    changed: () => term.changed(),
    stop: () => {
      term.dispose()
      removeHashParamsInPlace(window.location, HASH_PREFIX_WALK)
    },
    dispose: () => term.dispose(),
  }
}


/**
 * @param {number} v
 * @param {number} digits
 * @return {number}
 */
function round(v, digits) {
  const f = 10 ** digits
  // `+ 0` turns -0 into 0, so a link never reads `-0`.
  return (Math.round(v * f) / f) + 0
}


/**
 * @param {number} deg
 * @return {number} in (-180, 180]
 */
function normalizeDegrees(deg) {
  const HALF_TURN = 180
  const TURN = 360
  let d = deg % TURN
  if (d > HALF_TURN) {
    d -= TURN
  } else if (d <= -HALF_TURN) {
    d += TURN
  }
  return d
}
