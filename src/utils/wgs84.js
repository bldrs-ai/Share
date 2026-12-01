// The WGS84 ellipsoid: geodetic latitude, longitude and height to Earth-
// centred, Earth-fixed (ECEF) metres, and the east-north-up (ENU) frame at a
// point. Everything that places a model on Earth goes through here
// (`model/earthFrame.js`), and the Earth layer hands the result to Cesium
// (design/tracks/apps-t301/earth.md §2), so the conventions are Cesium's:
//
//  - ECEF: +X through the prime meridian at the equator, +Z through the north
//    pole, +Y completing a right-handed frame (90° east). Metres.
//  - ENU at a point: +X east, +Y north, +Z up along the ellipsoid normal, the
//    frame Cesium's `Transforms.eastNorthUpToFixedFrame` builds.
//  - Matrices are plain 16-element Arrays, column-major (three's and
//    Cesium's order). Plain Arrays because JS numbers are float64, and ECEF
//    coordinates (~6.4e6 m) need it: a Float32Array would quantise a position
//    to half a metre.
//
// Checked against Cesium 1.120 (`Cartesian3.fromDegrees`,
// `Transforms.eastNorthUpToFixedFrame`) in wgs84.test.js.


/** Semi-major axis, metres. */
export const WGS84_A = 6378137
/** Inverse flattening, the defining constant. */
const WGS84_INV_F = 298.257223563
/** Flattening. */
export const WGS84_F = 1 / WGS84_INV_F
/** First eccentricity squared. */
export const WGS84_E2 = WGS84_F * (2 - WGS84_F)
/** Semi-minor axis, metres. */
export const WGS84_B = WGS84_A * (1 - WGS84_F)

const HALF_TURN_DEG = 180
const DEG = Math.PI / HALF_TURN_DEG
// cos(latitude) below which the height is read off Z instead: within ~0.2 m
// of the pole axis.
const NEAR_POLE_COS = 1e-6


/**
 * @param {number} latDeg geodetic latitude, degrees north
 * @param {number} lonDeg longitude, degrees east
 * @param {number} [height] metres above the ellipsoid
 * @return {Array<number>} ECEF `[x, y, z]`, metres
 */
export function geodeticToEcef(latDeg, lonDeg, height = 0) {
  const lat = latDeg * DEG
  const lon = lonDeg * DEG
  const sinLat = Math.sin(lat)
  const cosLat = Math.cos(lat)
  // Prime vertical radius of curvature.
  const n = WGS84_A / Math.sqrt(1 - (WGS84_E2 * sinLat * sinLat))
  return [
    (n + height) * cosLat * Math.cos(lon),
    (n + height) * cosLat * Math.sin(lon),
    ((n * (1 - WGS84_E2)) + height) * sinLat,
  ]
}


/**
 * ECEF back to geodetic, by Bowring's method iterated to convergence. Used to
 * check round trips and to report where a frame landed; nothing on the
 * render path needs it.
 *
 * @param {Array<number>} ecef `[x, y, z]`, metres
 * @return {{lat: number, lon: number, height: number}} degrees, degrees, metres
 */
export function ecefToGeodetic([x, y, z]) {
  const p = Math.hypot(x, y)
  const lon = Math.atan2(y, x)
  // Start from the geocentric latitude and refine; three rounds reach
  // float64 precision anywhere above the Earth's centre.
  let lat = Math.atan2(z, p * (1 - WGS84_E2))
  let n = WGS84_A
  for (let i = 0; i < 5; i++) {
    const sinLat = Math.sin(lat)
    n = WGS84_A / Math.sqrt(1 - (WGS84_E2 * sinLat * sinLat))
    lat = Math.atan2(z + (WGS84_E2 * n * sinLat), p)
  }
  const sinLat = Math.sin(lat)
  const cosLat = Math.cos(lat)
  // Pick the better-conditioned height formula: near the poles p → 0.
  const height = Math.abs(cosLat) > NEAR_POLE_COS ?
    (p / cosLat) - n :
    (z / sinLat) - (n * (1 - WGS84_E2))
  return {lat: lat / DEG, lon: lon / DEG, height}
}


/**
 * The east, north and up unit vectors at a point, in ECEF. Up is the
 * ellipsoid normal, so it depends only on latitude and longitude.
 *
 * @param {number} latDeg
 * @param {number} lonDeg
 * @return {{east: Array<number>, north: Array<number>, up: Array<number>}}
 */
export function enuBasis(latDeg, lonDeg) {
  const lat = latDeg * DEG
  const lon = lonDeg * DEG
  const sinLat = Math.sin(lat)
  const cosLat = Math.cos(lat)
  const sinLon = Math.sin(lon)
  const cosLon = Math.cos(lon)
  return {
    east: [-sinLon, cosLon, 0],
    north: [-sinLat * cosLon, -sinLat * sinLon, cosLat],
    up: [cosLat * cosLon, cosLat * sinLon, sinLat],
  }
}


/**
 * The ENU frame at a point as a transform from ENU metres to ECEF metres:
 * `ecef = M * enu`. Column-major, like Cesium's
 * `Transforms.eastNorthUpToFixedFrame`.
 *
 * At the poles east is undefined; this follows Cesium in taking east along
 * +Y (longitude 90°) there, which falls out of the formulas at longitude 0.
 *
 * @param {number} latDeg
 * @param {number} lonDeg
 * @param {number} [height] metres above the ellipsoid
 * @return {Array<number>} 16-element column-major mat4
 */
export function enuToEcefMatrix(latDeg, lonDeg, height = 0) {
  const {east, north, up} = enuBasis(latDeg, lonDeg)
  const origin = geodeticToEcef(latDeg, lonDeg, height)
  return [
    ...east, 0,
    ...north, 0,
    ...up, 0,
    ...origin, 1,
  ]
}
