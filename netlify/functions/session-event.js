/*
 * netlify/functions/session-event.js
 * ----------------------------------
 * Receives a cookieless report of one model-session event from the page
 * (src/app/sessionEvent.js): the engine host evicting a background model's
 * engine, or a model kept in the background loading again because of it
 * (open-t200 slice 3b, under `?feature=workspace`). Passes it to GA4 through
 * the Measurement Protocol: browser GA is off since #2354, so this is the
 * path these volume counts reach GA by (CLAUDE.md §"Reported Conditions").
 *
 * What reaches GA: the event's name (privacy/sessionEventReport.js
 * #SESSION_EVENT_NAMES) with exactly that event's enum fields, `form_factor`
 * and GA's own `session_id`, under the visitor id as the client id, or
 * FIRST_PARTY_CLIENT_ID for a report without one. Nothing here names a model.
 * The handler is _lib/enumReportFunction.js's, shared with funnel-step.js;
 * its header has the answers.
 */

import {
  MAX_SESSION_EVENT_BYTES,
  SESSION_EVENT_NAMES,
  parseSessionEventReport,
} from '../../src/privacy/sessionEventReport.js'
import {makeEnumReportHandler} from './_lib/enumReportFunction.js'


export default makeEnumReportHandler({
  name: 'session-event',
  errorCode: 'invalid_session_event',
  maxBytes: MAX_SESSION_EVENT_BYTES,
  parse: (text) => parseSessionEventReport(text),
  kindKey: 'event',
  eventNames: SESSION_EVENT_NAMES,
})
