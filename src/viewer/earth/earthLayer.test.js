/* eslint-disable no-magic-numbers */
import {Group, Matrix4, PerspectiveCamera, Vector3} from 'three'
import {EARTH_FRAME_KEY, renderToEcefMatrix} from '../../model/earthFrame'
import {geodeticToEcef} from '../../utils/wgs84'
import {RenderPass} from 'postprocessing'
import {GuestFailure} from './cesiumGuestHost'
import {
  canShowEarth,
  earthLayerFor,
  earthPassIndex,
  guestTiles,
  reportGuestFailure,
  resetGuestFailureReportsForTest,
} from './earthLayer'


// The URL's flags: `earth` on, no kill switch, unless a test says otherwise.
const mockIsFeatureEnabled = jest.fn((name) => name === 'earth')
jest.mock('../../FeatureFlags', () => ({
  isFeatureEnabled: (name) => mockIsFeatureEnabled(name),
}))
const mockCaptureException = jest.fn()
jest.mock('@sentry/react', () => ({
  captureException: (...args) => mockCaptureException(...args),
}))
const mockRequestPaint = jest.fn()
jest.mock('../three/renderDemand', () => ({
  requestPaint: () => mockRequestPaint(),
}))
// The guest page is a cross-origin iframe; its host is checked against
// celestiary's example host in the browser, not here. GuestFailure is the
// real one (jest.requireActual), so the reporter's closed set is the host's.
const mockHost = {
  setCamera: jest.fn(), setPaused: jest.fn(), drain: jest.fn(() => false), dispose: jest.fn(),
  heightAt: jest.fn(() => Promise.resolve(null)),
}
const mockCreateHost = jest.fn(() => mockHost)
jest.mock('./cesiumGuestHost', () => ({
  GuestFailure: jest.requireActual('./cesiumGuestHost').GuestFailure,
  createCesiumGuestHost: (opts) => mockCreateHost(opts),
}))


// Zürich, as an IfcSite would give it.
const FRAME = {lat: 47.3769, lon: 8.5417, height: 408, trueNorth: [0, 1], source: 'ifcSite'}


/** @return {object} a model root with an Earth frame and no stamp */
function locatedModel() {
  const model = new Group()
  model.userData[EARTH_FRAME_KEY] = FRAME
  return model
}


/** @return {object} the parts of a ShareViewer the layer touches */
function fakeViewer() {
  const toneMappingPass = {name: 'tone'}
  const passes = [{name: 'render'}, {name: 'ao'}, toneMappingPass]
  const composer = {
    passes,
    addPass: jest.fn((pass, at) => passes.splice(at, 0, pass)),
    removePass: jest.fn((pass) => passes.splice(passes.indexOf(pass), 1)),
  }
  const canvas = document.createElement('canvas')
  document.body.appendChild(canvas)
  return {
    context: {
      getRenderer: () => ({domElement: canvas}),
      getCamera: () => new PerspectiveCamera(),
    },
    postProcessor: {getComposer: composer, _toneMappingPass: toneMappingPass},
  }
}


