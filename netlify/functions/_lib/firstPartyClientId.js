import {VISITOR_ID_FIELD} from '../../../src/privacy/visitorId.js'


/*
 * The GA client id a first-party, cookieless report is sent under when it
 * carries no visitor id: model-open-count (one per model load) and page-visit
 * (one per page load). Since 2026-12-01 a report may carry the first-party
 * visitor id (src/privacy/visitorId.js, design/new/analytics-consent.md
 * §"The visitor id"), and that is the client id instead; this fixed one is
 * what's left for a visitor who turned counting off, a browser sending Global
 * Privacy Control, or one whose storage can't be used. Those reports are still
 * counted, and GA links them to nothing.
 *
 * In GA's web client-id shape, `<uint32>.<uint32>`, because GA answers 2xx to
 * a malformed id yet may not process the event (client-capabilities.js
 * #CAPABILITY_CLIENT_ID). The first eight bytes of
 * SHA-256('bldrs-share:model-open-count'), written out so the replays can
 * match it exactly. Kept as that string's digest when page-visit joined, so
 * the model-open stream's id didn't change.
 */
export const FIRST_PARTY_CLIENT_ID = '3587090903.711617492'


/**
 * The client id a parsed report goes to GA under, and the parameters it
 * sends. The visitor id is GA's client id, never an event parameter: as a
 * parameter it would be a high-cardinality value GA keeps on every event.
 * The report parsers (pageVisitReport.js, modelOpenCountReport.js) have
 * already checked it, so here it is only moved.
 *
 * @param {object} report a parsed report, with or without `visitor_id`
 * @param {string} fallback the fixed client id for a report without one
 * @return {{clientId: string, rest: object}}
 */
export function splitVisitorId(report, fallback) {
  const {[VISITOR_ID_FIELD]: visitor, ...rest} = report
  return {clientId: visitor ?? fallback, rest}
}
