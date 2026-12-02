/*
 * The shape of a funnel-step report: what the page may say when a visitor
 * hits a free limit, signs in, or clicks through to checkout, and the only
 * thing the `funnel-step` function will pass on to GA. Shared by the page
 * (app/funnelStep.js) and the function (netlify/functions/funnel-step.js), so
 * neither can send or accept a value the other doesn't know.
 *
 * Why: the visitor id (privacy/visitorId.js, owner 2026-12-01) links page
 * visits and model opens per browser; these steps carry the same id, so GA's
 * funnel runs from first arrival to upgrade (design/new/analytics-consent.md
 * §"The funnel"). The account-usage function still counts sign-ins and
 * checkout clicks per account, under its own fixed id and its own event
 * names; these are separate events, so neither is counted twice.
 *
 * Every field is a closed enum, the in-memory page session id, or the
 * optional visitor id. Nothing here can carry an account, an email, a model
 * or a URL: the function rejects any key or value it doesn't know.
 *
 * Browser-safe and Node-safe: no globals, and its imports are base leaves.
 */

import {VISITOR_ID_FIELD, isValidVisitorId, isVisitorIdShape} from './visitorId.js'


/** Longest body the function reads; a real report is under 200 bytes. */
export const MAX_STEP_BYTES = 512

/**
 * The steps, and the GA event each becomes. Distinct names, not one event
 * with a `step` param: a GA4 custom dimension applies only from the day it is
 * registered, and these must not collide with account-usage's `login` and
 * `begin_checkout` (account-usage.md §"Funnel").
 */
export const FUNNEL_STEP_EVENTS = Object.freeze({
  limit_reached: 'funnel_limit_reached',
  signed_in: 'funnel_signed_in',
  checkout_started: 'funnel_checkout_started',
})

/**
 * Each step's own fields and their values. Written out rather than imported,
 * for modelOpenCountReport.js's reason (the sources pull in UI and store
 * code); funnelStepReport.test.js holds each equal to its source.
 *
 * - limit_reached: `feature` is quota.js#QUOTA_FEATURES; `tier` is a model
 *   limit's (limits.js#TIERS) or the assistant's (aiCredits.js#AI_TIERS).
 * - signed_in: `from` is the gate login source (Auth0/gateLogin.js), or none.
 * - checkout_started: `from` is the upgrade entry point (subscriptionNav.js).
 */
export const FUNNEL_STEP_FIELDS = Object.freeze({
  limit_reached: Object.freeze({
    feature: Object.freeze(['private_load', 'ai_credits', 'other']),
    tier: Object.freeze(['free', 'paid', 'anonymous', 'pro', 'other']),
  }),
  signed_in: Object.freeze({
    from: Object.freeze(['gate', 'none']),
  }),
  checkout_started: Object.freeze({
    from: Object.freeze(['profile', 'export', 'quota', 'unknown']),
  }),
})

/** Fields every step carries. */
export const FORM_FACTORS = Object.freeze(['mobile', 'desktop'])

/** model_open_count's session id (modelOpenCountReport.js#SESSION_ID_PATTERN). */
export const STEP_SESSION_ID_PATTERN = /^[1-9]\d{0,15}$/


/**
 * A report as the function will accept it, or null.
 *
 * @param {string} text the request body
 * @param {number} [nowMs] the clock a visitor id's age is read against
 * @return {?object} `step`, that step's fields, `form_factor`, `session_id`,
 *   and `visitor_id` if sent and in force (a malformed one refuses the
 *   report; an out-of-date one is left out); nothing else
 */
export function parseFunnelStepReport(text, nowMs = Date.now()) {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_STEP_BYTES) {
    return null
  }
  let value
  try {
    value = JSON.parse(text)
  } catch (_) {
    return null
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  // Own keys only, so `constructor` or `__proto__` can't pass as a step.
  if (!Object.prototype.hasOwnProperty.call(FUNNEL_STEP_FIELDS, value.step)) {
    return null
  }
  const fields = FUNNEL_STEP_FIELDS[value.step]
  const hasVisitor = Object.prototype.hasOwnProperty.call(value, VISITOR_ID_FIELD)
  // Exactly the step, its fields, form_factor, session_id and an optional
  // visitor id: any other key refuses the whole report.
  const expected = 1 + Object.keys(fields).length + 2 + (hasVisitor ? 1 : 0)
  if (Object.keys(value).length !== expected) {
    return null
  }
  const report = {step: value.step}
  for (const [field, allowed] of Object.entries(fields)) {
    if (!allowed.includes(value[field])) {
      return null
    }
    report[field] = value[field]
  }
  if (!FORM_FACTORS.includes(value.form_factor)) {
    return null
  }
  report.form_factor = value.form_factor
  if (typeof value.session_id !== 'string' || !STEP_SESSION_ID_PATTERN.test(value.session_id)) {
    return null
  }
  report.session_id = value.session_id
  if (hasVisitor) {
    // Malformed: refused whole. Well formed but out of date: the step is
    // kept and goes under the fixed id.
    if (!isVisitorIdShape(value[VISITOR_ID_FIELD])) {
      return null
    }
    if (isValidVisitorId(value[VISITOR_ID_FIELD], nowMs)) {
      report[VISITOR_ID_FIELD] = value[VISITOR_ID_FIELD]
    }
  }
  return report
}
