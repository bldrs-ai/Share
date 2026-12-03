/*
 * netlify/functions/funnel-step.js
 * --------------------------------
 * Receives a cookieless report of one funnel step from the page
 * (src/app/funnelStep.js): a free limit hit, a sign-in, or a click through to
 * checkout. Passes it to GA4 through the Measurement Protocol, under the
 * report's first-party visitor id, so the steps join the same visitor's page
 * visits and model opens (design/new/analytics-consent.md §"The funnel").
 * Its handler is _lib/enumReportFunction.js's, shared with session-event.js.
 *
 * What reaches GA: the step's event (privacy/funnelStepReport.js
 * #FUNNEL_STEP_EVENTS) with exactly that step's enum fields, `form_factor`
 * and GA's own `session_id`, under the visitor id as the client id, or
 * FIRST_PARTY_CLIENT_ID for a report without one. The visitor id is never a
 * parameter, and nothing here names an account: a sign-in step says only
 * that one happened and where it started.
 *
 * Answers: 405 for anything but POST; 400 `invalid_funnel_step` for a body
 * that doesn't parse as a report (the deployed smoke probe sends `{}`) or
 * declares a length over MAX_STEP_BYTES; 204 otherwise, whether the report
 * was sent, dropped (an origin that isn't Share's) or skipped (GA not
 * configured, every context but production). GA is best-effort: a failed
 * send is a log line, never a different answer.
 */

import {FUNNEL_STEP_EVENTS, MAX_STEP_BYTES, parseFunnelStepReport} from '../../src/privacy/funnelStepReport.js'
import {makeEnumReportHandler} from './_lib/enumReportFunction.js'


export default makeEnumReportHandler({
  name: 'funnel-step',
  errorCode: 'invalid_funnel_step',
  maxBytes: MAX_STEP_BYTES,
  parse: (text) => parseFunnelStepReport(text),
  kindKey: 'step',
  eventNames: FUNNEL_STEP_EVENTS,
})
