import {Vector3} from 'three'


/**
 * The walker's body and movement, in metres and seconds at scale 1. Every
 * length and speed is multiplied by the walk's `scale` (walkScale.js), so a
 * small STEP part can be walked at a size that fits it.
 *
 * Why a character controller made of rays rather than a physics engine
 * (view-250, #2433): walking needs gravity, wall sliding, a step-up and a
 * jump, not rigid bodies. Rays work against every mesh kind the viewer
 * draws (BatchedMesh, merged meshes, scene graphs) through three's own
 * `raycast`, which the batched models already accelerate with their BVHs
 * (model/batchedInstanceBvh.js, model/deferredBatchedBvh.js), and they skip
 * hidden instances and, through walkWorld.js, cut-away geometry, as a pick
 * does. A capsule shape-cast against three-mesh-bvh would be tighter but
 * needs a BVH per mesh kind; Rapier waits until something needs dynamics.
 */
export const WALKER = Object.freeze({
  // Eyes, from the feet.
  eyeHeight: 1.6,
  // Half the body's width: how close the walker's centre gets to a wall.
  radius: 0.3,
  // Head clearance: a ray this high must be clear to walk on.
  height: 1.8,
  // The highest ledge walked onto without a jump: a stair, a kerb.
  stepHeight: 0.35,
  // How high a jump lifts the feet. Over a 0.5 m obstacle, with margin.
  jumpHeight: 0.6,
  walkSpeed: 1.6,
  runSpeed: 4.5,
  gravity: 9.81,
  // A fall this long a frame stops accelerating (terminal speed).
  maxFallSpeed: 30,
})


// Probe heights above the feet, as a fraction of `height`, for the horizontal
// rays. The lowest sits just over a step (see KNEE_CLEARANCE) so a stair
// doesn't block and the vertical snap climbs it instead.
const MID_FRACTION = 0.5
const RAIL_FRACTION = 0.6
const HEAD_FRACTION = 0.95
// How far over `stepHeight` the knee probe sits.
const KNEE_CLEARANCE = 0.05
// Ground probes: the centre and four around it at this fraction of the
// radius, so a walker whose centre is over a gap between two slabs stands.
const FOOT_SPREAD = 0.7
// A horizontal move is split so no sub-step crosses more than this fraction
// of the radius: a thin wall can't be stepped over in one frame.
const SUBSTEP_FRACTION = 0.5
// Sideways offset of the two rays that find a wall's direction to slide
// along, as a fraction of the radius.
const SLIDE_PROBE_FRACTION = 0.4
// Below this fraction of the requested move, a slide is not worth taking.
const MIN_SLIDE_FRACTION = 0.05
// Directions looked in, round the walker, to step back out of a wall.
const PUSH_OUT_DIRECTIONS = 8
// A frame longer than this is clamped, so a tab coming back from the
// background doesn't drop the walker through the floor in one step.
const MAX_DT = 0.1
const EPS = 1e-6
// Ray directions; castRay copies them, never changes them.
const UP = new Vector3(0, 1, 0)
const DOWN = new Vector3(0, -1, 0)


/**
 * A walker at `position` (its feet), not yet moving.
 *
 * @param {Vector3} position the feet
 * @param {number} [yaw] heading in radians; 0 looks down -Z
 * @param {number} [pitch] radians, + up
 * @return {object} state for {@link stepWalker}
 */
export function createWalkerState(position, yaw = 0, pitch = 0) {
  return {
    position: position.clone(),
    velocityY: 0,
    isGrounded: false,
    yaw,
    pitch,
  }
}


/**
 * The unit direction a yaw faces, on the ground plane.
 *
 * @param {number} yaw radians; 0 looks down -Z, + turns left
 * @param {Vector3} [target]
 * @return {Vector3}
 */
export function forwardOf(yaw, target = new Vector3()) {
  return target.set(-Math.sin(yaw), 0, -Math.cos(yaw))
}


