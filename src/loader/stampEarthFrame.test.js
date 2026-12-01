/* eslint-disable no-magic-numbers */
import {Matrix4} from 'three'
import {stampEarthFrame} from './ShareIfcLoader'
import {EARTH_FRAME_KEY} from '../model/earthFrame'


// The load-time half of Share#2412: the stamp reads the IfcSite reference
// (from the worker facade's summary, or the main-thread engine), scales its
// elevation by the file's unit, stamps userData.earthFrame and reports where
// the model is to the user only.

// conway's NormalizeMat scaled to millimetres: a millimetre IFC's stamp.
const MM_STAMP = new Matrix4().makeScale(0.001, 0.001, 0.001)
  .multiply(new Matrix4().fromArray([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1])).toArray()

const SITE = {RefLatitude: [46, 54, 0, 0], RefLongitude: [8, 15, 0, 0], RefElevation: 432000, trueNorth: [0, 1]}


/**
 * @return {{line: Function}} a LoadReporter stand-in
 */
function makeReport() {
  return {line: jest.fn()}
}


describe('loader/ShareIfcLoader#stampEarthFrame', () => {
  it('stamps the place from the worker facade\'s summary, elevation in metres', async () => {
    const model = {userData: {appliedCoordination: MM_STAMP}}
    const report = makeReport()
    const frame = await stampEarthFrame(model, {GetIfcSiteReference: () => SITE}, 0, report)

    expect(frame.lat).toBeCloseTo(46.9, 12)
    expect(model.userData[EARTH_FRAME_KEY]).toMatchObject({lon: expect.closeTo(8.25, 12), source: 'ifcSite'})
    expect(model.userData[EARTH_FRAME_KEY].height).toBeCloseTo(432, 9)
  })

  it('shows the coordinates to the user, but not to Sentry or the console', async () => {
    const report = makeReport()
    await stampEarthFrame({userData: {appliedCoordination: MM_STAMP}}, {GetIfcSiteReference: () => SITE}, 0, report)

    expect(report.line).toHaveBeenCalledTimes(1)
    const [shown, {sentryLine, echo}] = report.line.mock.calls[0]
    expect(shown).toBe('Location: 46.9000° N, 8.2500° E, 432 m (ifcSite)')
    expect(sentryLine).toBe('Location: from ifcSite')
    expect(sentryLine).not.toMatch(/\d/)
    expect(echo).toBe(false)
  })

  it('reads the main-thread engine directly when there is no facade method', async () => {
    const api = {
      GetLineIDsWithType: () => [5],
      GetLine: () => ({RefLatitude: [-33, -52, 0], RefLongitude: [151, 12, 0]}),
    }
    const model = {userData: {}}
    await stampEarthFrame(model, api, 0, makeReport())
    expect(model.userData[EARTH_FRAME_KEY].lat).toBeCloseTo(-(33 + (52 / 60)), 12)
  })

  it('says why, and stamps nothing, for a model with no usable location', async () => {
    const report = makeReport()
    const model = {userData: {}}
    const frame = await stampEarthFrame(model, {GetIfcSiteReference: () => ({
      RefLatitude: [0, 0, 0, 0], RefLongitude: [0, 0, 0, 0],
    })}, 0, report)

    expect(frame).toBeNull()
    expect(EARTH_FRAME_KEY in model.userData).toBe(false)
    expect(report.line.mock.calls[0][0]).toBe('Location: IfcSite location left at 0°, 0°')

    await stampEarthFrame(model, {GetIfcSiteReference: () => null}, 0, report)
    expect(report.line.mock.calls[1][0]).toBe('Location: no IfcSite location')
  })

  it('never throws out of a successful parse', async () => {
    const model = {userData: {}}
    await expect(stampEarthFrame(model, {
      GetIfcSiteReference: () => {
        throw new Error('worker gone')
      },
    }, 0, makeReport())).resolves.toBeNull()
    expect(EARTH_FRAME_KEY in model.userData).toBe(false)
  })
})
