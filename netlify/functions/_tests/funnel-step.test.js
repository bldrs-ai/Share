/*
 * Tests for the funnel-step Netlify Function: the page's cookieless report of
 * a free limit hit, a sign-in or a checkout click (src/app/funnelStep.js),
 * passed to GA4 through the Measurement Protocol under the visitor id. In
 * `_tests/`, not beside the function, for the reason pro-module.test.js
 * gives: every top-level `.js` there is deployed.
 */

import {FIRST_PARTY_CLIENT_ID} from '../_lib/firstPartyClientId.js'
import handler from '../funnel-step.js'


/* eslint-disable no-magic-numbers */
const SESSION = '4503599627370497'
const LIMIT = {step: 'limit_reached', feature: 'ai_credits', tier: 'anonymous', form_factor: 'mobile', session_id: SESSION}
const GA_ENV = {GA4_MEASUREMENT_ID: 'G-UNIT0001', GA4_API_SECRET: 'mp-secret-unit'}


/**
 * @param {object} [opts]
 * @return {Request}
 */
function request({method = 'POST', body = JSON.stringify(LIMIT), origin = 'https://bldrs.ai'} = {}) {
  const headers = {'content-type': 'text/plain;charset=UTF-8'}
  if (origin) {
    headers.origin = origin
  }
  return new Request('https://bldrs.ai/.netlify/functions/funnel-step', {method, headers, body: method === 'GET' ? undefined : body})
}


describe('funnel-step', () => {
  const savedEnv = process.env
  let fetchSpy
  let logSpy
  let warnSpy

  beforeEach(() => {
    process.env = {...savedEnv, ...GA_ENV}
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, {status: 204}))
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    process.env = savedEnv
    fetchSpy.mockRestore()
    logSpy.mockRestore()
    warnSpy.mockRestore()
  })

  it.each([
    ['limit_reached', LIMIT, 'funnel_limit_reached'],
    ['signed_in', {step: 'signed_in', from: 'gate', form_factor: 'desktop', session_id: SESSION}, 'funnel_signed_in'],
    ['checkout_started', {step: 'checkout_started', from: 'quota', form_factor: 'desktop', session_id: SESSION}, 'funnel_checkout_started'],
  ])('sends a %s step as its own event, the step not among the params', async (_, report, event) => {
    const res = await handler(request({body: JSON.stringify(report)}))
    expect(res.status).toBe(204)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('https://www.google-analytics.com/mp/collect?measurement_id=G-UNIT0001&api_secret=mp-secret-unit')
    const {step, ...params} = report
    expect(step).toBeDefined()
    expect(JSON.parse(init.body)).toEqual({client_id: FIRST_PARTY_CLIENT_ID, events: [{name: event, params}]})
  })

  it('sends under the visitor id as the client id, never as a parameter', async () => {
    const visitor = `123456789.${Math.floor(Date.now() / 1000) - 3600}`
    expect((await handler(request({body: JSON.stringify({...LIMIT, visitor_id: visitor})}))).status).toBe(204)
    const sent = JSON.parse(fetchSpy.mock.calls[0][1].body)
    expect(sent.client_id).toBe(visitor)
    expect(JSON.stringify(sent.events[0].params)).not.toContain('123456789')
  })

  it.each([
    ['an empty body', '{}'],
    ['not JSON', 'signed in'],
    ['an unknown step', JSON.stringify({...LIMIT, step: 'subscribed'})],
    ['an account', JSON.stringify({...LIMIT, sub: 'auth0|123'})],
    ['a malformed visitor id', JSON.stringify({...LIMIT, visitor_id: 'visitor-1'})],
    ['an oversized body', JSON.stringify({...LIMIT, pad: 'x'.repeat(1000)})],
  ])('refuses %s with 400 and sends nothing', async (_, body) => {
    const res = await handler(request({body}))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({error: 'invalid_funnel_step'})
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('refuses a declared length over the cap without reading the body', async () => {
    const req = request()
    req.headers.set('content-length', '100000')
    const text = jest.spyOn(req, 'text')
    expect((await handler(req)).status).toBe(400)
    expect(text).not.toHaveBeenCalled()
  })

  it('answers 405 to anything but POST', async () => {
    expect((await handler(request({method: 'GET'}))).status).toBe(405)
  })

  it('drops a step from another origin, or none, without sending', async () => {
    for (const origin of ['https://elsewhere.example', null]) {
      expect((await handler(request({origin}))).status).toBe(204)
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('skips with a log line when GA is not configured', async () => {
    process.env = {...savedEnv}
    delete process.env.GA4_MEASUREMENT_ID
    expect((await handler(request())).status).toBe(204)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('not sent to GA'))
  })

  it('answers 204 when GA fails, with a warning', async () => {
    fetchSpy.mockRejectedValue(new Error('network down'))
    expect((await handler(request())).status).toBe(204)
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('funnel-step: limit_reached not sent to GA'))
  })
})
