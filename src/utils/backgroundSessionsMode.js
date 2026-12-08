// Whether a switch may keep the left model alive in the background, or every
// switch is a close (open-205 #2031; engine-worker.md §5.2, "The cap: one
// predicate"). One decision, in the base layer, because the engine layer reads
// it for its limits (engine/EngineHost.js#limits, #mayKeepInBackground) and
// the session layer for a session that holds no engine; nothing else reads it.
//
// Shaped like utils/spaModelNavMode.js and engine/engineRoute.js, for the same
// reason: `isFeatureEnabled` ORs a static flag with the URL, so the rollback
// is read from the static flag alone and first, where no `?feature=workspace`
// link can override it.
//
// Slice 1b of design/tracks/open-t200/layering.md declared it; slice 3b
// widens the cap by it (EngineHost.js#limits, engineBudget.js#budgetLimits).
import {flags, isFeatureEnabled} from '../FeatureFlags'
import {viewerPerOpenReason} from './singleViewerMode'
import {modelPageLoadReason} from './spaModelNavMode'


/** Why a switch closes the left model, by {@link singleModelReason}. */
export const SingleModelReason = Object.freeze({
  // `disableBackgroundSessions` is on in FeatureFlags.js: the prod rollback.
  ROLLBACK: 'rollback',
  // Every open is a page load (utils/spaModelNavMode.js), so nothing survives
  // a switch to keep.
  PAGE_LOADS: 'pageLoads',
  // A viewer per open (utils/singleViewerMode.js, slices 2c–2e): the left
  // model's scene is disposed with its viewer, so there is nothing to keep.
  // `disableSingleViewer` (either form) forces cap 1 through this.
  NO_SINGLE_VIEWER: 'noSingleViewer',
  // `workspace` is off: there is no surface to return to a left model from
  // (#2011 decision 6).
  NO_WORKSPACE: 'noWorkspace',
  // `?feature=disableBackgroundSessions`, this session's kill switch.
  KILL_SWITCH: 'disableBackgroundSessions',
})


/**
 * Why a switch on this page closes the model left, or null when it may keep
 * it in the background. Read at each call, like every `?feature=`: the query
 * rides from one open to the next (`withCurrentSearch`).
 *
 * @return {string|null} a `SingleModelReason`, or null
 */
export function singleModelReason() {
  if (flags?.find((f) => f.name === 'disableBackgroundSessions')?.isActive) {
    return SingleModelReason.ROLLBACK
  }
  if (modelPageLoadReason() !== null) {
    return SingleModelReason.PAGE_LOADS
  }
  if (viewerPerOpenReason() !== null) {
    return SingleModelReason.NO_SINGLE_VIEWER
  }
  if (!isFeatureEnabled('workspace')) {
    return SingleModelReason.NO_WORKSPACE
  }
  if (isFeatureEnabled('disableBackgroundSessions')) {
    return SingleModelReason.KILL_SWITCH
  }
  return null
}


/** @return {boolean} whether the predicate allows background sessions */
export function isBackgroundSessionsOn() {
  return singleModelReason() === null
}


/**
 * The mode as one closed string, for a Sentry tag or a GA param: `on`, or
 * `off:<reason>`. Never anything about the model.
 *
 * @return {string}
 */
export function backgroundSessionsMode() {
  const reason = singleModelReason()
  return reason === null ? 'on' : `off:${reason}`
}


/**
 * Whether slice 4's eviction and dormancy are on (design/tracks/open-t200/
 * layering.md §7 "4"): a background session whose engine is evicted keeps
 * its scene and rehydrates an engine for the reads that need one, and one
 * over the scene count goes dormant, its state kept. Off, both are slice
 * 3b's: the over-count session is closed, an evicted one dropped and loaded
 * again on its return. Only meaningful while background sessions are on
 * ({@link isBackgroundSessionsOn}); the static flag is the prod rollback and
 * is read first, as for `disableBackgroundSessions`.
 *
 * @return {boolean}
 */
export function isSessionEvictionOn() {
  if (flags?.find((f) => f.name === 'disableSessionEviction')?.isActive) {
    return false
  }
  return !isFeatureEnabled('disableSessionEviction')
}


/**
 * Whether the model left just before the one on screen is kept live rather
 * than resting (Share#2451, `ModelSessionHost#isKeptForSwap`), so swapping
 * between two models resumes each way. Off, every left model rests once its
 * load and GLB write are done, as slice 3b's did. Only meaningful while
 * background sessions are on ({@link isBackgroundSessionsOn}); the static
 * flag is the prod rollback and is read first.
 *
 * @return {boolean}
 */
export function isSwapKeepOn() {
  if (flags?.find((f) => f.name === 'disableSwapKeep')?.isActive) {
    return false
  }
  return !isFeatureEnabled('disableSwapKeep')
}
