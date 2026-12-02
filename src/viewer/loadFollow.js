import {Sphere, Vector3} from 'three'
import debug, {WARN} from '../utils/debug'
import {LoadEvent} from '../model/loadEvents'
import {robustBoundsFromElements} from '../model/robustBounds'
import {USER_CAMERA_EVENT} from '../utils/paintRequest'
import {FRAMING_MARGIN, applyCameraLimits, cameraLimitsForSphere} from './three/cameraLimits'


/**
 * The viewer's side of a load: follow the camera and paint, from the events
 * the load dispatches on its root (model/loadEvents.js; layering.md §4.6,
 * slice 2a). The load itself (`loader/ProgressiveLoadSession.js`) sees no
 * camera, controls or `RenderDemand`: before 2a it held all three, read the
 * `#c:` test itself, and so imported upward into the viewer and the UI.
 *
 * | Event | What the follow does |
 * |---|---|
 * | `loadstart` | opens the load's on-demand scope (`RenderDemand#begin`) |
 * | `loadbounds` | the camera follow, below, and a background paint after the first mesh |
 * | `firstmesh` | paints at once |
 * | `loadend` | stops the follow for good and closes the scope |
 *
 * The camera follow is a STRICT fit of everything shown so far, minus
 * extreme strays. The load's per-element world boxes ride on each
 * `loadbounds` (`elements`), and the fit frames their robust bounds
 * (`model/robustBounds.js` — the same criterion the end-of-load fit uses, so
 * the follow and the final frame never disagree). A refit fires when (and
 * only when) new geometry lands OUTSIDE the volume the camera currently
 * frames — so existing geometry is never pushed offscreen between timer
 * beats. Every fit is instant (a snap, not a tween: see fitUnionToFrame_),
 * on a cadence that grows 250ms → 1s; the follow stops forever the moment
 * the user takes the camera, and never starts when a `#c:` pose pins it.
 */


/** Minimum gap between two follow refits (also the starting cadence). */
const CAMERA_FOLLOW_MIN_MS = 250
/** The cadence cap the exponential growth converges to. */
const CAMERA_FOLLOW_MAX_MS = 1000
/** Per-refit cadence growth factor. */
const CAMERA_FOLLOW_GROWTH = 1.5
/** Box corner count for the sphere-containment test. */
const BOX_CORNERS = 8
/**
 * Refits whose framing sphere barely differs from the one already fitted
 * are skipped — see fitUnionToFrame_. Fraction of the fitted radius.
 */
const REFIT_EPSILON_FRACTION = 0.01
/**
 * How much larger than necessary the framed volume must be before the
 * timer reclaims it. See isOverframed_ — this exists to recover from a
 * stray that inflated the frame, not to track ordinary growth.
 */
const OVERFRAME_FACTOR = 4


/**
 * Follows every load into one root until disposed: the viewer makes one
 * while it shows the root (ShareViewer#addModelRoot) and disposes it when it
 * stops showing it or is disposed itself.
 */
export class LoadFollower {
  /**
   * @param {object} root the session's root (model/loadEvents.js#createModelRoot)
   * @param {object} view what the follow reads, resolved lazily since a load
   *   may start before the controls exist
   * @param {Function} view.getControls () => camera-controls instance
   * @param {Function} view.getCamera () => perspective camera
   * @param {Function} [view.getRenderDemand] () => the viewer's RenderDemand
   *   (`three/renderDemand.js`), or null to paint every frame
   * @param {Function} [view.isCameraPinned] () => whether a `#c:` permalink
   *   pins the camera to an exact pose: the preview still renders, but the
   *   follow leaves the camera where the permalink put it. Read at each
   *   load's start
   */
  constructor(root, view) {
    this.root = root
    /** @type {LoadFollow|null} the follow of the load in flight, if any */
    this.follow = null
    // The load the follow is for (its `loadstart`'s `load`). The root
    // outlives its runs, and a run given up can still be unwinding after the
    // next one started (model/loadEvents.js): its events must not end or
    // move the follow of the load that replaced it.
    this.load = null
    const isFollowed = (event) => this.follow !== null && event.load === this.load
    this.listeners = {
      [LoadEvent.START]: (event) => {
        this.end_()
        this.follow = new LoadFollow(view)
        this.load = event.load
      },
      [LoadEvent.BOUNDS]: (event) => isFollowed(event) && this.follow.onBounds(event),
      [LoadEvent.FIRST_MESH]: (event) => isFollowed(event) && this.follow.onFirstMesh(),
      [LoadEvent.END]: (event) => isFollowed(event) && this.end_(),
    }
    for (const [type, listener] of Object.entries(this.listeners)) {
      root.addEventListener(type, listener)
    }
  }


