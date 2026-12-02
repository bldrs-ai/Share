// Whether the page keeps one viewer, or builds one per open and per theme
// change as it always did (open-205 #2011 decisions 7 and 9; track open-t200,
// design/tracks/open-t200/layering.md §7 "2c–2e", engine-worker.md §5.2a). One
// decision, in the base layer rather than the viewer, because the cap
// predicate below the viewer reads it too (utils/backgroundSessionsMode.js:
// with a viewer per open no scene outlives a switch, so there is nothing to
// keep in the background), and so does the UI that builds the viewer:
//   - slice 2c: CadView's theme listener sets the background and the
//     highlight in place (Containers/viewerTheme.js) instead of rebuilding
//     the viewer and reloading the model into it;
//   - slice 2d: one viewer across switches;
//   - slice 2e: on by default, after a burn-in of the whole suite.
//
// On by default since 2e. The switches mirror spaModelNavMode.js and
// viewer/three/renderOnDemandMode.js:
//   - the ROLLBACK: `disableSingleViewer` set `isActive: true` in
//     FeatureFlags.js. That, not `singleViewer: false`, is the prod-wide kill
//     switch, because a static `true` here wins over every URL, while
//     `isFeatureEnabled` ORs a static `false` with the URL: a link carrying
//     `?feature=singleViewer` (a burn-in link, a spec, a shared preview URL)
//     would otherwise keep one viewer, and `withCurrentSearch` carries the
//     query from one open to the next;
//   - `?feature=disableSingleViewer`, the per-session kill switch, for a bug
//     that looks like a viewer kept too long: reload with it and every theme
//     change and open builds a viewer again.
// Either one also forces cap 1 (backgroundSessionsMode.js#NO_SINGLE_VIEWER).
// Read from the URL at each call, like every other `?feature=`. Sentry's
// `model_viewer` tag carries the reason (utils/reportModelOpen.js).
import {flags, isFeatureEnabled} from '../FeatureFlags'


/** Why the page builds a viewer per open, by {@link viewerPerOpenReason}. */
export const ViewerPerOpenReason = Object.freeze({
  // `disableSingleViewer` is on in FeatureFlags.js: the prod-wide rollback,
  // which no `?feature=` in a URL can override.
  ROLLBACK: 'rollback',
  // `singleViewer` is off and the URL does not opt in (the default until 2e;
  // reachable now only by a static `singleViewer: false`, which is not the
  // rollback: see above).
  FLAG_OFF: 'flagOff',
  // `?feature=disableSingleViewer`, this session's kill switch.
  KILL_SWITCH: 'disableSingleViewer',
})


/**
 * Why the page builds a viewer per open and per theme change, or `null` when
 * it keeps one. The prod rollback is checked first, since nothing may
 * override it.
 *
 * @return {string|null} a `ViewerPerOpenReason`, or null
 */
export function viewerPerOpenReason() {
  // First, and read from the static flag alone: the rollback has to beat a
  // `?feature=singleViewer` in the URL, which the checks below would honour.
  if (flags?.find((f) => f.name === 'disableSingleViewer')?.isActive) {
    return ViewerPerOpenReason.ROLLBACK
  }
  if (!isFeatureEnabled('singleViewer')) {
    return ViewerPerOpenReason.FLAG_OFF
  }
  if (isFeatureEnabled('disableSingleViewer')) {
    return ViewerPerOpenReason.KILL_SWITCH
  }
  return null
}


/** @return {boolean} whether the page keeps one viewer */
export function isSingleViewerOn() {
  return viewerPerOpenReason() === null
}


/**
 * The mode as one closed string, for a Sentry tag: `single`, or
 * `per-open:<reason>`. Never anything about the model.
 *
 * @return {string}
 */
export function viewerMode() {
  const reason = viewerPerOpenReason()
  return reason === null ? 'single' : `per-open:${reason}`
}