/**
 * Advance a walker by one frame: turn the input into a horizontal move that
 * slides along walls, then fall, land, climb a step or jump.
 *
 * @param {object} state from {@link createWalkerState}; changed in place
 * @param {object} input
 * @param {number} input.forward -1..1, + forward
 * @param {number} input.right -1..1, + right
 * @param {boolean} [input.run]
 * @param {boolean} [input.jump] jump if standing
 * @param {number} dt seconds since the last step
 * @param {object} world from walkWorld.js
 * @param {function(Vector3, Vector3, number): object|null} world.castRay
 *   nearest solid hit `{distance}` along a unit direction within `far`
 * @param {number} [scale] multiplies every length and speed in WALKER
 * @return {boolean} whether the walker moved
 */
export function stepWalker(state, input, dt, world, scale = 1) {
  const step = Math.min(Math.max(dt, 0), MAX_DT)
  const before = state.position.clone()
  const move = desiredMove(state, input, step, scale)
  if (move.lengthSq() > 0) {
    moveHorizontally(state.position, move, world, scale)
  }
  moveVertically(state, input, step, world, scale)
  return state.position.distanceToSquared(before) > EPS * EPS
}


/**
 * Drop a walker onto whatever is under `position`, up to `searchHeight`
 * above it: a drop on a floor's top face may land a hair under it.
 *
 * @param {object} state changed in place
 * @param {object} world
 * @param {number} [scale]
 * @return {boolean} whether a floor was found
 */
export function settleOnGround(state, world, scale = 1) {
  const floorY = findFloor(state.position, WALKER.stepHeight * scale, WALKER.stepHeight * 2 * scale, world, scale)
  if (floorY === null) {
    return false
  }
  state.position.y = floorY
  state.velocityY = 0
  state.isGrounded = true
  return true
}


/**
 * @param {object} state
 * @param {object} input
 * @param {number} dt
 * @param {number} scale
 * @return {Vector3} this frame's horizontal displacement
 */
function desiredMove(state, input, dt, scale) {
  const forward = forwardOf(state.yaw)
  // Right is forward turned a quarter clockwise seen from above.
  const right = new Vector3(-forward.z, 0, forward.x)
  const dir = new Vector3()
    .addScaledVector(forward, clampUnit(input.forward))
    .addScaledVector(right, clampUnit(input.right))
  // Diagonal input isn't faster than straight.
  if (dir.lengthSq() > 1) {
    dir.normalize()
  }
  const speed = (input.run ? WALKER.runSpeed : WALKER.walkSpeed) * scale
  return dir.multiplyScalar(speed * dt)
}


/**
 * Move `position` by `move` on the ground plane, stopping at walls and
 * sliding along them. Split into sub-steps so a fast move can't tunnel.
 *
 * @param {Vector3} position the feet; changed in place
 * @param {Vector3} move horizontal
 * @param {object} world
 * @param {number} scale
 */
function moveHorizontally(position, move, world, scale) {
  const radius = WALKER.radius * scale
  const length = move.length()
  const count = Math.max(1, Math.ceil(length / (radius * SUBSTEP_FRACTION)))
  const sub = move.clone().divideScalar(count)
  for (let i = 0; i < count; i++) {
    const moved = tryMove(position, sub, world, scale)
    if (moved < sub.length() - EPS) {
      // Blocked: what's left of this sub-step slides, and the sub-steps after
      // it would only push into the same wall again.
      const remainder = sub.clone().multiplyScalar(1 - (moved / sub.length()))
      slide(position, remainder, world, scale)
      break
    }
  }
  pushOut(position, world, scale)
}


/**
 * Step back out of a wall the move came too close to. `tryMove` measures
 * clearance along the move, so a walker meeting a wall at an angle stops a
 * radius from it along that line but nearer than a radius square to it:
 * look round at mid height and back away from anything inside the radius.
 *
 * @param {Vector3} position the feet; changed in place
 * @param {object} world
 * @param {number} scale
 */
