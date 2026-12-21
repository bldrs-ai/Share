// Whether the page shows the Earth under a located model (`view-310`, #2403;
// design/tracks/apps-t301/earth.md, "Turning it off"). One predicate, read by
// earthLayer.js#canShowEarth at each ground, so a reload with a switch set is
// all it takes.
//
// The switches mirror utils/singleViewerMode.js and
// viewer/display/antialiasMode.js:
//   - the ROLLBACK: `disableEarth` set `isActive: true` in FeatureFlags.js.
//     It is read from the static flag first, so it wins over every URL:
//     `isFeatureEnabled` ORs a static value with the URL, and a link carrying
//     `?feature=earth` (a shared preview URL, a spec), which
//     `withCurrentSearch` carries from one open to the next, would otherwise
//     keep the Earth on. This is the one to use if the guest page or its
//     tiles go bad in production, now and once `earth` is on by default;
//   - `?feature=disableEarth`, the per-session kill switch, for a report
//     that looks like the Earth (a stall, a wrong frame, a GPU fault): reload
//     with it and no guest page is made.
// Not `earth: false` as a rollback: it is off already, and `?feature=earth`
// would still turn it on for that link.
import {flags, isFeatureEnabled} from '../../FeatureFlags'


/** Why the page shows no Earth, by {@link earthOffReason}. */
export const EarthOffReason = Object.freeze({
  // `disableEarth` is on in FeatureFlags.js: the prod-wide rollback.
  ROLLBACK: 'rollback',
  // `earth` is off and the URL does not opt in (the default for now).
  FLAG_OFF: 'flagOff',
  // `?feature=disableEarth`, this session's kill switch.
  KILL_SWITCH: 'disableEarth',
})


/**
 * @return {string|null} an `EarthOffReason`, or null when the Earth may be
 *   shown
 */
export function earthOffReason() {
  // From the static flag alone first: the rollback must beat a
  // `?feature=earth` in the URL, which the checks below would honour.
  if (flags?.find((f) => f.name === 'disableEarth')?.isActive) {
    return EarthOffReason.ROLLBACK
  }
  if (!isFeatureEnabled('earth')) {
    return EarthOffReason.FLAG_OFF
  }
  if (isFeatureEnabled('disableEarth')) {
    return EarthOffReason.KILL_SWITCH
  }
  return null
}


/** @return {boolean} whether the Earth may be shown under a located model */
export function isEarthOn() {
  return earthOffReason() === null
}
