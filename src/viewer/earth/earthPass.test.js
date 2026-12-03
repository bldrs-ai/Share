/* eslint-disable no-magic-numbers */
import {Matrix4, PerspectiveCamera} from 'three'
import {EarthPass} from './earthPass'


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

  it('sends a still camera the same view within a minute, so the guest can settle', () => {
    // Every guest frame asks for a paint: a view that changed each paint would
    // be posted again each paint, and the guest would never stop.
    jest.useFakeTimers({now: Date.UTC(2026, 5, 21, 11, 0, 5)})
    const host = {setCamera: jest.fn(), drain: jest.fn(() => false)}
    const pass = new EarthPass(host, new PerspectiveCamera(), () => new Matrix4())
    const renderer = fakeRenderer()
    pass.render(renderer, null)
    jest.setSystemTime(Date.UTC(2026, 5, 21, 11, 0, 50))
    pass.render(renderer, null)
    const [first, second] = host.setCamera.mock.calls.map((call) => call[2])
    expect(second).toEqual(first)
    jest.setSystemTime(Date.UTC(2026, 5, 21, 11, 1, 1))
    pass.render(renderer, null)
    expect(host.setCamera.mock.calls[2][2].sunDirection).not.toEqual(first.sunDirection)
    // No frame yet: nothing is drawn into the composer's buffer.
    expect(renderer.render).not.toHaveBeenCalled()
  })
})
