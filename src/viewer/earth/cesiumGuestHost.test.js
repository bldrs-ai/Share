import {createCesiumGuestHost, MIN_GUEST_VERSION} from './cesiumGuestHost'


// The receiver is portal-netgl's; here only the messages it hands on matter.
let mockReceiverOpts = null
jest.mock('@pablo-mayrgundter/portal-netgl/core', () => ({
  iframeTransport: () => ({}),
  reprojection: () => null,
  makeNetGLHostReceiver: (opts) => {
    mockReceiverOpts = opts
    return {ready: false, hasFrame: false, onFrame: () => {}, post: () => {}, drain: () => false, stop: () => {}}
  },
}))


/** @return {object} the host, its onError and onStatus mocks */
function makeHost() {
  const onError = jest.fn()
  const onStatus = jest.fn()
  const host = createCesiumGuestHost({renderer: {getContext: () => ({})}, onError, onStatus})
  return {host, onError, onStatus}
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
      expect(onStatus).not.toHaveBeenCalled()
      host.dispose()
    }
  })
})
