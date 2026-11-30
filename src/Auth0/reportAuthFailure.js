import {addBreadcrumb, captureException, captureMessage} from '@sentry/react'
import {shouldInitGa} from '../index/ga'
import {authErrorCode, authFailureTags, sanitizeAuthReport} from './authFailureCodes'


/*
 * The one way the app reports a login failure. Every client path
 * that can fail a sign-in calls this (the table is in
 * src/connections/README.md §"Reporting login failures"), so every event
 * carries the same tags and can be matched with Auth0's log by
 * `auth0.tracking` or by the user's `sub`.
 *
 * Where it goes follows AGENTS.md §"Reported Conditions"
 * (authFailureCodes.js#LEVEL_BY_CODE): a real failure to Sentry, at error
 * or warning level; an expected one (a cancel, a declined consent, a popup
 * blocker, a retired refresh token) counted as `login_interrupted`; an
 * ended session as a breadcrumb only. Never both sinks for one failure.
 *
 * The count goes through our own `report-auth-error` function, not
 * gtagEvent: browser GA is off since #2354 (privacy/analytics.js
 * #IS_BROWSER_GA_ON), so gtagEvent only buffers in the inert stub. The
 * function forwards it to GA4 by Measurement Protocol under one fixed
 * client id (report-auth-error.js#RELAY_CLIENT_ID), the pattern
 * model-open-count uses (design/new/analytics-consent.md). The beacon
 * carries the step, code and connection only: no id of any kind, so it
 * needs no consent.
 *
 * What goes to Sentry: the step, the Auth0 error code, the connection, Auth0's
 * tracking id and the `sub` when known, plus a cleaned error_description in
 * the `auth` context. Never email, name, tokens, or the raw description; the
 * exception is synthetic (AuthFailure), not the SDK's error, because an
 * OAuthError's message IS the raw description.
 *
 * The `sub` goes on every event: error monitoring is always on (Sentry as
 * bldrs' processor), and the privacy policy's "Error and reliability
 * reports" paragraph says error reports carry the account ID. The GA client
 * id stays consent-gated (privacy/analytics.js#getOpenCidForSentry), because
 * it is the analytics identifier. The Netlify functions attach the sub too
 * (netlify/functions/_lib/auth0.js); here it goes per event rather than on
 * the global scope. src/connections/README.md §"Reporting login failures"
 * has the full split.
 */


/**
 * The exception reported for an `error`-level failure. Its message is the
 * step and code only, and the event is fingerprinted on them, so each
 * (step, code) pair is one Sentry issue regardless of where it was thrown.
 */
export class AuthFailure extends Error {
  /**
   * @param {string} step
   * @param {string} code
   */
  constructor(step, code) {
    super(`Login failed at ${step}: ${code}`)
    this.name = 'AuthFailure'
  }
}


/** The GA event for an expected interruption (analytics level). */
export const LOGIN_INTERRUPTED_EVENT = 'login_interrupted'

/** Where an expected interruption is sent (netlify/functions/report-auth-error.js). */
export const REPORT_AUTH_ERROR_PATH = '/.netlify/functions/report-auth-error'


/**
 * Hand an expected interruption to the relay. Only where GA itself would
 * have loaded (index/ga.js#shouldInitGa's host rule: production, or a bldrs
 * deploy preview with `?feature=gaEnableInPreview`; never localhost or
 * under webdriver), so dev, unit tests and E2E send nothing, as for
 * app/modelOpenCount.js. (The relay counts only production origins, so a
 * preview's opt-in sends a beacon that it logs and drops.) `sendBeacon` posts text/plain, a simple request
 * with no preflight; `fetch` with `keepalive` is the fallback. Best-effort:
 * never throws.
 *
 * @param {object} report from sanitizeAuthReport, analytics level
 * @param {object} [env] hostname, isWebdriver, enableInPreview, nav; for tests
 * @return {boolean} whether it was handed to the browser
 */
