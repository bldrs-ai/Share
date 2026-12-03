import {formFactor} from '../privacy/clientCapabilities'
import {liveEnginesBucket, parseSessionEventReport, sessionEventFields} from '../privacy/sessionEventReport'
import {pageSession, sendFirstPartyReport} from './modelOpenCount'


/**
 * Where a report goes: a function on Share's own origin
 * (netlify/functions/session-event.js). The name avoids the words filter lists
 * match on paths (`beacon`, `collect`, `analytics`, `track`, `telemetry`).
 */
export const SESSION_EVENT_PATH = '/.netlify/functions/session-event'

/** The events (privacy/sessionEventReport.js#SESSION_EVENT_NAMES). */
export const SESSION_EVENTS = Object.freeze({
  ENGINE_EVICTED: 'engine_evicted',
  SESSION_RESTARTED: 'session_restarted',
  SESSION_DORMANT: 'session_dormant',
  ENGINE_REHYDRATED: 'engine_rehydrated',
  ENGINE_REHYDRATE_UNAVAILABLE: 'engine_rehydrate_unavailable',
})


/**
 * The report for one event: its fields in their enums (a value off a list is
 * counted as the list's catch-all), the device type and the page session id.
 * The visitor id is added at send time.
 *
 * @param {string} event SESSION_EVENTS
 * @param {object} fields the event's own fields
 * @param {object} [env]
 * @param {object} [env.nav] navigator
 * @return {?object} null for an unknown event
 */
export function sessionEventReport(event, fields = {}, {nav = globalThis.navigator} = {}) {
  const own = sessionEventFields(event, fields)
  return own === null ? null : {...own, form_factor: formFactor(nav), session_id: pageSession()}
}


/**
 * Count one session event (open-t200 slice 3b): an engine the engine host
 * evicted (engine/EngineHost.js, through the reporter
 * Containers/useModelSessionHost.js injects), or a kept model loading again
 * because of it (Containers/CadView.jsx#reportSessionRestart). Expected and
 * self-healing, so never Sentry; and browser GA is off since #2354, so this
 * cookieless report through Share's own function is the path that reaches GA
 * (CLAUDE.md §"Reported Conditions"). Under GA's host rule
 * (index/ga.js#shouldInitGa), so dev, unit tests and E2E send nothing.
 * Best-effort: never throws.
 *
 * @param {string} event SESSION_EVENTS
 * @param {object} [fields] the event's own fields
 * @param {object} [env] sendFirstPartyReport's, for tests
 * @return {boolean} whether a report was handed to the browser
 */
export function reportSessionEvent(event, fields = {}, env = {}) {
  return sendFirstPartyReport({
    path: SESSION_EVENT_PATH,
    build: () => sessionEventReport(event, fields, {nav: env.nav ?? globalThis.navigator}),
    parse: parseSessionEventReport,
  }, env)
}


/**
 * The engine host's eviction reporter (EngineHost#setEvictionReporter, set by
 * Containers/useModelSessionHost.js): its params as the engine_evicted
 * event's, the live engine count bucketed.
 *
 * @param {object} params EngineHost#evictOwner_'s `{reason, tier, format,
 *   size_class, live_engines}`
 * @param {object} [env] sendFirstPartyReport's, for tests
 * @return {boolean} whether a report was handed to the browser
 */
export function reportEngineEviction({live_engines: liveEngines, ...params}, env = {}) {
  return reportSessionEvent(SESSION_EVENTS.ENGINE_EVICTED, {...params, live_engines: liveEnginesBucket(liveEngines)}, env)
}
