/*
 * Tests for the session-event Netlify Function: the page's cookieless count
 * of an engine eviction or a kept model's restart (src/app/sessionEvent.js),
 * passed to GA4 through the Measurement Protocol. Its handler is the one
 * funnel-step shares (_lib/enumReportFunction.js), whose answers
 * funnel-step.test.js covers in full; these hold this function's own
 * report, error code and event names. In `_tests/`, not beside the function,
 * for the reason pro-module.test.js gives: every top-level `.js` there is
 * deployed.
 */

import {FIRST_PARTY_CLIENT_ID} from '../_lib/firstPartyClientId.js'
import handler from '../session-event.js'


/* eslint-disable no-magic-numbers */
const SESSION = '4503599627370497'
const EVICTED = {
  event: 'engine_evicted', reason: 'bytes', tier: 'capturing', format: 'step', size_class: '100MB-1GB',
  live_engines: '2', form_factor: 'desktop', session_id: SESSION,
}
const GA_ENV = {GA4_MEASUREMENT_ID: 'G-UNIT0001', GA4_API_SECRET: 'mp-secret-unit'}


/**
 * @param {object} [opts]
 * @return {Request}
 */
function request({method = 'POST', body = JSON.stringify(EVICTED), origin = 'https://bldrs.ai'} = {}) {
  const headers = {'content-type': 'text/plain;charset=UTF-8'}
  if (origin) {
    headers.origin = origin
  }
  return new Request('https://bldrs.ai/.netlify/functions/session-event', {method, headers, body: method === 'GET' ? undefined : body})
}


describe('session-event', () => {
  const savedEnv = process.env
  let fetchSpy
  let logSpy

  beforeEach(() => {
    process.env = {...savedEnv, ...GA_ENV}
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, {status: 204}))
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    process.env = savedEnv
    fetchSpy.mockRestore()
    logSpy.mockRestore()
  })

  it.each([
    ['engine_evicted', EVICTED, 'engine_evicted'],
    ['session_restarted', {event: 'session_restarted', reason: 'count', open_kind: 'in_app', form_factor: 'mobile', session_id: SESSION},
      'model_session_restarted'],
  ])('sends %s as its GA event, the event not among the params', async (_, report, name) => {
    const res = await handler(request({body: JSON.stringify(report)}))
    expect(res.status).toBe(204)
    const {event, ...params} = report
    expect(event).toBeDefined()
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({client_id: FIRST_PARTY_CLIENT_ID, events: [{name, params}]})
  })

  it.each([
    ['an empty body', '{}'],
    ['a model\'s name', JSON.stringify({...EVICTED, name: 'tower.ifc'})],
    ['an exact size', JSON.stringify({...EVICTED, size_class: '902472037'})],
  ])('refuses %s with 400 invalid_session_event and sends nothing', async (_, body) => {
    const res = await handler(request({body}))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({error: 'invalid_session_event'})
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('drops an event from another origin without sending', async () => {
    expect((await handler(request({origin: 'https://elsewhere.example'}))).status).toBe(204)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
