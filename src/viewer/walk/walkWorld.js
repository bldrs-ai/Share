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
 * @param {number} [options.planeSlack] how far under the ground plane a model
 *   surface makes the plane give way to it (a ramp's top); 0 for never
 * @param {function(object): boolean} [options.isPassable] a hit to walk
 *   through (an open door)
 * @return {object} `{castRay(origin, dir, far), groundY}`: castRay answers the
 *   nearest solid hit `{distance, point}` along a unit direction, or null
 */
export function createWalkWorld({
  getObjects,
  getClippingPlanes = () => [],
  groundY = null,
  planeSlack = 0,
  isPassable = () => false,
}) {
  const raycaster = new Raycaster()
  const groundPoint = new Vector3()

  /**
   * @param {Vector3} origin
   * @param {Vector3} dir unit
   * @param {number} far
   * @return {object|null} the nearest solid model hit within `far`
   */
  function castModel(origin, dir, far) {
    const objects = getObjects() ?? []
    if (objects.length === 0) {
      return null
    }
    raycaster.set(origin, dir)
    raycaster.near = 0
    raycaster.far = far
    const hits = unclippedHits(finiteHits(raycaster.intersectObjects(objects, true)), getClippingPlanes())
    return hits.find((hit) => isShown(hit.object) && !isPassable(hit)) ?? null
  }
  return {
    groundY,
    castRay(origin, dir, far) {
      const nearest = castModel(origin, dir, far)
      if (nearest !== null) {
        return nearest
      }
      // The ground plane only stops a ray going down onto it from above, and
      // gives way where a model surface lies just under it: the top of a ramp
      // or stair down into a basement below y=0, so it is walked down, not
      // stood over (owner on #2435's preview). Once the walker is below the
      // plane the plane is out of play. A surface well under it (a footing,
      // a garage roof past the walls) doesn't open a trench beside a
      // building: the plane holds there (review on #2435).
      if (groundY === null || dir.y >= 0 || origin.y < groundY) {
        return null
      }
      const toPlane = (groundY - origin.y) / dir.y
      if (toPlane > far) {
        return null
      }
      if (planeSlack > 0 && castModel(origin, dir, toPlane + planeSlack) !== null) {
        return null
      }
      groundPoint.copy(origin).addScaledVector(dir, toPlane)
      return {distance: toPlane, point: groundPoint.clone(), isGround: true}
    },
  }
}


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