  /** Stop listening; ends the follow of a load in flight. */
  dispose() {
    for (const [type, listener] of Object.entries(this.listeners)) {
      this.root.removeEventListener(type, listener)
    }
    this.end_()
  }


  /** End the follow of the load in flight, if any. */
  end_() {
    this.follow?.end()
    this.follow = null
    this.load = null
  }
}


/** One load's follow, from its `loadstart` to its `loadend`. */
export class LoadFollow {
  /**
   * @param {object} view see {@link LoadFollower}
   */
  constructor({getControls, getCamera, getRenderDemand = () => null, isCameraPinned = () => false}) {
    this.getControls = getControls ?? (() => null)
    this.getCamera = getCamera ?? (() => null)
    this.isCameraPinned = isCameraPinned()
    this.renderDemand = getRenderDemand() ?? null
    this.endOnDemand = null
    try {
      // open-205 #2043: paint on demand while the model streams in, so the
      // render loop doesn't compete with the parse and the pump for the main
      // thread now that the canvas is live from the first preview mesh.
      this.endOnDemand = this.renderDemand?.begin(this.getControls()) ?? null
    } catch (e) {
      debug(WARN).warn('on-demand rendering not started:', e)
      this.renderDemand = null
    }
    this.hasFirstMesh = false
    this.followStopped = false
    this.followTimer = null
    this.followedControls = null
    this.followDelayMs = CAMERA_FOLLOW_MIN_MS
    this.lastFitMs = 0
    // The load's ElementBoxes stores, from its latest `loadbounds`: what the
    // follow frames. The load owns them; the follow only reads them.
    this.elements = []
    this.fittedSphere = null
    this.overflowPending = false
    // Bounds-change revision, and the revision the overframe check last
    // ran against: isOverframed_ costs a full robust-bounds pass, so the
    // timer only re-evaluates it after new bounds arrived — not on
    // every quiet 250ms-1s tick of a long parse.
    this.boundsRevision_ = 0
    this.overframeCheckedRevision_ = 0
    this.onControlStart = () => this.stopFollow_()
  }


  /**
   * New geometry is on screen, or the preview's frame moved.
   *
   * @param {object} event a `loadbounds` (model/loadEvents.js): `box` the new
   *   geometry's world bounds, a scratch box the load reuses (read here and
   *   not kept), or null for geometry with none; `elements` the stores to
   *   frame; `reframe` the preview's transform changed, so every preview box
   *   moved
   */
  onBounds({box = null, elements = [], reframe = false}) {
    this.elements = elements
    try {
      if (reframe) {
        this.boundsRevision_++
        this.overflowPending = true
        this.maybeRefit_()
        return
      }
      if (box !== null) {
        this.boundsRevision_++
        if (this.fittedSphere !== null && !this.sphereContainsBox_(this.fittedSphere, box)) {
          this.overflowPending = true
        }
      }
      if (this.fittedSphere === null) {
        this.startFollow_()
      } else {
        this.maybeRefit_()
      }
      // The first mesh paints at once on its own event; the rest ask for a
      // paint when the frame budget allows (renderDemand.js).
      if (this.hasFirstMesh) {
        this.renderDemand?.invalidateBackground()
      }
    } catch (e) {
      debug(WARN).warn('camera follow skipped:', e)
    }
  }


  /**
   * The load's first geometry is on screen: what the user is waiting to see,
   * so it paints on the next frame.
   */
  onFirstMesh() {
    this.hasFirstMesh = true
    this.renderDemand?.invalidate()
  }


  /**
   * The load finished or failed: stop the follow for good, and back to
   * painting every frame — everything after the load (cut planes,
   * isolation, hover) expects a live loop.
   */
  end() {
    this.stopFollow_()
    try {
      this.endOnDemand?.()
    } catch (e) {
      debug(WARN).warn('on-demand rendering not ended:', e)
    }
    this.endOnDemand = null
    this.renderDemand = null
  }


  /**
   * Does the fitted sphere contain the whole box?
   *
   * @param {Sphere} sphere
   * @param {object} box Box3
   * @return {boolean}
   */
  sphereContainsBox_(sphere, box) {
    const corner = new Vector3()
    for (let index = 0; index < BOX_CORNERS; ++index) {
      corner.set(
        (index & 1) === 0 ? box.min.x : box.max.x,
        (index & 2) === 0 ? box.min.y : box.max.y,
        (index & 4) === 0 ? box.min.z : box.max.z)
      if (!sphere.containsPoint(corner)) {
        return false
      }
    }
    return true
  }


  /**
   * Is `sphere` within a hair of the one already fitted? Guards the
   * no-op refits an excluded stray would otherwise cause.
   *
   * @param {Sphere} sphere
   * @return {boolean} false when nothing has been fitted yet
   */
  sphereMatchesFitted_(sphere) {
    const fitted = this.fittedSphere
    if (fitted === null) {
      return false
    }
    const epsilon = fitted.radius * REFIT_EPSILON_FRACTION
    return Math.abs(sphere.radius - fitted.radius) <= epsilon &&
      sphere.center.distanceTo(fitted.center) <= epsilon
  }


