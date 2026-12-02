import {Raycaster, Vector3} from 'three'
import {unclippedHits} from '../three/clippedHits'
import {finiteHits} from '../three/finiteHits'


/**
 * What the walker collides with (view-250, #2433): the models a pick lands
 * on, minus what the user can't see, plus a ground plane so nobody falls
 * forever. walkPhysics.js asks it one question, `castRay`.
 *
 * Collides with the same objects a pick does (`getPickableModels`, which the
 * isolator swaps for its subsets), without the hits a pick drops: a
 * NaN-vertex triangle (finiteHits.js) and geometry a cut plane removed
 * (clippedHits.js). Hidden BatchedMesh instances are skipped by three's own
 * BatchedMesh#raycast; a hidden scene-graph mesh, which three's Mesh#raycast
 * doesn't check, is skipped here.
 *
 * @param {object} options
 * @param {function(): Array<object>} options.getObjects the pickable models
 * @param {function(): Array<object>} [options.getClippingPlanes] the global cut planes
 * @param {number|null} [options.groundY] height of an infinite floor, or null for none
 * @param {number|null} [options.bottomY] the model's lowest point: how far
 *   down a ray looks for geometry under the ground plane
 * @param {function(object): boolean} [options.isPassable] a hit to walk
 *   through (an open door)
 * @return {object} `{castRay(origin, dir, far), groundY}`: castRay answers the
 *   nearest solid hit `{distance, point}` along a unit direction, or null
 */
export function createWalkWorld({
  getObjects,
  getClippingPlanes = () => [],
  groundY = null,
  bottomY = null,
  isPassable = () => false,
}) {
  const raycaster = new Raycaster()
  const groundPoint = new Vector3()
  return {
    groundY,
    castRay(origin, dir, far) {
      // The ground plane only stops a ray going down onto it from above, and
      // only where the model has nothing anywhere below: over the model's
      // footprint the walker follows the model's own surfaces, so a ramp or
      // stair down into a basement under y=0 is walked down, not stood over
      // (owner on #2435's preview). So such a ray looks all the way down.
      const isDown = groundY !== null && dir.y < 0 && origin.y >= groundY
      const lookFar = isDown && bottomY !== null ? Math.max(far, ((bottomY - origin.y) / dir.y) + LOOK_MARGIN) : far
      raycaster.set(origin, dir)
      raycaster.near = 0
      raycaster.far = lookFar
      const objects = getObjects() ?? []
      let nearest = null
      if (objects.length > 0) {
        const hits = unclippedHits(finiteHits(raycaster.intersectObjects(objects, true)), getClippingPlanes())
        nearest = hits.find((hit) => isShown(hit.object) && !isPassable(hit)) ?? null
      }
      if (nearest !== null) {
        return nearest.distance <= far ? nearest : null
      }
      if (isDown) {
        const distance = (groundY - origin.y) / dir.y
        if (distance <= far) {
          groundPoint.copy(origin).addScaledVector(dir, distance)
          return {distance, point: groundPoint.clone(), isGround: true}
        }
      }
      return null
    },
  }
}


// How far past the model's lowest point a downward ray looks.
const LOOK_MARGIN = 0.01


/**
 * @param {object} object
 * @return {boolean} whether it and every ancestor are visible
 */
function isShown(object) {
  for (let o = object; o; o = o.parent) {
    if (o.visible === false) {
      return false
    }
  }
  return true
}