describe('viewer/earth/earthLayer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsFeatureEnabled.mockImplementation((name) => name === 'earth')
    resetGuestFailureReportsForTest()
  })

  it('shows the Earth only for a located model, behind the flag, with the look on', () => {
    const viewer = fakeViewer()
    expect(canShowEarth(viewer, locatedModel())).toBe(true)
    expect(canShowEarth(viewer, new Group())).toBe(false)
    expect(canShowEarth({...viewer, postProcessor: {getComposer: {}, _toneMappingPass: null}}, locatedModel()))
      .toBe(false)
    mockIsFeatureEnabled.mockReturnValue(false)
    expect(canShowEarth(viewer, locatedModel())).toBe(false)
    expect(earthLayerFor(viewer, locatedModel())).toBeNull()
    expect(mockCreateHost).not.toHaveBeenCalled()
  })

  it('makes no guest page under ?feature=disableEarth, even with ?feature=earth', () => {
    mockIsFeatureEnabled.mockImplementation((name) => name === 'earth' || name === 'disableEarth')
    expect(canShowEarth(fakeViewer(), locatedModel())).toBe(false)
    expect(earthLayerFor(fakeViewer(), locatedModel())).toBeNull()
    expect(mockCreateHost).not.toHaveBeenCalled()
  })

  it('composes before tone mapping, on the free tiles, and comes out at dispose', () => {
    const viewer = fakeViewer()
    const passes = viewer.postProcessor.getComposer.passes
    const layer = earthLayerFor(viewer, locatedModel())
    expect(passes.map((p) => p.name)).toEqual(['render', 'ao', 'EarthPass', 'tone'])
    const opts = mockCreateHost.mock.calls[0][0]
    expect(opts.tiles).toBe('free')
    // A guest frame asks for a paint: render on demand paints nothing else.
    opts.onFrame()
    expect(mockRequestPaint).toHaveBeenCalled()
    layer.dispose()
    expect(passes.map((p) => p.name)).toEqual(['render', 'ao', 'tone'])
    expect(mockHost.dispose).toHaveBeenCalledTimes(1)
  })

  it('starts hidden when asked, hides and shows by its pass, and hands on the guest\'s credits', () => {
    const onCredits = jest.fn()
    const layer = earthLayerFor(fakeViewer(), locatedModel(), {shown: false, onCredits})
    expect(layer.shown).toBe(false)
    expect(layer.pass.enabled).toBe(false)
    // Hidden from the start: the guest is sent no views.
    expect(mockHost.setPaused).toHaveBeenLastCalledWith(true)
    layer.setShown(true)
    expect(layer.pass.enabled).toBe(true)
    expect(mockHost.setPaused).toHaveBeenLastCalledWith(false)
    expect(mockRequestPaint).toHaveBeenCalled()
    const credits = [{text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright'}]
    mockCreateHost.mock.calls[0][0].onCredits(credits)
    expect(layer.credits).toBe(credits)
    expect(onCredits).toHaveBeenCalledWith(layer)
  })

  it('tells the viewer once the guest page fails, so it can drop the layer', () => {
    const onFailed = jest.fn()
    const layer = earthLayerFor(fakeViewer(), locatedModel(), {onFailed})
    expect(onFailed).not.toHaveBeenCalled()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    mockCreateHost.mock.calls[0][0].onError(new Error('no answer'))
    expect(onFailed).toHaveBeenCalledWith(layer)
    expect(console.warn).toHaveBeenCalledWith('Earth layer:', expect.any(Error))
    console.warn.mockRestore()
  })

  it('reports a failed guest to Sentry by its condition alone, once per page', () => {
    const report = jest.fn()
    earthLayerFor(fakeViewer(), locatedModel(), {report, onFailed: jest.fn()})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    const err = Object.assign(new Error('the Cesium guest page failed: at 47.3769, 8.5417'),
      {condition: GuestFailure.GUEST_ERROR})
    mockCreateHost.mock.calls[0][0].onError(err)
    console.warn.mockRestore()
    expect(report).toHaveBeenCalledTimes(1)
    const [sent, context] = report.mock.calls[0]
    // Not the guest's text: it is another origin's, and may say where.
    expect(sent.message).toBe('Earth guest page failed: guest-error')
    expect(sent.message).not.toMatch(/47|8\.54/)
    expect(context).toEqual({
      level: 'warning',
      fingerprint: ['earth-guest', 'guest-error'],
      tags: {earth_guest_failure: 'guest-error', earth_tiles: 'free'},
    })
    // The same condition for the next located model: no second event.
    expect(reportGuestFailure(err, {report})).toBe(false)
    expect(report).toHaveBeenCalledTimes(1)
  })

  it('tags an old guest\'s version as a number, and an unknown failure as unknown', () => {
    const report = jest.fn()
    reportGuestFailure(Object.assign(new Error('x'), {condition: GuestFailure.OLD_PROTOCOL, guestVersion: 9}),
      {report, tiles: 'ion'})
    expect(report.mock.calls[0][1].tags).toEqual({
      earth_guest_failure: 'old-protocol', earth_tiles: 'ion', earth_guest_version: '9',
    })
    reportGuestFailure(Object.assign(new Error('y'), {condition: 'made up'}), {report})
    expect(report.mock.calls[1][1].fingerprint).toEqual(['earth-guest', 'unknown'])
  })

  it('goes on to the fallback when Sentry itself throws', () => {
    const report = jest.fn(() => {
      throw new Error('no sentry')
    })
    const err = Object.assign(new Error('z'), {condition: GuestFailure.NO_ANSWER})
    expect(reportGuestFailure(err, {report})).toBe(true)
  })

  it('reports through Sentry by default', () => {
    reportGuestFailure(Object.assign(new Error('z'), {condition: GuestFailure.NO_ANSWER}))
    expect(mockCaptureException).toHaveBeenCalledWith(expect.any(Error),
      expect.objectContaining({fingerprint: ['earth-guest', 'no-answer']}))
  })

  it('goes before the hover overlay\'s cache pass, so a full paint\'s cache holds it', () => {
    const render = Object.create(RenderPass.prototype)
    const ao = {name: 'ao', bakesIntoHoverCache: true}
    const hover = {name: 'hover'}
    const tone = {name: 'tone'}
    expect(earthPassIndex([render, ao, hover, tone], tone)).toBe(2)
    expect(earthPassIndex([render, hover, tone], tone)).toBe(1)
    // No RenderPass to anchor to: before tone mapping.
    expect(earthPassIndex([ao, tone], tone)).toBe(1)
  })

  it('puts the model\'s origin at its place on Earth, wherever the model is placed', () => {
    const model = locatedModel()
    // A placement the viewer made (a recentre): the world moves, the place
    // on Earth of the model's own origin doesn't.
    model.position.set(120, -4, 33)
    const layer = earthLayerFor(fakeViewer(), model)
    const origin = model.localToWorld(new Vector3())
    const ecef = origin.applyMatrix4(layer.worldToEcefNow())
    const expected = geodeticToEcef(FRAME.lat, FRAME.lon, FRAME.height)
    expect(ecef.distanceTo(new Vector3(...expected))).toBeLessThan(1e-3)
    // And it's the model's render → ECEF after the placement is undone.
    const direct = renderToEcefMatrix(FRAME, model.userData)
    const viaWorld = new Matrix4().multiplyMatrices(layer.worldToEcefNow(), model.matrixWorld)
    viaWorld.elements.forEach((v, i) => expect(v).toBeCloseTo(direct.elements[i], 6))
  })


  it('sets a model placed by its IfcSite on the terrain once the guest knows its height', async () => {
    const model = locatedModel()
    const layer = earthLayerFor(fakeViewer(), model)
    const {onStatus} = mockCreateHost.mock.calls.at(-1)[0]
    // Unplaced, the Earth is held back, but the pass runs: the guest still
    // gets views, so it loads tiles and can answer.
    expect(layer.pass.enabled).toBe(true)
    expect(layer.pass.composes).toBe(false)
    // Tiles still loading and no ground there yet: still held back.
    onStatus({tilesLoaded: false})
    expect(mockHost.heightAt).toHaveBeenCalledWith(FRAME.lat, FRAME.lon)
    await layer.groundAsk
    expect(layer.pass.composes).toBe(false)
    const ground = 521.5
    mockHost.heightAt.mockReturnValueOnce(Promise.resolve(ground))
    onStatus({tilesLoaded: false})
    await layer.groundAsk
    // The first height places the model and lets the Earth be drawn.
    expect(layer.pass.composes).toBe(true)
    const ecef = model.localToWorld(new Vector3()).applyMatrix4(layer.worldToEcefNow())
    expect(ecef.distanceTo(new Vector3(...geodeticToEcef(FRAME.lat, FRAME.lon, ground)))).toBeLessThan(1e-3)
    // No tile there yet: the model stays where it is.
    onStatus({tilesLoaded: true})
    await layer.groundAsk
    expect(layer.groundHeight).toBe(ground)
    layer.dispose()
  })

  it('draws the Earth once the tiles have loaded with no ground under the site', async () => {
    const layer = earthLayerFor(fakeViewer(), locatedModel())
    const {onStatus} = mockCreateHost.mock.calls.at(-1)[0]
    onStatus({tilesLoaded: true})
    await layer.groundAsk
    expect(layer.pass.composes).toBe(true)
    expect(layer.groundHeight).toBeNull()
    layer.dispose()
  })

  it('asks again when the tiles finish while an ask is out', async () => {
    const layer = earthLayerFor(fakeViewer(), locatedModel())
    const {onStatus} = mockCreateHost.mock.calls.at(-1)[0]
    let answer
    mockHost.heightAt.mockReturnValueOnce(new Promise((resolve) => {
      answer = resolve
    }))
    onStatus({tilesLoaded: false})
    onStatus({tilesLoaded: true})
    expect(mockHost.heightAt).toHaveBeenCalledTimes(1)
    mockHost.heightAt.mockReturnValueOnce(Promise.resolve(600))
    answer(null)
    // The first answer was no ground, but the tiles had finished by then.
    await Promise.resolve()
    expect(layer.pass.composes).toBe(true)
    await layer.groundAsk
    expect(mockHost.heightAt).toHaveBeenCalledTimes(2)
    expect(layer.groundHeight).toBe(600)
    layer.dispose()
  })

  it('leaves a frame with its own height datum where it is', () => {
    const model = new Group()
    model.userData[EARTH_FRAME_KEY] = {...FRAME, source: 'ifcMapConversion'}
    const layer = earthLayerFor(fakeViewer(), model)
    // Its height is its own: nothing to wait for.
    expect(layer.pass.composes).toBe(true)
    mockCreateHost.mock.calls.at(-1)[0].onStatus({tilesLoaded: true})
    expect(mockHost.heightAt).not.toHaveBeenCalled()
    layer.dispose()
  })
})


describe('viewer/earth/earthLayer guestTiles', () => {
  it('is the free tier unless the page names another', () => {
    expect(guestTiles('')).toBe('free')
    expect(guestTiles('?feature=earth&earthTiles=ion')).toBe('ion')
    expect(guestTiles('?earthTiles=open')).toBe('open')
    // Only the guest's own tiers reach its URL.
    expect(guestTiles('?earthTiles=https://example.com')).toBe('free')
  })
})