  /** Start the follow: instant first fit + the timer backstop chain. */
  startFollow_() {
    // A permalink pinned the camera: render the preview but never move the
    // camera. Latching followStopped keeps maybeRefit_/followTick_ inert too.
    if (this.isCameraPinned) {
      this.followStopped = true
      return
    }
    // The user took the camera before there was anything to follow (the
    // overlay lifted early: `disableLoadOverlay`, or a fast index). The
    // listeners below only attach now, so they never heard it; the load's
    // RenderDemand did, from CadView's load-long scope, and is the one record
    // of it (codex review on #2052).
    if (this.renderDemand?.isUserDriving === true) {
      this.followStopped = true
      return
    }
    if (this.followStopped || this.followTimer !== null) {
      return
    }
    try {
      this.followedControls = this.getControls() ?? null
      // `control` as well as `controlstart`: camera-controls sends a wheel
      // zoom as `control` alone (it can't tell a scroll's start or end), and
      // a zoom is the user taking the camera as much as a drag is
      // (open-205 #2043; design/new/in-app-model-switch.md §4.2a).
      // USER_CAMERA_EVENT for a camera UI of ours (the ViewCube, a `#c:`
      // pose): renderDemand.js#noteUserCamera.
      this.followedControls?.addEventListener?.('controlstart', this.onControlStart)
      this.followedControls?.addEventListener?.('control', this.onControlStart)
      this.followedControls?.addEventListener?.(USER_CAMERA_EVENT, this.onControlStart)
    } catch {
      this.followedControls = null
    }
    try {
      this.fitUnionToFrame_()
    } catch (e) {
      debug(WARN).warn('camera follow initial fit failed:', e)
    }
    this.followDelayMs = CAMERA_FOLLOW_MIN_MS
    this.followTimer = setTimeout(() => this.followTick_(), this.followDelayMs)
  }


  /**
   * Event-driven refit: called from the geometry events themselves (the
   * load pipeline's scheduler-priority yields starve setTimeout, so the
   * timer alone fires rarely). Refits only on overflow — a strict fit of
   * the union is a visual no-op while new geometry stays inside the
   * framed volume.
   */
  maybeRefit_() {
    if (this.followStopped || !this.overflowPending || this.fittedSphere === null) {
      return
    }
    const now = Date.now()
    if (now - this.lastFitMs < this.followDelayMs) {
      return
    }
    try {
      this.fitUnionToFrame_()
    } catch (e) {
      debug(WARN).warn('camera follow refit failed:', e)
    }
  }


  /**
   * Has the framed volume become far larger than the geometry needs?
   *
   * Refits fire on OVERFLOW only, which is one-directional: the frame can
   * grow but never come back. One stray that inflates the framing sphere
   * is therefore permanent for the rest of the load — every later mesh
   * lands inside the inflated sphere, so nothing ever overflows and no
   * refit is requested. Observed on Snowdon: a fit jumped to radius
   * 318751 at 503 preview meshes, and the following 650 meshes produced
   * no fit at all while the model sat on screen as a sub-pixel speck.
   *
   * The factor is deliberately coarse. Normal growth is already handled
   * by overflow, so this only has to catch the pathological case, and a
   * tight threshold would re-fit on ordinary variation — which is the
   * camera thrash the strict-fit design exists to avoid.
   *
   * @return {boolean}
   */
  isOverframed_() {
    if (this.fittedSphere === null) {
      return false
    }
    const sphere = this.robustSphere_()
    if (sphere === null) {
      return false
    }
    // fittedSphere already carries FRAMING_MARGIN; apply it to the raw
    // radius so the comparison is like-for-like.
    return this.fittedSphere.radius > sphere.radius * FRAMING_MARGIN * OVERFRAME_FACTOR
  }


  /** Timer backstop for overflows that landed inside the refit gap. */
  followTick_() {
    this.followTimer = null
    if (this.followStopped) {
      return
    }
    const staleFrameSuspect = this.boundsRevision_ !== this.overframeCheckedRevision_
    if (staleFrameSuspect) {
      this.overframeCheckedRevision_ = this.boundsRevision_
    }
    if (this.overflowPending || (staleFrameSuspect && this.isOverframed_())) {
      try {
        this.fitUnionToFrame_()
      } catch (e) {
        debug(WARN).warn('camera follow refit failed:', e)
      }
    }
    this.followTimer = setTimeout(() => this.followTick_(), this.followDelayMs)
  }


