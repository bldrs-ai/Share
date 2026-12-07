import {captureException, setTag} from '@sentry/react'
import {
  AntialiasMode,
  antialiasingOffReason,
  antialiasingOrDefault,
  isMethodActive,
  multisampleSamplesFor,
} from './display/antialiasMode'
import {requestPaint} from './three/renderDemand'


/** Why multisampling can't run on this device, by `ViewerAntialiasing#multisampleUnavailable`. */
export const MultisampleUnavailable = Object.freeze({
  // `MAX_SAMPLES` under 2 (or no renderer): nothing to multisample with.
  NO_SAMPLES: 'noSamples',
  // The driver wouldn't complete a multisampled framebuffer in the
  // composer's formats (multisampleRenderPass.js); reported to Sentry.
  INCOMPLETE: 'incomplete',
})


/**
 * ViewerAntialiasing — applies the antialiasing setting
 * (display/antialiasMode.js, #2525) to one viewer's post processor, and
 * switches the At rest methods with the camera.
 *
 * **The motion seam.** motionAO.js already decides when the camera moves and
 * when it rests (camera-controls `update`; `REST_MS` and `REST_FRAMES` in an
 * onFrame hook; a model load counts as motion) for AO and the contact shadow.
 * It calls `setAtRest` here on each change, so At rest adds no timer and no
 * listener of its own, and rests exactly when AO fades back in.
 *
 * **Each switch paints.** A method turning on or off changes nothing three's
 * hooks or the scene probe see (it is a composer pass), so this asks for a
 * full paint, and first drops the hover overlay's cached frame
 * (HoverOverlay#invalidate): the cache holds the scene as it was drawn,
 * multisampled or not, and an overlay paint after a switch would put the old
 * one back.
 *
 * **Off is today's path.** With both methods off the scene pass draws as the
 * RenderPass did, SMAA's pass is never built (or, once built, disabled with
 * the canvas drawn by the pass before it, as before), and nothing allocates.
 */
export class ViewerAntialiasing {
  /**
   * @param {object} postProcessor CustomPostProcessor
   * @param {object} [deps]
   * @param {number} [deps.maxSamples] the renderer's `capabilities.maxSamples`
   * @param {Function} [deps.getHoverOverlay] `() => HoverOverlay|null`
   * @param {Function} [deps.paint] asks for a full paint (requestPaint)
   * @param {Function} [deps.tag] `(name, value)`: Sentry's setTag
   * @param {Function} [deps.report] `(error, context)`: Sentry's captureException
   */
  constructor(postProcessor, {maxSamples = 0, getHoverOverlay = () => null, paint = requestPaint,
    tag = setTag, report = captureException} = {}) {
    this.postProcessor = postProcessor
    this.getHoverOverlay = getHoverOverlay
    this.paint = paint
    this.tag = tag
    this.report = report
    this.samples = multisampleSamplesFor(maxSamples)
    this.unavailable = this.samples > 0 ? null : MultisampleUnavailable.NO_SAMPLES
    const renderPass = postProcessor?.getRenderPass?.()
    if (renderPass) {
      renderPass.onFailed = (error) => this.multisampleFailed_(error)
    }
    this.setting = {multisample: AntialiasMode.OFF, post: AntialiasMode.OFF}
    this.isAtRest = true
    this.isMultisampleOn = false
    this.isEdgeOn = false
    this.isDisposed = false
    // The Display menu follows `unavailable` through onUnavailableChange: a
    // framebuffer failure lands during a paint, with the menu maybe open.
    this.unavailableListeners = new Set()
    // How many times what runs changed (each a repaint), for tests and the
    // PR's measurements of a motion cycle.
    this.switches = 0
  }


  /**
   * @return {string|null} a `MultisampleUnavailable` reason, or null when
   *   this device can multisample
   */
  multisampleUnavailable() {
    return this.unavailable
  }


  /**
   * Follow `multisampleUnavailable()`: it changes once, when the first
   * multisampled paint fails its framebuffer check (multisampleFailed_).
   *
   * @param {Function} listener `(reason) => void`
   * @return {Function} removes the listener
   */
  onUnavailableChange(listener) {
    this.unavailableListeners.add(listener)
    return () => this.unavailableListeners.delete(listener)
  }


