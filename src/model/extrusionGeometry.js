import {BufferAttribute, BufferGeometry, ShapeUtils, Vector2} from 'three'


/**
 * extrusionGeometry — the Tier 1 generator's mesh (create-320,
 * design/new/create-engine.md §"Recommendation"; create-300 L2's "create
 * primitive", #1917).
 *
 * A `create` op's payload IS the extrusion: a closed profile in the local XY
 * plane, swept `depth` along local +Z. That is `IfcExtrudedAreaSolid`'s own
 * frame, so a future Conway writer can export the op without loss, and it
 * is why the profile is not stood up here: the op's `matrix` places the
 * solid, and a caller in a Y-up scene rotates it there.
 *
 * The mesh is derived and never the source of truth: a replay builds it
 * again from the payload, so everything here is a pure function of it.
 *
 * Flat-shaded: every face has its own vertices, so a box has 24 and its
 * edges stay sharp under the batch's smooth-normal material.
 */


/** The profile shapes a payload may name. */
export const ExtrusionProfile = Object.freeze({
  RECTANGLE: 'rectangle',
  CIRCLE: 'circle',
  POLYGON: 'polygon',
})

/** Segments of a circle profile's outline. */
const CIRCLE_SEGMENTS = 32

/** A polygon profile needs a triangle's worth of points. */
const MIN_POLYGON_POINTS = 3

/**
 * Most points a polygon profile may have. A cap, because the payload can
 * arrive in someone else's log (model-edit.md §7, untrusted logs) and the
 * triangulation is superlinear in it.
 */
export const MAX_POLYGON_POINTS = 1024

const VEC3 = 3
const TWO = 2
const HALF = 0.5


/**
 * @param {*} value
 * @return {boolean} a finite number above zero
 */
function isPositive(value) {
  return Number.isFinite(value) && value > 0
}


/**
 * Why a profile cannot be built, or null when it can.
 *
 * @param {*} profile
 * @return {string|null}
 */
function profileError(profile) {
  if (profile === null || typeof profile !== 'object') {
    return 'an extrusion needs a profile'
  }
  switch (profile.type) {
    case ExtrusionProfile.RECTANGLE:
      return isPositive(profile.xDim) && isPositive(profile.yDim) ? null :
        'a rectangle profile needs xDim and yDim above zero'
    case ExtrusionProfile.CIRCLE:
      return isPositive(profile.radius) ? null : 'a circle profile needs a radius above zero'
    case ExtrusionProfile.POLYGON: {
      const {points} = profile
      if (!Array.isArray(points) || points.length < MIN_POLYGON_POINTS) {
        return `a polygon profile needs at least ${MIN_POLYGON_POINTS} points`
      }
      if (points.length > MAX_POLYGON_POINTS) {
        return `a polygon profile may have at most ${MAX_POLYGON_POINTS} points`
      }
      const isPoint = (p) => Array.isArray(p) && p.length === TWO && p.every(Number.isFinite)
      if (!points.every(isPoint)) {
        return 'a polygon profile\'s points are [x, y] pairs of finite numbers'
      }
      return signedArea(points) === 0 ? 'a polygon profile needs a non-zero area' : null
    }
    default:
      return `unknown profile type ${JSON.stringify(profile.type)}`
  }
}


/**
 * Why an extrusion cannot be built from these values, or null when it can.
 * The backend asks before it changes anything, so a bad payload is a
 * refusal and not a throw part way through an edit.
 *
 * @param {object} extrusion `{profile, depth}`
 * @return {string|null}
 */
export function extrusionError(extrusion) {
  if (extrusion === null || typeof extrusion !== 'object') {
    return 'not an extrusion'
  }
  if (!isPositive(extrusion.depth)) {
    return 'an extrusion needs a depth above zero'
  }
  return profileError(extrusion.profile)
}


/**
 * Twice the polygon's signed area: positive when it winds counter-clockwise.
 *
 * @param {Array<Array<number>>} points
 * @return {number}
 */
function signedArea(points) {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i]
    const [x1, y1] = points[(i + 1) % points.length]
    sum += (x0 * y1) - (x1 * y0)
  }
  return sum
}


/**
 * The profile's outline, counter-clockwise seen from +Z.
 *
 * @param {object} profile a profile {@link profileError} accepts
 * @return {Array<Array<number>>} `[x, y]` points
 */
function outlineOf(profile) {
  switch (profile.type) {
    case ExtrusionProfile.RECTANGLE: {
      // Centred on the origin, as IfcRectangleProfileDef is.
      const x = profile.xDim * HALF
      const y = profile.yDim * HALF
      return [[-x, -y], [x, -y], [x, y], [-x, y]]
    }
    case ExtrusionProfile.CIRCLE: {
      const points = []
      for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
        const angle = (i / CIRCLE_SEGMENTS) * Math.PI * TWO
        points.push([profile.radius * Math.cos(angle), profile.radius * Math.sin(angle)])
      }
      return points
    }
    default: {
      const points = profile.points.map(([x, y]) => [x, y])
      return signedArea(points) < 0 ? points.reverse() : points
    }
  }
}


/**
 * Build the extrusion's mesh: indexed, with `position` and `normal`, the
 * attribute set every batch build path gives its geometry.
 *
 * @param {object} extrusion `{profile, depth}`, valid per {@link extrusionError}
 * @return {BufferGeometry}
 * @throws {TypeError} when {@link extrusionError} would have refused it
 */
export function extrusionGeometry(extrusion) {
  const error = extrusionError(extrusion)
  if (error) {
    throw new TypeError(`extrusionGeometry: ${error}`)
  }
  const outline = outlineOf(extrusion.profile)
  const {depth} = extrusion
  const positions = []
  const normals = []
  const indices = []
  const vertex = (x, y, z, nx, ny, nz) => {
    positions.push(x, y, z)
    normals.push(nx, ny, nz)
    return (positions.length / VEC3) - 1
  }

  // Caps. The triangulation is of the counter-clockwise outline, so it faces
  // +Z as it comes: the top cap takes it as is and the bottom one reversed.
  const triangles = ShapeUtils.triangulateShape(outline.map(([x, y]) => new Vector2(x, y)), [])
  const bottom = outline.map(([x, y]) => vertex(x, y, 0, 0, 0, -1))
  const top = outline.map(([x, y]) => vertex(x, y, depth, 0, 0, 1))
  for (const [a, b, c] of triangles) {
    indices.push(top[a], top[b], top[c])
    indices.push(bottom[c], bottom[b], bottom[a])
  }

  // Sides: one quad per outline edge, its normal the edge's outward one.
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i]
    const [x1, y1] = outline[(i + 1) % outline.length]
    const length = Math.hypot(x1 - x0, y1 - y0)
    if (length === 0) {
      // A repeated point: no face, and no normal to give one.
      continue
    }
    const nx = (y1 - y0) / length
    const ny = -(x1 - x0) / length
    const a = vertex(x0, y0, 0, nx, ny, 0)
    const b = vertex(x1, y1, 0, nx, ny, 0)
    const c = vertex(x1, y1, depth, nx, ny, 0)
    const d = vertex(x0, y0, depth, nx, ny, 0)
    indices.push(a, b, c, a, c, d)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), VEC3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), VEC3))
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1))
  return geometry
}
