import {decodeGaClientReference} from '../privacy/gaClientReference'
import {parseFunnelStepReport} from '../privacy/funnelStepReport'
import {VISITOR_ID_PATTERN, VISITOR_KEY, VISITOR_OFF} from '../privacy/visitorId'
import {
  FUNNEL_STEP_PATH,
  FUNNEL_STEPS,
  funnelStepReport,
  reportFunnelStepVisit,
  visitorCheckoutReference,
} from './funnelStep'
import {_resetPageSessionForTests, pageSession} from './modelOpenCount'


const PROD = {hostname: 'bldrs.ai', isWebdriver: false, enableInPreview: false}
const DESKTOP_NAV = {userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0'}


/** @return {object} a navigator whose sendBeacon records what it was given */
function beaconNav() {
  return {...DESKTOP_NAV, sendBeacon: jest.fn(() => true)}
}


/**
 * @param {object} nav
 * @return {object} the one body sendBeacon was handed
 */
function sentBody(nav) {
  expect(nav.sendBeacon).toHaveBeenCalledTimes(1)
  const [path, body] = nav.sendBeacon.mock.calls[0]
  expect(path).toBe(FUNNEL_STEP_PATH)
  return JSON.parse(body)
}


describe('app/funnelStep', () => {
  beforeEach(() => {
    _resetPageSessionForTests()
    localStorage.removeItem(VISITOR_KEY)
  })
  afterEach(() => {
    localStorage.removeItem(VISITOR_KEY)
  })

  describe('funnelStepReport', () => {
    it('carries the step, its fields, the device type and the page session', () => {
      expect(funnelStepReport(FUNNEL_STEPS.LIMIT_REACHED, {feature: 'ai_credits', tier: 'anonymous'}, {nav: DESKTOP_NAV}))
        .toEqual({step: 'limit_reached', feature: 'ai_credits', tier: 'anonymous', form_factor: 'desktop', session_id: pageSession()})
    })

    it('maps a value off the list to its catch-all, so the step is still counted', () => {
      expect(funnelStepReport(FUNNEL_STEPS.LIMIT_REACHED, {feature: 'exports', tier: undefined}, {nav: DESKTOP_NAV}))
        .toMatchObject({feature: 'other', tier: 'other'})
      expect(funnelStepReport(FUNNEL_STEPS.SIGNED_IN, {}, {nav: DESKTOP_NAV})).toMatchObject({from: 'none'})
      expect(funnelStepReport(FUNNEL_STEPS.CHECKOUT_STARTED, {from: 'somewhere'}, {nav: DESKTOP_NAV}))
        .toMatchObject({from: 'unknown'})
    })

    it('drops anything that isn\'t a field of the step', () => {
      const report = funnelStepReport(FUNNEL_STEPS.SIGNED_IN, {from: 'gate', method: 'github', email: 'someone@example.com'},
        {nav: DESKTOP_NAV})
      expect(Object.keys(report).sort()).toEqual(['form_factor', 'from', 'session_id', 'step'])
    })

    it('is null for an unknown step', () => {
      expect(funnelStepReport('subscribed', {}, {nav: DESKTOP_NAV})).toBeNull()
    })
  })

  describe('reportFunnelStepVisit', () => {
    it('sends each step to the function in production, with the visitor id, as the function will accept it', () => {
      for (const [step, fields] of [
        [FUNNEL_STEPS.LIMIT_REACHED, {feature: 'private_load', tier: 'free'}],
        [FUNNEL_STEPS.SIGNED_IN, {from: 'gate'}],
        [FUNNEL_STEPS.CHECKOUT_STARTED, {from: 'quota'}],
      ]) {
        const nav = beaconNav()
        expect(reportFunnelStepVisit(step, fields, {...PROD, nav})).toBe(true)
        const body = sentBody(nav)
        expect(body).toMatchObject({step, ...fields})
        expect(body.visitor_id).toMatch(VISITOR_ID_PATTERN)
        expect(body.visitor_id).toBe(localStorage.getItem(VISITOR_KEY))
        expect(parseFunnelStepReport(JSON.stringify(body))).toEqual(body)
      }
    })

    it.each([
      ['localhost', {hostname: 'localhost', isWebdriver: false, enableInPreview: false}],
      ['production under webdriver', {...PROD, isWebdriver: true}],
    ])('sends nothing on %s', (_, host) => {
      const nav = beaconNav()
      expect(reportFunnelStepVisit(FUNNEL_STEPS.SIGNED_IN, {}, {...host, nav})).toBe(false)
      expect(nav.sendBeacon).not.toHaveBeenCalled()
    })

    it('carries no visitor id once the visitor turned counting off; the step is still sent', () => {
      localStorage.setItem(VISITOR_KEY, VISITOR_OFF)
      const nav = beaconNav()
      expect(reportFunnelStepVisit(FUNNEL_STEPS.CHECKOUT_STARTED, {from: 'profile'}, {...PROD, nav})).toBe(true)
      expect(sentBody(nav)).not.toHaveProperty('visitor_id')
    })

    it('falls back to a keepalive fetch, and swallows every error', () => {
      const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null))
      try {
        const refused = {...DESKTOP_NAV, sendBeacon: jest.fn(() => false)}
        expect(reportFunnelStepVisit(FUNNEL_STEPS.SIGNED_IN, {}, {...PROD, nav: refused})).toBe(true)
        expect(fetchSpy).toHaveBeenCalledWith(FUNNEL_STEP_PATH, expect.objectContaining({method: 'POST', keepalive: true}))
      } finally {
        fetchSpy.mockRestore()
      }
      const throwing = {...DESKTOP_NAV, sendBeacon: () => {
        throw new Error('blocked')
      }}
      expect(reportFunnelStepVisit(FUNNEL_STEPS.SIGNED_IN, {}, {...PROD, nav: throwing})).toBe(false)
    })
  })

  // The Stripe link (owner, 2026-12-01): the visitor id rides checkout's
  // client-reference-id, which stripe-webhook decodes for subscription_started.
  describe('visitorCheckoutReference', () => {
    it('encodes this browser\'s visitor id so the webhook decodes it back', () => {
      const ref = visitorCheckoutReference({hostname: 'bldrs.ai', nav: {}})
      expect(ref).toMatch(/^gacid_\d+_\d+$/)
      expect(decodeGaClientReference(ref)).toBe(localStorage.getItem(VISITOR_KEY))
    })

    it('is null where no visitor id is kept', () => {
      expect(visitorCheckoutReference({hostname: 'deploy-preview-1--bldrs-share-prod.netlify.app', nav: {}})).toBeNull()
      expect(visitorCheckoutReference({hostname: 'bldrs.ai', nav: {globalPrivacyControl: true}})).toBeNull()
      localStorage.setItem(VISITOR_KEY, VISITOR_OFF)
      expect(visitorCheckoutReference({hostname: 'bldrs.ai', nav: {}})).toBeNull()
    })
  })
})
