import {EvictReason, EvictTier} from '../engine/EngineHost'
import {OpenKind} from '../utils/reportModelOpen'
import {sizeClass} from '../utils/sizeClass'
import {formFactor} from './clientCapabilities'
import {
  FORM_FACTORS,
  MAX_SESSION_EVENT_BYTES,
  SESSION_EVENT_FIELDS,
  SESSION_EVENT_NAMES,
  liveEnginesBucket,
  parseSessionEventReport,
  sessionEventFields,
} from './sessionEventReport'


/* eslint-disable no-magic-numbers */
const NOW_MS = Date.UTC(2026, 11, 3, 12)
const SESSION = '4503599627370497'
const EVICTED = {
  event: 'engine_evicted', reason: 'count', tier: 'artifact', format: 'ifc', size_class: '10-100MB',
  live_engines: '3', form_factor: 'desktop', session_id: SESSION,
}
const RESTARTED = {event: 'session_restarted', reason: 'bytes', open_kind: 'in_app', form_factor: 'mobile', session_id: SESSION}


/**
 * @param {object} report
 * @return {?object}
 */
function parse(report) {
  return parseSessionEventReport(JSON.stringify(report), NOW_MS)
}


describe('privacy/sessionEventReport', () => {
  it('names the GA events the slice\'s Reported Conditions name', () => {
    expect(SESSION_EVENT_NAMES).toEqual({engine_evicted: 'engine_evicted', session_restarted: 'model_session_restarted'})
  })

  // Written out, as a base leaf the function bundles; held equal to the
  // engine's, the size classes' and the open kinds' own values here.
  describe('the value lists match their sources', () => {
    it('reason and tier: the engine host\'s', () => {
      expect(new Set(SESSION_EVENT_FIELDS.engine_evicted.reason)).toEqual(new Set([...Object.values(EvictReason), 'other']))
      expect(SESSION_EVENT_FIELDS.session_restarted.reason).toBe(SESSION_EVENT_FIELDS.engine_evicted.reason)
      expect(new Set(SESSION_EVENT_FIELDS.engine_evicted.tier)).toEqual(new Set([...Object.values(EvictTier), 'other']))
    })

    it('size_class: every class utils/sizeClass gives; open_kind: OpenKind\'s', () => {
      const classes = [0, 20 * 1024 * 1024, 200 * 1024 * 1024, 2 * 1024 * 1024 * 1024].map(sizeClass)
      expect(new Set(SESSION_EVENT_FIELDS.engine_evicted.size_class)).toEqual(new Set([...classes, 'unknown']))
      expect(new Set(SESSION_EVENT_FIELDS.session_restarted.open_kind)).toEqual(new Set([...Object.values(OpenKind), 'other']))
      expect(new Set(FORM_FACTORS)).toEqual(new Set([formFactor({userAgent: 'iPhone'}), formFactor({userAgent: 'X11; Linux'})]))
    })
  })

  it('buckets the live engine count, 4 and more as one', () => {
    expect([1, 2, 3, 4, 9, 0, undefined].map(liveEnginesBucket)).toEqual(['1', '2', '3', '4+', '4+', 'unknown', 'unknown'])
  })

  it('maps a value off a list to its catch-all, and drops fields the event has not', () => {
    expect(sessionEventFields('engine_evicted', {reason: 'count', tier: 'artifact', format: 'unknown', name: 'secret.ifc'}))
      .toEqual({event: 'engine_evicted', reason: 'count', tier: 'artifact', format: 'other', size_class: 'unknown',
        live_engines: 'unknown'})
    expect(sessionEventFields('subscribed', {})).toBeNull()
  })

  it.each([['engine_evicted', EVICTED], ['session_restarted', RESTARTED]])('accepts a %s report as it is', (_, report) => {
    expect(parse(report)).toEqual(report)
  })

  it.each([
    ['an unknown event', {...EVICTED, event: 'engine_spawned'}],
    ['a prototype key as the event', {...EVICTED, event: 'constructor'}],
    ['another event\'s field', {...RESTARTED, tier: 'artifact'}],
    ['a value off the list', {...EVICTED, size_class: '860MB'}],
    ['a model\'s name', {...EVICTED, name: 'tower.ifc'}],
    ['a missing field', {...RESTARTED, open_kind: undefined}],
    ['a session id that is not GA\'s integer', {...EVICTED, session_id: 'visit-1'}],
  ])('refuses %s', (_, report) => {
    expect(parse(report)).toBeNull()
  })

  it('refuses a body over the cap', () => {
    expect(parseSessionEventReport(JSON.stringify({...EVICTED, pad: 'x'.repeat(MAX_SESSION_EVENT_BYTES)}), NOW_MS)).toBeNull()
  })
})
