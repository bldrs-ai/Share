/* eslint-disable no-magic-numbers */
import {RenderPass} from 'postprocessing'
import {Camera, DepthTexture, HalfFloatType, Scene, SRGBColorSpace, UnsignedShortType, WebGLRenderTarget} from 'three'
import {MultisampleRenderPass} from './multisampleRenderPass'


/**
 * @param {number} [width]
 * @param {number} [height]
 * @return {object} a composer input buffer: half float, sRGB, 16-bit depth
 */
function inputBuffer(width = 8, height = 6) {
  const depth = new DepthTexture(width, height)
  depth.type = UnsignedShortType
  const target = new WebGLRenderTarget(width, height, {type: HalfFloatType, depthTexture: depth})
  target.texture.colorSpace = SRGBColorSpace
  return target
}


describe('MultisampleRenderPass (#2525)', () => {
  let renderSpy
  beforeEach(() => {
    renderSpy = jest.spyOn(RenderPass.prototype, 'render').mockImplementation(() => {})
  })
  afterEach(() => renderSpy.mockRestore())

  /**
   * @param {Function} [check] the framebuffer check; passes by default
   * @return {object} the pass, with a recording copy
   */
  function build(check = () => {}) {
    const copy = jest.fn()
    const pass = new MultisampleRenderPass(new Scene(), new Camera(), {copy, check})
    return {pass, copy}
  }

  it('is exactly the RenderPass while off: draws into the input buffer, no copy, no target', () => {
    const {pass, copy} = build()
    const input = inputBuffer()
    pass.render({}, input, null, 0, false)
    pass.setSamples(4)
    pass.setActive(false)
    pass.render({}, input, null, 0, false)
    expect(renderSpy.mock.calls.map((call) => call[1])).toEqual([input, input])
    expect(copy).not.toHaveBeenCalled()
    expect(pass.target).toBeNull()
    expect(pass.allocations).toBe(0)
  })

  it('draws into a multisampled target built like the input, then copies the resolved frame in', () => {
    const {pass, copy} = build()
    const input = inputBuffer()
    pass.setSamples(4)
    pass.setActive(true)
    const renderer = {}
    pass.render(renderer, input, null, 0, false)
    const target = pass.target
    expect(renderSpy.mock.calls[0][1]).toBe(target)
    expect(target.samples).toBe(4)
    expect(target.resolveDepthBuffer).toBe(true)
    expect([target.width, target.height]).toEqual([8, 6])
    expect(target.texture.type).toBe(HalfFloatType)
    expect(target.texture.colorSpace).toBe(SRGBColorSpace)
    // The depths must match for the blit into the input buffer.
    expect(target.depthTexture.type).toBe(UnsignedShortType)
    expect(target.depthTexture.format).toBe(input.depthTexture.format)
    expect(copy).toHaveBeenCalledWith(renderer, target, input)
  })

  it('keeps its target through a motion cycle, and frees it only when turned off', () => {
    const {pass} = build()
    const input = inputBuffer()
    pass.setSamples(4)
    pass.setActive(true)
    pass.render({}, input, null, 0, false)
    const target = pass.target
    for (let cycle = 0; cycle < 10; cycle++) {
      pass.setActive(false)
      pass.render({}, input, null, 0, false)
      pass.setActive(true)
      pass.render({}, input, null, 0, false)
    }
    expect(pass.target).toBe(target)
    expect(pass.allocations).toBe(1)
    const dispose = jest.spyOn(target, 'dispose')
    pass.setSamples(0)
    expect(dispose).toHaveBeenCalled()
    expect(pass.target).toBeNull()
    expect(pass.isMultisampling()).toBe(false)
  })

  it('follows the composer\'s size', () => {
    const {pass} = build()
    pass.setSamples(2)
    pass.setActive(true)
    pass.render({}, inputBuffer(), null, 0, false)
    pass.setSize(16, 12)
    expect([pass.target.width, pass.target.height]).toEqual([16, 12])
    expect(pass.allocations).toBe(2)
  })

  it('draws straight to the canvas when it is the last pass', () => {
    const {pass, copy} = build()
    pass.setSamples(4)
    pass.setActive(true)
    pass.renderToScreen = true
    const input = inputBuffer()
    pass.render({}, input, null, 0, false)
    expect(renderSpy.mock.calls[0][1]).toBe(input)
    expect(copy).not.toHaveBeenCalled()
  })

  it('gives up a target the driver won\'t complete, drawing as the RenderPass and saying so once', () => {
    const error = new Error('incomplete')
    const check = jest.fn(() => {
      throw error
    })
    const {pass, copy} = build(check)
    const onFailed = jest.fn()
    pass.onFailed = onFailed
    pass.setSamples(4)
    pass.setActive(true)
    const input = inputBuffer()
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      pass.render({}, input, null, 0, false)
      pass.render({}, input, null, 0, false)
    } finally {
      warn.mockRestore()
    }
    expect(onFailed).toHaveBeenCalledTimes(1)
    expect(onFailed).toHaveBeenCalledWith(error)
    expect(check).toHaveBeenCalledTimes(1)
    expect(pass.isMultisampling()).toBe(false)
    expect(pass.target).toBeNull()
    expect(copy).not.toHaveBeenCalled()
    expect(renderSpy.mock.calls.map((call) => call[1])).toEqual([input, input])
  })
})
