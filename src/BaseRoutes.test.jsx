import React from 'react'
import {act, render, screen, waitFor} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import {
  mockedUseAuth0,
  mockedUserLoggedIn,
  mockedGoogleUserLoggedIn,
  mockedUserLoggedOut,
} from './__mocks__/authentication'
import {MODEL_ACTIONS, MODEL_GATES, _resetGaClientIdForTests, setGaClientId, setIsAllowed} from './privacy/analytics'
import {trackModelActionWhenAuthSettled} from './app/modelActionTracking'
import * as subscriptionTracking from './app/subscriptionTracking'
import {HelmetThemeCtx} from './Share.fixture'
import {reportAuthFailure} from './Auth0/reportAuthFailure'
import BaseRoutes from './BaseRoutes'
import {TIERS, getTier} from './quota/quota'
import {LANDING_OFF, LANDING_SHOWN} from './store/ShellSlice'
import useStore from './store/useStore'


jest.mock('./Auth0/reportAuthFailure', () => ({
  ...jest.requireActual('./Auth0/reportAuthFailure'),
  reportAuthFailure: jest.fn(),
}))


jest.mock('./ShareRoutes', () => {
  return function MockShareRoutes() {
    return <div data-testid='mock-share-routes'>Mock ShareRoutes</div>
  }
})


// The real jwt-decode is fine, but we don't want to build real JWT strings in
// tests. Have getAccessTokenSilently return a marker string and map it here.
jest.mock('jwt-decode', () => ({
  jwtDecode: (token) => tokenClaims[token] ?? {},
}))


// Populated per-test to control what jwt-decode returns for a given token.
const tokenClaims = {}


// How long a test waits for a call that must NOT happen before asserting its
// absence. Generous next to the microtask hops the auth chain takes.
const WAIT_FOR_STRAY_CALL_MS = 50


describe('BaseRoutes - Route Navigation Testing', () => {
  it('renders About page at /about route', () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    const {getAllByRole} = render(
      <MemoryRouter initialEntries={['/about']}>
        <HelmetThemeCtx>
          <BaseRoutes/>
        </HelmetThemeCtx>
      </MemoryRouter>,
    )
    const headings = getAllByRole('heading')
    expect(headings[0]).toHaveTextContent(/About Bldrs/)
  })

  it('renders Privacy page at /privacy route', () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    const {getAllByRole} = render(
      <MemoryRouter initialEntries={['/privacy']}>
        <HelmetThemeCtx>
          <BaseRoutes/>
        </HelmetThemeCtx>
      </MemoryRouter>,
    )
    const headings = getAllByRole('heading')
    expect(headings[0]).toHaveTextContent(/Privacy Policy/)
  })

  it('renders TOS page at /tos route', () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    const {getAllByRole} = render(
      <MemoryRouter initialEntries={['/tos']}>
        <HelmetThemeCtx>
          <BaseRoutes/>
        </HelmetThemeCtx>
      </MemoryRouter>,
    )
    const headings = getAllByRole('heading')
    expect(headings[0]).toHaveTextContent(/Terms of Service/)
  })

  it('renders BlogRoutes at /blog route', () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    const {getAllByRole} = render(
      <MemoryRouter initialEntries={['/blog']}>
        <HelmetThemeCtx>
          <BaseRoutes/>
        </HelmetThemeCtx>
      </MemoryRouter>,
    )
    const headings = getAllByRole('heading')
    expect(headings[0]).toHaveTextContent(/Blog Posts/)
  })
})


