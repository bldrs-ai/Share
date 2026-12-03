/*
 * The handler every cookieless enum-report function shares (funnel-step.js,
 * session-event.js): one POST from the page, checked against the report's own
 * parser (src/privacy/enumReport.js), passed to GA4 through the Measurement
 * Protocol under the report's first-party visitor id, or
 * FIRST_PARTY_CLIENT_ID for a report without one. The visitor id is never a
 * parameter, and the kind (`step`, `event`) is the event's name, not one.
 *
 * Answers: 405 for anything but POST; 400 `<errorCode>` for a body that
 * doesn't parse as a report (the deployed smoke probe sends `{}`) or declares
 * a length over the report's cap; 204 otherwise, whether the report was sent,
 * dropped (an origin that isn't Share's) or skipped (GA not configured, every
 * context but production). GA is best-effort: a failed send is a log line,
 * never a different answer.
 */

import {FIRST_PARTY_CLIENT_ID, splitVisitorId} from './firstPartyClientId.js'
import {gaMeasurementConfig, sendMeasurementProtocolEvent} from './measurementProtocol.js'
import {isShareOrigin} from './shareOrigin.js'


const HTTP_NO_CONTENT = 204
const HTTP_BAD_REQUEST = 400
const HTTP_METHOD_NOT_ALLOWED = 405


/**
 * @param {object} spec
 * @param {string} spec.name the function's name, for its log lines
 * @param {string} spec.errorCode the 400's `error`
 * @param {number} spec.maxBytes the longest body read
 * @param {Function} spec.parse `(text) => report|null`
 * @param {string} spec.kindKey the report's kind field
 * @param {object} spec.eventNames each kind's GA event name
 * @return {function(Request): Promise<Response>}
 */
export function makeEnumReportHandler({name, errorCode, maxBytes, parse, kindKey, eventNames}) {
  return async (req) => {
    if (req.method !== 'POST') {
      return json(HTTP_METHOD_NOT_ALLOWED, {error: 'method_not_allowed'})
    }
    // A declared length over the cap is refused before the body is read; a
    // chunked body has no length and is checked after the read, below.
    if (Number(req.headers.get('content-length')) > maxBytes) {
      return json(HTTP_BAD_REQUEST, {error: errorCode})
    }
    let text = ''
    try {
      text = await req.text()
    } catch (_) {
      // An unreadable body is an invalid report, below.
    }
    const report = text.length <= maxBytes ? parse(text) : null
    if (!report) {
      return json(HTTP_BAD_REQUEST, {error: errorCode})
    }
    const kind = report[kindKey]
    // Dropped quietly, since telling a caller why helps only a caller trying
    // to get through.
    if (!isShareOrigin(req.headers.get('origin'))) {
      logInfo(`${name}: ${kind} dropped: origin not Share's`)
      return new Response(null, {status: HTTP_NO_CONTENT})
    }
    const config = gaMeasurementConfig(process.env)
    if (!config) {
      logInfo(`${name}: ${kind} not sent to GA: GA4_MEASUREMENT_ID and GA4_API_SECRET are not both set`)
      return new Response(null, {status: HTTP_NO_CONTENT})
    }
    const {clientId, rest} = splitVisitorId(report, FIRST_PARTY_CLIENT_ID)
    // The kind is the event's name, not a parameter.
    const params = {...rest}
    delete params[kindKey]
    try {
      // Awaited, not fired and forgotten: Lambda freezes the process when the
      // handler returns, which would cut the POST off.
      await sendMeasurementProtocolEvent({config, clientId, name: eventNames[kind], params})
    } catch (err) {
      console.warn(`${name}: ${kind} not sent to GA: ${err.message}`)
    }
    return new Response(null, {status: HTTP_NO_CONTENT})
  }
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
