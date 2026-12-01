/* eslint-disable no-magic-numbers */
import {Matrix4, Vector3} from 'three'
import {enuBasis, geodeticToEcef} from '../utils/wgs84'
import {
  NO_FRAME,
  compoundAngleToDegrees,
  earthFrameFromIfcSite,
  metresPerUnitFromStamp,
  normalizeTrueNorth,
  renderToEcefMatrix,
} from './earthFrame'


// conway's NormalizeMat (compat/web-ifc/ifc_api.ts), column-major: the
// Z-up → Y-up change of basis every IFC load's appliedCoordination carries.
const NORMALIZE = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]

// index.ifc's IfcSite: RefLatitude (46,54,0,0), RefLongitude (8,15,0,0),
// RefElevation 0.
const INDEX_SITE = {RefLatitude: [46, 54, 0, 0], RefLongitude: [8, 15, 0, 0], RefElevation: 0}

const MM = 1e-3


/**
 * @param {Matrix4} m
 * @param {Array<number>} p render-frame point
 * @return {Array<number>} ECEF
 */
function apply(m, p) {
  return new Vector3(...p).applyMatrix4(m).toArray()
}


/**
 * Expect two ECEF points to agree to a millimetre.
 *
 * @param {Array<number>} got
 * @param {Array<number>} want
 */
function expectNear(got, want) {
  got.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(MM))
}


/**
 * @param {Array<number>} origin
 * @param {Array<number>} dir
 * @param {number} metres
 * @return {Array<number>}
 */
function along(origin, dir, metres) {
  return origin.map((v, i) => v + (dir[i] * metres))
}


describe('compoundAngleToDegrees', () => {
  it('reads degrees, minutes, seconds and millionths', () => {
    expect(compoundAngleToDegrees([46, 54, 0, 0])).toBeCloseTo(46.9, 12)
    expect(compoundAngleToDegrees([8, 15, 0])).toBeCloseTo(8.25, 12)
    expect(compoundAngleToDegrees([40, 44, 54, 360000])).toBeCloseTo(40 + (44 / 60) + (54.36 / 3600), 12)
  })

  it('keeps the sign every component carries (south, west)', () => {
    expect(compoundAngleToDegrees([-33, -52, -4, 0])).toBeCloseTo(-(33 + (52 / 60) + (4 / 3600)), 12)
  })

  it('accepts the engine\'s {value} wrappers and plain degrees', () => {
    expect(compoundAngleToDegrees([{value: 46}, {value: 54}, {value: 0}])).toBeCloseTo(46.9, 12)
    expect(compoundAngleToDegrees(12.5)).toBe(12.5)
  })

  it('refuses what is not an angle', () => {
    expect(compoundAngleToDegrees(null)).toBeNull()
    expect(compoundAngleToDegrees([1, 2])).toBeNull()
    expect(compoundAngleToDegrees([1, null, 3])).toBeNull()
    expect(compoundAngleToDegrees(NaN)).toBeNull()
  })
})


describe('earthFrameFromIfcSite', () => {
  it('places index.ifc in central Switzerland', () => {
    const {frame, reason} = earthFrameFromIfcSite(INDEX_SITE)
    expect(reason).toBeNull()
    expect(frame.lat).toBeCloseTo(46.9, 12)
    expect(frame.lon).toBeCloseTo(8.25, 12)
    expect(frame.height).toBe(0)
    expect(frame.trueNorth).toEqual([0, 1])
    expect(frame.source).toBe('ifcSite')
  })

  it('takes RefElevation as the height and TrueNorth as north', () => {
    const {frame} = earthFrameFromIfcSite({...INDEX_SITE, RefElevation: {value: 432}}, {trueNorth: [3, 4, 0]})
    expect(frame.height).toBe(432)
    expect(frame.trueNorth[0]).toBeCloseTo(0.6, 12)
    expect(frame.trueNorth[1]).toBeCloseTo(0.8, 12)
  })

  it('reads RefElevation in the file\'s unit: a millimetre site at 432 m', () => {
    const mmStamp = new Matrix4().makeScale(0.001, 0.001, 0.001).multiply(new Matrix4().fromArray(NORMALIZE))
    const metresPerUnit = metresPerUnitFromStamp({appliedCoordination: mmStamp.toArray()})
    expect(metresPerUnit).toBeCloseTo(0.001, 12)
    const {frame} = earthFrameFromIfcSite({...INDEX_SITE, RefElevation: 432000}, {metresPerUnit})
    expect(frame.height).toBeCloseTo(432, 9)
  })

  it('says why there is no frame', () => {
    expect(earthFrameFromIfcSite(null).reason).toBe(NO_FRAME.MISSING)
    expect(earthFrameFromIfcSite({RefLatitude: [46, 54, 0]}).reason).toBe(NO_FRAME.MISSING)
    expect(earthFrameFromIfcSite({RefLatitude: 'north', RefLongitude: [8, 15, 0]}).reason)
      .toBe(NO_FRAME.MALFORMED)
    expect(earthFrameFromIfcSite({RefLatitude: [95, 0, 0], RefLongitude: [8, 15, 0]}).reason)
      .toBe(NO_FRAME.OUT_OF_RANGE)
    // An exporter's zero default, not a place.
    expect(earthFrameFromIfcSite({RefLatitude: [0, 0, 0, 0], RefLongitude: [0, 0, 0, 0]}).reason)
      .toBe(NO_FRAME.NULL_ISLAND)
  })
})


