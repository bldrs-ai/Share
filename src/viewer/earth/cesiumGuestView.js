// The Cesium guest page's views from a three.js camera (celestiary's
// design/CesiumGuestAPI.md; copied from its examples/cesium-guest-host/, where
// the guest's own tests keep it honest against the page):
// the arithmetic a host needs, with no DOM and no GL.  three only for its
// Vector3; the matrices are plain arrays, column-major, as WebGL takes them.

import {MathUtils, Vector3} from 'three'


const WGS84_A = 6378137
const WGS84_B = 6356752.314245179
/** WGS84's radii, metres: Earth's ellipsoid in the guest's Cesium. */
export const WGS84_RADII = Object.freeze([WGS84_A, WGS84_A, WGS84_B])
const DEG = MathUtils.DEG2RAD
const MONTHS = 12
/** Cesium's default far plane, metres (cesiumBody.js DEFAULT_FAR). */
export const DEFAULT_FAR = 5e8
/**
 * The near plane's share of the camera's height over the highest ground, for
 * a host that corrects late frames (design/CesiumGuest.md, "A hole round the
 * point below"): celestiary's NEAR_SHARE.
 */
export const NEAR_SHARE = 0.02
// Earth's highest ground over the ellipsoid, metres, with a margin past the
// terrain for the far plane (bodies.js terrainTopM, shellScale).
const SHELL_SCALE = 1.01


/**
 * Cesium's field of view spans the wider side of the frame; three's is
 * vertical.
 *
 * @param {number} fovyRad
 * @param {number} aspect width / height
 * @return {number} radians
 */
export function cesiumFov(fovyRad, aspect) {
  return aspect > 1 ? 2 * Math.atan(Math.tan(fovyRad / 2) * aspect) : fovyRad
}


/**
 * The height of an ECEF point over the ellipsoid along its ray from the
 * centre (as celestiary's frames.ellipsoidCameraPosition takes it).
 *
 * @param {Array<number>} p ECEF metres
 * @param {Array<number>} [radii]
 * @return {number} metres
 */
export function heightOverEllipsoid(p, radii = WGS84_RADII) {
  const r = Math.hypot(p[0], p[1], p[2])
  if (r === 0) {
    return -radii[0]
  }
  const surface = 1 / Math.hypot(p[0] / r / radii[0], p[1] / r / radii[1], p[2] / r / radii[2])
  return r - surface
}


const _p = new Vector3()
const _d = new Vector3()
const _u = new Vector3()


/**
 * A `cesium:view`'s view (protocol.d.ts CesiumView) for a three.js camera.
 *
 * @param {object} camera A three.js PerspectiveCamera, its matrixWorld current
 * @param {object} renderToEcef A three.js Matrix4 from the host's world to
 *   ECEF metres: a rotation, a translation and a uniform scale
 * @param {object} opts
 * @param {Array<number>} opts.size [width, height] of the frame, CSS pixels
 * @param {Array<number>} opts.sunDirection The light's travel direction, ECEF (subsolarDirection)
 * @param {number} [opts.month] 1-12
 * @param {object} [opts.monthBlend] {a, b, w}
 * @param {number} [opts.detail] 1 or more
 * @param {?number} [opts.nearShare] NEAR_SHARE when the host corrects late frames; null for Cesium's own
 * @param {Array<number>} [opts.radii] The body's ellipsoid
 * @return {object} The view
 */
export function viewOf(camera, renderToEcef, {size, sunDirection, month, monthBlend, detail = 1,
  nearShare = NEAR_SHARE, radii = WGS84_RADII}) {
  _p.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(renderToEcef)
  // A camera looks down its local -Z, its up its local +Y.
  _d.set(0, 0, -1).transformDirection(camera.matrixWorld).transformDirection(renderToEcef)
  _u.set(0, 1, 0).transformDirection(camera.matrixWorld).transformDirection(renderToEcef)
  const position = [_p.x, _p.y, _p.z]
  const fovyRad = camera.fov * DEG
  const view = {
    position,
    direction: [_d.x, _d.y, _d.z],
    up: [_u.x, _u.y, _u.z],
    fov: cesiumFov(fovyRad, size[0] / Math.max(1, size[1])),
    size: [Math.max(1, Math.round(size[0])), Math.max(1, Math.round(size[1]))],
    sunDirection: [...sunDirection],
    fovyRad,
    heightM: heightOverEllipsoid(position, radii),
    // Past the body from anywhere: Cesium's default clips it from beyond ~80 radii.
    far: Math.max(DEFAULT_FAR, Math.hypot(...position) + (2 * SHELL_SCALE * Math.max(...radii))),
    detail,
    nearShare,
  }
  if (month !== undefined) {
    view.month = month
  }
  if (monthBlend) {
    view.monthBlend = monthBlend
  }
  return view
}


/**
 * The view matrix Cesium has for a view (Matrix4.computeView of its camera:
 * unit direction and up, right their cross), ECEF → eye, column-major: what a
 * late frame is corrected to.
 *
 * @param {object} view A CesiumView
 * @return {Array<number>}
 */
