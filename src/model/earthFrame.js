// A model's place on Earth: one frame, whatever the format said
// (design/tracks/apps-t301/earth.md §2, Track apps-t301 #2405).
//
// The frame is
//
//     {lat, lon, height, trueNorth, source}
//
// - `lat`, `lon`: geodetic degrees on WGS84 of the model's world origin;
// - `height`: metres above the ellipsoid at that origin;
// - `trueNorth`: `[x, y]`, the direction of true north in the model's own
//   horizontal plane (world X/Y, Z up), unit length. `[0, 1]` when the file
//   says nothing, i.e. the model's +Y is north;
// - `source`: where it came from (`'ifcSite'` today; `'ifcMapConversion'`,
//   `'voxcity'` and `'cityCrs'` are the follow-ups named in earth.md §2).
//
// and `renderToEcefMatrix` composes it with the model's render-frame stamp
// (`appliedCoordination.js`), so the Earth layer can carry Share's camera
// into Cesium's ECEF frame.
//
// IfcSite first (owner's decision on #2403, 2026-12-01): RefLatitude,
// RefLongitude and RefElevation are on most IFCs and Share already reads
// them for Properties. They locate the site's own placement, which this
// first slice takes to be the model's world origin; a site placed away from
// the world origin lands that far off. IfcMapConversion with its projected
// CRS is the precise path and is preferred once it lands (#2405, first work
// item), since it says exactly where world (0, 0, 0) is.

import {Matrix4} from 'three'
import {enuToEcefMatrix} from '../utils/wgs84'
import {validAppliedCoordination, validCoordinationOffset} from './appliedCoordination'


// IfcCompoundPlaneAngleMeasure: degrees, minutes, seconds and, optionally,
// millionths of a second, all carrying the angle's sign.
const MINUTES_PER_DEGREE = 60
const SECONDS_PER_DEGREE = 3600
const MICROSECONDS_PER_DEGREE = 3600e6

/** Why a model got no frame; shown in the load report, never sent anywhere. */
export const NO_FRAME = Object.freeze({
  MISSING: 'missing',
  MALFORMED: 'malformed',
  OUT_OF_RANGE: 'outOfRange',
  NULL_ISLAND: 'nullIsland',
})

// Exporters that fill RefLatitude/RefLongitude with zeros when the user
// never set a location put the model at 0°, 0° in the Gulf of Guinea. No
// building is there; treat it as "no location" rather than draw the model
// at sea. A degree-sized box, because some write 0°0'0.1".
const NULL_ISLAND_DEG = 1e-3
const MAX_LAT_DEG = 90
// Four decimals of a degree: ~10 m, enough to recognise the site.
const LOCATION_DECIMALS = 4
const MAX_LON_DEG = 180
// A TrueNorth shorter than this has no direction to normalize.
const MIN_DIRECTION_LENGTH = 1e-9
// A stamp whose determinant is this small has no usable inverse. A real one is
// the unit scale cubed: 1e-9 for millimetres, far above this.
const MIN_DETERMINANT = 1e-30


/**
 * @param {*} value an IfcCompoundPlaneAngleMeasure as the engine reads it:
 *   an Array of 3 or 4 integers, or a single number of degrees
 * @return {?number} degrees, or null when it isn't one
 */
export function compoundAngleToDegrees(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (!Array.isArray(value) || value.length < 3 || value.length > 4) {
    return null
  }
  const parts = value.map((v) => (typeof v === 'object' && v !== null && 'value' in v ? v.value : v))
  if (!parts.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return null
  }
  const [d, m, s, us = 0] = parts
  return d + (m / MINUTES_PER_DEGREE) + (s / SECONDS_PER_DEGREE) + (us / MICROSECONDS_PER_DEGREE)
}


/**
 * @param {*} value an IfcDirection's ratios, `[x, y]` or `[x, y, z]`
 * @return {Array<number>} unit `[x, y]` in the model's horizontal plane;
 *   `[0, 1]` when absent or degenerate
 */
export function normalizeTrueNorth(value) {
  if (Array.isArray(value) && value.length >= 2) {
    const [x, y] = value
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const len = Math.hypot(x, y)
      if (len > MIN_DIRECTION_LENGTH) {
        return [x / len, y / len]
      }
    }
  }
  return [0, 1]
}


/**
 * A frame from an IfcSite's reference location.
 *
 * @param {object} site the IfcSite's attributes, as the property reader
 *   returns them (`RefLatitude`, `RefLongitude`, `RefElevation`)
 * @param {object} [opts]
 * @param {number} [opts.metresPerUnit] the file's length unit in metres
 *   (0.001 for a millimetre IFC). RefElevation is in that unit. Read it off
 *   the model's coordination stamp with {@link metresPerUnitFromStamp}.
 * @param {*} [opts.trueNorth] the geometric representation context's
 *   TrueNorth ratios
 * @return {{frame: ?object, reason: ?string}} the frame, or null and why not
 */
