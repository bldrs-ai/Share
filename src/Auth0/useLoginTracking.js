import {useEffect, useRef} from 'react'
import {FUNNEL_EVENTS, gtagFunnelEvent} from '../privacy/analytics'
import {withCrossTabLock} from '../privacy/crossTabLock'
import {useAuth0} from './Auth0Proxy'
import {takeGateLoginSource} from './gateLogin'
import {reportFunnelStep} from '../app/accountUsage'
import {FUNNEL_STEPS, reportFunnelStepVisit} from '../app/funnelStep'
import {FUNNEL_REPORT_EVENTS} from '../privacy/accountUsageReport'


/*
 * Funnel "Signed in" step: GA4's recommended `login` {method} event, once per
 * completed sign-in — never for a boot that merely restores a cached session
 * (cacheLocation is localstorage, so most authenticated page loads are that).
 *
 * The app has two sign-in shapes, and they finish in different places:
 *
 *   - Popup (ProfileControl's login, the reauth modal): the main window
 *     opens /popup-auth, the popup round-trips Auth0 to /popup-callback, sets
 *     `refreshAuth` in localStorage and closes; the main window's storage
 *     listener (useRefreshAuthListener) then fetches a token, which flips the SDK's
 *     isAuthenticated false → true in place. That in-page edge is the
 *     signal — the hook only arms on a *settled* signed-out state
 *     (!isLoading && !isAuthenticated), which a cached-session boot never
 *     passes through (the SDK's initial state is isLoading, then INITIALISED
 *     with the user).
 *   - Full-page redirect (QuotaLimitDialog's "Sign up free", OpenModelDialog):
 *     the page reloads onto Auth0's callback and comes up already
 *     authenticated, so there is no in-page edge. The SDK calls
 *     onRedirectCallback exactly once for it, before it dispatches the
 *     authenticated state; Auth0ProviderWithHistory forwards that here via
 *     markRedirectLogin.
 *
 * The popup window runs the same provider and also gets onRedirectCallback
 * (its redirect_uri is /popup-callback). It is deliberately not counted
 * there: it closes itself immediately after, which can drop the beacon, and
 * the opener counts the same sign-in from its in-page edge.
 *
 * Every *other* open tab hears that same `refreshAuth` storage event and
 * makes the same edge, so the first tab to report records `sub|auth_time` in
 * localStorage and the rest skip it — under a Web Lock, so "first" is
 * well-defined even when the tabs race (claimLogin). `auth_time` (when the user last
 * actually authenticated, carried unchanged through refresh-token grants)
 * identifies one sign-in; it is read from the ID token because the SDK's
 * `user` strips it. Where it is unavailable (the mock provider has no
 * getIdTokenClaims) there is no cross-tab dedupe and the in-page edge alone
 * decides.
 *
 * `auth_time` alone does NOT tell two sign-ins apart across a signed-out
 * period that leaves the Auth0 session alive: the next popup sign-in
 * (PopupAuth sends `prompt: 'login'` only for an explicit scope change) is
 * completed from that live session — no credentials asked for — and its ID
 * token carries the SAME auth_time, so a marker left from before would
 * swallow it. The app's own sign-outs (Profile → Log out, the Open dialog's
 * GitHub Remove, BaseRoutes' invalid_grant logout) all end the session
 * through /v2/logout since Share#1923 (Auth0/logoutOptions.js), so the
 * sign-in after one mints a new auth_time. A tab can still settle signed out
 * with the session alive: auth0-react re-derives `isAuthenticated` from the
 * SDK's cached user after every token call (GET_ACCESS_TOKEN_COMPLETE), and
 * any `logout` that passes `openUrl` flips it in place without visiting
 * /v2/logout. Hence forgetReportedLogin, which does not depend on how the
 * signed-out state came about: entering a settled signed-out state clears
 * the marker, so the next completed sign-in claims afresh. That covers both
 * shapes a sign-out reaches this hook in — an in-page true → false and a page
 * load that comes up signed out (the return from /v2/logout) — and never a
 * cached-session boot, which is never signed out.
 *
 * Other tabs and a sign-out: the SDK does not broadcast logout, so a tab that
 * was signed in stays signed in in memory (until it reloads) and never makes
 * an in-page edge for the next sign-in — it neither clears nor claims. Only
 * tabs that are themselves signed out claim, and they all cleared on the way
 * into that state, which precedes the sign-in by at least the human time it
 * takes to complete one; so the clear and the claims stay in that order in
 * the lock's queue, and the claims still dedupe each other. (The one
 * interleaving that could re-count — a tab first settling signed out just
 * after another tab claimed, then making its own edge for that same sign-in —
 * needs that tab to boot inside the sign-in's completion window.)
 */