function pushOut(position, world, scale) {
  const radius = WALKER.radius * scale
  const origin = new Vector3(position.x, position.y + (WALKER.height * MID_FRACTION * scale), position.z)
  const push = new Vector3()
  const dir = new Vector3()
  for (let i = 0; i < PUSH_OUT_DIRECTIONS; i++) {
    const angle = (i / PUSH_OUT_DIRECTIONS) * Math.PI * 2
    dir.set(Math.cos(angle), 0, Math.sin(angle))
    const hit = world.castRay(origin, dir, radius)
    if (hit && hit.distance < radius) {
      push.addScaledVector(dir, -(radius - hit.distance))
    }
  }
  if (push.lengthSq() === 0) {
    return
  }
  // Never push through something behind: only as far as the way back is clear.
  const length = push.length()
  push.divideScalar(length)
  const behind = world.castRay(origin, push, length + radius)
  const allowed = behind ? Math.max(0, Math.min(length, behind.distance - radius)) : length
  position.addScaledVector(push, allowed)
}


/**
 * Move as far along `delta` as the walls allow.
 *
 * @param {Vector3} position changed in place
 * @param {Vector3} delta horizontal
 * @param {object} world
 * @param {number} scale
 * @return {number} distance moved
 */
function tryMove(position, delta, world, scale) {
  const length = delta.length()
  if (length < EPS) {
    return 0
  }
  const dir = delta.clone().divideScalar(length)
  const clearance = nearestWall(position, dir, length, world, scale)
  const allowed = Math.max(0, Math.min(length, clearance))
  position.addScaledVector(dir, allowed)
  return allowed
}


/**
 * How far the walker can go along `dir` before its body touches something,
 * looking at most `length` ahead.
 *
 * @param {Vector3} position the feet
 * @param {Vector3} dir unit, horizontal
 * @param {number} length
 * @param {object} world
 * @param {number} scale
 * @return {number} Infinity when clear
 */
function nearestWall(position, dir, length, world, scale) {
  const radius = WALKER.radius * scale
  let clearance = Infinity
  for (const height of probeHeights(scale)) {
    const origin = new Vector3(position.x, position.y + height, position.z)
    const hit = world.castRay(origin, dir, length + radius)
    if (hit) {
      clearance = Math.min(clearance, hit.distance - radius)
    }
  }
  return clearance
}


/**
 * Slide `remainder` along the wall in front: find the wall's direction from
 * two rays either side of the blocked one, and move along it by the part of
 * `remainder` that lies along the wall. Uses hit points, not face normals,
 * so it works the same on every mesh kind (a BatchedMesh hit's face normal
 * is in its geometry's space, not the instance's).
 *
 * @param {Vector3} position changed in place
 * @param {Vector3} remainder horizontal
 * @param {object} world
 * @param {number} scale
 */
function slide(position, remainder, world, scale) {
  const length = remainder.length()
  if (length < EPS) {
    return
  }
  const dir = remainder.clone().divideScalar(length)
  const tangent = wallTangent(position, dir, world, scale)
  if (!tangent) {
    return
  }
  const along = remainder.dot(tangent)
  if (Math.abs(along) < length * MIN_SLIDE_FRACTION) {
    return
  }
  tryMove(position, tangent.multiplyScalar(along), world, scale)
}


/**
 * @param {Vector3} position the feet
 * @param {Vector3} dir unit, horizontal, into the wall
 * @param {object} world
 * @param {number} scale
 * @return {Vector3|null} unit direction along the wall, horizontal
 */