export function earthFrameFromIfcSite(site, {metresPerUnit = 1, trueNorth} = {}) {
  if (!site || site.RefLatitude === undefined || site.RefLatitude === null ||
    site.RefLongitude === undefined || site.RefLongitude === null) {
    return {frame: null, reason: NO_FRAME.MISSING}
  }
  const lat = compoundAngleToDegrees(unwrap(site.RefLatitude))
  const lon = compoundAngleToDegrees(unwrap(site.RefLongitude))
  if (lat === null || lon === null) {
    return {frame: null, reason: NO_FRAME.MALFORMED}
  }
  const elevation = Number(unwrap(site.RefElevation))
  return checkedFrame({
    lat,
    lon,
    // RefElevation is above sea level in the file's length unit (scaled to
    // metres here: a millimetre site at 432 m says 432000); with no
    // geoid model in the page, it is taken as metres above the ellipsoid.
    // The geoid departs from WGS84 by up to ~100 m, which the Earth layer's
    // terrain will show as the model floating or sinking; the map
    // conversion path (#2405) carries an orthogonal height datum and
    // replaces this.
    height: Number.isFinite(elevation) && Number.isFinite(metresPerUnit) ? elevation * metresPerUnit : 0,
    trueNorth: normalizeTrueNorth(unwrap(trueNorth)),
    source: 'ifcSite',
  })
}


/**
 * Where a model's frame rides on `userData`, and across the GLB cache in the
 * scene extras beside `appliedCoordination` (glbExport.js, Loader.js). Not
 * `bldrs`-prefixed, for the reason that key isn't (appliedCoordination.js).
 */
export const EARTH_FRAME_KEY = 'earthFrame'

const FRAME_SOURCES = new Set(['ifcSite', 'ifcMapConversion', 'voxcity', 'cityCrs'])


/**
 * The value as a usable frame, or null. For the GLB cache's write and read:
 * a cached artifact is an untrusted boundary (appliedCoordination.js's
 * `validAppliedCoordination` note), and a frame that reads back wrong puts a
 * model in the wrong place on Earth, which a viewer can't see is wrong.
 *
 * @param {*} value candidate
 * @return {?object} a fresh frozen frame
 */
export function validEarthFrame(value) {
  if (!value || typeof value !== 'object') {
    return null
  }
  const {lat, lon, height, trueNorth, source} = value
  if (![lat, lon, height].every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return null
  }
  if (!Array.isArray(trueNorth) || trueNorth.length !== 2 ||
    !trueNorth.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return null
  }
  if (!FRAME_SOURCES.has(source)) {
    return null
  }
  return checkedFrame({lat, lon, height, trueNorth: normalizeTrueNorth(trueNorth), source}).frame
}


/**
 * The load report's line for a frame: shown to the user, and never sent
 * anywhere (a private model's location is as private as its name).
 *
 * @param {?object} frame
 * @param {?string} reason when there is no frame (NO_FRAME)
 * @return {{line: string, sentryLine: string}}
 */
export function earthFrameReportLines(frame, reason) {
  if (!frame) {
    const why = {
      [NO_FRAME.MISSING]: 'no IfcSite location',
      [NO_FRAME.MALFORMED]: 'IfcSite location unreadable',
      [NO_FRAME.OUT_OF_RANGE]: 'IfcSite location out of range',
      [NO_FRAME.NULL_ISLAND]: 'IfcSite location left at 0°, 0°',
    }[reason] ?? 'none'
    const line = `Location: ${why}`
    return {line, sentryLine: line}
  }
  const ns = frame.lat >= 0 ? 'N' : 'S'
  const ew = frame.lon >= 0 ? 'E' : 'W'
  const line = `Location: ${Math.abs(frame.lat).toFixed(LOCATION_DECIMALS)}° ${ns}, ` +
    `${Math.abs(frame.lon).toFixed(LOCATION_DECIMALS)}° ${ew}, ` +
    `${Math.round(frame.height)} m (${frame.source})`
  return {line, sentryLine: `Location: from ${frame.source}`}
}


/**
 * @param {object} frame candidate
 * @return {{frame: ?object, reason: ?string}}
 */
function checkedFrame(frame) {
  if (Math.abs(frame.lat) > MAX_LAT_DEG || Math.abs(frame.lon) > MAX_LON_DEG) {
    return {frame: null, reason: NO_FRAME.OUT_OF_RANGE}
  }
  if (Math.abs(frame.lat) < NULL_ISLAND_DEG && Math.abs(frame.lon) < NULL_ISLAND_DEG) {
    return {frame: null, reason: NO_FRAME.NULL_ISLAND}
  }
  return {frame: Object.freeze(frame), reason: null}
}


