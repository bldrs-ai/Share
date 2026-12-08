import {RenderPass} from 'postprocessing'
import {DepthTexture, NearestFilter, UnsignedShortType, WebGLRenderTarget} from 'three'
import {blitColorAndDepth, checkCacheComplete} from './hoverOverlay'


/**
 * The composer's scene pass, able to draw the scene multisampled (#2525;
 * viewer/display/antialiasMode.js has the setting).
 *
 * **Why the composer's buffers stay single-sampled.** Everything after the
 * scene reads the input buffer as a texture or blits out of it: the hover
 * overlay caches its colour and depth with `blitFramebuffer`
 * (hoverOverlay.js#blitColorAndDepth, which is illegal into or between
 * multisampled framebuffers of different sample counts, and the overlay turns
 * itself off for one, `compose_`), the Earth pass and the Cesium guest host
 * refuse a multisampled target (earthPass.js, cesiumGuestHost.js#drain), the
 * AO and outline passes sample it, and a feedback screenshot reads the canvas
 * (frameCapture.js). So the scene is drawn into a separate multisampled
 * target, three resolves it after the draw (colour and depth,
 * `resolveDepthBuffer`), and one blit copies the resolved frame into the
 * input buffer. Every reader then sees an ordinary single-sampled frame with
 * smoothed edges and changes nothing.
 *
 * **A subclass, so it is still "the RenderPass".** The hover overlay finds the
 * scene pass with `instanceof RenderPass` and skips it on an overlay paint;
 * the composer blits its depth into the stable depth after it
 * (`needsDepthBlit`). Both keep working unchanged.
 *
 * **Inactive is exactly the RenderPass.** With `samples` 0 or `active` false,
 * `render` is RenderPass's own, into the input buffer, with no extra blit.
 *
 * **No reallocation per motion cycle.** At rest only, the pass is made
 * inactive while the camera moves and active again at rest; the target stays
 * allocated between, so each switch costs nothing but the draw. It is freed
 * only when multisampling is turned off (`setSamples(0)`) or the pass is
 * disposed, and resized only when the composer is.
 *
 * **A target the driver won't complete is given up.** The first time a target
 * is built its framebuffer is checked (as the hover overlay's cache is); if
 * it is incomplete, the pass frees it, draws as the RenderPass from then on,
 * and tells `onFailed`, which reports it (antialiasing.js). Without the check
 * an incomplete target would draw nothing, every frame.
 */
export class MultisampleRenderPass extends RenderPass {
  /**
   * @param {object} scene
   * @param {object} camera
   * @param {object} [options]
   * @param {Function} [options.copy] `(renderer, source, destination)`:
   *   hoverOverlay.js#blitColorAndDepth; a test passes a stand-in
   * @param {Function} [options.check] `(renderer, target)`, throws when the
   *   target's framebuffer is incomplete: hoverOverlay.js#checkCacheComplete
   */
  constructor(scene, camera, {copy = blitColorAndDepth, check = checkCacheComplete} = {}) {
    super(scene, camera)
    this.copy = copy
    this.check = check
    this.isChecked = false
    // Set once a target failed its check: never multisample again.
    this.failure = null
    // `(error) => void`, once, when a target fails its check.
    this.onFailed = null
    // Asked for; 0 is off. The target is built on the first active render.
    this.samples = 0
    // Whether this frame should be multisampled (the mode and the motion).
    this.active = false
    this.target = null
    // How many times a target was allocated, for the PR's measurements and a
    // test that a motion cycle allocates nothing.
    this.allocations = 0
  }


  /**
   * @param {number} samples 0 turns multisampling off and frees the target
   */
  setSamples(samples) {
    const next = Math.max(0, Math.floor(Number(samples) || 0))
    if (next === this.samples) {
      return
    }
    this.samples = next
    this.disposeTarget_()
  }


  /** @param {boolean} active whether the next frames are multisampled */
  setActive(active) {
    this.active = active === true
  }


  /** @return {boolean} whether the next render draws multisampled */
  isMultisampling() {
    return this.active && this.samples > 0 && this.failure === null
  }


  /**
   * @param {object} renderer
   * @param {object} inputBuffer
   * @param {object} outputBuffer
   * @param {number} deltaTime
   * @param {boolean} stencilTest
   */
  render(renderer, inputBuffer, outputBuffer, deltaTime, stencilTest) {
    if (!this.isMultisampling() || this.renderToScreen) {
      super.render(renderer, inputBuffer, outputBuffer, deltaTime, stencilTest)
      return
    }
    const target = this.targetFor_(inputBuffer)
    if (!this.isChecked) {
      try {
        this.check(renderer, target)
        this.isChecked = true
      } catch (error) {
        this.failure = error
        this.disposeTarget_()
        console.warn('Multisampling unavailable, drawing without it:', error)
        this.onFailed?.(error)
        super.render(renderer, inputBuffer, outputBuffer, deltaTime, stencilTest)
        return
      }
    }
    super.render(renderer, target, outputBuffer, deltaTime, stencilTest)
    // three resolved `target` at the end of that draw (colour, and depth with
    // `resolveDepthBuffer`), so its framebuffer holds one sample per pixel.
    this.copy(renderer, target, inputBuffer)
  }


  /**
   * @param {number} width
   * @param {number} height
   */
  setSize(width, height) {
    super.setSize?.(width, height)
    if (this.target && (this.target.width !== width || this.target.height !== height)) {
      this.target.setSize(width, height)
      this.allocations++
    }
  }


  /** Free the target with the pass. */
  dispose() {
    this.disposeTarget_()
    super.dispose?.()
  }


  /**
   * The multisampled target for `input`, built like it (type, colour space,
   * depth format; the depths must match for the blit) the first time.
   *
   * @param {object} input the composer's input buffer
   * @return {object}
   * @private
   */
  targetFor_(input) {
    if (this.target === null) {
      const options = {
        type: input.texture.type,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        generateMipmaps: false,
        depthBuffer: true,
        stencilBuffer: input.stencilBuffer,
        samples: this.samples,
        resolveDepthBuffer: true,
      }
      if (input.depthTexture) {
        const depth = new DepthTexture(input.width, input.height)
        depth.type = input.depthTexture.type ?? UnsignedShortType
        depth.format = input.depthTexture.format
        options.depthTexture = depth
      }
      this.target = new WebGLRenderTarget(input.width, input.height, options)
      this.target.texture.colorSpace = input.texture.colorSpace
      this.target.texture.name = 'Multisample.Scene'
      this.allocations++
    } else if (this.target.width !== input.width || this.target.height !== input.height) {
      this.target.setSize(input.width, input.height)
      this.allocations++
    }
    return this.target
  }


  /** @private */
  disposeTarget_() {
    this.isChecked = false
    if (this.target) {
      this.target.depthTexture?.dispose?.()
      this.target.dispose()
      this.target = null
    }
  }
}
