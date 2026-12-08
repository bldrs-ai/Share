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

  it('lights the Earth from straight overhead the site, so the ground under the model is fully lit', () => {
    const host = {setCamera: jest.fn(), drain: jest.fn(() => false)}
    // Sarnen, roughly: 47° N, 8° E, on the sphere.
    const lat = 47 * Math.PI / 180
    const lng = 8 * Math.PI / 180
    const radius = 6371e3
    const site = [radius * Math.cos(lat) * Math.cos(lng), radius * Math.cos(lat) * Math.sin(lng), radius * Math.sin(lat)]
    const pass = new EarthPass(host, new PerspectiveCamera(), () => new Matrix4().makeTranslation(...site))
    pass.render(fakeRenderer(), null)
    const {sunDirection} = host.setCamera.mock.calls[0][2]
    // The light travels down the site's vertical: N·L is 1 under the model.
    const up = site.map((x) => x / radius)
    const nDotL = -up.reduce((sum, x, i) => sum + (x * sunDirection[i]), 0)
    expect(nDotL).toBeCloseTo(1, 9)
  })

  it('keeps the view the same all the site\'s day, so a still camera\'s guest settles', () => {
    // Every guest frame asks for a paint: a view that changed each paint would
    // be posted again each paint, and the guest would never stop.
    jest.useFakeTimers({now: Date.UTC(2026, 11, 7, 8, 0, 5)})
    const host = {setCamera: jest.fn(), drain: jest.fn(() => false)}
    const pass = new EarthPass(host, new PerspectiveCamera(), () => new Matrix4().makeTranslation(6371e3, 0, 0))
    const renderer = fakeRenderer()
    pass.render(renderer, null)
    jest.setSystemTime(Date.UTC(2026, 11, 7, 23, 30))
    pass.render(renderer, null)
    const [first, second] = host.setCamera.mock.calls.map((call) => call[2])
    expect(second).toEqual(first)
    // No frame yet: nothing is drawn into the composer's buffer.
    expect(renderer.render).not.toHaveBeenCalled()
  })

  it('sends views and takes frames but composes none while held back', () => {
    const host = {setCamera: jest.fn(), drain: jest.fn(() => true)}
    const pass = new EarthPass(host, new PerspectiveCamera(), () => new Matrix4().makeTranslation(6371e3, 0, 0))
    const renderer = fakeRenderer()
    pass.composes = false
    pass.render(renderer, null)
    expect(host.setCamera).toHaveBeenCalled()
    expect(host.drain).toHaveBeenCalled()
    expect(renderer.render).not.toHaveBeenCalled()
    pass.composes = true
    pass.render(renderer, null)
    expect(renderer.render).toHaveBeenCalled()
  })
})
