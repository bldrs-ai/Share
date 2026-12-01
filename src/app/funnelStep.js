import {shouldInitGa} from '../index/ga'
import {formFactor} from '../privacy/clientCapabilities'
import {FUNNEL_STEP_FIELDS, parseFunnelStepReport} from '../privacy/funnelStepReport'
import {encodeGaClientReference} from '../privacy/gaClientReference'
import {visitorId} from '../privacy/visitorId'
import {pageSession, withVisitorId} from './modelOpenCount'


/**
 * Where a report goes: a function on Share's own origin
 * (netlify/functions/funnel-step.js). The name avoids the words filter lists
 * match on paths (`beacon`, `collect`, `analytics`, `track`, `telemetry`).
 */
export const FUNNEL_STEP_PATH = '/.netlify/functions/funnel-step'

/** The steps (privacy/funnelStepReport.js#FUNNEL_STEP_EVENTS). */
export const FUNNEL_STEPS = Object.freeze({
  LIMIT_REACHED: 'limit_reached',
  SIGNED_IN: 'signed_in',
  CHECKOUT_STARTED: 'checkout_started',
})


/**
 * The report for one step: each of the step's fields mapped into its enum
 * (a value off the list becomes the list's catch-all, so a caller's new
 * value is counted as `other` rather than dropping the step), the device
 * type and the page session id. The visitor id is added at send time.
 *
 * @param {string} step FUNNEL_STEPS
 * @param {object} fields the step's own fields, e.g. {feature, tier}
 * @param {object} [env]
 * @param {object} [env.nav] navigator
 * @return {?object} null for an unknown step
 */
export function funnelStepReport(step, fields = {}, {nav = globalThis.navigator} = {}) {
  if (!Object.prototype.hasOwnProperty.call(FUNNEL_STEP_FIELDS, step)) {
    return null
  }
  const report = {step}
  for (const [field, allowed] of Object.entries(FUNNEL_STEP_FIELDS[step])) {
    const value = fields?.[field]
    // The catch-all is each list's last entry (`other`, `none`, `unknown`).
    report[field] = allowed.includes(value) ? value : allowed[allowed.length - 1]
  }
  report.form_factor = formFactor(nav)
  report.session_id = pageSession()
  return report
}


/**
 * Send one funnel step: a free limit hit (Open/QuotaLimitDialog), a sign-in
 * (Auth0/useLoginTracking), or a click through to checkout
 * (Profile/subscriptionNav). Under GA's host rule
 * (index/ga.js#shouldInitGa), so dev, unit tests and E2E send nothing.
 *
 * Needs no consent for page_visit's reasons (design/new/analytics-consent.md
 * §"The funnel"): enums only, never an account, the visitor id kept to its
 * own rules, and the request to GA comes from the function.
 *
 * `navigator.sendBeacon` posts text/plain, a simple request that survives the
 * page unloading, which matters for the checkout step: the page navigates to
 * Stripe right after. `fetch` with `keepalive` is the fallback. Best-effort:
 * never throws.
 *
 * @param {string} step FUNNEL_STEPS
 * @param {object} [fields] the step's own fields
 * @param {object} [env] shouldInitGa's hostname, isWebdriver and
 *   enableInPreview, and nav, storage and nowMs, for tests
 * @return {boolean} whether a report was handed to the browser
 */
export function reportFunnelStepVisit(step, fields = {}, env = {}) {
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
    const nav = env.nav ?? globalThis.navigator
    const report = funnelStepReport(step, fields, {nav})
    if (!report) {
      return false
    }
    const body = JSON.stringify(withVisitorId(report, {...env, nav}))
    // The function's own check, run here too: a report it would refuse is
    // never sent.
    if (!parseFunnelStepReport(body, env.nowMs)) {
      return false
    }
    if (typeof nav?.sendBeacon === 'function' && nav.sendBeacon(FUNNEL_STEP_PATH, body)) {
      return true
    }
    if (typeof globalThis.fetch === 'function') {
      globalThis.fetch(FUNNEL_STEP_PATH, {method: 'POST', body, keepalive: true}).catch(() => null)
      return true
    }
  } catch (_) {
    // Best-effort: a step that can't be sent is dropped.
  }
  return false
}


/**
 * The visitor id as Stripe Checkout's `client-reference-id` component
 * (privacy/gaClientReference.js has the encoding), so stripe-webhook sends
 * subscription_started under the same GA client as the visits before it.
 * The owner accepted, on 2026-12-01, that Stripe then keeps the id with the
 * payment (design/new/analytics-consent.md §"The funnel"). Null where no id
 * is kept: counting turned off, Global Privacy Control, a host other than
 * bldrs.ai, or no usable storage; the webhook then falls back to its
 * customer-derived id, as before.
 *
 * @param {object} [env] visitorId's, for tests
 * @return {?string} e.g. 'gacid_1871520000_1754700000'
 */
export function visitorCheckoutReference(env = {}) {
  try {
    return encodeGaClientReference(visitorId(env))
  } catch (_) {
    return null
  }
}
