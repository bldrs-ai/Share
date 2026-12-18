/**
 * Geometry of a handrail "wreath": the curved piece that carries a level
 * rail round a half turn and up onto the rake of a flight, with no newel
 * between them.
 *
 * The piece is fixed by its two cut faces. In plan the level rail runs
 * toward the turn, the rake rail runs back the other way, and the offset
 * between the two cut centres has three parts:
 *
 *   across  centre to centre of the two rails (the turn's diameter)
 *   along   how far the level cut sits back from the start of the turn
 *   up      rise from the level rail's top to the rake rail's top at its cut
 *
 * The level rail arrives flat and the rake rail leaves at the stair's pitch,
 * so the offset and the pitch are all there is to measure.
 *
 * Method (the classical one, done numerically):
 *   1. Plan: the centreline seen from above is a straight of `along`, then
 *      a half circle of diameter `across`.
 *   2. Falling line: unroll that path flat. Height against distance is a
 *      cubic that starts level and ends at the rake's slope, `up` higher.
 *      When `along` is `gentlestAlong()` the cubic is a parabola: one
 *      constant bend, never steeper than the stair.
 *   3. Wrap the falling line back onto the plan, and sweep the rail's
 *      section along it without roll, so its width stays level.
 *
 * Lengths are in whatever unit the caller uses (the Railing app passes
 * inches); only `toObj` scales. Frame: origin on the level rail's top at
 * its cut, +X along the level rail toward the turn, +Y toward the rake
 * rail, +Z up.
 */


const HALF = 0.5
const HALF_TURN = Math.PI
const SLOPE_SAMPLES = 200
const SLOPE_EPSILON = 1e-9
const HALF_TURN_DEG = 180
const DEG_PER_RAD = HALF_TURN_DEG / Math.PI
const CUBIC_END_WEIGHT = 3
const CUBIC_CURVE_WEIGHT = 2
const SLOPE_END_WEIGHT = 6
const MM_PER_INCH = 25.4
const OBJ_DIGITS = 3


/**
 * @typedef {object} WreathInput
 * @property {number} across centre to centre of the two rails
 * @property {number} along level cut back from the start of the turn, >= 0
 * @property {number} up rise between the rail tops at the two cuts, > 0
 * @property {number} rise the flight's rise per step
 * @property {number} run the flight's run per step
 */


/**
 * @param {WreathInput} input
 * @return {string|null} why the input can't be solved, or null when it can
 */
export function invalidReason(input) {
  const {across, along, up, rise, run} = input
  if (![across, along, up, rise, run].every((value) => Number.isFinite(value))) {
    return 'Every measurement needs a number.'
  }
  if (across <= 0 || up <= 0 || rise <= 0 || run <= 0) {
    return 'Across, up, rise and run must be more than zero.'
  }
  if (along < 0) {
    return 'Along cannot be negative.'
  }
  return null
}


/**
 * The `along` at which the rise is one constant bend: the falling line's
 * cubic loses its cubic term and never gets steeper than the stair. Shorter
 * than this squeezes the rise; zero or less means the turn alone is already
 * long enough.
 *
 * @param {WreathInput} input `along` is ignored
 * @return {number} never negative
 */
export function gentlestAlong({across, up, rise, run}) {
  const slope = rise / run
  const turnLength = HALF_TURN * across * HALF
  return Math.max((CUBIC_CURVE_WEIGHT * up / slope) - turnLength, 0)
}


/**
 * @param {WreathInput} input
 * @return {object} the solved centreline: `length` along the plan path,
 *   `at(s)` giving `{x, y, z, heading, slope}` at distance `s`, the flight's
 *   `pitchDeg`, the curve's `peakPitchDeg`, and `dips` (the rail drops below
 *   level before it rises: not buildable as drawn)
 * @throws {Error} when `invalidReason(input)` is not null
 */
export function solveWreath(input) {
  const reason = invalidReason(input)
  if (reason) {
    throw new Error(reason)
  }
  const {across, along, up, rise, run} = input
  const radius = across * HALF
  const endSlope = rise / run
  const length = along + (HALF_TURN * radius)

  /**
   * @param {number} s
   * @return {number} slope of the falling line at `s`
   */
  function slopeAt(s) {
    const t = s / length
    const rising = up * ((SLOPE_END_WEIGHT * t) - (SLOPE_END_WEIGHT * t * t))
    const settling = endSlope * length * ((CUBIC_END_WEIGHT * t * t) - (CUBIC_CURVE_WEIGHT * t))
    return (rising + settling) / length
  }

  /**
   * @param {number} s
   * @return {object}
   */
  function at(s) {
    const t = s / length
    // Cubic Hermite on the unrolled path: height 0 and slope 0 at t=0,
    // height `up` and slope `endSlope` at t=1.
    const z = (up * ((CUBIC_END_WEIGHT * t * t) - (CUBIC_CURVE_WEIGHT * t * t * t))) +
      (endSlope * length * ((t * t * t) - (t * t)))
    if (s <= along) {
      return {x: s, y: 0, z, heading: 0, slope: slopeAt(s)}
    }
    const angle = (s - along) / radius
    return {
      x: along + (radius * Math.sin(angle)),
      y: radius - (radius * Math.cos(angle)),
      z,
      heading: angle,
      slope: slopeAt(s),
    }
  }

  let peak = 0
  let lowest = 0
  for (let i = 0; i <= SLOPE_SAMPLES; i++) {
    const slope = slopeAt(length * i / SLOPE_SAMPLES)
    peak = Math.max(peak, slope)
    lowest = Math.min(lowest, slope)
  }
  return {
    length,
    at,
    pitchDeg: Math.atan(endSlope) * DEG_PER_RAD,
    peakPitchDeg: Math.atan(peak) * DEG_PER_RAD,
    dips: lowest < -SLOPE_EPSILON,
  }
}


