/*
 * netlify/functions/funnel-step.js
 * --------------------------------
 * Receives a cookieless report of one funnel step from the page
 * (src/app/funnelStep.js): a free limit hit, a sign-in, or a click through to
 * checkout. Passes it to GA4 through the Measurement Protocol, under the
 * report's first-party visitor id, so the steps join the same visitor's page
 * visits and model opens (design/new/analytics-consent.md §"The funnel").
 * page-visit.js's twin, which it mirrors line for line where it can.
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
import {FIRST_PARTY_CLIENT_ID, splitVisitorId} from './_lib/firstPartyClientId.js'
import {gaMeasurementConfig, sendMeasurementProtocolEvent} from './_lib/measurementProtocol.js'
import {isShareOrigin} from './_lib/shareOrigin.js'


const HTTP_NO_CONTENT = 204
const HTTP_BAD_REQUEST = 400
const HTTP_METHOD_NOT_ALLOWED = 405


/**
 * @param {Request} req
 * @return {Promise<Response>}
 */
export default async (req) => {
  if (req.method !== 'POST') {
    return json(HTTP_METHOD_NOT_ALLOWED, {error: 'method_not_allowed'})
  }
  // A declared length over the cap is refused before the body is read; a
  // chunked body has no length and is checked after the read, below.
  if (Number(req.headers.get('content-length')) > MAX_STEP_BYTES) {
    return json(HTTP_BAD_REQUEST, {error: 'invalid_funnel_step'})
  }
  let text = ''
  try {
    text = await req.text()
  } catch (_) {
    // An unreadable body is an invalid report, below.
  }
  const report = text.length <= MAX_STEP_BYTES ? parseFunnelStepReport(text) : null
  if (!report) {
    return json(HTTP_BAD_REQUEST, {error: 'invalid_funnel_step'})
  }
  // Dropped quietly, since telling a caller why helps only a caller trying
  // to get through.
  if (!isShareOrigin(req.headers.get('origin'))) {
    logInfo(`funnel-step: ${report.step} dropped: origin not Share's`)
    return new Response(null, {status: HTTP_NO_CONTENT})
  }
  const config = gaMeasurementConfig(process.env)
  if (!config) {
    logInfo(`funnel-step: ${report.step} not sent to GA: GA4_MEASUREMENT_ID and GA4_API_SECRET are not both set`)
    return new Response(null, {status: HTTP_NO_CONTENT})
  }
  const {clientId, rest} = splitVisitorId(report, FIRST_PARTY_CLIENT_ID)
  // The step is the event's name, not a parameter.
  const {step, ...params} = rest
  try {
    // Awaited, not fired and forgotten: Lambda freezes the process when the
    // handler returns, which would cut the POST off.
    await sendMeasurementProtocolEvent({config, clientId, name: FUNNEL_STEP_EVENTS[step], params})
  } catch (err) {
    console.warn(`funnel-step: ${step} not sent to GA: ${err.message}`)
  }
  return new Response(null, {status: HTTP_NO_CONTENT})
}


/**
 * @param {number} status
 * @param {object} body
 * @return {Response}
 */
function json(status, body) {
  return new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}})
}


/**
 * An expected outcome is INFO in the function log: Netlify labels each line
 * by its console method.
 *
 * @param {string} message
 */
function logInfo(message) {
  // eslint-disable-next-line no-console -- an expected outcome is INFO, not a warning
  console.log(message)
}