/**
 * The engine's property reads wrap simple values as `{type, value}`.
 *
 * @param {*} v
 * @return {*}
 */
function unwrap(v) {
  if (v && typeof v === 'object' && !Array.isArray(v) && 'value' in v) {
    return v.value
  }
  return v
}


/**
 * @param {Array<number>} a column-major mat4
 * @return {number} the length of its first column: conway's unit scale, since
 *   `A = scale · NormalizeMat · translate(-anchor)`
 */
function columnLength(a) {
  return Math.hypot(a[0], a[1], a[2])
}


/**
 * The stamp, when it is a frame that can be inverted; null otherwise.
 * `validAppliedCoordination` checks shape and finiteness, which a zeroed or
 * otherwise singular matrix passes (a hand-edited or corrupt cache artifact
 * can carry one), and its inverse is NaN everywhere.
 *
 * @param {*} value candidate stamp
 * @return {?Array<number>}
 */
function invertibleStamp(value) {
  const a = validAppliedCoordination(value)
  if (!a) {
    return null
  }
  const det = new Matrix4().fromArray(a).determinant()
  return Number.isFinite(det) && Math.abs(det) > MIN_DETERMINANT && columnLength(a) > 0 ? a : null
}


/**
 * The file's length unit in metres, from the model's coordination stamp.
 * 1 when there's no usable stamp (three's loaders deliver metres).
 *
 * @param {object} [stamp] the model's `userData`
 * @param {Array<number>} [stamp.appliedCoordination]
 * @return {number}
 */
export function metresPerUnitFromStamp({appliedCoordination} = {}) {
  const a = invertibleStamp(appliedCoordination)
  return a ? columnLength(a) : 1
}


// three's Z-up → Y-up change of basis, the `NormalizeMat` conway composes
// into `A` (appliedCoordination.js): render (x, y, z) = world (x, z, -y).
const NORMALIZE = new Matrix4().set(
  1, 0, 0, 0,
  0, 0, 1, 0,
  0, -1, 0, 0,
  0, 0, 0, 1,
)


/**
 * The transform from a model's render frame (what the GPU draws, metres,
 * Y-up) to ECEF metres:
 *
 *     ecef = ENU→ECEF(frame) · world→ENU(trueNorth) · S(unit) · A⁻¹ · T(offset)
 *
 * - `T(offset)` and `A⁻¹` undo Share's backstop recentre and conway's frame
 *   (appliedCoordination.js: `world = A⁻¹ · (rendered + offset)`), giving the
 *   file's own coordinates in its own unit, Z-up.
 * - `S(unit)` takes those to metres; the unit scale is the length of A's
 *   columns, since `A = scale · NormalizeMat · translate(-anchor)`.
 * - world→ENU rotates the model's horizontal plane so true north is north.
 *
 * With no stamp (a format conway didn't place), the render frame is taken as
 * the world frame in metres, Y-up, which is how three's loaders deliver it.
 *
 * Returns a three Matrix4: its elements are JS numbers, float64, so the
 * ~6.4e6 m translation keeps millimetres.
 *
 * @param {object} frame from earthFrameFromIfcSite (or a sibling)
 * @param {object} [stamp] the model's `userData`
 * @param {Array<number>} [stamp.appliedCoordination]
 * @param {Array<number>} [stamp.coordinationOffset]
 * @return {Matrix4}
 */
export function renderToEcefMatrix(frame, {appliedCoordination, coordinationOffset} = {}) {
  const a = invertibleStamp(appliedCoordination)
  const offset = validCoordinationOffset(coordinationOffset) ?? [0, 0, 0]

  const renderToWorldMetres = new Matrix4()
  if (a) {
    const aMat = new Matrix4().fromArray(a)
    const unit = columnLength(a)
    renderToWorldMetres
      .makeScale(unit, unit, unit)
      .multiply(aMat.clone().invert())
      .multiply(new Matrix4().makeTranslation(offset[0], offset[1], offset[2]))
  } else {
    renderToWorldMetres
      .copy(NORMALIZE).invert()
      .multiply(new Matrix4().makeTranslation(offset[0], offset[1], offset[2]))
  }

  // World X/Y to east/north: north = trueNorth, east = trueNorth turned 90°
  // clockwise, so a right-handed model stays right-handed.
  const [tx, ty] = frame.trueNorth
  const worldToEnu = new Matrix4().set(
    ty, -tx, 0, 0,
    tx, ty, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  )

  return new Matrix4()
    .fromArray(enuToEcefMatrix(frame.lat, frame.lon, frame.height))
    .multiply(worldToEnu)
    .multiply(renderToWorldMetres)
}