describe('BaseRoutes - the bare root under the new shell', () => {
  beforeEach(() => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    // A first-time visitor: the store starts with About open (UISlice).
    useStore.setState({isAboutVisible: true, landingStage: LANDING_OFF})
  })

  afterEach(() => {
    useStore.setState({isAboutVisible: false, landingStage: LANDING_OFF})
  })

  /**
   * @param {string} entry The URL the visit opens on
   */
  function renderAt(entry) {
    render(
      <MemoryRouter initialEntries={[entry]}>
        <HelmetThemeCtx>
          <BaseRoutes/>
        </HelmetThemeCtx>
      </MemoryRouter>,
    )
  }

  // The order is the point: both are set in the effect that forwards to the
  // app, so About is already closed when the shell mounts. Closing it after
  // its dialog had mounted open left the dialog's root over the page.
  it('shows the landing page and closes the first-visit About before the shell mounts', async () => {
    renderAt('/?feature=shell2')
    expect(useStore.getState().landingStage).toBe(LANDING_SHOWN)
    expect(useStore.getState().isAboutVisible).toBe(false)
    expect(await screen.findByTestId('mock-share-routes')).toBeInTheDocument()
  })

  it('without the flag, About stays open for the first visit and there is no landing page', async () => {
    renderAt('/')
    expect(await screen.findByTestId('mock-share-routes')).toBeInTheDocument()
    expect(useStore.getState().landingStage).toBe(LANDING_OFF)
    expect(useStore.getState().isAboutVisible).toBe(true)
  })

  it('a link to a model under the new shell keeps the first-visit About', async () => {
    renderAt('/share/v/p/index.ifc?feature=shell2')
    expect(await screen.findByTestId('mock-share-routes')).toBeInTheDocument()
    expect(useStore.getState().landingStage).toBe(LANDING_OFF)
    expect(useStore.getState().isAboutVisible).toBe(true)
  })
})

