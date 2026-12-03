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

import {
  FORM_FACTORS as REPORT_FORM_FACTORS,
  REPORT_SESSION_ID_PATTERN,
  parseEnumReport,
} from './enumReport.js'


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

/** Fields every step carries (enumReport.js). */
export const FORM_FACTORS = REPORT_FORM_FACTORS

/** model_open_count's session id (modelOpenCountReport.js#SESSION_ID_PATTERN). */
export const STEP_SESSION_ID_PATTERN = REPORT_SESSION_ID_PATTERN


/**
 * A report as the function will accept it, or null (enumReport.js
 * #parseEnumReport, with the step as the kind).
 *
 * @param {string} text the request body
 * @param {number} [nowMs] the clock a visitor id's age is read against
 * @return {?object} `step`, that step's fields, `form_factor`, `session_id`,
 *   and `visitor_id` if sent and in force (a malformed one refuses the
 *   report; an out-of-date one is left out); nothing else
 */
export function parseFunnelStepReport(text, nowMs = Date.now()) {
  return parseEnumReport(text, {kindKey: 'step', fieldsByKind: FUNNEL_STEP_FIELDS, maxBytes: MAX_STEP_BYTES}, nowMs)
}
