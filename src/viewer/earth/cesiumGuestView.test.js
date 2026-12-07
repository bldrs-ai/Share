/* eslint-disable no-magic-numbers */
import {Matrix4, PerspectiveCamera, Vector3} from 'three'
import {
  WGS84_RADII, cesiumFov, ecefViewMatrix, heightOverEllipsoid, monthBlendOf, nearFarOf, projectionFor,
  localNoonMs, subsolarDirection, viewOf,
} from './cesiumGuestView'


// host.js's world: km, y up; ECEF: m, z up.
const RENDER_TO_ECEF = new Matrix4().set(1000, 0, 0, 0, 0, 0, -1000, 0, 0, 1000, 0, 0, 0, 0, 0, 1)
const SUN = [0, -1, 0]


/**
 * @param {Array<number>} position In host.js's world, km
 * @param {number} [fov]
 * @return {object} A camera looking at the origin
 */
function cameraAt(position, fov = 45) {
  const camera = new PerspectiveCamera(fov, 1.6, 1, 1e6)
  camera.position.set(...position)
  camera.lookAt(new Vector3())
  camera.updateMatrixWorld()
  return camera
}


describe('cesiumGuestView', () => {
  it('gives Cesium the field across the wider side', () => {
    expect(cesiumFov(Math.PI / 4, 1)).toBeCloseTo(Math.PI / 4, 12)
    expect(cesiumFov(Math.PI / 4, 0.5)).toBeCloseTo(Math.PI / 4, 12)
    expect(Math.tan(cesiumFov(Math.PI / 4, 2) / 2)).toBeCloseTo(2 * Math.tan(Math.PI / 8), 12)
  })

  it('measures height over the ellipsoid along the ray', () => {
    expect(heightOverEllipsoid([WGS84_RADII[0] + 1000, 0, 0])).toBeCloseTo(1000, 6)
    expect(heightOverEllipsoid([0, 0, WGS84_RADII[2] + 500])).toBeCloseTo(500, 6)
  })

  it('turns a three.js camera into a view in ECEF metres', () => {
    const view = viewOf(cameraAt([20000, 0, 0]), RENDER_TO_ECEF, {size: [800, 500], sunDirection: SUN, month: 3})
    expect(view.position[0]).toBeCloseTo(2e7, 3)
    expect(view.direction.map((x) => +x.toFixed(9))).toEqual([-1, 0, 0])
    // three's y up is ECEF's z (the north pole).
    expect(view.up.map((x) => +x.toFixed(9))).toEqual([0, 0, 1])
    expect(view.size).toEqual([800, 500])
    expect(view.fovyRad).toBeCloseTo(Math.PI / 4, 12)
    expect(view.fov).toBeCloseTo(cesiumFov(Math.PI / 4, 1.6), 12)
    expect(view.heightM).toBeCloseTo(2e7 - WGS84_RADII[0], 3)
    expect(view.far).toBeGreaterThanOrEqual(5e8)
    expect(view.detail).toBe(1)
    expect(view.nearShare).toBe(0.02)
    expect(view.month).toBe(3)
    expect(view.sunDirection).toEqual(SUN)
  })

  it('builds the view matrix Cesium has for the view', () => {
    const view = viewOf(cameraAt([9000, 4000, -3000]), RENDER_TO_ECEF, {size: [640, 480], sunDirection: SUN})
    const m = new Matrix4().fromArray(ecefViewMatrix(view))
    // The camera at the eye's origin, looking down -z, up +y.
    const eye = new Vector3(...view.position).applyMatrix4(m)
    expect(eye.length()).toBeLessThan(1e-6)
    const ahead = new Vector3(...view.position).addScaledVector(new Vector3(...view.direction), 1000).applyMatrix4(m)
    expect(ahead.x).toBeCloseTo(0, 6)
    expect(ahead.y).toBeCloseTo(0, 6)
    expect(ahead.z).toBeCloseTo(-1000, 6)
    // The ECEF origin, Earth's centre, is straight ahead.
    const centre = new Vector3().applyMatrix4(m)
    expect(centre.z).toBeLessThan(0)
    expect(Math.hypot(centre.x, centre.y)).toBeLessThan(1e-3)
  })

  it('takes near and far from a projection, and keeps them for the view now', () => {
    const camera = new PerspectiveCamera(60, 2, 12.5, 4e7)
    const p = camera.projectionMatrix.elements
    const nf = nearFarOf(p)
    expect(nf.near).toBeCloseTo(12.5, 6)
    expect(nf.far / 4e7).toBeCloseTo(1, 6)
    const now = viewOf(cameraAt([20000, 0, 0], 30), RENDER_TO_ECEF, {size: [500, 500], sunDirection: SUN})
    const q = projectionFor(p, now)
    expect(q[5]).toBeCloseTo(1 / Math.tan(Math.PI / 12), 12)
    expect(q[0]).toBeCloseTo(q[5], 12)
    expect([q[10], q[11], q[14]]).toEqual([p[10], p[11], p[14]])
  })

  it('points the sunlight away from the subsolar point', () => {
    // The June solstice: the Sun over the Tropic of Cancer, so the light
    // travels south; at 12:00 UTC it's near the prime meridian.
    const june = subsolarDirection(Date.UTC(2026, 5, 21, 12))
    expect(Math.hypot(...june)).toBeCloseTo(1, 12)
    expect(Math.asin(-june[2]) * 180 / Math.PI).toBeCloseTo(23.44, 0)
    expect(Math.atan2(-june[1], -june[0]) * 180 / Math.PI).toBeCloseTo(0, -1)
    // The March equinox: over the equator.
    const march = subsolarDirection(Date.UTC(2026, 2, 20, 15))
    expect(Math.abs(march[2])).toBeLessThan(0.01)
  })

  it('blends the two months a date falls between', () => {
    const mid = monthBlendOf(Date.UTC(2026, 2, 16, 12))
    expect(mid.a).toBe(3)
    expect(mid.w).toBeCloseTo(0, 2)
    const early = monthBlendOf(Date.UTC(2026, 0, 1))
    expect([early.a, early.b]).toEqual([12, 1])
    expect(early.w).toBeGreaterThan(0.4)
  })

  describe('localNoonMs', () => {
    // Sarnen, where index.ifc is placed: about 8.25 degrees east.
    const SARNEN = 8.25 * (Math.PI / 180)

    it('lights a site by day at night: noon of the same local day, the sun overhead its meridian', () => {
      // 23:27 local in Sarnen, when the Earth under the model went black.
      const night = Date.UTC(2026, 11, 7, 22, 27)
      const noon = localNoonMs(night, SARNEN)
      expect(new Date(noon).toISOString().slice(0, 10)).toBe('2026-12-07')
      // The subsolar point is within the equation of time of the site's meridian.
      const toSun = subsolarDirection(noon).map((x) => -x)
      const sunLng = Math.atan2(toSun[1], toSun[0])
      expect(Math.abs(sunLng - SARNEN)).toBeLessThan(5 * (Math.PI / 180))
    })

    it('keeps the local date across UTC midnight, east and west', () => {
      // 00:30 local on the 8th, east of Greenwich, is still the 7th in UTC.
      const early = Date.UTC(2026, 11, 7, 23, 58)
      expect(new Date(localNoonMs(early, SARNEN)).toISOString().slice(0, 10)).toBe('2026-12-08')
      // 20:00 local on the 7th in New York is the 8th in UTC.
      const nyc = -74 * (Math.PI / 180)
      expect(new Date(localNoonMs(Date.UTC(2026, 11, 8, 1), nyc)).toISOString().slice(0, 10)).toBe('2026-12-07')
    })

    it('is the same all local day long, so a still view settles', () => {
      const a = localNoonMs(Date.UTC(2026, 11, 7, 8), SARNEN)
      const b = localNoonMs(Date.UTC(2026, 11, 7, 20), SARNEN)
      expect(a).toBe(b)
    })
  })
})
