/* eslint-disable no-magic-numbers */
import {Matrix4, PerspectiveCamera} from 'three'
import {redactBreadcrumb, sentrySafeMessageOf} from '../../privacy/sentryRedaction'
import {GuestFailure, createCesiumGuestHost, MIN_GUEST_VERSION} from './cesiumGuestHost'


// The receiver is portal-netgl's; here only the messages it hands on matter.
let mockReceiverOpts = null
let mockReceiver = null
jest.mock('@pablo-mayrgundter/portal-netgl/core', () => ({
  iframeTransport: () => ({}),
  reprojection: () => null,
  makeNetGLHostReceiver: (opts) => {
    mockReceiverOpts = opts
    mockReceiver = {ready: false, hasFrame: false, post: jest.fn(), drain: () => false, stop: () => {},
      onFrame: (fn) => {
        mockReceiver.frameListener = fn
      }}
    return mockReceiver
  },
}))


/** @return {object} the host, its onError and onStatus mocks */
function makeHost() {
  const onError = jest.fn()
  const onStatus = jest.fn()
  const onFrame = jest.fn()
  const host = createCesiumGuestHost({renderer: {getContext: () => ({})}, onError, onStatus, onFrame})
  return {host, onError, onStatus, onFrame}
}


describe('viewer/earth/cesiumGuestHost', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('accepts a guest at the protocol it needs', () => {
    const {host, onError, onStatus} = makeHost()
    mockReceiverOpts.onControl({type: 'cesium:status', guest: MIN_GUEST_VERSION})
    expect(onError).not.toHaveBeenCalled()
    expect(onStatus).toHaveBeenCalledTimes(1)
    host.dispose()
  })

  it('fails on an older guest, or one with no version, and hears no more from it', () => {
    for (const guest of [MIN_GUEST_VERSION - 1, undefined]) {
      const {host, onError, onStatus} = makeHost()
      mockReceiverOpts.onControl({type: 'cesium:status', guest})
      mockReceiverOpts.onControl({type: 'cesium:status', guest: MIN_GUEST_VERSION})
      mockReceiverOpts.onControl({type: 'cesium:error', message: 'later'})
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][0].message).toMatch(/protocol/)
      expect(onError.mock.calls[0][0].condition).toBe(GuestFailure.OLD_PROTOCOL)
      expect(onError.mock.calls[0][0].guestVersion).toBe(guest === undefined ? null : guest)
      expect(onStatus).not.toHaveBeenCalled()
      host.dispose()
    }
  })

  it('names a guest that says it failed, and one that never answers', () => {
    const said = makeHost()
    mockReceiverOpts.onControl({type: 'cesium:error', message: 'no WebGL2'})
    expect(said.onError.mock.calls[0][0].condition).toBe(GuestFailure.GUEST_ERROR)
    said.host.dispose()
    jest.useFakeTimers()
    try {
      const silent = makeHost()
      jest.advanceTimersByTime(45000)
      expect(silent.onError).toHaveBeenCalledTimes(1)
      expect(silent.onError.mock.calls[0][0].condition).toBe(GuestFailure.NO_ANSWER)
      silent.host.dispose()
    } finally {
      jest.useRealTimers()
    }
  })

  it('keeps the guest\'s text out of Sentry\'s console breadcrumb of the failure', () => {
    const {host, onError} = makeHost()
    mockReceiverOpts.onControl({type: 'cesium:error', message: 'tiles failed at 47.3769, 8.5417'})
    const err = onError.mock.calls[0][0]
    // The console keeps the guest's words; Sentry gets the condition.
    expect(err.message).toMatch(/47\.3769/)
    expect(sentrySafeMessageOf(err)).toBe('Earth guest page failed: guest-error')
    // As the console integration records earthLayer.js's warn of it.
    const crumb = redactBreadcrumb({
      category: 'console',
      level: 'warning',
      message: `Earth layer: ${err}`,
      data: {arguments: ['Earth layer:', err]},
    })
    expect(JSON.stringify(crumb)).not.toMatch(/47\.3769|8\.5417|tiles failed/)
    expect(crumb.message).toContain('Earth guest page failed: guest-error')
    host.dispose()
  })

  it('sends no views and asks for no paints while paused, even as the guest loads tiles', () => {
    const {host, onFrame} = makeHost()
    mockReceiver.ready = true
    const camera = new PerspectiveCamera()
    camera.updateMatrixWorld()
    const side = 64
    const view = {size: [side, side], sunDirection: [1, 0, 0]}
    host.setCamera(camera, new Matrix4(), view)
    expect(mockReceiver.post).toHaveBeenCalledTimes(1)
    host.setPaused(true)
    // The view's frame comes in; then a loading status, which would ask again.
    mockReceiver.frameListener({viewId: 1})
    mockReceiverOpts.onControl({type: 'cesium:status', guest: MIN_GUEST_VERSION, tilesLoaded: false})
    host.setCamera(camera, new Matrix4(), view)
    expect(onFrame).not.toHaveBeenCalled()
    expect(mockReceiver.post).toHaveBeenCalledTimes(1)
    // Resumed: the camera's view goes out again.
    host.setPaused(false)
    expect(mockReceiver.post).toHaveBeenCalledTimes(2)
    host.dispose()
  })

  it('asks the guest for the terrain\'s height at a place, as a point on its sphere', async () => {
    const {host} = makeHost()
    mockReceiver.ready = true
    mockReceiver.post.mockClear()
    const asked = host.heightAt(46.9, 8.25)
    const [msg] = mockReceiver.post.mock.calls[0]
    expect(msg).toMatchObject({type: 'cesium:height', lng: 8.25})
    // Geocentric on the ellipsoid's own radius there: a little under 46.9°.
    expect(msg.lat).toBeLessThan(46.9)
    expect(msg.lat).toBeGreaterThan(46.7)
    expect(msg.radius).toBeGreaterThan(6356752)
    expect(msg.radius).toBeLessThan(6378137)
    mockReceiverOpts.onControl({type: 'cesium:height', id: msg.id, height: 512})
    await expect(asked).resolves.toBe(512)
    // An ask the guest never answers comes back null when the host closes.
    const unanswered = host.heightAt(46.9, 8.25)
    host.dispose()
    await expect(unanswered).resolves.toBeNull()
  })
})
