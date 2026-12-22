import {captureException} from '@sentry/react'
import {RenderPass} from 'postprocessing'
import {Matrix4} from 'three'
import {EARTH_FRAME_KEY, renderToEcefMatrix, validEarthFrame} from '../../model/earthFrame'
import {requestPaint} from '../three/renderDemand'
import {GuestFailure, createCesiumGuestHost} from './cesiumGuestHost'
import {EarthPass} from './earthPass'
import {isEarthOn} from './earthMode'


// The guest's tiers (CesiumGuestAPI.md, "The URL", `tiles`).
const GUEST_TIERS = ['free', 'open', 'ion']


/**
 * The guest's tier for this page: `free`, or another named by
 * `?earthTiles=`, which is how the tiers are compared on a preview. Not the
 * default for anyone: `ion` is metered on Bldrs' ion account by session
 * (celestiary's CESIUM.md, "Cesium ion sessions"), and `open` is
 * OpenStreetMap's own servers, whose policy rules out an app's default-on
 * traffic.
 *
 * @param {string} [search] a URL's query, the page's by default
 * @return {string} 'free', 'open' or 'ion'
 */
export function guestTiles(search = globalThis.location?.search ?? '') {
  const asked = new URLSearchParams(search).get('earthTiles')
  return GUEST_TIERS.includes(asked) ? asked : 'free'
}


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
 * option; `?earthTiles=ion` (or `open`) picks another tier for a page now, to
 * compare them on a preview (guestTiles).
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
   * @param {Function} [opts.report] `(error, context)`: Sentry's
   *   captureException, for {@link reportGuestFailure}
   */
  constructor(viewer, model, frame, {onFailed = null, onCredits = null, shown = true,
    report = captureException} = {}) {
    this.viewer = viewer
    this.model = model
    // The guest's credits, [{text?, href?, img?}] (CesiumGuestAPI.md, "Credits").
    this.credits = []
    const renderer = viewer.context.getRenderer()
    const postProcessor = viewer.postProcessor
    this.composer = postProcessor.getComposer
    this.frame = frame
    this.renderToEcef = renderToEcefMatrix(frame, model.userData)
    // The terrain's height at the site, once the guest has it (groundOnTerrain).
    this.groundHeight = null
    this.groundAsk = null
    // A status came while an ask was out: ask again once it's answered.
    this.askAgain = false
    this.tilesLoaded = false
    this.disposed = false
    this.worldToEcef = new Matrix4()
    this.inverseWorld = new Matrix4()
    const tiles = guestTiles()
    this.host = createCesiumGuestHost({
      renderer,
      tiles,
      container: renderer.domElement.parentElement ?? document.body,
      onFrame: requestPaint,
      onStatus: (status) => {
        this.tilesLoaded = status.tilesLoaded === true
        if (this.tilesLoaded || !this.placed) {
          this.groundOnTerrain()
        }
      },
      onCredits: (credits) => {
        this.credits = credits
        onCredits?.(this)
      },
      onError: (e) => {
        console.warn('Earth layer:', e)
        reportGuestFailure(e, {tiles, report})
        onFailed?.(this)
      },
    })
    this.pass = new EarthPass(this.host, viewer.context.getCamera(), () => this.worldToEcefNow())
    // A model placed by its IfcSite floats over (or under) the terrain until
    // the guest knows the ground's height there (groundOnTerrain), and with
    // the map drawn that reads as the model sliding across the fields: the
    // Earth is held back until then. The guest loads all the while.
    this.placed = frame.source !== 'ifcSite'
    this.pass.composes = this.placed
    this.pass.enabled = shown
    this.host.setPaused(!shown)
    this.composer.addPass(this.pass, earthPassIndex(this.composer.passes, postProcessor._toneMappingPass))
    requestPaint()
  }


  /**
   * Set a model placed by its IfcSite on the terrain at the site: its world
   * origin, the site's reference point, at the ground's height there.
   *
   * IfcSite's RefElevation is above sea level, often left at 0, and Share has
   * no geoid to take it to the ellipsoid (earthFrame.js), while the guest's
   * terrain is over the ellipsoid. index.ifc says 0 in Sarnen, where the
   * ground is ~520 m over the ellipsoid: the model sat half a kilometre under
   * the terrain, drawn in front of it (the model in front, v0) and sliding
   * across the fields with parallax as the camera turned (#2529's preview).
   * The terrain's own height puts its origin on the ground the user sees.
   *
   * Asked on each of the guest's statuses until the first answer, which
   * lets the Earth be drawn (the constructor holds it back till then), and
   * again each time its tiles finish loading, since finer tiles answer
   * closer. A map conversion's frame (an explicit height datum) is left as it
   * is. No height once the tiles have all loaded means there's no terrain
   * under the site: the Earth is drawn with the model where its frame puts it.
   */
  groundOnTerrain() {
    if (this.frame.source !== 'ifcSite') {
      return
    }
    if (this.groundAsk) {
      this.askAgain = true
      return
    }
    // Read when the answer comes: the tiles may have finished meanwhile.
    this.groundAsk = this.host.heightAt(this.frame.lat, this.frame.lon).then((height) => {
      this.groundAsk = null
      if (this.disposed) {
        return
      }
      const settled = this.tilesLoaded
      if (height !== null && height !== this.groundHeight) {
        this.groundHeight = height
        this.renderToEcef = renderToEcefMatrix({...this.frame, height}, this.model.userData)
      }
      if (height !== null || settled) {
        this.placed = true
        this.pass.composes = true
      }
      requestPaint()
      if (this.askAgain) {
        this.askAgain = false
        this.groundOnTerrain()
      }
    })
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
    this.disposed = true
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
 *   the Earth is on (earthMode.js: the flag, no kill switch), the model has a valid Earth frame and the composer has the
 *   tone-mapping pass and the depth the composition needs (the look is on)
 */
export function canShowEarth(viewer, model) {
  return isEarthOn() &&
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


// The conditions reported on this page: a guest that is down fails for every
// located model a session opens, and one event says it (the viewer already
// asks no more of a guest that failed for the same model).
const reportedFailures = new Set()


/**
 * Report a failed guest page to Sentry, once per page per condition, at
 * `warning`: the user sees the model as it is without the Earth (the viewer
 * drops the layer and gives the ground back), but the Earth is gone for
 * everyone the guest fails for, and someone should go look (celestiary's
 * guest deploy, pmy.party, the protocol).
 *
 * Structured fields only, never the error's text: the guest's own message is
 * free text from another origin, and nothing about the model (its place,
 * name or path) goes anywhere. The guest page's URL is a fixed public one and
 * isn't sent either; the condition says enough to start.
 *
 * @param {Error} err onError's, with `condition` a GuestFailure
 * @param {object} [opts]
 * @param {string} [opts.tiles] the guest's tier (guestTiles)
 * @param {Function} [opts.report] `(error, context)`: captureException
 * @return {boolean} whether it was reported (false for a repeat)
 */
export function reportGuestFailure(err, {tiles = 'free', report = captureException} = {}) {
  const known = Object.values(GuestFailure)
  const condition = known.includes(err?.condition) ? err.condition : 'unknown'
  if (reportedFailures.has(condition)) {
    return false
  }
  reportedFailures.add(condition)
  const tags = {earth_guest_failure: condition, earth_tiles: tiles}
  if (condition === GuestFailure.OLD_PROTOCOL) {
    tags.earth_guest_version = Number.isFinite(err.guestVersion) ? String(err.guestVersion) : 'none'
  }
  try {
    report(new Error(`Earth guest page failed: ${condition}`), {
      level: 'warning',
      fingerprint: ['earth-guest', condition],
      tags,
    })
  } catch {
    // Reporting is best-effort: the fallback must not depend on it.
  }
  return true
}


/** Forget what was reported, for tests. */
export function resetGuestFailureReportsForTest() {
  reportedFailures.clear()
}
