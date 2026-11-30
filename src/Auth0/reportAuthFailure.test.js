import {addBreadcrumb, captureException, captureMessage} from '@sentry/react'
import {shouldInitGa} from '../index/ga'
import {AUTH_STEPS} from './authFailureCodes'
import {
  AuthFailure,
  REPORT_AUTH_ERROR_PATH,
  _resetAuthFailureReportsForTests,
  reportAuthFailure,
  sendInterruptedSignIn,
  setAuthFailureSub,
} from './reportAuthFailure'


jest.mock('@sentry/react', () => ({
  addBreadcrumb: jest.fn(),
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}))
// The host rule is index/ga.test.js's; here every test is on a host that
// sends, unless it says otherwise.
jest.mock('../index/ga', () => ({shouldInitGa: jest.fn(() => true)}))


/**
 * @return {object[]} the bodies handed to sendBeacon, parsed
 */
function beacons() {
  return navigator.sendBeacon.mock.calls.map(([url, body]) => {
    expect(url).toBe(REPORT_AUTH_ERROR_PATH)
    return JSON.parse(body)
  })
}


describe('Auth0/reportAuthFailure', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    _resetAuthFailureReportsForTests()
    navigator.sendBeacon = jest.fn(() => true)
  })

  afterEach(() => {
    delete navigator.sendBeacon
  })

  it('reports a real failure as a tagged, fingerprinted exception with the sub as user id', () => {
    const err = Object.assign(new Error('Missing Refresh Token (audience: …)'), {
      error: 'missing_refresh_token',
      error_description: 'Missing Refresh Token (audience: \'https://api.github.com/\')',
    })
    setAuthFailureSub('github|123')

    expect(reportAuthFailure(AUTH_STEPS.TOKEN_RESTORE, err)).toBe(true)

    expect(captureException).toHaveBeenCalledTimes(1)
    const [reported, context] = captureException.mock.calls[0]
    // Synthetic: the SDK error's message is the raw description.
    expect(reported).toBeInstanceOf(AuthFailure)
    expect(reported.message).toBe('Login failed at token_restore: missing_refresh_token')
    expect(context).toEqual({
      level: 'error',
      tags: {
        'auth.step': 'token_restore',
        'auth.error': 'missing_refresh_token',
        'auth.connection': undefined,
        'auth0.tracking': undefined,
      },
      fingerprint: ['auth-failure', 'token_restore', 'missing_refresh_token'],
      contexts: {
        auth: {
          description: 'Missing Refresh Token (audience: \'https://api.github.com/\')',
          errorName: 'Error',
          flow: undefined,
        },
      },
      user: {id: 'github|123'},
    })
  })

  // AGENTS.md §"Reported Conditions": nothing to fix, so counted, not sent
  // to Sentry; and counted through our relay, since browser GA is off (#2354).
  it('counts a cancel through the relay with structured fields only, and sends Sentry nothing', () => {
    setAuthFailureSub('github|123')
    reportAuthFailure(AUTH_STEPS.CALLBACK, {error: 'access_denied', error_description: 'User cancelled'},
      {connection: 'google-oauth2', tracking: 'abc123'})

    expect(captureException).not.toHaveBeenCalled()
    expect(captureMessage).not.toHaveBeenCalled()
    // No description, tracking id or sub: those are for matching a Sentry
    // event with Auth0's log, not for counting.
    expect(beacons()).toEqual([{step: 'callback', error: 'access_denied', connection: 'google-oauth2'}])
    // Kept for a later error on the page, not sent by itself.
    expect(addBreadcrumb).toHaveBeenCalledWith(expect.objectContaining({message: 'callback: access_denied'}))
  })

  it.each(['access_denied', 'consent_required', 'interaction_required', 'popup_blocked', 'invalid_grant'])(
    'counts %s through the relay only', (code) => {
      reportAuthFailure(AUTH_STEPS.TOKEN_REFRESH, {error: code})
      expect(beacons()).toEqual([{step: 'token_refresh', error: code}])
      expect(captureException).not.toHaveBeenCalled()
      expect(captureMessage).not.toHaveBeenCalled()
    })

  it('reports a network failure to Sentry as a warning, not to the relay', () => {
    reportAuthFailure(AUTH_STEPS.TOKEN_BRIDGE, Object.assign(new TypeError('Failed to fetch')))

    expect(navigator.sendBeacon).not.toHaveBeenCalled()
    expect(captureMessage).toHaveBeenCalledWith('Login network at token_bridge', expect.objectContaining({
      level: 'warning',
      fingerprint: ['auth-failure', 'token_bridge', 'network'],
    }))
  })

  it('leaves only a breadcrumb for an ended session', () => {
    reportAuthFailure(AUTH_STEPS.TOKEN_RESTORE, {error: 'login_required'})

    expect(captureException).not.toHaveBeenCalled()
    expect(captureMessage).not.toHaveBeenCalled()
    expect(navigator.sendBeacon).not.toHaveBeenCalled()
    expect(addBreadcrumb).toHaveBeenCalledWith(expect.objectContaining({
      category: 'auth',
      message: 'token_restore: login_required',
    }))
  })

  it('reports one step and code once per page load', () => {
    const err = {error: 'missing_refresh_token'}
    expect(reportAuthFailure(AUTH_STEPS.TOKEN_RESTORE, err)).toBe(true)
    expect(reportAuthFailure(AUTH_STEPS.TOKEN_RESTORE, err)).toBe(false)
    // A different step is its own report.
    expect(reportAuthFailure(AUTH_STEPS.TOKEN_BRIDGE, err)).toBe(true)
    expect(captureException).toHaveBeenCalledTimes(2)
  })

  it('sends no user when signed out, and never an email-shaped sub', () => {
    reportAuthFailure(AUTH_STEPS.CALLBACK, {error: 'server_error'})
    reportAuthFailure(AUTH_STEPS.LINK_CALLBACK, {error: 'server_error'}, {sub: 'someone@example.com'})

    for (const [, context] of captureException.mock.calls) {
      expect(context.user).toBeUndefined()
    }
  })

  describe('sendInterruptedSignIn', () => {
    const report = {step: 'popup_open', code: 'popup_blocked', level: 'analytics'}

    // Dev, unit tests and E2E must send nothing (the host rule).
    it('sends nothing where GA would not have loaded', () => {
      shouldInitGa.mockReturnValueOnce(false)
      expect(sendInterruptedSignIn(report)).toBe(false)
      expect(navigator.sendBeacon).not.toHaveBeenCalled()
    })

    it('falls back to a keepalive fetch when the beacon is refused, and never throws', () => {
      const fetchSpy = jest.fn(() => Promise.resolve())
      const savedFetch = globalThis.fetch
      globalThis.fetch = fetchSpy
      try {
        const nav = {sendBeacon: jest.fn(() => false)}
        expect(sendInterruptedSignIn(report, {nav})).toBe(true)
        expect(fetchSpy).toHaveBeenCalledWith(REPORT_AUTH_ERROR_PATH, {
          method: 'POST',
          body: JSON.stringify({step: 'popup_open', error: 'popup_blocked'}),
          keepalive: true,
        })
        expect(sendInterruptedSignIn(report, {nav: {sendBeacon: () => {
          throw new Error('boom')
        }}})).toBe(false)
      } finally {
        globalThis.fetch = savedFetch
      }
    })
  })
})
