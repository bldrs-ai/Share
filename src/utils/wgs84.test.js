/* eslint-disable no-magic-numbers */
import {
  WGS84_A,
  WGS84_B,
  ecefToGeodetic,
  enuBasis,
  enuToEcefMatrix,
  geodeticToEcef,
} from './wgs84'


// Expected values computed with Cesium 1.120's `Cartesian3.fromDegrees` and
// `Transforms.eastNorthUpToFixedFrame`, the frame the Earth layer hands to
// Cesium, so these tests check agreement with the renderer it must line up
// with, not just self-consistency.
const CESIUM = [
  {lat: 0, lon: 0, h: 0, ecef: [6378137, 0, 0],
    enu: [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 6378137, 0, 0, 1]},
  {lat: 90, lon: 0, h: 0, ecef: [3.9186209248144716e-10, 0, 6356752.314245179],
    enu: [0, 1, 0, 0, -1, 0, 6.123233995736766e-17, 0, 6.123233995736766e-17, 0, 1, 0,
      3.9186209248144716e-10, 0, 6356752.314245179, 1]},
  // index.ifc's IfcSite (46°54' N, 8°15' E).
  {lat: 46.9, lon: 8.25, h: 0, ecef: [4320631.44331965, 626461.7447279339, 4634175.9308974715],
    enu: [-0.1434926219911793, 0.9896513868196701, 0, 0,
      -0.7226061096611353, -0.10477289955136052, 0.683273773680799, 0,
      0.6762028377007123, 0.0980447453232655, 0.7301622766207524, 0,
      4320631.44331965, 626461.7447279339, 4634175.9308974715, 1]},
  {lat: 46.9, lon: 8.25, h: 500, ecef: [4320969.5447385, 626510.7671005955, 4634541.0120357815],
    enu: [-0.14349262199117932, 0.9896513868196702, 0, 0,
      -0.7226062875645174, -0.10477292534612331, 0.6832735815810836, 0,
      0.6762026475889625, 0.09804471775837365, 0.7301624563844393, 0,
      4320969.5447385, 626510.7671005955, 4634541.0120357815, 1]},
  {lat: -33.868, lon: 151.208, h: 30, ecef: [-4646058.50863395, 2553347.5717830393, -3534315.4270947296],
    enu: [-0.48163131391150316, -0.8763739370039931, 0, 0,
      -0.4883869540179784, 0.26840420558951883, 0.8303236510944996, 0,
      -0.7276740070972167, 0.3999098710484404, -0.5572814678715772, 0,
      -4646058.50863395, 2553347.5717830393, -3534315.4270947296, 1]},
  {lat: 40.756, lon: -73.985, h: 10, ecef: [1334842.5825352266, -4650553.872030782, 4141941.891426919],
    enu: [0.9611895013062169, 0.2758890040916926, 0, 0,
      -0.1801111249529567, 0.6275020744056072, 0.7574966199824527, 0,
      0.2089849880897822, -0.7280977984020786, 0.6528390848556479, 0,
      1334842.5825352266, -4650553.872030782, 4141941.891426919, 1]},
]

// A millimetre in ECEF, and a microradian on a unit axis. Cesium takes up at
// a raised point from the surface normal under it; this module takes the
// geodetic normal, which agrees to ~3e-7 at 500 m.
const MM = 1e-3
const AXIS_EPS = 1e-6


describe('geodeticToEcef', () => {
  it.each(CESIUM)('matches Cesium at $lat, $lon, $h m', ({lat, lon, h, ecef}) => {
    const got = geodeticToEcef(lat, lon, h)
    got.forEach((v, i) => expect(Math.abs(v - ecef[i])).toBeLessThan(MM))
  })

  it('puts the equator at the semi-major axis and the pole at the semi-minor', () => {
    expect(geodeticToEcef(0, 90)[1]).toBeCloseTo(WGS84_A, 6)
    expect(geodeticToEcef(-90, 0)[2]).toBeCloseTo(-WGS84_B, 6)
  })
})


describe('ecefToGeodetic', () => {
  it.each(CESIUM)('round-trips $lat, $lon, $h m', ({lat, lon, h}) => {
    const back = ecefToGeodetic(geodeticToEcef(lat, lon, h))
    expect(back.lat).toBeCloseTo(lat, 9)
    expect(back.height).toBeCloseTo(h, 4)
    // Longitude is undefined at the pole; everywhere else it must come back.
    if (Math.abs(lat) < 90) {
      expect(back.lon).toBeCloseTo(lon, 9)
    }
  })

  it('handles a point far above the surface (a camera in orbit)', () => {
    const back = ecefToGeodetic(geodeticToEcef(12.5, -70, 400000))
    expect(back.lat).toBeCloseTo(12.5, 8)
    expect(back.lon).toBeCloseTo(-70, 8)
    expect(back.height).toBeCloseTo(400000, 3)
  })
})


describe('enuToEcefMatrix', () => {
  it.each(CESIUM)('matches Cesium\'s eastNorthUpToFixedFrame at $lat, $lon, $h m', ({lat, lon, h, enu}) => {
    const got = enuToEcefMatrix(lat, lon, h)
    expect(got).toHaveLength(16)
    for (let i = 0; i < 16; i++) {
      // Translation in metres, the rotation as unit vectors.
      const tolerance = (i >= 12 && i < 15) ? MM : AXIS_EPS
      expect(Math.abs(got[i] - enu[i])).toBeLessThan(tolerance)
    }
  })

  it('is a proper rotation: orthonormal and right-handed', () => {
    const {east, north, up} = enuBasis(46.9, 8.25)
    const dot = (a, b) => a.reduce((s, v, i) => s + (v * b[i]), 0)
    const cross = (a, b) => [
      (a[1] * b[2]) - (a[2] * b[1]),
      (a[2] * b[0]) - (a[0] * b[2]),
      (a[0] * b[1]) - (a[1] * b[0]),
    ]
    expect(dot(east, north)).toBeCloseTo(0, 12)
    expect(dot(north, up)).toBeCloseTo(0, 12)
    expect(dot(east, east)).toBeCloseTo(1, 12)
    // east × north = up: a mirrored frame would put models inside out.
    cross(east, north).forEach((v, i) => expect(v).toBeCloseTo(up[i], 12))
  })
})