const LAST_LOGIN_KEY = 'bldrs.ga.lastReportedLogin'


// Set by Auth0ProviderWithHistory's onRedirectCallback, consumed by the hook.
// Module state rather than React state because the callback runs inside the
// provider itself, above any component that could hold it, and it is a
// once-per-page-load fact anyway.
let isRedirectLoginPending = false


/**
 * Record that this page load completed a redirect sign-in. Called from
 * onRedirectCallback; ignored in the login popup (see the module comment).
 *
 * @param {string} [pathname] parameterized for tests
 */
export function markRedirectLogin(pathname = window.location.pathname) {
  if (pathname.endsWith('/popup-callback')) {
    return
  }
  isRedirectLoginPending = true
}


/**
 * The `method` param of `login`, normalized from the Auth0 user id's
 * connection prefix (`google-oauth2|…`, `github|…`, `auth0|…` for the
 * username/password database) to a small fixed set, so the GA4 dimension
 * stays readable and doesn't grow with Auth0's naming.
 *
 * It names the account's *primary* identity, not necessarily the button
 * pressed: Auth0 keeps the primary `sub` for a linked account (ManageProfile)
 * whichever linked connection was used to sign in.
 *
 * @param {?string} sub Auth0 user id
 * @return {'google'|'github'|'email'|'unknown'}
 */
export function loginMethodFromSub(sub) {
  const connection = typeof sub === 'string' ? sub.split('|')[0] : ''
  switch (connection) {
    case 'google-oauth2': return 'google'
    case 'github': return 'github'
    case 'auth0': return 'email'
    default: return 'unknown'
  }
}


/**
 * Emit `login` on each completed sign-in. Mount once, inside the Auth0
 * provider and on every route (BaseRoutes).
 */
export default function useLoginTracking() {
  const {isLoading, isAuthenticated, user, getIdTokenClaims} = useAuth0()
  // True once this page has seen a settled signed-out state. A ref, so
  // StrictMode's double effect run and token refreshes (new `user` object,
  // same session) re-run the effect without re-arming or re-firing it.
  const sawSignedOutRef = useRef(false)

  useEffect(() => {
    if (isLoading) {
      return
    }
    if (!isAuthenticated) {
      // Once per signed-out period, on the way in (the ref also keeps
      // StrictMode's second run from repeating it). See the module comment
      // for why a sign-out has to forget the reported sign-in.
      if (!sawSignedOutRef.current) {
        sawSignedOutRef.current = true
        forgetReportedLogin()
      }
      return
    }
    if (!user) {
      return
    }
    const isInPageLogin = sawSignedOutRef.current
    const isRedirectLogin = isRedirectLoginPending
    if (!isInPageLogin && !isRedirectLogin) {
      return
    }
    sawSignedOutRef.current = false
    isRedirectLoginPending = false
    const sub = user.sub
    const method = loginMethodFromSub(sub)
    readAuthTime(getIdTokenClaims).then((authTime) => claimLogin(sub, authTime, method))
  }, [isLoading, isAuthenticated, user, getIdTokenClaims])
}


