import {Pass} from 'postprocessing'
import {
  Color, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Uniform, WebGLRenderTarget,
} from 'three'
import {monthBlendOf, subsolarDirection} from './cesiumGuestView'


// The sun's time step (EarthPass#render).
const SUN_STEP_MS = 60000


/**
 * The Earth behind the model: the Cesium guest's frame (cesiumGuestHost.js),
 * drawn into the composer's input buffer wherever the scene left no depth
 * (design/tracks/apps-t301/earth.md, "Composition": the model in front, v0).
 *
 * **Where it runs.** After the RenderPass and AO, before tone mapping. The
 * guest's frame is sRGB-encoded linear light (celestiary's
 * design/CesiumGuestAPI.md, "Colour"), decoded here to the composer's linear
 * light; the tone-mapping effect then skips these pixels as it skips the
 * background (backgroundEffect.js tests depth the same way), and the output
 * encode brings them back to sRGB. So the Earth shows as the guest drew it.
 *
 * **Why a target of its own.** The replay draws the guest's GL calls into
 * whatever framebuffer the drain names, and Cesium needs depth while it draws
 * (its own, cleared in its viewport). The composer's input buffer holds the
 * model's depth, which the model-in-front test reads, so the guest draws into
 * this pass's 8-bit target and the result is composed from there. The
 * target has no multisampling: three resolves a multisampled target only after
 * its own draws (cesiumGuestHost.js `drain`).
 *
 * **Hover cache.** Marked `bakesIntoHoverCache` (inPlacePass.js): an overlay
 * paint reuses the full paint's frame, Earth included, and a new guest frame
 * always asks for a full paint (earthLayer.js `onFrame` → `requestPaint`).
 */
export class EarthPass extends Pass {
  /**
   * @param {object} host createCesiumGuestHost's
   * @param {object} camera the composer's three.js PerspectiveCamera
   * @param {Function} worldToEcef `() => Matrix4`, the scene's world → ECEF
   *   metres, read per frame (a model's placement can change under it)
   */
  constructor(host, camera, worldToEcef) {
    super('EarthPass')
    this.host = host
    this.cameraRef = camera
    this.worldToEcef = worldToEcef
    // Composes into the buffer it's given; the next pass reads that buffer.
    this.needsSwap = false
    this.needsDepthTexture = true
    this.bakesIntoHoverCache = true
    this.frameTarget = new WebGLRenderTarget(1, 1, {depthBuffer: true, stencilBuffer: false})
    this.frameTarget.texture.name = 'EarthPass.frame'
    this.savedClear = new Color()
    this.fullscreenMaterial = new ShaderMaterial({
      name: 'EarthPass',
      uniforms: {
        tFrame: new Uniform(this.frameTarget.texture),
        tDepth: new Uniform(null),
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = position.xy * 0.5 + 0.5;
          gl_Position = vec4(position.xy, 1.0, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D tFrame;
        uniform sampler2D tDepth;
        varying vec2 vUv;
        vec3 decode(vec3 c) {
          return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
        }
        void main() {
          // Geometry wrote depth here: the model stays in front (v0). A
          // cleared 16-bit depth reads 1.0; the margin is under one step.
          if (texture2D(tDepth, vUv).r < 0.99999) {
            discard;
          }
          vec4 c = texture2D(tFrame, vUv);
          // Premultiplied: decode the colour, not the coverage.
          vec3 rgb = c.a > 0.0 ? decode(c.rgb / c.a) * c.a : vec3(0.0);
          gl_FragColor = vec4(rgb, c.a);
        }`,
      depthTest: false,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
    })
  }


  /**
   * @param {object} depthTexture the composer's stable depth
   * @param {number} [depthPacking]
   */
  setDepthTexture(depthTexture, depthPacking) {
    this.fullscreenMaterial.uniforms.tDepth.value = depthTexture
  }


  /**
   * @param {number} width drawing-buffer pixels
   * @param {number} height
   */
  setSize(width, height) {
    this.frameTarget.setSize(width, height)
  }


  /**
   * @param {object} renderer
   * @param {object} inputBuffer the composer's buffer so far, drawn into
   */
  render(renderer, inputBuffer) {
    const camera = this.cameraRef
    // The sun to the minute: a new time each paint would be a new view each
    // paint, and every guest frame asks for a paint (render on demand), so a
    // still camera would never let the guest settle. A minute is a quarter of
    // a degree of the sun's travel.
    const now = Math.floor(Date.now() / SUN_STEP_MS) * SUN_STEP_MS
    camera.updateMatrixWorld()
    // Cesium sizes its frame in its page's pixels and ignores devicePixelRatio
    // (CesiumGuestAPI.md, "Size"): the CSS size, as the example host sends.
    const canvas = renderer.domElement
    const size = [canvas.clientWidth || this.frameTarget.width, canvas.clientHeight || this.frameTarget.height]
    this.host.setCamera(camera, this.worldToEcef(), {
      size, sunDirection: subsolarDirection(now), monthBlend: monthBlendOf(now),
    })
    // The frame alone, on transparent black, then composed under the model.
    const clearAlpha = renderer.getClearAlpha()
    const clearColor = renderer.getClearColor(this.savedClear)
    renderer.setRenderTarget(this.frameTarget)
    renderer.setClearColor(0x000000, 0)
    renderer.clear(true, true, false)
    renderer.setClearColor(clearColor, clearAlpha)
    if (!this.host.drain(this.frameTarget)) {
      return
    }
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer)
    renderer.render(this.scene, this.camera)
  }


  /** Free the target and the material. */
  dispose() {
    this.frameTarget.dispose()
    super.dispose()
  }
}
