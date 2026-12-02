import Cookies from 'js-cookie'
import {_resetGaClientIdForTests, setGaClientId} from '../../privacy/analytics'
import {reportFunnelStep} from '../../app/accountUsage'
import {reportFunnelStepVisit, visitorCheckoutReference} from '../../app/funnelStep'
import {goToSubscription} from './subscriptionNav'


jest.mock('@sentry/react', () => ({captureException: jest.fn(), setTag: jest.fn()}))
jest.mock('../../app/accountUsage', () => ({reportFunnelStep: jest.fn(() => Promise.resolve(true))}))
// The visitor id and its checkout reference are app/funnelStep.test.js's;
// here, only what goToSubscription does with them.
jest.mock('../../app/funnelStep', () => ({
  ...jest.requireActual('../../app/funnelStep'),
  reportFunnelStepVisit: jest.fn(() => true),
  visitorCheckoutReference: jest.fn(() => null),
}))


describe('goToSubscription', () => {
  const originalLocation = window.location

  beforeEach(() => {
    jest.clearAllMocks()
    _resetGaClientIdForTests()
    Cookies.remove('_ga')
    window.gtag = jest.fn()
    // jsdom can't navigate; a plain object lets the checkout branch assign
    // href and the test read it back.
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {...originalLocation, hostname: 'localhost', href: 'http://localhost/'},
    })
  })

  afterEach(() => {
    delete window.gtag
    Object.defineProperty(window, 'location', {configurable: true, value: originalLocation})
    jest.restoreAllMocks()
  })

  /** @return {Array} the gtag 'event' calls made so far */
  function gtagEvents() {
    return window.gtag.mock.calls.filter(([kind]) => kind === 'event')
  }

  it('emits begin_checkout once, naming the entry point, with open_cid', async () => {
    setGaClientId('111.222')
    visitorCheckoutReference.mockReturnValueOnce('gacid_111_222')
    await goToSubscription({
      stripeCustomerId: null,
      userEmail: 'a+b@c.d',
      isDay: true,
      getAccessTokenSilently: jest.fn(),
      from: 'quota',
    })
    expect(gtagEvents()).toEqual([[
      'event',
      'begin_checkout',
      {from: 'quota', destination: 'checkout', transport_type: 'beacon', open_cid: 'cid.111.222'},
    ]])
    // The email is encoded, so the subscribe page's URLSearchParams reads
    // back the `+` rather than a space.
    // The visitor id rides along for the pricing table's
    // client-reference-id, which the stripe-webhook attributes its
    // server-side subscription_started by (owner, 2026-12-01).
    expect(window.location.href).toBe('/subscribe/?theme=light&userEmail=a%2Bb%40c.d&gaRef=gacid_111_222')
    // The same step, for the server to count (design/new/account-usage.md).
    expect(reportFunnelStep).toHaveBeenCalledWith('begin_checkout', {from: 'quota', destination: 'checkout'})
    // And for the visitor funnel, under the visitor id (app/funnelStep.js).
    expect(reportFunnelStepVisit).toHaveBeenCalledWith('checkout_started', {from: 'quota'})
  })

  it('sends no gaRef where no visitor id is kept', async () => {
    const args = {stripeCustomerId: null, userEmail: 'a@b.c', isDay: true, getAccessTokenSilently: jest.fn(), from: 'quota'}
    await goToSubscription(args)
    expect(window.location.href).toBe('/subscribe/?theme=light&userEmail=a%40b.c')
  })

  it('reports a known Stripe customer as a portal destination', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({json: () => Promise.resolve({url: 'https://portal'})})
    await goToSubscription({
      stripeCustomerId: 'cus_1',
      userEmail: 'a@b.c',
      isDay: false,
      getAccessTokenSilently: jest.fn().mockResolvedValue('tok'),
      from: 'profile',
    })
    expect(gtagEvents()).toEqual([[
      'event', 'begin_checkout', {from: 'profile', destination: 'portal', transport_type: 'beacon'},
    ]])
    expect(window.location.href).toBe('https://portal')
    // A billing-portal visit is an existing customer, not a funnel step.
    expect(reportFunnelStepVisit).not.toHaveBeenCalled()
  })

  it('labels a caller that did not name itself as unknown', async () => {
    await goToSubscription({stripeCustomerId: null, userEmail: '', isDay: true, getAccessTokenSilently: jest.fn()})
    expect(gtagEvents()[0][2]).toEqual(expect.objectContaining({from: 'unknown'}))
  })
})