/**
 * @param {Function} [getIdTokenClaims] Auth0 SDK; absent in the mock provider
 * @return {Promise<?number>} the ID token's auth_time, or null
 */
async function readAuthTime(getIdTokenClaims) {
  if (typeof getIdTokenClaims !== 'function') {
    return null
  }
  try {
    const claims = await getIdTokenClaims()
    return claims?.auth_time ?? null
  } catch {
    return null
  }
}


/**
 * Send one `login`: to GA from the page, as before, and to account-usage,
 * which counts it server-side under a fixed GA client id
 * (design/new/account-usage.md §"Funnel"). Both carry the same gate
 * attribution, taken once by the caller.
 *
 * @param {string} method
 * @param {object} gateSource takeGateLoginSource's `{from, feature}`, or {}
 */
function sendLogin(method, gateSource) {
  gtagFunnelEvent(FUNNEL_EVENTS.LOGIN, {method, ...gateSource})
  reportFunnelStep(FUNNEL_REPORT_EVENTS.LOGIN, {method, ...gateSource})
  // The visitor funnel's "Signed in" (app/funnelStep.js): no account, no
  // method, only where it started, under the visitor id.
  reportFunnelStepVisit(FUNNEL_STEPS.SIGNED_IN, {from: gateSource?.from})
}


/**
 * Claim the right to report this sign-in across tabs, and report it if won.
 *
 * The read-compare-write of LAST_LOGIN_KEY and the emit run under a Web Lock
 * named for that key (privacy/crossTabLock.js): every tab hears the same
 * `refreshAuth` storage event at about the same moment, so without it two
 * tabs can both read the previous sign-in's id before either writes this
 * one, and both emit. Where `navigator.locks` is missing the claim runs
 * unlocked and synchronously, and that race remains. This tab's own
 * double-fire guard is not here but in the hook (sawSignedOutRef /
 * isRedirectLoginPending are cleared synchronously before this is reached).
 *
 * The winner also takes the gate attribution (`{from: 'gate', feature}`,
 * gateLogin.js), inside the claim: the gate may have been started in any
 * signed-out tab, and the attribution belongs to the one `login` that is
 * actually sent (codex review on Share#1968).
 *
 * @param {?string} sub
 * @param {?number} authTime
 * @param {string} method `login` event param
 * @return {Promise<boolean>} false when another tab (or an earlier pass)
 *   already reported this sign-in
 */
function claimLogin(sub, authTime, method) {
  if (authTime === null) {
    // No auth_time, no identity for the sign-in: nothing to dedupe on.
    sendLogin(method, takeGateLoginSource())
    return Promise.resolve(true)
  }
  const id = `${sub}|${authTime}`
  return withCrossTabLock(LAST_LOGIN_KEY, () => {
    try {
      if (localStorage.getItem(LAST_LOGIN_KEY) === id) {
        return false
      }
      localStorage.setItem(LAST_LOGIN_KEY, id)
    } catch {
      // Storage unavailable: no cross-tab dedupe, the in-page edge decides.
    }
    sendLogin(method, takeGateLoginSource())
    return true
  })
}


/**
 * Drop the cross-tab marker of the last reported sign-in, so the next one is
 * claimed even if it reuses the same Auth0 session (and so the same
 * auth_time; see the module comment). Under the same Web Lock as claimLogin:
 * a lock name's requests are granted in order, so this tab's clear always
 * lands before its own later claim, and never in the middle of another tab's
 * read-compare-write.
 *
 * @return {Promise<void>}
 */
function forgetReportedLogin() {
  return withCrossTabLock(LAST_LOGIN_KEY, () => {
    try {
      localStorage.removeItem(LAST_LOGIN_KEY)
    } catch {
      // Storage unavailable: there is no marker to clear either.
    }
  })
}


/** Test-only reset of module state. */
export function _resetLoginTrackingForTests() {
  isRedirectLoginPending = false
}
