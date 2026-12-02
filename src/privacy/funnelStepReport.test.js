import {FUNNEL_REPORT_EVENTS, FUNNEL_REPORT_PARAMS} from './accountUsageReport'
import {formFactor} from './clientCapabilities'
import {
  FORM_FACTORS,
  FUNNEL_STEP_EVENTS,
  FUNNEL_STEP_FIELDS,
  MAX_STEP_BYTES,
  STEP_SESSION_ID_PATTERN,
  parseFunnelStepReport,
} from './funnelStepReport'
import {SESSION_ID_PATTERN} from './modelOpenCountReport'
import {AI_TIERS} from '../quota/aiCredits'
import {TIERS} from '../quota/limits'
import {QUOTA_FEATURES} from '../quota/quota'


/* eslint-disable no-magic-numbers */
const NOW_MS = Date.UTC(2026, 11, 1, 12)
const NOW_S = NOW_MS / 1000
const SESSION = '4503599627370497'
const LIMIT = {step: 'limit_reached', feature: 'private_load', tier: 'free', form_factor: 'desktop', session_id: SESSION}


/**
 * @param {object} report
 * @return {?object}
 */
function parse(report) {
  return parseFunnelStepReport(JSON.stringify(report), NOW_MS)
}


describe('privacy/funnelStepReport', () => {
  it('names a distinct event per step, none of them account-usage\'s', () => {
    expect(FUNNEL_STEP_EVENTS).toEqual({
      limit_reached: 'funnel_limit_reached',
      signed_in: 'funnel_signed_in',
      checkout_started: 'funnel_checkout_started',
    })
    expect(Object.values(FUNNEL_STEP_EVENTS)).not.toContain(FUNNEL_REPORT_EVENTS.LOGIN)
    expect(Object.values(FUNNEL_STEP_EVENTS)).not.toContain(FUNNEL_REPORT_EVENTS.BEGIN_CHECKOUT)
  })

  // The written-out lists, held equal to their sources, plus each catch-all.
  describe('the value lists match their sources', () => {
    it('limit_reached: QUOTA_FEATURES, and both tier vocabularies', () => {
      expect(FUNNEL_STEP_FIELDS.limit_reached.feature).toEqual([...Object.values(QUOTA_FEATURES), 'other'])
      expect(new Set(FUNNEL_STEP_FIELDS.limit_reached.tier))
        .toEqual(new Set([...Object.values(TIERS), ...Object.values(AI_TIERS), 'other']))
    })

    it('signed_in and checkout_started: account-usage\'s own `from` values', () => {
      const login = FUNNEL_REPORT_PARAMS[FUNNEL_REPORT_EVENTS.LOGIN].fields.from
      expect(FUNNEL_STEP_FIELDS.signed_in.from).toEqual([...login, 'none'])
      const checkout = FUNNEL_REPORT_PARAMS[FUNNEL_REPORT_EVENTS.BEGIN_CHECKOUT].fields.from
      expect(FUNNEL_STEP_FIELDS.checkout_started.from).toEqual(checkout)
    })

    it('the form factors clientCapabilities produces, and model_open_count\'s session ids', () => {
      const produced = [formFactor({userAgent: 'iPhone'}), formFactor({userAgent: 'X11; Linux'})]
      expect(new Set(FORM_FACTORS)).toEqual(new Set(produced))
      expect(STEP_SESSION_ID_PATTERN.source).toBe(SESSION_ID_PATTERN.source)
    })
  })

  it.each([
    ['limit_reached', LIMIT],
    ['signed_in', {step: 'signed_in', from: 'gate', form_factor: 'mobile', session_id: SESSION}],
    ['checkout_started', {step: 'checkout_started', from: 'quota', form_factor: 'desktop', session_id: SESSION}],
  ])('accepts a %s report as it is', (_, report) => {
    expect(parse(report)).toEqual(report)
  })

  it('keeps a visitor id in force; leaves out an out-of-date one; refuses a malformed one', () => {
    const fresh = `7.${NOW_S - 86400}`
    expect(parse({...LIMIT, visitor_id: fresh})).toEqual({...LIMIT, visitor_id: fresh})
    expect(parse({...LIMIT, visitor_id: `7.${NOW_S - (400 * 86400)}`})).toEqual(LIMIT)
    expect(parse({...LIMIT, visitor_id: 'visitor-7'})).toBeNull()
  })

  it.each([
    ['an unknown step', {...LIMIT, step: 'subscribed'}],
    ['a prototype key as the step', {...LIMIT, step: 'constructor'}],
    ['another step\'s field', {...LIMIT, from: 'gate'}],
    ['a value off the list', {...LIMIT, feature: 'exports'}],
    ['an account', {...LIMIT, sub: 'auth0|123'}],
    ['an email', {...LIMIT, email: 'someone@example.com'}],
    ['a missing field', {step: 'limit_reached', feature: 'private_load', form_factor: 'desktop', session_id: SESSION}],
    ['a session id that is not GA\'s integer', {...LIMIT, session_id: 'visit-1'}],
    ['an unknown form factor', {...LIMIT, form_factor: 'tablet'}],
  ])('refuses %s', (_, report) => {
    expect(parse(report)).toBeNull()
  })

  it('refuses a body that isn\'t a report, or is over the cap', () => {
    for (const text of ['', 'step', '[]', 'null', JSON.stringify({...LIMIT, pad: 'x'.repeat(MAX_STEP_BYTES)})]) {
      expect(parseFunnelStepReport(text, NOW_MS)).toBeNull()
    }
  })
})