export function ecefViewMatrix(view) {
  const p = view.position
  const d = unit(view.direction)
  const u = unit(view.up)
  const r = unit([(d[1] * u[2]) - (d[2] * u[1]), (d[2] * u[0]) - (d[0] * u[2]), (d[0] * u[1]) - (d[1] * u[0])])
  return [r[0], u[0], -d[0], 0, r[1], u[1], -d[1], 0, r[2], u[2], -d[2], 0,
    -dot(r, p), -dot(u, p), dot(d, p), 1]
}


/**
 * A frame's projection for a view now: the frame's near and far (Cesium's, its
 * z row) with the view's field and aspect.  After a resize the copy to the
 * screen stretches the frame to the new size, which keeps clip space, so the
 * correction lands in this one (celestiary's CesiumLayers._ecefProjection).
 *
 * @param {Array<number>|Float32Array} projection The frame-end's projectionMatrix
 * @param {object} view The CesiumView now
 * @return {Array<number>}
 */
export function projectionFor(projection, view) {
  const y = 1 / Math.tan(view.fovyRad / 2)
  const p = Array.from(projection)
  p[0] = y / (view.size[0] / Math.max(1, view.size[1]))
  p[5] = y
  return p
}


/**
 * A frame's near and far, from its projection (a perspective one, column-major).
 *
 * @param {Array<number>|Float32Array} p
 * @return {?{near: number, far: number}}
 */
export function nearFarOf(p) {
  const near = p[14] / (p[10] - 1)
  const far = p[14] / (p[10] + 1)
  return near > 0 && far > near ? {near, far} : null
}


/**
 * The direction the Sun's light travels at a time, ECEF, from the subsolar
 * point: a low-precision solar position (about a degree), for a host with no
 * ephemeris of its own.
 *
 * @param {number} ms Unix time, ms
 * @return {Array<number>} Unit ECEF
 */
export function subsolarDirection(ms) {
  // The Astronomical Almanac's low-precision formulas (section C), whose
  // coefficients are the point: named, they'd read worse.
  /* eslint-disable no-magic-numbers */
  // Days from J2000.0.
  const n = (ms / 864e5) - 10957.5
  const rad = Math.PI / 180
  const meanLong = (280.460 + (0.9856474 * n)) * rad
  const meanAnom = (357.528 + (0.9856003 * n)) * rad
  const eclLong = meanLong + (((1.915 * Math.sin(meanAnom)) + (0.020 * Math.sin(2 * meanAnom))) * rad)
  const obliquity = (23.439 - (0.0000004 * n)) * rad
  const ra = Math.atan2(Math.cos(obliquity) * Math.sin(eclLong), Math.cos(eclLong))
  const dec = Math.asin(Math.sin(obliquity) * Math.sin(eclLong))
  // Greenwich mean sidereal time.
  const gmst = (280.46061837 + (360.98564736629 * n)) * rad
  /* eslint-enable no-magic-numbers */
  const lng = ra - gmst
  const toSun = [Math.cos(dec) * Math.cos(lng), Math.cos(dec) * Math.sin(lng), Math.sin(dec)]
  return toSun.map((x) => -x)
}


/**
 * Mean solar noon at a longitude on the local day a time falls in: when the
 * sun is highest there, to within the equation of time (a quarter hour at
 * most, about 4 degrees of the sun's travel).
 *
 * The Earth under a model is lit at this time, not the clock's (EarthPass#render):
 * a building is looked at by day whatever the hour, so the real clock left a
 * European model on the night side every evening, the Earth black under it.
 * The date still sets the sun's height, so the season shows.
 *
 * @param {number} ms Unix time, ms
 * @param {number} lngRad East longitude, radians
 * @return {number} Unix time of that local day's mean solar noon, ms
 */
export function localNoonMs(ms, lngRad) {
  const offsetMs = (lngRad / (2 * Math.PI)) * DAY_MS
  const localDayStart = Math.floor((ms + offsetMs) / DAY_MS) * DAY_MS
  return localDayStart + (DAY_MS / 2) - offsetMs
}


const DAY_MS = 864e5


/**
 * The two months a time falls between, and the later one's share, as
 * celestiary blends Earth's monthly imagery (monthly.js): each month's
 * imagery is its middle's.
 *
 * @param {number} ms Unix time, ms
 * @return {{a: number, b: number, w: number}}
 */
export function monthBlendOf(ms) {
  const d = new Date(ms)
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth()
  const middle = (month) => (Date.UTC(y, month, 1) + Date.UTC(y, month + 1, 1)) / 2
  const first = ms >= middle(m) ? m : m - 1
  const from = middle(first)
  const w = (ms - from) / (middle(first + 1) - from)
  const monthNumber = (month) => (((month % MONTHS) + MONTHS) % MONTHS) + 1
  return {a: monthNumber(first), b: monthNumber(first + 1), w}
}


/**
 * @param {Array<number>} v
 * @return {Array<number>}
 */
function unit(v) {
  const n = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / n, v[1] / n, v[2] / n]
}


/**
 * @param {Array<number>} a
 * @param {Array<number>} b
 * @return {number}
 */
function dot(a, b) {
  return (a[0] * b[0]) + (a[1] * b[1]) + (a[2] * b[2])
}