/**
 * Points along the centreline at a fixed spacing, plus the far end. Used as
 * the station table, and with `spacing` set to a link's length it is where
 * each joint of a segmented template lands.
 *
 * @param {object} solved from `solveWreath`
 * @param {number} spacing > 0
 * @return {Array<object>} `{along, x, y, z, pitchDeg, headingDeg}`
 */
export function stations(solved, spacing) {
  if (!(spacing > 0)) {
    throw new Error('Station spacing must be more than zero.')
  }
  const marks = []
  for (let s = 0; s < solved.length - SLOPE_EPSILON; s += spacing) {
    marks.push(s)
  }
  marks.push(solved.length)
  return marks.map((s) => {
    const {x, y, z, heading, slope} = solved.at(s)
    return {
      along: s,
      x,
      y,
      z,
      pitchDeg: Math.atan(slope) * DEG_PER_RAD,
      headingDeg: heading * DEG_PER_RAD,
    }
  })
}


/**
 * A placeholder rail section: flat crown, bevelled shoulders out to the full
 * width, an under-bevel back in to a flat bottom for the spindles. The
 * proportions are a guess until a real section is traced.
 *
 * @param {number} width
 * @param {number} depth
 * @return {Array<Array<number>>} `[side, down]` pairs going round the section;
 *   `down` is 0 at the rail's top and negative below it
 */
export function railProfile(width, depth) {
  const CROWN = 0.36
  const BOTTOM = 0.64
  const SHOULDER = 0.25
  const UNDER = 0.19
  const half = width * HALF
  const right = [
    [half * CROWN, 0],
    [half, -depth * SHOULDER],
    [half, -depth * (1 - UNDER)],
    [half * BOTTOM, -depth],
  ]
  const left = right.map(([side, down]) => [-side, down]).reverse()
  return [...right, ...left]
}


/**
 * The rail section swept along the centreline with no roll: at every ring
 * the section is square to the rail and its width is level.
 *
 * @param {object} solved from `solveWreath`
 * @param {Array<Array<number>>} profile from `railProfile`
 * @param {number} [rings] sections along the piece, >= 2
 * @return {object} `{positions, triangles}`: `positions` is `[x, y, z]`
 *   triples, `triangles` index triples into it, wound outward
 */
export function sweepMesh(solved, profile, rings = 64) {
  const positions = []
  const triangles = []
  const sides = profile.length
  for (let ring = 0; ring < rings; ring++) {
    const {x, y, z, heading, slope} = solved.at(solved.length * ring / (rings - 1))
    const flat = 1 / Math.hypot(1, slope)
    // Tangent, a level vector across the rail, and their cross product: the
    // section's own "up", tilted back by the pitch.
    const tangent = [Math.cos(heading) * flat, Math.sin(heading) * flat, slope * flat]
    const across = [-Math.sin(heading), Math.cos(heading), 0]
    const up = [
      (tangent[1] * across[2]) - (tangent[2] * across[1]),
      (tangent[2] * across[0]) - (tangent[0] * across[2]),
      (tangent[0] * across[1]) - (tangent[1] * across[0]),
    ]
    for (const [side, down] of profile) {
      positions.push([
        x + (across[0] * side) + (up[0] * down),
        y + (across[1] * side) + (up[1] * down),
        z + (across[2] * side) + (up[2] * down),
      ])
    }
  }
  for (let ring = 0; ring < rings - 1; ring++) {
    for (let side = 0; side < sides; side++) {
      const a = (ring * sides) + side
      const b = (ring * sides) + ((side + 1) % sides)
      const c = a + sides
      const d = b + sides
      triangles.push([a, c, b], [b, c, d])
    }
  }
  // End caps as fans: the section is convex.
  const last = (rings - 1) * sides
  for (let side = 1; side < sides - 1; side++) {
    triangles.push([0, side, side + 1], [last, last + side + 1, last + side])
  }
  return {positions, triangles}
}


/**
 * @param {object} mesh from `sweepMesh`
 * @return {object} `{x, y, z}` extents of the box that contains it
 */
export function blockSize({positions}) {
  const span = (axis) => {
    const values = positions.map((position) => position[axis])
    return Math.max(...values) - Math.min(...values)
  }
  return {x: span(0), y: span(1), z: span(2)}
}


/**
 * @param {object} mesh from `sweepMesh`, in inches
 * @param {string} [name] the OBJ object's name
 * @return {string} a Wavefront OBJ in millimetres, Y up as OBJ readers expect
 */
export function toObj({positions, triangles}, name = 'wreath') {
  const lines = [`o ${name}`]
  for (const [x, y, z] of positions) {
    // Z-up to Y-up: (x, y, z) -> (x, z, -y) keeps the handedness.
    const mm = [x, z, -y].map((value) => (value * MM_PER_INCH).toFixed(OBJ_DIGITS))
    lines.push(`v ${mm.join(' ')}`)
  }
  for (const [a, b, c] of triangles) {
    lines.push(`f ${a + 1} ${b + 1} ${c + 1}`)
  }
  return `${lines.join('\n')}\n`
}
