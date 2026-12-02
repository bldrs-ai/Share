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
// Slice 1b of design/tracks/open-t200/layering.md declares it with nothing
// widening the cap: the host holds one live model whatever this says, until
// slice 3b builds cap N (EngineHost.js, `IS_CAP_N_BUILT`).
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
