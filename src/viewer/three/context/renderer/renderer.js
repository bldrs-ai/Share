// IfcRenderer — vendored from
// `web-ifc-viewer/dist/components/context/renderer/renderer.js` in
// slice 5d.3. Postproduction is now the local stub (we use
// CustomPostProcessor for outlines); the screenshot path stays.

import {Vector2, WebGLRenderer} from 'three'
import {CSS2DRenderer} from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import {IfcComponent} from '../base-types'
import {Postproduction} from './postproduction'
import {requestPaint, runPaint} from '../../renderDemand'


/**
 * The most drawing-buffer pixels per CSS pixel the viewer draws at. A
 * device above it (a phone at 3) is drawn at 2 and scaled up by the
 * browser: the fill cost of a full-resolution buffer there is 2.25x for
 * little a viewer of models shows.
 */
export const MAX_PIXEL_RATIO = 2


/**
 * The pixel ratio the viewer draws at on a display of `devicePixelRatio`.
 *
 * @param {number} devicePixelRatio the window's, which changes when the
 *   window moves to another display or the page is zoomed
 * @return {number} in (0, MAX_PIXEL_RATIO]
 */
export function viewerPixelRatio(devicePixelRatio) {
  const dpr = Number(devicePixelRatio)
  return Math.min(dpr > 0 ? dpr : 1, MAX_PIXEL_RATIO)
}


export class IfcRenderer extends IfcComponent {
  constructor(context) {
    super(context)
    this.renderer2D = new CSS2DRenderer()
    this.blocked = false
    this.context = context
    this.container = context.options.container
    const pdbEnabled = process.env.THREE_PDB_IS_ENABLED || false
    this.renderer = new WebGLRenderer({
      alpha: true,
      antialias: true,
      logarithmicDepthBuffer: true,
      preserveDrawingBuffer: pdbEnabled,
    })
    // For debugger tracing
    this.renderer.preserveDrawingBufferENABLED = pdbEnabled
    this.renderer.setPixelRatio(viewerPixelRatio(window.devicePixelRatio))
    // The frame composer (CustomPostProcessor's, which every frame is drawn
    // through), once ShareViewer has built it: see setComposer.
    this.composer = null
    // The CSS size and pixel ratio last applied, so a resize that changes
    // neither costs nothing (adjustRendererSize).
    this.appliedSize = null
    this.setupRenderers()
    this.postProduction = new Postproduction(this.context, this.renderer)
    this.adjustRendererSize()
  }
  dispose() {
    let _a; let _b
    this.renderer.domElement.remove()
    this.renderer.dispose()
    this.postProduction.dispose()
    this.postProduction = null
    this.composer = null
    this.renderer = null
    this.renderer2D = null
    this.container = null
    this.context = null;
    (_a = this.tempRenderer) === null || _a === void 0 ? void 0 : _a.dispose();
    (_b = this.tempCanvas) === null || _b === void 0 ? void 0 : _b.remove()
  }
  update(_delta) {
    if (this.blocked) {
      return
    }
    const scene = this.context.getScene()
    const camera = this.context.getCamera()
    this.renderer.render(scene, camera)
    this.renderer2D.render(scene, camera)
  }
  getSize() {
    return new Vector2(this.renderer.domElement.clientWidth, this.renderer.domElement.clientHeight)
  }
  /**
   * Give the renderer the composer every frame is drawn through, so it is
   * sized with the canvas (adjustRendererSize). ShareViewer builds the
   * composer after this renderer, from the drawing buffer's size at that
   * moment; null (on dispose) lets it go.
   *
   * @param {object|null} composer a postprocessing EffectComposer
   */
  setComposer(composer) {
    this.composer = composer ?? null
  }
  /**
   * Size the canvas's drawing buffer, and every buffer drawn into on the
   * way to it, to the container's CSS size times the pixel ratio
   * (viewerPixelRatio). IfcContext calls it when the container's size or
   * the window's devicePixelRatio changes (IfcContext#setupWindowRescale).
   *
   * Every frame is drawn through the composer, into its own buffers, and
   * those are then drawn onto the canvas: buffers left at the size they
   * were made at (the window's when the viewer was built) are stretched
   * onto a canvas that has since grown, and the picture is pixelated
   * (#2521). The same with a pixel ratio read only once: a window moved to
   * a denser display, or zoomed, kept drawing at the old ratio. Since one
   * viewer is kept for the page (open-t200 slice 2e) nothing rebuilds them
   * at the next model open either. postprocessing's `setSize` sizes the
   * composer's buffers and passes (AO, outline, the hover overlay's cache)
   * from the renderer's drawing buffer.
   *
   * A call that changes nothing (a window resize and the container's
   * ResizeObserver both report one change) returns at once, so a drag
   * reallocates the buffers at most once per size it passes through, and
   * the ResizeObserver reports at most once a frame. A container with no
   * size (not laid out, or hidden) is left as it is.
   */
  adjustRendererSize() {
    const width = this.container.clientWidth
    const height = this.container.clientHeight
    const pixelRatio = viewerPixelRatio(window.devicePixelRatio)
    const last = this.appliedSize
    if (width <= 0 || height <= 0 ||
        (last && last.width === width && last.height === height && last.pixelRatio === pixelRatio)) {
      return
    }
    this.appliedSize = {width, height, pixelRatio}
    if (this.renderer.getPixelRatio() !== pixelRatio) {
      this.renderer.setPixelRatio(pixelRatio)
    }
    this.renderer.setSize(width, height)
    this.postProduction.setSize(width, height)
    this.renderer2D.setSize(width, height)
    // No arguments: the composer reads the size just set, and sizes its
    // buffers from the drawing buffer (CSS size times the pixel ratio).
    this.composer?.setSize()
    // A viewer painting on demand paints nothing until asked, and the
    // frame on screen is the old size's (DESIGN.md "Render loop").
    requestPaint()
  }
  newScreenshot(camera, dimensions) {
    const previousDimensions = this.getSize()
    const domElement = this.renderer.domElement
    const tempCanvas = domElement.cloneNode(true)
    // Using a new renderer to make screenshots without updating what the user sees in the canvas
    if (!this.tempRenderer) {
      this.tempRenderer = new WebGLRenderer({
        canvas: tempCanvas,
        antialias: true,
        logarithmicDepthBuffer: true,
        preserveDrawingBuffer: process.env.THREE_PDB_IS_ENABLED || false,
      })
      this.tempRenderer.localClippingEnabled = true
    }
    if (dimensions) {
      this.tempRenderer.setSize(dimensions.x, dimensions.y)
      this.context.ifcCamera.updateAspect(dimensions)
    }
    // todo add this later to have a centered screenshot
    // await this.context.getIfcCamera().currentNavMode.fitModelToFrame();
    const scene = this.context.getScene()
    const cameraToRender = camera || this.context.getCamera()
    // A draw like the loop's: what three mutates inside it is no change to
    // paint (renderDemand.js#runPaint).
    runPaint(() => this.tempRenderer.render(scene, cameraToRender))
    const result = this.tempRenderer.domElement.toDataURL()
    if (dimensions) {
      this.context.ifcCamera.updateAspect(previousDimensions)
    }
    return result
  }
  setupRenderers() {
    this.renderer.localClippingEnabled = true
    this.container.appendChild(this.renderer.domElement)
    this.renderer2D.domElement.style.position = 'absolute'
    this.renderer2D.domElement.style.top = '0px'
    this.renderer2D.domElement.style.pointerEvents = 'none'
    this.container.appendChild(this.renderer2D.domElement)
  }
}
// # sourceMappingURL=renderer.js.map