describe('normalizeTrueNorth', () => {
  it('defaults to the model\'s +Y and normalizes what it is given', () => {
    expect(normalizeTrueNorth(undefined)).toEqual([0, 1])
    expect(normalizeTrueNorth([0, 0])).toEqual([0, 1])
    expect(normalizeTrueNorth([2, 0, 0])).toEqual([1, 0])
  })
})


describe('renderToEcefMatrix', () => {
  const {frame} = earthFrameFromIfcSite(INDEX_SITE)
  const origin = geodeticToEcef(46.9, 8.25, 0)
  const {east, north, up} = enuBasis(46.9, 8.25)

  it('maps a plain IFC load\'s axes to east, north and up at the site', () => {
    const m = renderToEcefMatrix(frame, {appliedCoordination: NORMALIZE})
    expectNear(apply(m, [0, 0, 0]), origin)
    // Render +X is world +X: east, with TrueNorth absent.
    expectNear(apply(m, [10, 0, 0]), along(origin, east, 10))
    // Render -Z is world +Y: north.
    expectNear(apply(m, [0, 0, -10]), along(origin, north, 10))
    // Render +Y is world +Z: up.
    expectNear(apply(m, [0, 10, 0]), along(origin, up, 10))
  })

  it('undoes the unit scale: a millimetre IFC still lands in metres', () => {
    const mm = new Matrix4().makeScale(0.001, 0.001, 0.001).multiply(new Matrix4().fromArray(NORMALIZE))
    const m = renderToEcefMatrix(frame, {appliedCoordination: mm.toArray()})
    expectNear(apply(m, [10, 0, 0]), along(origin, east, 10))
  })

  it('undoes conway\'s anchor: the render origin is the anchor in the world', () => {
    // A = NormalizeMat · translate(-anchor), anchor = world (100, 200, 0).
    const a = new Matrix4().fromArray(NORMALIZE).multiply(new Matrix4().makeTranslation(-100, -200, 0))
    const m = renderToEcefMatrix(frame, {appliedCoordination: a.toArray()})
    expectNear(apply(m, [0, 0, 0]), along(along(origin, east, 100), north, 200))
  })

  it('undoes Share\'s backstop offset, applied outside the engine frame', () => {
    const m = renderToEcefMatrix(frame, {appliedCoordination: NORMALIZE, coordinationOffset: [5, 0, 0]})
    // rendered = A·world − offset, so render origin is world (5, 0, 0).
    expectNear(apply(m, [0, 0, 0]), along(origin, east, 5))
  })

  it('turns the model so true north is north', () => {
    // TrueNorth along the model's +X: model +X is north, model +Y is west.
    const turned = earthFrameFromIfcSite(INDEX_SITE, {trueNorth: [1, 0]}).frame
    const m = renderToEcefMatrix(turned, {appliedCoordination: NORMALIZE})
    expectNear(apply(m, [10, 0, 0]), along(origin, north, 10))
    expectNear(apply(m, [0, 0, -10]), along(origin, east, -10))
  })

  it('takes an unstamped render frame as Y-up metres, like three\'s loaders deliver', () => {
    const m = renderToEcefMatrix(frame, {})
    expectNear(apply(m, [10, 0, 0]), along(origin, east, 10))
    expectNear(apply(m, [0, 10, 0]), along(origin, up, 10))
  })

  it('treats a singular stamp as no stamp rather than producing NaN', () => {
    const zeros = new Array(16).fill(0)
    const m = renderToEcefMatrix(frame, {appliedCoordination: zeros})
    expect(m.elements.every(Number.isFinite)).toBe(true)
    expectNear(apply(m, [10, 0, 0]), along(origin, east, 10))
    expect(metresPerUnitFromStamp({appliedCoordination: zeros})).toBe(1)
  })

  it('ignores a malformed stamp rather than producing NaN', () => {
    const m = renderToEcefMatrix(frame, {appliedCoordination: [1, 2, 3], coordinationOffset: [null, 0, 0]})
    expect(m.elements.every(Number.isFinite)).toBe(true)
    expectNear(apply(m, [0, 0, 0]), origin)
  })
})
