/*
 * The shape every cookieless enum report shares (funnelStepReport.js,
 * sessionEventReport.js): a kind (the `step`, the `event`) naming the GA
 * event, that kind's own fields, each a closed enum, the device type, the
 * in-memory page session id (app/modelOpenCount.js#pageSession), and an
 * optional first-party visitor id (visitorId.js). Parsed the same way by the
 * page before it sends and by the function before it passes a report on, so
 * neither can send or accept a value the other doesn't know.
 *
 * Browser-safe and Node-safe: no globals, and its imports are base leaves.
 */

import {VISITOR_ID_FIELD, isValidVisitorId, isVisitorIdShape} from './visitorId.js'


/** Fields every report carries. */
export const FORM_FACTORS = Object.freeze(['mobile', 'desktop'])

/** model_open_count's session id (modelOpenCountReport.js#SESSION_ID_PATTERN). */
export const REPORT_SESSION_ID_PATTERN = /^[1-9]\d{0,15}$/


/**
 * A report as the function will accept it, or null.
 *
 * @param {string} text the request body
 * @param {object} schema
 * @param {string} schema.kindKey the field naming the kind (`step`, `event`)
 * @param {object} schema.fieldsByKind each kind's fields and their values
 * @param {number} schema.maxBytes the longest body accepted
 * @param {number} [nowMs] the clock a visitor id's age is read against
 * @return {?object} the kind, its fields, `form_factor`, `session_id`, and
 *   `visitor_id` if sent and in force (a malformed one refuses the report;
 *   an out-of-date one is left out); nothing else
 */
export function parseEnumReport(text, {kindKey, fieldsByKind, maxBytes}, nowMs = Date.now()) {
  if (typeof text !== 'string' || text.length === 0 || text.length > maxBytes) {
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
  // Own keys only, so `constructor` or `__proto__` can't pass as a kind.
  if (!Object.prototype.hasOwnProperty.call(fieldsByKind, value[kindKey])) {
    return null
  }
  const fields = fieldsByKind[value[kindKey]]
  const hasVisitor = Object.prototype.hasOwnProperty.call(value, VISITOR_ID_FIELD)
  // Exactly the kind, its fields, form_factor, session_id and an optional
  // visitor id: any other key refuses the whole report.
  const expected = 1 + Object.keys(fields).length + 2 + (hasVisitor ? 1 : 0)
  if (Object.keys(value).length !== expected) {
    return null
  }
  const report = {[kindKey]: value[kindKey]}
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
  if (typeof value.session_id !== 'string' || !REPORT_SESSION_ID_PATTERN.test(value.session_id)) {
    return null
  }
  report.session_id = value.session_id
  if (hasVisitor) {
    // Malformed: refused whole. Well formed but out of date: the report is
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


/**
 * A kind's fields mapped into their enums: a value off a list becomes that
 * list's catch-all, its last entry (`other`, `none`, `unknown`), so a
 * caller's new value is counted rather than the report dropped.
 *
 * @param {object} allowedByField the kind's fields and their values
 * @param {object} fields the caller's values
 * @return {object}
 */
export function enumFields(allowedByField, fields = {}) {
  const out = {}
  for (const [field, allowed] of Object.entries(allowedByField)) {
    const value = fields?.[field]
    out[field] = allowed.includes(value) ? value : allowed[allowed.length - 1]
  }
  return out
}
