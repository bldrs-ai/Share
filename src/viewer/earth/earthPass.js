import {Pass} from 'postprocessing'
import {
  Color, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Uniform, WebGLRenderTarget,
} from 'three'
import {localNoonMs, monthBlendOf} from './cesiumGuestView'


// The world origin's ECEF x, y and z: the translation column of a
// column-major Matrix4's elements.
const ECEF_X = 12
const ECEF_Y = 13
const ECEF_Z = 14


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
    // False while the layer holds the Earth back (earthLayer.js, until the
    // model stands on the terrain): the guest still gets views, so its tiles
    // load and it can answer a height, but its frames aren't composed.
    this.composes = true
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
    const worldToEcef = this.worldToEcef()
    const e = worldToEcef.elements
    const site = [e[ECEF_X], e[ECEF_Y], e[ECEF_Z]]
    // The month's imagery for the site's local date (noon, so it changes once
    // a day and a still camera's guest settles: every guest frame asks for a
    // paint under render on demand).
    const dayAt = localNoonMs(Date.now(), Math.atan2(site[1], site[0]))
    camera.updateMatrixWorld()
    // Cesium sizes its frame in its page's pixels and ignores devicePixelRatio
    // (CesiumGuestAPI.md, "Size"): the CSS size, as the example host sends.
    const canvas = renderer.domElement
    const size = [canvas.clientWidth || this.frameTarget.width, canvas.clientHeight || this.frameTarget.height]
    this.host.setCamera(camera, worldToEcef, {
      size, sunDirection: overheadSun(site), monthBlend: monthBlendOf(dayAt),
    })
    // The frame alone, on transparent black, then composed under the model.
    const clearAlpha = renderer.getClearAlpha()
    const clearColor = renderer.getClearColor(this.savedClear)
    renderer.setRenderTarget(this.frameTarget)
    renderer.setClearColor(0x000000, 0)
    renderer.clear(true, true, false)
    renderer.setClearColor(clearColor, clearAlpha)
    if (!this.host.drain(this.frameTarget) || !this.composes) {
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


/**
 * The sun straight overhead a site: the direction its light travels, ECEF
 * (CesiumGuestAPI.md, `sunDirection`), down the site's vertical.
 *
 * The guest draws albedo × (0.05 + 0.95 × N·L) with no exposure of its own
 * (CesiumGuestAPI.md, "Colour"): celestiary meters that back up, Share
 * composes it as it comes and the tone map skips it. Under the real sun the
 * ground reads at N·L of it, so a winter noon in Sarnen (the sun 20° up,
 * N·L ≈ 0.34) gave Blue Marble's ~0.1 forest albedo as 0.035 linear: a dark
 * olive Earth (#2529's preview). Overhead, the ground under the model is the
 * imagery itself, as bright as the photograph, and falls off only toward a
 * far horizon. The season still shows, in the month's imagery.
 * Geocentric, not geodetic, vertical: a fifth of a degree apart at most, a
 * change in N·L under 1e-5.
 *
 * @param {Array<number>} site ECEF, m
 * @return {Array<number>} Unit ECEF; the Earth's axis for a site at the centre
 */
export function overheadSun(site) {
  const length = Math.hypot(...site)
  return length > 0 ? site.map((x) => -x / length) : [0, 0, -1]
}
