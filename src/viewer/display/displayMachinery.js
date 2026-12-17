import {ResidencyController, ResidencyMetric} from '../../model/ResidencyController'
import {MotionResidency} from '../residency/MotionResidency'
import {
  applyMotionResidencyOverrides,
  applyResidencyOverrides,
  resolvedAppearance,
} from './DisplayController'
import {createGridOverlay, fetchGridAxes, modelCanFetchGrid, showGridOverlay} from './gridMode'
import {isMotionResidencyOn} from './motionResidencyMode'
import {RESIDENCY_FULL} from './residencyMode'


// How long an idle grid read may wait for idle time before it runs anyway.
const IDLE_TIMEOUT_MS = 2000


/**
 * The viewer's half of a model's display (#2613): what a model session's
 * display (session/display/modelDisplay.js) needs from the viewer layer, which
 * the session layer may not import (sessionImports.test.js). The view hands
 * it to the page's session host (`ModelSessionHost#configure`'s `display`,
 * Containers/useModelSessionHost.js), as it hands over the loader and the
 * edit context's maker. Each entry is the viewer's own code, unchanged: the
 * decisions of when to build, apply and take out are the session's.
 */
export const displayMachinery = Object.freeze({
  /**
   * The model-scope appearance the override stack resolves to
   * (DisplayController.js#resolvedAppearance): the residency metric the
   * selection re-ranks by, and whether the grid is drawn.
   */
  resolve: resolvedAppearance,

  /** The at-rest residency setting, onto the model's controller. */
  applyResidency: applyResidencyOverrides,

  /** The while-moving setting, onto the motion driver. */
  applyMotionResidency: applyMotionResidencyOverrides,

  /** @return {boolean} whether motion residency is on (its kill switch is off) */
  isMotionOn: isMotionResidencyOn,

  /**
   * The model's residency controller (B2). Built here rather than in the
   * session because the model layer's batch code reaches `@sentry/react`,
   * and so React, which the session layer's import graph may not
   * (sessionImports.test.js).
   *
   * @param {object} model the model's root
   * @param {object} options ResidencyController's: `getCamera`, `getSelectionCenter`
   * @return {object} a ResidencyController; one over no instances (`instanceCount` 0) offers no slider
   */
  makeResidency: (model, options) => new ResidencyController(model, options),

  /** The metric whose order a new selection changes at once (ResidencyMetric.DISTANCE). */
  distanceMetric: ResidencyMetric.DISTANCE,

  /**
   * The camera-motion driver (B3) over a controller, on the viewer's camera
   * controls and frame loop.
   *
   * @param {object} controller a ResidencyController
   * @param {object} viewer the ShareViewer
   * @param {object} options
   * @param {Function} options.onGestureEnd `(percent) => void`: what Auto
   *   settled on, at each rest, for the menu to show
   * @return {object|null} a MotionResidency, or null with no viewer context
   */
  makeMotionDriver(controller, viewer, {onGestureEnd}) {
    const context = viewer?.context
    if (!context) {
      return null
    }
    return new MotionResidency(controller, {
      controls: context.getCameraControls?.() ?? null,
      onFrame: (fn) => context.onFrame?.(fn) ?? null,
      renderDemand: context.getRenderDemand?.() ?? null,
      gl: context.getRenderer?.()?.getContext?.() ?? null,
      onGestureEnd: (fraction) => onGestureEnd(Math.round(fraction * RESIDENCY_FULL)),
      // Not while AO is still fading out (motionAO.js): Auto measures
      // AO-free frames only.
      shouldTime: () => !viewer?.postProcessor?.isAORunning?.(),
    })
  },

  /** Whether the model's engine can be asked for its grid (gridMode.js). */
  canReadGrid: modelCanFetchGrid,

  /** The model's grid records, read once per model (gridMode.js). */
  readGridAxes: fetchGridAxes,

  /**
   * Show the model's grid lines in the viewer's scene.
   *
   * @param {object} model
   * @param {object} viewer the ShareViewer, whose scene the lines go in
   * @param {Array<object>} records
   * @param {string} [color] the lines' CSS color (the theme's mid-grey)
   * @return {Function|null} takes them out again; null with nothing shown
   */
  showGrid(model, viewer, records, color) {
    let scene = null
    try {
      scene = viewer?.context?.getScene?.() ?? null
    } catch {
      // A disposed viewer can still be the page's until the next one is
      // set, and its context throws once disposed: no scene to draw in.
      scene = null
    }
    if (!scene) {
      return null
    }
    const overlay = createGridOverlay(model, records, color ? {color} : undefined)
    return overlay ? showGridOverlay(scene, overlay) : null
  },

  /**
   * Run `fn` when the page is idle, or after {@link IDLE_TIMEOUT_MS} at the
   * latest; a plain timeout where there is no `requestIdleCallback` (Safari
   * before 18, jsdom).
   *
   * @param {Function} fn
   * @return {Function} cancel
   */
  whenIdle(fn) {
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(fn, {timeout: IDLE_TIMEOUT_MS})
      return () => window.cancelIdleCallback(handle)
    }
    const handle = setTimeout(fn, 0)
    return () => clearTimeout(handle)
  },
})