  /** @return {number} samples multisampling uses here; 0 when unavailable */
  getSamples() {
    return this.samples
  }


  /** @return {{multisample: string, post: string}} the setting applied */
  getSetting() {
    return {...this.setting}
  }


  /**
   * Apply a setting (antialiasMode.js#getAntialiasing gives the page's).
   *
   * @param {object} setting `{multisample, post}`
   */
  setSetting(setting) {
    this.setting = antialiasingOrDefault(setting, this.setting)
    this.report_()
    this.apply_()
  }


  /**
   * The camera rested, or started moving (motionAO.js).
   *
   * @param {boolean} isAtRest still, and no model loading
   */
  setAtRest(isAtRest) {
    const next = isAtRest === true
    if (next === this.isAtRest) {
      return
    }
    this.isAtRest = next
    this.apply_()
  }


  /** Stop switching; the post processor is disposed with the viewer. */
  dispose() {
    this.isDisposed = true
    this.unavailableListeners.clear()
  }


  /**
   * Push what should run now into the post processor; paint if it changed.
   *
   * @private
   */
  apply_() {
    if (this.isDisposed || !this.postProcessor) {
      return
    }
    const wantsMultisample = this.setting.multisample !== AntialiasMode.OFF && this.unavailable === null
    const multisampleOn = wantsMultisample && isMethodActive(this.setting.multisample, this.isAtRest)
    // Samples follow the mode, not the motion: an At rest target is kept
    // while the camera moves, so a motion cycle allocates nothing.
    this.postProcessor.setMultisample?.(wantsMultisample ? this.samples : 0, multisampleOn)
    const edgeOn = isMethodActive(this.setting.post, this.isAtRest)
    // Only built once asked for, and freed again at Off, so Off is the
    // composer as it was. Its lookup textures decode a task later, so it
    // paints again then. At rest keeps it built while the camera moves.
    let edgeNow = false
    if (this.setting.post === AntialiasMode.OFF) {
      this.postProcessor.disposeEdgeSmoothing?.()
    } else if (edgeOn || this.postProcessor.getEdgePass?.()) {
      const hasEdge = this.postProcessor.setEdgeSmoothingActive?.(edgeOn, () => this.repaint_()) === true
      edgeNow = hasEdge && edgeOn
    }
    if (multisampleOn === this.isMultisampleOn && edgeNow === this.isEdgeOn) {
      return
    }
    this.isMultisampleOn = multisampleOn
    this.isEdgeOn = edgeNow
    this.switches++
    this.repaint_()
  }


  /**
   * A multisampled target failed its framebuffer check: the pass already
   * draws without it. Off for this viewer, the menu row disabled with the
   * reason, and one Sentry warning, since it means the target's formats
   * need fixing for this driver.
   *
   * @param {Error} error
   * @private
   */
  multisampleFailed_(error) {
    this.unavailable = MultisampleUnavailable.INCOMPLETE
    this.samples = 0
    this.report_()
    try {
      this.report?.(error, {
        level: 'warning',
        fingerprint: ['antialiasing', 'multisample-incomplete'],
        tags: {antialiasing_failure: 'multisample-incomplete'},
      })
    } catch {
      // Reporting is best-effort.
    }
    this.apply_()
    for (const listener of [...this.unavailableListeners]) {
      try {
        listener(this.unavailable)
      } catch {
        // A listener's failure must not stop the fallback or the others.
      }
    }
  }


  /** @private */
  repaint_() {
    if (this.isDisposed) {
      return
    }
    this.getHoverOverlay()?.invalidate?.()
    this.paint()
  }


  /**
   * The setting as a Sentry scope tag, so a rendering bug report says how
   * edges were drawn. Best-effort.
   *
   * @private
   */
  report_() {
    const reason = antialiasingOffReason()
    const value = reason === null ?
      `ms:${this.unavailable === null ? this.setting.multisample : this.unavailable},post:${this.setting.post}` :
      `off:${reason}`
    try {
      this.tag?.('antialiasing', value)
    } catch {
      // Reporting is best-effort.
    }
  }
}