export function sendInterruptedSignIn(report, env = {}) {
  try {
    const hostEnv = {}
    for (const key of ['hostname', 'isWebdriver', 'enableInPreview']) {
      if (key in env) {
        hostEnv[key] = env[key]
      }
    }
    if (!shouldInitGa(hostEnv)) {
      return false
    }
    // `step` names an app step; the relay accepts one only for an expected
    // code (it never captures an app failure: the app has Sentry itself).
    const body = JSON.stringify({
      step: report.step,
      error: report.code,
      ...(report.connection && {connection: report.connection}),
    })
    const nav = env.nav ?? globalThis.navigator
    if (typeof nav?.sendBeacon === 'function' && nav.sendBeacon(REPORT_AUTH_ERROR_PATH, body)) {
      return true
    }
    if (typeof globalThis.fetch === 'function') {
      globalThis.fetch(REPORT_AUTH_ERROR_PATH, {method: 'POST', body, keepalive: true}).catch(() => null)
      return true
    }
  } catch (_) {
    // Best-effort: a count that can't be sent is dropped.
  }
  return false
}


// `${step}|${code}` already reported on this page load. BaseRoutes' auth
// effect re-runs on every navigation and repeats its token fetch; without
// this, one dead refresh token would report once per route change.
const reported = new Set()

// The signed-in user's sub, kept current by useAuthFailureReporting so call
// sites that don't have `user` in hand (or would have to add it to an
// effect's deps to get it) still attribute the event.
let knownSub


/**
 * @param {string|undefined} sub Auth0 user id, or undefined when signed out
 */
export function setAuthFailureSub(sub) {
  knownSub = sub
}


/**
 * Report a login failure.
 *
 * @param {string} step one of AUTH_STEPS
 * @param {Error|object|string} error what the SDK threw, or a code string
 * @param {object} [context]
 * @param {string} [context.connection] e.g. 'github', 'google-oauth2'
 * @param {string} [context.tracking] Auth0 log tracking id
 * @param {string} [context.sub] Auth0 user id; defaults to the signed-in user
 * @param {string} [context.flow] which kind of sign-in, for the context only
 * @return {boolean} whether anything was reported (false when deduped)
 */
export function reportAuthFailure(step, error, {connection, tracking, sub, flow} = {}) {
  const report = sanitizeAuthReport({
    step,
    code: authErrorCode(error),
    connection,
    tracking,
    sub: sub ?? knownSub,
    description: error && typeof error === 'object' ? error.error_description : undefined,
  })
  const key = `${report.step}|${report.code}`
  if (reported.has(key)) {
    return false
  }
  reported.add(key)

  const tags = authFailureTags(report)
  // A breadcrumb for every outcome below error, so a later error event on
  // this page carries the sign-in that went before it. Breadcrumbs ride
  // along on events; they are never sent by themselves.
  if (report.level === 'breadcrumb' || report.level === 'analytics') {
    addBreadcrumb({category: 'auth', level: 'info', message: `${report.step}: ${report.code}`, data: tags})
  }
  if (report.level === 'breadcrumb') {
    return true
  }
  if (report.level === 'analytics') {
    // Structured fields only: no description, sub or tracking id, which
    // are for matching a Sentry event with Auth0's log, not for counting.
    sendInterruptedSignIn(report)
    return true
  }
  const captureContext = {
    level: report.level,
    tags,
    fingerprint: ['auth-failure', report.step, report.code],
    contexts: {
      auth: {
        description: report.description,
        errorName: error && typeof error === 'object' && typeof error.name === 'string' ? error.name : undefined,
        flow,
      },
    },
    ...(report.sub && {user: {id: report.sub}}),
  }
  if (report.level === 'error') {
    captureException(new AuthFailure(report.step, report.code), captureContext)
  } else {
    // warning: the network, not the login.
    captureMessage(`Login ${report.code} at ${report.step}`, captureContext)
  }
  return true
}


/** Test-only: forget what this page load has reported, and the sub. */
export function _resetAuthFailureReportsForTests() {
  reported.clear()
  knownSub = undefined
}
