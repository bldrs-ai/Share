/*
 * The shape of a session-event report: what the page may say when the engine
 * host evicts a background model's engine, or when a model kept in the
 * background has to load again because of that eviction (open-t200 slice 3b,
 * under `?feature=workspace`; design/tracks/open-t200/layering.md §7 "3b").
 * Shared by the page (app/sessionEvent.js) and the function
 * (netlify/functions/session-event.js), so neither can send or accept a value
 * the other doesn't know.
 *
 * Why its own report: both are expected, self-healing conditions, counted for
 * volume (how often cap N evicts, and how often that costs the user a
 * reload), so they go to GA, never Sentry (CLAUDE.md §"Reported
 * Conditions"). Browser GA is off since #2354, so `gtagEvent` would reach
 * nobody; this is the cookieless first-party path funnel-step.js set out.
 *
 * Every field is a closed enum (enumReport.js), the in-memory page session
 * id, or the optional visitor id. Nothing here can carry a model's name, path
 * or exact size: the function rejects any key or value it doesn't know.
 *
 * Browser-safe and Node-safe: no globals, and its imports are base leaves.
 */

import {FORM_FACTORS, enumFields, parseEnumReport} from './enumReport.js'


/** Longest body the function reads; a real report is under 250 bytes. */
export const MAX_SESSION_EVENT_BYTES = 512

/** The events, and the GA event each becomes. */
export const SESSION_EVENT_NAMES = Object.freeze({
  engine_evicted: 'engine_evicted',
  session_restarted: 'model_session_restarted',
})

/**
 * Why the engine host ended a lease (engine/EngineHost.js#EvictReason).
 * Written out rather than imported: this module is a base leaf, which the
 * function bundles (sessionEventReport.test.js holds it equal to its source).
 */
const REASONS = Object.freeze(['count', 'bytes', 'restage', 'other'])

/**
 * Each event's own fields and their values; each list's last entry is its
 * catch-all.
 *
 * - engine_evicted: `reason` as above; `tier` the victim's
 *   (EngineHost.js#EvictTier); `format` the engine's; `size_class`
 *   (utils/sizeClass.js); `live_engines` the owners holding an engine before
 *   the eviction, capped.
 * - session_restarted: `reason` as above; `open_kind`
 *   (utils/reportModelOpen.js#modelOpenKind).
 */
export const SESSION_EVENT_FIELDS = Object.freeze({
  engine_evicted: Object.freeze({
    reason: REASONS,
    tier: Object.freeze(['artifact', 'noArtifact', 'capturing', 'loading', 'other']),
    format: Object.freeze(['ifc', 'step', 'other']),
    size_class: Object.freeze(['<10MB', '10-100MB', '100MB-1GB', '>=1GB', 'unknown']),
    live_engines: Object.freeze(['1', '2', '3', '4+', 'unknown']),
  }),
  session_restarted: Object.freeze({
    reason: REASONS,
    open_kind: Object.freeze(['page', 'in_app', 'other']),
  }),
})


/**
 * `live_engines` as its enum: the count as a string, 4 and more as `4+`.
 *
 * @param {number} count
 * @return {string}
 */
export function liveEnginesBucket(count) {
  const MAX_EXACT = 3
  if (!Number.isInteger(count) || count < 1) {
    return 'unknown'
  }
  return count > MAX_EXACT ? '4+' : String(count)
}


/**
 * An event's fields mapped into their enums (enumReport.js#enumFields), or
 * null for an unknown event.
 *
 * @param {string} event a key of SESSION_EVENT_FIELDS
 * @param {object} fields
 * @return {?object}
 */
export function sessionEventFields(event, fields) {
  if (!Object.prototype.hasOwnProperty.call(SESSION_EVENT_FIELDS, event)) {
    return null
  }
  return {event, ...enumFields(SESSION_EVENT_FIELDS[event], fields)}
}


/**
 * A report as the function will accept it, or null (enumReport.js
 * #parseEnumReport, with the event as the kind).
 *
 * @param {string} text the request body
 * @param {number} [nowMs] the clock a visitor id's age is read against
 * @return {?object}
 */
export function parseSessionEventReport(text, nowMs = Date.now()) {
  return parseEnumReport(text,
    {kindKey: 'event', fieldsByKind: SESSION_EVENT_FIELDS, maxBytes: MAX_SESSION_EVENT_BYTES}, nowMs)
}


export {FORM_FACTORS}