function wallTangent(position, dir, world, scale) {
  const radius = WALKER.radius * scale
  const side = new Vector3(-dir.z, 0, dir.x).multiplyScalar(radius * SLIDE_PROBE_FRACTION)
  const height = WALKER.height * MID_FRACTION * scale
  const far = radius * 3
  const points = []
  for (const offset of [side.clone().negate(), side]) {
    const origin = new Vector3(position.x, position.y + height, position.z).add(offset)
    const hit = world.castRay(origin, dir, far)
    if (hit) {
      points.push(origin.clone().addScaledVector(dir, hit.distance))
    }
  }
  if (points.length < 2) {
    // A corner or a post: one side is open, so slide toward it.
    if (points.length === 1) {
      const toOpen = points[0].clone().sub(position).setY(0)
      const sign = toOpen.dot(side) > 0 ? -1 : 1
      return side.clone().normalize().multiplyScalar(sign)
    }
    return null
  }
  const tangent = points[1].sub(points[0]).setY(0)
  return tangent.lengthSq() > EPS ? tangent.normalize() : null
}


/**
 * Gravity, landing, stepping up and down, and jumping.
 *
 * @param {object} state changed in place
 * @param {object} input
 * @param {number} dt
 * @param {object} world
 * @param {number} scale
 */
function moveVertically(state, input, dt, world, scale) {
  const stepHeight = WALKER.stepHeight * scale
  if (state.isGrounded && input.jump) {
    state.velocityY = Math.sqrt(2 * WALKER.gravity * WALKER.jumpHeight) * scale
    state.isGrounded = false
  }
  if (state.isGrounded) {
    // Follow the floor: up a step, or down one, within stepHeight either way.
    const floorY = findFloor(state.position, stepHeight, stepHeight * 2, world, scale)
    if (floorY !== null) {
      state.position.y = floorY
      return
    }
    // Walked off an edge.
    state.isGrounded = false
    state.velocityY = 0
  }
  const gravity = WALKER.gravity * scale
  state.velocityY = Math.max(state.velocityY - (gravity * dt), -WALKER.maxFallSpeed * scale)
  const dy = state.velocityY * dt
  if (dy > 0) {
    // Rising: a ceiling stops the jump.
    const head = state.position.clone().setY(state.position.y + (WALKER.height * scale))
    const hit = world.castRay(head, UP, dy)
    if (hit) {
      state.position.y += Math.max(0, hit.distance - EPS)
      state.velocityY = 0
      return
    }
    state.position.y += dy
    return
  }
  const floorY = findFloor(state.position, stepHeight, stepHeight - dy, world, scale)
  if (floorY !== null && state.position.y + dy <= floorY) {
    state.position.y = floorY
    state.velocityY = 0
    state.isGrounded = true
    return
  }
  state.position.y += dy
}


/**
 * The highest floor under the walker's footprint, looking from `above` over
 * the feet down to `below` under them.
 *
 * @param {Vector3} position the feet
 * @param {number} above
 * @param {number} below
 * @param {object} world
 * @param {number} scale
 * @return {number|null} the floor's height, or null for none in range
 */
function findFloor(position, above, below, world, scale) {
  const spread = WALKER.radius * FOOT_SPREAD * scale
  const offsets = [[0, 0], [spread, 0], [-spread, 0], [0, spread], [0, -spread]]
  let best = null
  for (const [dx, dz] of offsets) {
    const origin = new Vector3(position.x + dx, position.y + above, position.z + dz)
    const hit = world.castRay(origin, DOWN, above + below)
    if (hit) {
      const y = origin.y - hit.distance
      if (best === null || y > best) {
        best = y
      }
    }
  }
  return best
}


/**
 * @param {number} scale
 * @return {Array<number>} heights above the feet of the horizontal probes
 */
function probeHeights(scale) {
  return [
    (WALKER.stepHeight + KNEE_CLEARANCE) * scale,
    WALKER.height * MID_FRACTION * scale,
    // A handrail or balcony rail, which the knee and mid probes pass under
    // and the head probe over (review on #2435).
    WALKER.height * RAIL_FRACTION * scale,
    WALKER.height * HEAD_FRACTION * scale,
  ]
}


/**
 * @param {number} v
 * @return {number} v clamped to [-1, 1]; 0 for anything not a number
 */
function clampUnit(v) {
  return Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0
}