  /**
   * @return {Sphere|null} the bounding sphere of the robust bounds of
   *   everything shown so far, without margin; null while there is nothing
   *   usable to frame
   */
  robustSphere_() {
    const bounds = robustBoundsFromElements(this.elements)
    if (bounds === null || bounds.box.isEmpty()) {
      return null
    }
    const sphere = new Sphere()
    bounds.box.getBoundingSphere(sphere)
    if (!(sphere.radius > 0) || !Number.isFinite(sphere.radius)) {
      return null
    }
    return sphere
  }


  /**
   * Strictly frame everything shown so far, minus extreme strays: fit
   * the camera to the robust bounding sphere (with margin), pushing the
   * far plane out monotonically so successive refits never pop the
   * projection.
   *
   * The follow uses the same robust criterion as the end-of-load fit
   * (`model/robustBounds.js`) rather than the raw union. Framing the raw
   * union meant one stray instance landing mid-stream (the
   * test-models-private#26 catenaries) zoomed the camera out to a
   * kilometre-scale box for the rest of the load, so the model
   * materialized as a speck and only snapped back at the end. Sharing
   * the criterion also means the follow and the final frame agree —
   * there is no correction to watch when the load settles.
   *
   * **The fit snaps; it does not tween** (open-205 #2043, codex review on
   * #2052). While a model streams in, the viewer paints on demand
   * (three/renderDemand.js): a camera move the user asked for paints at once,
   * the follow's in the background. Updates carry no author, so the follow's
   * move is made where it can be told apart: synchronously, `fitToSphere`
   * without a transition and the controls' `update(0)` inside
   * `RenderDemand#runFollowMove`, which attributes exactly the updates made
   * inside it. A tween's updates would arrive frames later, mixed with a
   * ViewCube snap's or a fit's, and an earlier time window that tried to tell
   * them apart swallowed those. A snap also suits geometry that is itself
   * arriving in steps.
   */
  fitUnionToFrame_() {
    const controls = this.getControls()
    const camera = this.getCamera()
    if (!controls || !camera) {
      return
    }
    const sphere = this.robustSphere_()
    if (sphere === null) {
      return
    }
    sphere.radius *= FRAMING_MARGIN
    // Nothing to do when the pose already frames this sphere — refits
    // fire on any overflow, and geometry excluded as a stray leaves the
    // framing unchanged, which would otherwise move the camera to where
    // it already is once per stray. Stamp lastFitMs anyway: evaluating
    // this cost a full robust-bounds pass, so it has to sit behind the
    // same cadence gate as a real fit or every arriving stray pays for
    // one.
    if (this.sphereMatchesFitted_(sphere)) {
      this.overflowPending = false
      this.lastFitMs = Date.now()
      return
    }
    // camera-controls clamps every dolly to [minDistance, maxDistance],
    // and the OrbitControl activation defaults are minDistance 1 /
    // maxDistance 300 with near 1. Both ends bite, in opposite
    // directions and at opposite scales:
    //
    //  - large model: fit distance exceeds maxDistance 300, so
    //    fitToSphere parks at the clamp and the model overflows;
    //  - sub-metre model: fit distance is under minDistance 1, so
    //    fitToSphere parks *too far out* and the model is a speck, while
    //    near = 1 sits beyond it entirely and clips it in half.
    //
    // The follow used to grow only maxDistance and far, so the second
    // case went unhandled until the end-of-load fit corrected it — read
    // as the model "resizing during load". Derive the whole set from the
    // same place the final fit does; growOnly keeps the outward range
    // monotonic (the union only grows, and a shrinking range would pop
    // the projection between refits) while letting minDistance and near
    // come down off the defaults.
    applyCameraLimits(camera, controls, cameraLimitsForSphere(camera, sphere), true)
    const snap = () => {
      controls.fitToSphere(sphere, false)
      // Apply it now, not on the next frame, so its `update` is made inside
      // runFollowMove (see this method's doc).
      controls.update?.(0)
    }
    if (this.renderDemand === null) {
      snap()
    } else {
      this.renderDemand.runFollowMove(snap)
    }
    this.fittedSphere = sphere
    this.overflowPending = false
    this.lastFitMs = Date.now()
    this.followDelayMs =
      Math.min(this.followDelayMs * CAMERA_FOLLOW_GROWTH, CAMERA_FOLLOW_MAX_MS)
  }


  /** Stop the camera follow forever (user input, the load's end, an unbind). */
  stopFollow_() {
    this.followStopped = true
    if (this.followTimer !== null) {
      clearTimeout(this.followTimer)
      this.followTimer = null
    }
    try {
      this.followedControls?.removeEventListener?.('controlstart', this.onControlStart)
      this.followedControls?.removeEventListener?.('control', this.onControlStart)
      this.followedControls?.removeEventListener?.(USER_CAMERA_EVENT, this.onControlStart)
    } catch {
      // best-effort
    }
    this.followedControls = null
  }
}
