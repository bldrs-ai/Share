/* eslint-disable no-magic-numbers */
import {Matrix4, PerspectiveCamera} from 'three'
import {EarthPass} from './earthPass'
import {subsolarDirection} from './cesiumGuestView'


/** @return {object} the renderer calls EarthPass#render makes */
function fakeRenderer() {
  return {
    domElement: {clientWidth: 640, clientHeight: 480},
    getClearAlpha: () => 1,
    getClearColor: (c) => c,
    setClearColor: jest.fn(),
    setRenderTarget: jest.fn(),
    clear: jest.fn(),
    render: jest.fn(),
  }
}


describe('viewer/earth/earthPass', () => {
  afterEach(() => jest.useRealTimers())

  it('lights the Earth at the site\'s noon, the same all day, so a still camera\'s view settles', () => {
    // Every guest frame asks for a paint: a view that changed each paint would
    // be posted again each paint, and the guest would never stop.
    jest.useFakeTimers({now: Date.UTC(2026, 11, 7, 8, 0, 5)})
    const host = {setCamera: jest.fn(), drain: jest.fn(() => false)}
    // An identity worldToEcef: the site is on the prime meridian.
    const pass = new EarthPass(host, new PerspectiveCamera(), () => new Matrix4())
    const renderer = fakeRenderer()
    pass.render(renderer, null)
    // Late at night, the same local day: the same sun, not the night side.
    jest.setSystemTime(Date.UTC(2026, 11, 7, 23, 30))
    pass.render(renderer, null)
    const [first, second] = host.setCamera.mock.calls.map((call) => call[2])
    expect(second).toEqual(first)
    expect(first.sunDirection).toEqual(subsolarDirection(Date.UTC(2026, 11, 7, 12)))
    // The next day, the next noon.
    jest.setSystemTime(Date.UTC(2026, 11, 8, 9))
    pass.render(renderer, null)
    expect(host.setCamera.mock.calls[2][2].sunDirection).not.toEqual(first.sunDirection)
    // No frame yet: nothing is drawn into the composer's buffer.
    expect(renderer.render).not.toHaveBeenCalled()
  })
})