describe('BaseRoutes - auth resolution', () => {
  beforeEach(() => {
    for (const k of Object.keys(tokenClaims)) {
      delete tokenClaims[k]
    }
    useStore.setState({
      isAuthResolved: false,
      authResolvedFor: null,
      accessToken: '',
      hasGithubIdentity: false,
      appMetadata: {},
    })
    reportAuthFailure.mockClear()
  })

  /**
   * Render BaseRoutes and wait for isAuthResolved to flip true. Returns the
   * final store snapshot for assertions.
   *
   * @return {Promise<object>}
   */
  async function renderAndResolve() {
    render(
      <MemoryRouter initialEntries={['/about']}>
        <HelmetThemeCtx>
          <BaseRoutes/>
        </HelmetThemeCtx>
      </MemoryRouter>,
    )
    await waitFor(() => expect(useStore.getState().isAuthResolved).toBe(true))
    return useStore.getState()
  }

  it('logged-out: isAuthResolved flips true immediately without fetching a token', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    const state = await renderAndResolve()
    expect(state.accessToken).toBe('')
    expect(state.hasGithubIdentity).toBe(false)
    expect(mockedUserLoggedOut.getAccessTokenSilently).not.toHaveBeenCalled()
    // Settled for the signed-out state (modelActionTracking.js reads it).
    expect(state.authResolvedFor).toBe(false)
  })

  it('GitHub-authenticated: token populated, hasGithubIdentity=true, isAuthResolved=true', async () => {
    const token = 'github-jwt'
    tokenClaims[token] = {
      'https://bldrs.ai/app_metadata': {subscriptionStatus: null},
      'https://bldrs.ai/identities': [{connection: 'github', provider: 'github', user_id: '1'}],
    }
    mockedUseAuth0.mockReturnValue({
      ...mockedUserLoggedIn,
      getAccessTokenSilently: jest.fn().mockResolvedValue(token),
    })
    const state = await renderAndResolve()
    expect(state.accessToken).toBe(token)
    expect(state.hasGithubIdentity).toBe(true)
    expect(state.authResolvedFor).toBe(true)
  })

  // Regression guard for the Google-only model-load bug: when the only
  // identity on the JWT is Google, BaseRoutes intentionally leaves
  // accessToken='' and hasGithubIdentity=false — the exact state that used
  // to be indistinguishable from "still resolving" and blocked model load.
  // isAuthResolved must still flip true so downstream guards can proceed.
  it('Google-only authenticated: accessToken stays empty, hasGithubIdentity=false, isAuthResolved=true', async () => {
    const token = 'google-jwt'
    tokenClaims[token] = {
      'https://bldrs.ai/app_metadata': {subscriptionStatus: null},
      'https://bldrs.ai/identities': [{connection: 'google-oauth2', provider: 'google-oauth2', user_id: '1'}],
    }
    mockedUseAuth0.mockReturnValue({
      ...mockedGoogleUserLoggedIn,
      getAccessTokenSilently: jest.fn().mockResolvedValue(token),
    })
    const state = await renderAndResolve()
    expect(state.accessToken).toBe('')
    expect(state.hasGithubIdentity).toBe(false)
  })

  it('token fetch rejected with login_required: isAuthResolved still flips true', async () => {
    const getToken = jest.fn().mockRejectedValue({error: 'login_required'})
    mockedUseAuth0.mockReturnValue({
      ...mockedUserLoggedIn,
      getAccessTokenSilently: getToken,
    })
    const state = await renderAndResolve()
    expect(state.accessToken).toBe('')
    // Still the signed-in state's settlement: a reader waiting for it must
    // not wait for one that never comes.
    expect(state.authResolvedFor).toBe(true)
    // Signed out as far as the SDK is concerned: a forced refresh could only
    // fail the same way, so the fresh-claims pass is not started.
    await act(() => new Promise((resolve) => setTimeout(resolve, WAIT_FOR_STRAY_CALL_MS)))
    expect(getToken.mock.calls.map(([opts]) => opts.cacheMode)).toEqual(['on'])
  })

  it('token fetch rejected with missing_refresh_token: reported, settled, not rethrown', async () => {
    const MISSING = Object.assign(new Error('Missing Refresh Token'), {error: 'missing_refresh_token'})
    const logout = jest.fn()
    const getToken = jest.fn().mockRejectedValue(MISSING)
    mockedUseAuth0.mockReturnValue({...mockedUserLoggedIn, getAccessTokenSilently: getToken, logout})
    const onUnhandled = jest.fn()
    process.on('unhandledRejection', onUnhandled)
    try {
      const state = await renderAndResolve()
      expect(state.authResolvedFor).toBe(true)
      expect(reportAuthFailure).toHaveBeenCalledWith('token_restore', MISSING)
      expect(logout).not.toHaveBeenCalled()
      // It used to be rethrown, reaching Sentry only as an untagged
      // unhandled rejection.
      await act(() => new Promise((resolve) => setTimeout(resolve, WAIT_FOR_STRAY_CALL_MS)))
      expect(onUnhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  // codex finding on #1912. auth0-spa-js coalesces concurrent
  // getTokenSilently calls on clientId::audience::scope, cacheMode NOT
  // included, so a cacheMode:'off' call made while the boot 'on' call is in
  // flight just gets the cached token back. The fresh pass therefore has to
  // wait for the cached call to settle — without holding up isAuthResolved.
  it('fresh-claims pass starts only after the cached call settles, and is what gets processed as fresh', async () => {
    const cachedToken = 'cached-jwt'
    const freshToken = 'fresh-jwt'
    const githubClaims = (subscriptionStatus) => ({
      'sub': 'github|1',
      'https://bldrs.ai/app_metadata': {subscriptionStatus},
      'https://bldrs.ai/identities': [{connection: 'github', provider: 'github', user_id: '1'}],
    })
    tokenClaims[cachedToken] = githubClaims(null)
    tokenClaims[freshToken] = githubClaims('sharePro')
    const resolvers = {}
    const getToken = jest.fn((opts) => new Promise((resolve) => {
      resolvers[opts.cacheMode] = resolve
    }))
    const track = jest.spyOn(subscriptionTracking, 'trackSubscriptionFromToken')
    mockedUseAuth0.mockReturnValue({...mockedUserLoggedIn, getAccessTokenSilently: getToken})
    try {
      render(
        <MemoryRouter initialEntries={['/about']}>
          <HelmetThemeCtx>
            <BaseRoutes/>
          </HelmetThemeCtx>
        </MemoryRouter>,
      )
      const cacheModes = () => getToken.mock.calls.map(([opts]) => opts.cacheMode)
      await waitFor(() => expect(cacheModes()).toEqual(['on']))
      // Give a parallel 'off' call every chance to show up while 'on' is pending.
      await act(() => new Promise((resolve) => setTimeout(resolve, WAIT_FOR_STRAY_CALL_MS)))
      expect(cacheModes()).toEqual(['on'])
      expect(useStore.getState().isAuthResolved).toBe(false)

      await act(() => {
        resolvers.on(cachedToken)
        return Promise.resolve()
      })
      // Resolved on the cached token alone, with the fresh call issued but
      // still pending: the fresh pass is not on the load-blocking path.
      await waitFor(() => expect(useStore.getState().isAuthResolved).toBe(true))
      await waitFor(() => expect(cacheModes()).toEqual(['on', 'off']))
      expect(useStore.getState().accessToken).toBe(cachedToken)
      expect(track.mock.calls).toEqual([[cachedToken, {isFresh: false}]])

      await act(() => {
        resolvers.off(freshToken)
        return Promise.resolve()
      })
      await waitFor(() => expect(track.mock.calls).toEqual([
        [cachedToken, {isFresh: false}],
        [freshToken, {isFresh: true}],
      ]))
      // Processed after the cached token, so its claims are the ones left applied.
      expect(useStore.getState().accessToken).toBe(freshToken)
      expect(useStore.getState().appMetadata).toEqual({subscriptionStatus: 'sharePro'})
    } finally {
      track.mockRestore()
    }
  })

  // The boot path reads the SDK's token cache (cacheMode 'on') so model load
  // isn't serialized behind a network exchange; a background cacheMode 'off'
  // pass restores claims freshness (pendingReauth from the Stripe webhook,
  // invalid_grant revocation, identity link/unlink) off the critical path.
  it('authenticated: runs one cached-token pass and one background fresh-claims pass', async () => {
    const token = 'github-jwt'
    tokenClaims[token] = {
      'https://bldrs.ai/identities': [{connection: 'github', provider: 'github', user_id: '1'}],
    }
    const getToken = jest.fn().mockResolvedValue(token)
    mockedUseAuth0.mockReturnValue({
      ...mockedUserLoggedIn,
      getAccessTokenSilently: getToken,
    })
    await renderAndResolve()
    await waitFor(() => {
      const cacheModes = getToken.mock.calls.map(([opts]) => opts.cacheMode)
      expect(cacheModes).toContain('on')
      expect(cacheModes).toContain('off')
    })
    // Once per page load, not per effect re-run
    expect(getToken.mock.calls.filter(([opts]) => opts.cacheMode === 'off').length).toBe(1)
  })

  // Share#1923: a dead refresh token signs out through Auth0's /v2/logout
  // and back to the origin. auth0-spa-js 2.x reads the destination only from
  // `logoutParams.returnTo`; the v1-style top-level `returnTo` both handlers
  // used to pass was dropped, so Auth0 picked the destination itself.
  // `toEqual` on the whole options object, so an `openUrl` (which would skip
  // or replace the /v2/logout visit) fails it too.
  describe('invalid_grant signs out through /v2/logout back to the origin', () => {
    const INVALID_GRANT = Object.assign(new Error('invalid_grant'), {error: 'invalid_grant'})

    it('from the cached-token pass', async () => {
      const logout = jest.fn()
      const getToken = jest.fn().mockRejectedValue(INVALID_GRANT)
      mockedUseAuth0.mockReturnValue({...mockedUserLoggedIn, getAccessTokenSilently: getToken, logout})
      await renderAndResolve()
      await waitFor(() => expect(logout).toHaveBeenCalledTimes(1))
      expect(logout).toHaveBeenCalledWith({logoutParams: {returnTo: window.location.origin}})
      expect(reportAuthFailure).toHaveBeenCalledWith('token_restore', INVALID_GRANT)
      // The cached call said the session is gone, so no fresh pass follows.
      expect(getToken.mock.calls.map(([opts]) => opts.cacheMode)).toEqual(['on'])
    })

    it('from the background fresh-claims pass', async () => {
      const token = 'github-jwt'
      tokenClaims[token] = {
        'https://bldrs.ai/identities': [{connection: 'github', provider: 'github', user_id: '1'}],
      }
      const logout = jest.fn()
      const getToken = jest.fn((opts) =>
        opts.cacheMode === 'off' ? Promise.reject(INVALID_GRANT) : Promise.resolve(token))
      mockedUseAuth0.mockReturnValue({...mockedUserLoggedIn, getAccessTokenSilently: getToken, logout})
      await renderAndResolve()
      await waitFor(() => expect(logout).toHaveBeenCalledTimes(1))
      expect(logout).toHaveBeenCalledWith({logoutParams: {returnTo: window.location.origin}})
      expect(reportAuthFailure).toHaveBeenCalledWith('token_refresh', INVALID_GRANT)
      expect(getToken.mock.calls.map(([opts]) => opts.cacheMode)).toEqual(['on', 'off'])
    })
  })

  it('background pass surfaces pendingReauth that the cached token missed', async () => {
    const staleToken = 'stale-jwt'
    const freshToken = 'fresh-jwt'
    tokenClaims[staleToken] = {
      'https://bldrs.ai/app_metadata': {subscriptionStatus: null},
      'https://bldrs.ai/identities': [{connection: 'github', provider: 'github', user_id: '1'}],
    }
    tokenClaims[freshToken] = {
      'https://bldrs.ai/app_metadata': {subscriptionStatus: 'shareProPendingReauth'},
    }
    const getToken = jest.fn((opts) =>
      Promise.resolve(opts.cacheMode === 'off' ? freshToken : staleToken))
    mockedUseAuth0.mockReturnValue({
      ...mockedUserLoggedIn,
      getAccessTokenSilently: getToken,
    })
    render(
      <MemoryRouter initialEntries={['/about']}>
        <HelmetThemeCtx>
          <BaseRoutes/>
        </HelmetThemeCtx>
      </MemoryRouter>,
    )
    // Cached pass establishes the session…
    await waitFor(() => expect(useStore.getState().isAuthResolved).toBe(true))
    expect(useStore.getState().accessToken).toBe(staleToken)
    // …and the fresh pass opens the reauth modal the stale claims hid.
    await waitFor(() => {
      expect(screen.getByText('Reauthentication Required')).toBeInTheDocument()
    })
  })

  // design/new/glb-export-premium.md §7.2 / §8 step 12: a pending-reauth
  // account is Pro. The reauth modal short-circuits processAccessToken before
  // the GitHub identity block, but the claim must still reach the store: every
  // tier reader (getTier -> ExportSection, useExportSlots, useQuota) reads
  // store.appMetadata, so a skipped write left a paying user on the free UI.
  it('shareProPendingReauth: opens the reauth modal AND records the claim so the tier is paid', async () => {
    const token = 'pending-jwt'
    tokenClaims[token] = {
      'https://bldrs.ai/app_metadata': {subscriptionStatus: 'shareProPendingReauth'},
    }
    mockedUseAuth0.mockReturnValue({
      ...mockedUserLoggedIn,
      getAccessTokenSilently: jest.fn().mockResolvedValue(token),
    })
    await renderAndResolve()
    await waitFor(() => {
      expect(screen.getByText('Reauthentication Required')).toBeInTheDocument()
    })
    expect(useStore.getState().appMetadata).toEqual({subscriptionStatus: 'shareProPendingReauth'})
    expect(getTier(useStore.getState().appMetadata, true)).toBe(TIERS.PAID)
    // The modal path still leaves identity/token state alone.
    expect(useStore.getState().accessToken).toBe('')
  })

  it('freePendingReauth: opens the reauth modal and records the claim (still free tier)', async () => {
    const token = 'free-pending-jwt'
    tokenClaims[token] = {
      'https://bldrs.ai/app_metadata': {subscriptionStatus: 'freePendingReauth'},
    }
    mockedUseAuth0.mockReturnValue({
      ...mockedUserLoggedIn,
      getAccessTokenSilently: jest.fn().mockResolvedValue(token),
    })
    await renderAndResolve()
    await waitFor(() => {
      expect(screen.getByText('Reauthentication Required')).toBeInTheDocument()
    })
    expect(useStore.getState().appMetadata).toEqual({subscriptionStatus: 'freePendingReauth'})
    expect(getTier(useStore.getState().appMetadata, true)).toBe(TIERS.FREE)
  })
})


// codex review on Share#1976 (the finding kept as a follow-up). A popup
// sign-in happens in a page whose auth has ALREADY settled, as signed out:
// isAuthResolved is true before the popup opens. When the popup finishes,
// Auth0 flips isAuthenticated to true (ProfileControl's refreshAuth handler
// fetches the token the popup cached; auth0-react sets isAuthenticated from
// it) and BaseRoutes starts the new session's token fetch, but the store
// still holds the signed-out pass's settlement and no claims. A normalized
// event sent in that window read `isAuthenticated: true` with empty claims,
// so a Pro user's action was counted as free. It must wait for the new
// session's claims instead (app/modelActionTracking.js).
describe('BaseRoutes - in-page sign-in and model-action tiers', () => {
  beforeEach(() => {
    for (const k of Object.keys(tokenClaims)) {
      delete tokenClaims[k]
    }
    _resetGaClientIdForTests()
    setIsAllowed(true)
    window.gtag = jest.fn()
    useStore.setState({isAuthResolved: false, authResolvedFor: null, accessToken: '', hasGithubIdentity: false, appMetadata: {}})
  })

  afterEach(() => {
    delete window.gtag
  })

  /**
   * @param {string} name
   * @return {Array} params of each such event sent
   */
  function sent(name) {
    return window.gtag.mock.calls
      .filter(([kind, eventName]) => kind === 'event' && eventName === name)
      .map(([, , params]) => params)
  }

  /**
   * @param {object} auth a mocked useAuth0 value
   * @return {React.ReactElement}
   */
  function app(auth) {
    mockedUseAuth0.mockReturnValue(auth)
    return (
      <MemoryRouter initialEntries={['/about']}>
        <HelmetThemeCtx>
          <BaseRoutes/>
        </HelmetThemeCtx>
      </MemoryRouter>
    )
  }

  it('an action between the popup finishing and the new claims landing is sent with the new tier', async () => {
    const token = 'pro-jwt'
    tokenClaims[token] = {
      'sub': 'github|1',
      'https://bldrs.ai/app_metadata': {subscriptionStatus: 'sharePro'},
      'https://bldrs.ai/identities': [{connection: 'github', provider: 'github', user_id: '1'}],
    }
    let releaseToken
    const getToken = jest.fn((opts) => opts.cacheMode === 'on' ?
      new Promise((resolve) => {
        releaseToken = () => resolve(token)
      }) :
      Promise.resolve(token))

    // Boot signed out: auth settles at once.
    const {rerender} = render(app(mockedUserLoggedOut))
    await waitFor(() => expect(useStore.getState().isAuthResolved).toBe(true))

    // The popup finishes. The caller's ref already reads the new state (as
    // ExportSection's / useExport's do, from the render), and BaseRoutes'
    // token fetch is in flight.
    let isAuthenticated = false
    rerender(app({...mockedUserLoggedIn, getAccessTokenSilently: getToken}))
    isAuthenticated = true
    await waitFor(() => expect(getToken).toHaveBeenCalled())

    const done = trackModelActionWhenAuthSettled(MODEL_ACTIONS.EXPORT, {
      gate: MODEL_GATES.NONE,
      source: 'hosted',
      getIsAuthenticated: () => isAuthenticated,
    })
    await act(() => new Promise((resolve) => setTimeout(resolve, WAIT_FOR_STRAY_CALL_MS)))
    // Not before the new session's claims: sent now, it would be `free`.
    expect(sent('model_export')).toEqual([])

    await act(() => {
      releaseToken()
      return done
    })
    expect(sent('model_export')).toEqual([{tier: 'pro', gate: 'none', source: 'hosted'}])
  })

  // codex review on Share#1986: a sign-out IN PLACE, with no reload (see
  // BaseRoutes' authPassRef for what can produce one). If the signed-in
  // pass's token fetch is still in flight then, its late .finally must not
  // replace the signed-out settlement with `true`, or every anon action after
  // it would wait out the 60 s cap.
  it('an in-place sign-out during a signed-in fetch keeps the signed-out settlement', async () => {
    const token = 'late-jwt'
    tokenClaims[token] = {'https://bldrs.ai/identities': [{connection: 'github', provider: 'github', user_id: '1'}]}
    let releaseToken
    const getToken = jest.fn((opts) => opts.cacheMode === 'on' ?
      new Promise((resolve) => {
        releaseToken = () => resolve(token)
      }) :
      Promise.resolve(token))

    const {rerender} = render(app({...mockedUserLoggedIn, getAccessTokenSilently: getToken}))
    await waitFor(() => expect(getToken).toHaveBeenCalled())
    rerender(app(mockedUserLoggedOut))
    await waitFor(() => expect(useStore.getState().authResolvedFor).toBe(false))

    await act(async () => {
      releaseToken()
      await new Promise((resolve) => setTimeout(resolve, WAIT_FOR_STRAY_CALL_MS))
    })
    expect(useStore.getState().isAuthResolved).toBe(true)
    expect(useStore.getState().authResolvedFor).toBe(false)
    await act(() => trackModelActionWhenAuthSettled(MODEL_ACTIONS.SHARE, {
      gate: MODEL_GATES.NONE,
      source: 'hosted',
      getIsAuthenticated: () => false,
    }))
    expect(sent('model_share')).toEqual([{tier: 'anon', gate: 'none', source: 'hosted'}])
  })

  // The window before the popup finishes is not the race: the user is
  // signed out while it is open, so an action then is `anon`, and is sent
  // at once on the signed-out pass's settlement.
  it('an action while the popup is still open is anon, sent at once', async () => {
    render(app(mockedUserLoggedOut))
    await waitFor(() => expect(useStore.getState().isAuthResolved).toBe(true))
    await act(() => trackModelActionWhenAuthSettled(MODEL_ACTIONS.SHARE, {
      gate: MODEL_GATES.NONE,
      source: 'hosted',
      getIsAuthenticated: () => false,
    }))
    expect(sent('model_share')).toEqual([{tier: 'anon', gate: 'none', source: 'hosted'}])
  })
})


// Funnel "Subscribed" step (analytics#FUNNEL_EVENTS). processAccessToken runs
// at least twice per page load (cached pass + fresh-claims pass) and again on
// every reload until the user completes the reauth, so the event has to be
// deduped rather than fired per pass.
describe('BaseRoutes - subscription funnel events', () => {
  beforeEach(() => {
    for (const k of Object.keys(tokenClaims)) {
      delete tokenClaims[k]
    }
    localStorage.clear()
    subscriptionTracking._resetSubscriptionTrackingForTests()
    _resetGaClientIdForTests()
    window.gtag = jest.fn()
    useStore.setState({isAuthResolved: false, accessToken: '', hasGithubIdentity: false, appMetadata: {}})
  })

  afterEach(() => {
    delete window.gtag
  })

  /**
   * @param {string} name
   * @return {Array} gtag calls for that event so far
   */
  function eventsNamed(name) {
    return window.gtag.mock.calls.filter(([kind, n]) => kind === 'event' && n === name)
  }

  /**
   * One page load: mount BaseRoutes with the cached-token pass returning
   * `cachedToken` and the fresh-claims pass `freshToken`, and wait for both
   * passes to have been processed. Each call is a new page, as a reload
   * would be: the in-page guard is reset, localStorage is kept.
   *
   * @param {string} cachedToken
   * @param {string} [freshToken] defaults to the cached one
   */
  async function pageLoad(cachedToken, freshToken = cachedToken) {
    subscriptionTracking._resetSubscriptionTrackingForTests()
    const getToken = jest.fn((opts) => Promise.resolve(opts.cacheMode === 'off' ? freshToken : cachedToken))
    mockedUseAuth0.mockReturnValue({...mockedUserLoggedIn, getAccessTokenSilently: getToken})
    const {unmount} = render(
      <MemoryRouter initialEntries={['/about']}>
        <HelmetThemeCtx>
          <BaseRoutes/>
        </HelmetThemeCtx>
      </MemoryRouter>,
    )
    await waitFor(() => expect(getToken.mock.calls.map(([o]) => o.cacheMode)).toEqual(
      expect.arrayContaining(['on', 'off'])))
    await waitFor(() => expect(useStore.getState().isAuthResolved).toBe(true))
    unmount()
  }

  it('subscription_started_client fires once per transition, across passes and reloads', async () => {
    setGaClientId('111.222')
    tokenClaims['pro-pending'] = {
      'sub': 'github|1',
      'https://bldrs.ai/app_metadata': {subscriptionStatus: 'shareProPendingReauth'},
    }
    await pageLoad('pro-pending')
    expect(eventsNamed('subscription_started_client')).toEqual([
      ['event', 'subscription_started_client', {open_cid: 'cid.111.222'}],
    ])
    // A reload before the reauth: a fresh page, same pending token.
    await pageLoad('pro-pending')
    expect(eventsNamed('subscription_started_client')).toHaveLength(1)
    expect(eventsNamed('subscription_ended_client')).toHaveLength(0)
  })

  it('subscription_ended_client fires for freePendingReauth, and a later resubscribe counts again', async () => {
    tokenClaims['free-pending'] = {
      'sub': 'github|1',
      'https://bldrs.ai/app_metadata': {subscriptionStatus: 'freePendingReauth'},
    }
    tokenClaims['pro-pending'] = {
      'sub': 'github|1',
      'https://bldrs.ai/app_metadata': {subscriptionStatus: 'shareProPendingReauth'},
    }
    await pageLoad('free-pending')
    expect(eventsNamed('subscription_ended_client')).toEqual([['event', 'subscription_ended_client', {}]])
    await pageLoad('pro-pending')
    expect(eventsNamed('subscription_started_client')).toHaveLength(1)
  })

  // codex finding on #1912: subscribe → reauth → lapse → resubscribe, with
  // the lapse's freePendingReauth never seen by this browser. The fresh
  // sharePro seen after the reauth is what lets the resubscribe count.
  it('a resubscribe after an unobserved lapse counts again, once the reauth was seen settled', async () => {
    const claims = (subscriptionStatus) => ({
      'sub': 'github|1',
      'https://bldrs.ai/app_metadata': {subscriptionStatus},
      'https://bldrs.ai/identities': [{connection: 'github', provider: 'github', user_id: '1'}],
    })
    tokenClaims['pro-pending'] = claims('shareProPendingReauth')
    tokenClaims['pro'] = claims('sharePro')
    await pageLoad('pro-pending')
    // After the reauth: the cache may still hold the pending token, the
    // fresh pass says sharePro.
    await pageLoad('pro-pending', 'pro')
    await pageLoad('pro')
    // Lapse and resubscribe both happen elsewhere; this browser next sees
    // the resubscribe's pending status.
    await pageLoad('pro', 'pro-pending')
    expect(eventsNamed('subscription_started_client')).toHaveLength(2)
    expect(eventsNamed('subscription_ended_client')).toHaveLength(0)
  })

  // The reason the reset is fresh-only: every boot runs the cached pass
  // first, and a stale cached token can say free while the fresh one says
  // pending. Clearing on the cached token would re-count on every boot.
  it('a settled cached token in front of a pending fresh one counts once over many boots', async () => {
    tokenClaims['free'] = {'sub': 'github|1', 'https://bldrs.ai/app_metadata': {subscriptionStatus: null}}
    tokenClaims['pro-pending'] = {
      'sub': 'github|1',
      'https://bldrs.ai/app_metadata': {subscriptionStatus: 'shareProPendingReauth'},
    }
    for (let boot = 0; boot < 3; boot++) {
      await pageLoad('free', 'pro-pending')
    }
    expect(eventsNamed('subscription_started_client')).toHaveLength(1)
  })

  it('dedupes per user: another account on this browser still counts', async () => {
    for (const sub of ['github|1', 'github|2']) {
      tokenClaims[sub] = {sub, 'https://bldrs.ai/app_metadata': {subscriptionStatus: 'shareProPendingReauth'}}
      await pageLoad(sub)
    }
    expect(eventsNamed('subscription_started_client')).toHaveLength(2)
  })

  it('settled statuses send nothing', async () => {
    tokenClaims['pro'] = {
      'sub': 'github|1',
      'https://bldrs.ai/app_metadata': {subscriptionStatus: 'sharePro'},
      'https://bldrs.ai/identities': [{connection: 'github', provider: 'github', user_id: '1'}],
    }
    await pageLoad('pro')
    expect(eventsNamed('subscription_started_client')).toHaveLength(0)
    expect(eventsNamed('subscription_ended_client')).toHaveLength(0)
  })
})
