// Whether the page shows the new app shell (`interface-200`, #2460;
// design/new/interface-shell.md §5) or RootLandscape. One decision, read by
// everything that differs between the two, so none of them can disagree
// about which shell a page is in. Today that is CadView's one mount point
// (Containers/Shell/ShellSwitch.jsx, through Containers/Shell/useShell2.js).
//
// Written on the `spaModelNav` pattern (utils/spaModelNavMode.js): the static
// kill switch first, then the URL kill switch, then the flag. `disableShell2`
// itself is added at rollout step 2, when `shell2` goes default-on; until then
// `flags.find` finds nothing and the two kill-switch checks are false. They
// are written now so the flip is a FeatureFlags.js change and nothing here.
import {flags, isFeatureEnabled} from '../FeatureFlags'


/** Why the page does not show the new shell, or that it does, by `shell2Reason`. */
export const Shell2Reason = Object.freeze({
  // `disableShell2` is on in FeatureFlags.js: the prod-wide rollback, which no
  // `?feature=` in a URL can override.
  KILL_SWITCH_STATIC: 'killSwitchStatic',
  // `?feature=disableShell2`, this session's kill switch.
  KILL_SWITCH_URL: 'killSwitchUrl',
  // `shell2` is on, statically or from the URL.
  FLAG: 'flag',
})


/**
 * Why the page shows the shell it does: a kill-switch reason (old shell),
 * `Shell2Reason.FLAG` (new shell), or null when the flag is simply off (old
 * shell). The static kill switch is checked first, since nothing may override
 * it.
 *
 * @param {string} [search] the query string to read; `window.location.search`
 *     when omitted. useShell2 passes the router's, which a MemoryRouter (the
 *     unit tests') keeps apart from the window's.
 * @return {string|null} a `Shell2Reason`, or null
 */
export function shell2Reason(search) {
  // Read from the static flag alone: the rollback has to beat a
  // `?feature=shell2` in the URL, which isFeatureEnabled's OR would honour.
  if (flags?.find((f) => f.name === 'disableShell2')?.isActive) {
    return Shell2Reason.KILL_SWITCH_STATIC
  }
  if (isFeatureEnabled('disableShell2', search)) {
    return Shell2Reason.KILL_SWITCH_URL
  }
  if (isFeatureEnabled('shell2', search)) {
    return Shell2Reason.FLAG
  }
  return null
}


/**
 * @param {string} [search] as for `shell2Reason`
 * @return {boolean} whether the page shows the new shell
 */
export function isShell2On(search) {
  return shell2Reason(search) === Shell2Reason.FLAG
}
