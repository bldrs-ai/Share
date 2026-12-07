import {requestPaint} from '../../renderDemand'
import {IfcRenderer, MAX_PIXEL_RATIO, viewerPixelRatio} from './renderer'


jest.mock('../../renderDemand', () => ({
  requestPaint: jest.fn(),
  runPaint: (fn) => fn(),
}))


/**
 * A stand-in `this` for IfcRenderer#adjustRendererSize: the container and
 * the three renderers record what they were given; the composer is
 * postprocessing's shape (`setSize()` reads the renderer's size).
 *
 * @param {object} [opts]
 * @param {number} [opts.width] the container's CSS width
 * @param {number} [opts.height] the container's CSS height
 * @param {boolean} [opts.withComposer] whether a composer was handed over
 * @return {object}
 */
function standIn({width = 800, height = 600, withComposer = true} = {}) {
  let pixelRatio = 1
  return {
    container: {clientWidth: width, clientHeight: height},
    appliedSize: null,
    renderer: {
      getPixelRatio: () => pixelRatio,
      setPixelRatio: jest.fn((ratio) => {
        pixelRatio = ratio
      }),
      setSize: jest.fn(),
    },
    postProduction: {setSize: jest.fn()},
    renderer2D: {setSize: jest.fn()},
    composer: withComposer ? {setSize: jest.fn()} : null,
  }
}


/**
 * @param {object} self from standIn
 * @param {number} dpr the window's devicePixelRatio for this call
 */
function adjust(self, dpr) {
  Object.defineProperty(window, 'devicePixelRatio', {value: dpr, configurable: true})
  IfcRenderer.prototype.adjustRendererSize.call(self)
}


describe('viewer/three/context/renderer/viewerPixelRatio', () => {
  it('draws at the display\'s ratio up to the cap', () => {
    expect(viewerPixelRatio(1)).toBe(1)
    expect(viewerPixelRatio(1.5)).toBe(1.5)
    expect(viewerPixelRatio(2)).toBe(2)
    expect(viewerPixelRatio(3)).toBe(MAX_PIXEL_RATIO)
    expect(MAX_PIXEL_RATIO).toBe(2)
  })

  it('reads a missing or nonsense ratio as 1', () => {
    expect(viewerPixelRatio(undefined)).toBe(1)
    expect(viewerPixelRatio(0)).toBe(1)
    expect(viewerPixelRatio(NaN)).toBe(1)
  })
})


describe('viewer/three/context/renderer/IfcRenderer#adjustRendererSize', () => {
  const dprBefore = window.devicePixelRatio

  beforeEach(() => {
    requestPaint.mockClear()
  })

  afterAll(() => {
    Object.defineProperty(window, 'devicePixelRatio', {value: dprBefore, configurable: true})
  })

  // #2521: every frame is drawn into the composer's buffers; left at the
  // size they were made at, they were stretched onto a grown canvas.
  it('sizes the canvas and the frame composer to the container, and asks for a paint', () => {
    const self = standIn({width: 900, height: 500})
    adjust(self, 2)
    expect(self.renderer.setPixelRatio).toHaveBeenCalledWith(2)
    expect(self.renderer.setSize).toHaveBeenCalledWith(900, 500)
    expect(self.renderer2D.setSize).toHaveBeenCalledWith(900, 500)
    expect(self.composer.setSize).toHaveBeenCalledTimes(1)
    expect(requestPaint).toHaveBeenCalledTimes(1)
  })

  // A window moved to a denser display (or zoomed) changes the ratio and
  // not the CSS size: the ratio was read once, at construction, before.
  it('takes up a new devicePixelRatio at the same CSS size', () => {
    const self = standIn()
    adjust(self, 1)
    expect(self.renderer.setPixelRatio).not.toHaveBeenCalled()
    adjust(self, 2)
    expect(self.renderer.setPixelRatio).toHaveBeenLastCalledWith(2)
    expect(self.composer.setSize).toHaveBeenCalledTimes(2)
    adjust(self, 3)
    expect(self.renderer.getPixelRatio()).toBe(MAX_PIXEL_RATIO)
  })

  it('does nothing when neither the size nor the ratio changed', () => {
    const self = standIn()
    adjust(self, 2)
    adjust(self, 2)
    expect(self.renderer.setSize).toHaveBeenCalledTimes(1)
    expect(self.composer.setSize).toHaveBeenCalledTimes(1)
    expect(requestPaint).toHaveBeenCalledTimes(1)
    self.container.clientWidth = 1000
    adjust(self, 2)
    expect(self.renderer.setSize).toHaveBeenLastCalledWith(1000, 600)
    expect(self.composer.setSize).toHaveBeenCalledTimes(2)
  })

  it('leaves a container with no size alone', () => {
    const self = standIn({width: 0, height: 0})
    adjust(self, 2)
    expect(self.renderer.setSize).not.toHaveBeenCalled()
    expect(self.composer.setSize).not.toHaveBeenCalled()
    expect(requestPaint).not.toHaveBeenCalled()
  })

  it('sizes the canvas before a composer is handed over', () => {
    const self = standIn({withComposer: false})
    adjust(self, 2)
    expect(self.renderer.setSize).toHaveBeenCalledWith(800, 600)
  })
})
