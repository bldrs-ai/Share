import {RenderPass} from 'postprocessing'
import {Matrix4} from 'three'
import {isFeatureEnabled} from '../../FeatureFlags'
import {EARTH_FRAME_KEY, renderToEcefMatrix, validEarthFrame} from '../../model/earthFrame'
import {requestPaint} from '../three/renderDemand'
import {createCesiumGuestHost} from './cesiumGuestHost'
import {EarthPass} from './earthPass'


/**
 * The Earth under a located model (`view-310`, #2403; work item #2412 of Track
 * `apps-t301`, design/tracks/apps-t301/earth.md): celestiary's Cesium guest
 * page in a cross-origin iframe (cesiumGuestHost.js), its frames composed
 * behind the model (earthPass.js).
 *
 * Behind `?feature=earth`: a model whose load stamped an Earth frame
 * (`userData.earthFrame`, model/earthFrame.js) gets the Earth when the viewer
 * grounds it (ShareViewer#groundModel, at a load's end and at an attach of a
 * filled root), and loses it at detach. The layers control
 * (Components/Earth/EarthControl.jsx) hides and shows it through
 * ShareViewer#setEarthShown, which switches the pass off and pauses the
 * host: a hidden layer posts the guest no views, so it draws nothing and
 * fetches no tiles.
 *
 * Tiles are the guest's free tier (`tiles=free`, celestiary/web#416) for
 * everyone: the Blue Marble everywhere, USGS orthoimagery in the US and
 * Mapterhorn's terrain, with no ion and no account, so no one is metered.
 * ion's imagery and terrain for signed-in users (`tiles=ion`) is a later
 * option.
 *
 * Nothing about the model leaves the page but its place: the guest gets the
 * camera in ECEF metres, never a file name, URL or path.
 */
export class EarthLayer {
  /**
   * @param {object} viewer the ShareViewer
   * @param {object} model the model root carrying `userData.earthFrame`
   * @param {object} frame its valid Earth frame
   * @param {object} [opts]
   * @param {Function} [opts.onFailed] `(layer) => void`, once, when the guest
   *   page fails (refused this origin, never answered, or errored): the
   *   viewer drops the layer and the model shows as without it
   * @param {Function} [opts.onCredits] `(layer) => void` when the guest's
   *   credits change (`layer.credits`)
   * @param {boolean} [opts.shown] whether it draws from the start (default true)
   */
  constructor(viewer, model, frame, {onFailed = null, onCredits = null, shown = true} = {}) {
    this.viewer = viewer
    this.model = model
    // The guest's credits, [{text?, href?, img?}] (CesiumGuestAPI.md, "Credits").
    this.credits = []
    const renderer = viewer.context.getRenderer()
    const postProcessor = viewer.postProcessor
    this.composer = postProcessor.getComposer
    this.renderToEcef = renderToEcefMatrix(frame, model.userData)
    this.worldToEcef = new Matrix4()
    this.inverseWorld = new Matrix4()
    this.host = createCesiumGuestHost({
      renderer,
      tiles: 'free',
      container: renderer.domElement.parentElement ?? document.body,
      onFrame: requestPaint,
      onCredits: (credits) => {
        this.credits = credits
        onCredits?.(this)
      },
      onError: (e) => {
        console.warn('Earth layer:', e)
        onFailed?.(this)
      },
    })
    this.pass = new EarthPass(this.host, viewer.context.getCamera(), () => this.worldToEcefNow())
    this.pass.enabled = shown
    this.host.setPaused(!shown)
    this.composer.addPass(this.pass, earthPassIndex(this.composer.passes, postProcessor._toneMappingPass))
    requestPaint()
  }


  /** @return {boolean} whether the Earth is drawn */
  get shown() {
    return this.pass.enabled
  }


  /**
   * Draw the Earth or not. Hidden, the pass is skipped and the host paused
   * (cesiumGuestHost.js `setPaused`), so no views go to the guest, even
   * while its tiles load, and its frames ask for no paints: it goes idle,
   * keeping its page and tiles, and comes back at once.
   *
   * @param {boolean} shown
   */
  setShown(shown) {
    this.pass.enabled = shown
    this.host.setPaused(!shown)
    requestPaint()
  }


  /**
   * The scene's world → ECEF: the model's render frame → ECEF, after the
   * model's own placement is undone. Read per paint, since the model's
   * matrix can change (a placement, the follow).
   *
   * @return {Matrix4}
   */
  worldToEcefNow() {
    this.model.updateMatrixWorld()
    this.inverseWorld.copy(this.model.matrixWorld).invert()
    return this.worldToEcef.multiplyMatrices(this.renderToEcef, this.inverseWorld)
  }


  /** Take the pass out and close the guest. */
  dispose() {
    this.composer.removePass(this.pass)
    this.pass.dispose()
    this.host.dispose()
    requestPaint()
  }
}


/**
 * Where the Earth goes in the composer: right after the RenderPass and the
 * stages baked into the hover overlay's cache (the AO, inPlacePass.js), so
 * before the overlay's own pass (hoverOverlay.js, which goes after the last
 * baked stage) and before tone mapping. The Earth is baked too: a full paint's
 * cache must hold it, or an overlay-only paint shows the frame without it.
 *
 * @param {Array<object>} passes the composer's
 * @param {object} toneMappingPass the fallback without a RenderPass
 * @return {number}
 */
export function earthPassIndex(passes, toneMappingPass) {
  const render = passes.findIndex((pass) => pass instanceof RenderPass)
  if (render < 0) {
    return passes.indexOf(toneMappingPass)
  }
  let at = render + 1
  while (passes[at]?.bakesIntoHoverCache === true) {
    at++
  }
  return at
}


/**
 * @param {object} viewer
 * @param {object} model
 * @return {boolean} whether this viewer can show the Earth under this model:
 *   the flag is on, the model has a valid Earth frame and the composer has the
 *   tone-mapping pass and the depth the composition needs (the look is on)
 */
export function canShowEarth(viewer, model) {
  return isFeatureEnabled('earth') &&
    validEarthFrame(model?.userData?.[EARTH_FRAME_KEY]) !== null &&
    Boolean(viewer?.postProcessor?._toneMappingPass) &&
    Boolean(viewer?.context?.getRenderer?.())
}


/**
 * @param {object} viewer
 * @param {object} model
 * @param {object} [opts] EarthLayer's
 * @return {?EarthLayer} the layer, or null when {@link canShowEarth} says no
 */
export function earthLayerFor(viewer, model, opts = {}) {
  if (!canShowEarth(viewer, model)) {
    return null
  }
  return new EarthLayer(viewer, model, validEarthFrame(model.userData[EARTH_FRAME_KEY]), opts)
}
