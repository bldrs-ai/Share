import {jwtDecode} from 'jwt-decode'
import React, {useCallback, useEffect, useRef, useState} from 'react'
import {Outlet, Route, Routes, useLocation, useNavigate} from 'react-router-dom'
import {Button, CssBaseline, Dialog, DialogActions, DialogContent, DialogTitle, ThemeProvider} from '@mui/material'
import * as Sentry from '@sentry/react'
import {useAuth0} from './Auth0/Auth0Proxy'
import {APP_METADATA_CLAIM} from './Auth0/appMetadata'
import {AUTH_STEPS} from './Auth0/authFailureCodes'
import {openAuthPopup} from './Auth0/authPopup'
import {endSessionLogoutOptions} from './Auth0/logoutOptions'
import {reportAuthFailure} from './Auth0/reportAuthFailure'
import useAuthFailureReporting from './Auth0/useAuthFailureReporting'
import useLoginTracking from './Auth0/useLoginTracking'
import PopupAuth from './Components/Auth/PopupAuth'
import PopupCallback from './Components/Auth/PopupCallback'
import {checkOPFSAvailability, setUpGlobalDebugFunctions} from './OPFS/utils'
import pruneMissingLocalRecents from './connections/pruneLocalRecents'
import {seedUploadLedgerFromRecents} from './connections/uploadLedger'
import {flags} from './FeatureFlags'
import ShareRoutes from './ShareRoutes'
import Styles from './Styles'
import About from './pages/About'
import Ipsum from './pages/Ipsum'
import Privacy from './pages/Privacy'
import TOS from './pages/TOS'
import BlogRoutes from './pages/blog/BlogRoutes'
import {initializeOctoKitAuthenticated, initializeOctoKitUnauthenticated} from './net/github/OctokitExport'
import {trackSubscriptionFromToken} from './app/subscriptionTracking'
import useStore from './store/useStore'
import {LANDING_SHOWN} from './store/ShellSlice'
import {isShell2On} from './utils/shell2Mode'
import {viewerCounts} from './viewer/viewerCounts'
import {getEngineHost} from './engine/EngineHost'
import {getModelSessionHost} from './session/modelSession'
import useShareTheme from './theme/Theme'
import debug from './utils/debug'
import {navWith} from './app/navigate'


const SentryRoutes = Sentry.withSentryReactRouterV6Routing(Routes)

/**
 * From URL design: https://github.com/bldrs-ai/Share/wiki/URL-Structure
 * ... We adopt a URL structure similar to Google Apps URL structure:
 *
 *   http://host/<app>/<view>/<object>
 *
 * which when fully expanded becomes:
 *
 *   http://host/share/v/p/index.ifc
 *   http://host/share/v/gh/bldrs-ai/Share/main/public/index.ifc
 *
 * @see https://github.com/bldrs-ai/Share/wiki/Design#ifc-scene-load
 * @param {React.Component} testElt For unit test allow use of a stub here instead of loading the app.
 * @return {object}
 */
export default function BaseRoutes({testElt = null}) {
  const location = useLocation()
  const navigate = useNavigate()
  const installPrefix = window.location.pathname.startsWith('/Share') ? '/Share' : ''
  const basePath = `${installPrefix}/`
  const {isLoading, isAuthenticated, getAccessTokenSilently, logout} = useAuth0()
  const setAccessToken = useStore((state) => state.setAccessToken)
  const setHasGithubIdentity = useStore((state) => state.setHasGithubIdentity)
  const setIsAuthResolved = useStore((state) => state.setIsAuthResolved)
  const appPrefix = `${basePath}share`
  const setAppPrefix = useStore((state) => state.setAppPrefix)
  const setIsOpfsAvailable = useStore((state) => state.setIsOpfsAvailable)
  const setAppMetadata = useStore((state) => state.setAppMetadata)
  const theme = useShareTheme()
  // Here because BaseRoutes is the one component mounted under the Auth0
  // provider on every route, so a sign-in completes into a mounted listener
  // wherever the user is.
  useLoginTracking()
  // Same reason: the provider's own failures, and the signed-in sub for
  // every login-failure report (Auth0/reportAuthFailure.js).
  useAuthFailureReporting()

  // State for reauthentication modal.
  const [reauthModalOpen, setReauthModalOpen] = useState(false)
  const [reauthScope, setReauthScope] = useState('')
  const OAUTH_2_CLIENT_ID = process.env.OAUTH2_CLIENT_ID

  // The background fresh-claims pass below must run once per page load, not
  // once per effect run — the auth effect re-fires on every navigation
  // (`location` dep), and an unguarded cacheMode:'off' call there would
  // reintroduce a network token exchange per SPA route change.
  const freshClaimsRequestedRef = useRef(false)

  // Which sign-in state the auth effect last ran for, and a generation that
  // advances each time that state changes. A signed-in pass's token fetch
  // can still be in flight when the state moves on to signed out IN PLACE,
  // with no reload. The app's own sign-outs all navigate to /v2/logout
  // (Auth0/logoutOptions.js), but an in-place flip is still reachable:
  // auth0-react re-derives isAuthenticated from the SDK's cached user after
  // every token call (GET_ACCESS_TOKEN_COMPLETE), and any `logout` passing
  // `openUrl` dispatches LOGOUT in place (so does the Playwright mock, which
  // follows the same rules: mockLogout.js). The signed-out pass then records
  // its settlement at once, and the older pass's .finally must not overwrite
  // it with `true` when it lands, or every later model-action event would
  // wait out its cap for a signed-in settlement that is no longer the state
  // (codex review on Share#1986).
  // A ref, not state: only the .finally reads it, after the fact.
  const authPassRef = useRef({isAuthenticated: null, generation: 0})

  /**
   * Apply a resolved Auth0 access token to app state: reauth-modal short
   * circuits from app_metadata, appMetadata store, GitHub identity → octokit
   * init + accessToken. Shared by the boot-time cached-token fast path and
   * the background fresh-claims pass; idempotent, so processing the same
   * token twice is harmless. useCallback (all deps are stable setters) so
   * the auth effect below can depend on it without re-firing per render.
   *
   * `isFresh` marks the fresh-claims pass's token. Only the subscription
   * tracker reads it: a settled status on a fresh token resets its
   * per-user marker, one on a possibly-stale cached token must not
   * (subscriptionTracking.js). The cached pass passes it through `.then`
   * as a single arg, so it defaults to false there. The fresh pass runs once
   * per page load, so it has usually already seen the pending status by the
   * time the user completes the reauth modal's popup; the settled token that
   * popup mints is reported fresh by `useRefreshAuthListener` (in ProfileControl, which both
   * shells mount), which never comes through here.
   */
  const processAccessToken = useCallback((token, {isFresh = false} = {}) => {
    if (token === '') {
      initializeOctoKitUnauthenticated()
      setAccessToken(token)
      return
    }

    const decodedToken = jwtDecode(token)
    const appData = decodedToken[APP_METADATA_CLAIM]

    // Funnel "Subscribed" / lapse events. Before the short circuits below,
    // which these statuses always take. Safe to call on every pass: this
    // function runs several times per token (see above), and the tracker
    // dedupes per user + status across passes, reloads and tabs.
    // Fire-and-forget: the cross-tab claim resolves asynchronously and
    // nothing below depends on it.
    trackSubscriptionFromToken(token, {isFresh})

    // Only overwrite store appMetadata when the JWT actually carries
    // one — tests (e.g. Subscription.spec) inject appMetadata directly
    // before login and expect it to stick.
    //
    // BEFORE the reauth short circuits below, which return early: the
    // pending-reauth claim has to reach the store too. `getTier` reads
    // `store.appMetadata`, and `shareProPendingReauth` is Pro
    // (design/new/glb-export-premium.md §7.2), so skipping this write left a
    // paying user on the free tier's Export UI (Pro chip, count caption, the
    // at-the-limit gate) while the server treated them as Pro.
    if (appData) {
      setAppMetadata(appData)
    }

    // Reauth-modal short circuits: show the modal and stop — leave
    // identity/token state as it was.
    if (appData?.subscriptionStatus === 'shareProPendingReauth') {
      setReauthScope('repo')
      setReauthModalOpen(true)
      return
    }
    if (appData?.subscriptionStatus === 'freePendingReauth') {
      setReauthScope('public_repo')
      setReauthModalOpen(true)
      return
    }

    const identities = decodedToken['https://bldrs.ai/identities'] || decodedToken.identities || []
    if (identities.length > 0) {
      const hasGitHubIdentity = identities.some((identity) => identity.connection === 'github')
      if (hasGitHubIdentity) {
        initializeOctoKitAuthenticated()
        setAccessToken(token)
        setHasGithubIdentity(true)
      } else {
        initializeOctoKitUnauthenticated()
        setAccessToken('')
        setHasGithubIdentity(false)
      }
    }
  }, [setAccessToken, setAppMetadata, setHasGithubIdentity])

  useEffect(() => {
    setAppPrefix(appPrefix)

    if (OAUTH_2_CLIENT_ID === 'cypresstestaudience') {
      window.store = useStore
      // The engine host's leases as plain data, for the E2E (open-t200 slice
      // 1b, engine/EngineHost.js#snapshot): test builds only, like the store.
      // `setLimits` is the eviction E2Es' override of the cap's numbers
      // (slice 3b; engine-worker.md §5.2: "installed only outside production
      // builds").
      const engineHost = getEngineHost()
      window.__bldrsEngineHost = {
        snapshot: () => engineHost.snapshot(),
        limits: () => engineHost.limits(),
        setLimits: (override) => engineHost.setLimitsOverride(override),
      }
      // The page's model sessions as plain data (slice 3b,
      // session/modelSession.js#ModelSessionHost#snapshot): which hold a
      // scene, for the scene-count E2E.
      window.__bldrsModelSessions = () => getModelSessionHost().snapshot()
      // The viewers this page built and the roots they showed (layering.md §8,
      // "StrictMode"; viewer/viewerCounts.js).
      window.__bldrsViewerCounts = () => ({...viewerCounts})
      // The static feature flags, so an E2E can play a prod rollback (a
      // `disable*` flag deployed `isActive: true`) without a build of its
      // own: the mode predicates read the static value at each call
      // (utils/singleViewerMode.js; Containers/singleViewer.spec.ts).
      window.__bldrsStaticFlags = flags
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setAppPrefix, appPrefix])

  useEffect(() => {
    const checkAvailability = async () => {
      const available = await checkOPFSAvailability()

      if (available) {
        setUpGlobalDebugFunctions()
        // Ordering requirement: seed the upload ledger from the local recents
        // BEFORE the prune below deletes the recents of uploads OPFS has lost,
        // or those lost uploads would never be recognised as "held here once"
        // (connections/uploadLedger.js). Synchronous, so it finishes before the
        // prune's first read.
        seedUploadLedgerFromRecents()
        // Fire-and-forget: a handful of handle lookups, off the load path.
        // The Open dialog re-runs it when shown, so a sweep still in flight
        // here can't leave a dead row on screen.
        pruneMissingLocalRecents()
      }

      setIsOpfsAvailable(available)
    }

    checkAvailability()
  }, [setIsOpfsAvailable])

  useEffect(() => {
    if (location.pathname === installPrefix || location.pathname === basePath) {
      const fwdPath = `${appPrefix}`
      debug().log('BaseRoutes#useEffect[], forwarding to: ', fwdPath)
      // The bare root is the only way in to the new shell's landing page
      // (interface-shell.md §2.9): a link to a model, the home model
      // included, opens the workspace as before.
      if (isShell2On(location.search)) {
        const state = useStore.getState()
        state.setLandingStage(LANDING_SHOWN)
        // A first visit starts the store with About open (UISlice). The
        // page is the welcome, so About waits: the first-visit cookie is
        // left unset and About greets the next visit that opens on a
        // model. It has to be closed HERE, before the forward mounts the
        // shell. The page used to close it from its own effect, after
        // About's dialog had mounted open, and MUI's Modal can't recover
        // from that: closed in the commit it mounted in, before its portal
        // has drawn the transition, it never hears the exit that unmounts
        // it. Its root then stays over the whole screen, invisible, and
        // takes every click.
        state.setIsAboutVisible(false)
      }
      navWith(navigate, fwdPath)
    }

    if (authPassRef.current.isAuthenticated !== isAuthenticated) {
      authPassRef.current = {isAuthenticated, generation: authPassRef.current.generation + 1}
    }
    const authPassGeneration = authPassRef.current.generation

    if (process.env.NODE_ENV === 'development' && process.env.GITHUB_API_TOKEN) {
      setAccessToken(process.env.GITHUB_API_TOKEN)
      setIsAuthResolved(true, isAuthenticated)
    } else if (!isLoading && !isAuthenticated) {
      setIsAuthResolved(true, false)
    } else if (!isLoading && isAuthenticated) {
      // isAuthResolved is NOT reset here. On an in-page (popup) sign-in it is
      // already true from the signed-out pass above, and stays true while
      // this fetch runs: the load gates that read it only need "the token,
      // if any, is in", and resetting it would re-run every one of them.
      // What marks the window is authResolvedFor, still `false` until the
      // .finally below records this pass (store/RepositorySlice.js), which
      // is what model-action analytics wait on (modelActionTracking.js).
      const tokenFetchOpts = {
        authorizationParams: {
          // audience: 'https://bldrs.us.auth0.com/userinfo',
          audience: 'https://api.github.com/',
          scope: 'openid profile email offline_access',
        },
        // 'on', not 'off': resolve from the SDK's localstorage token cache
        // (ms) and only hit the network when the cached token has expired.
        // 'off' forced a refresh-grant round trip to auth0's /oauth/token on
        // every page load, and CadView#onViewer serializes the first model
        // load behind this resolution — so a slow exchange (cross-tab lock
        // stall, timed-out first attempt) froze the viewer for ~10s before
        // any progress UI appeared. The background pass below covers claims
        // freshness off the critical path.
        cacheMode: 'on',
        useRefreshTokens: true,
      }
      // Background fresh-claims pass. Cached tokens carry JWT claims frozen
      // at mint time, so a boot that only reads the cache would miss
      // anything set server-side since: the Stripe webhook flipping
      // app_metadata.subscriptionStatus to a pendingReauth state (the modal
      // would never open), a revoked refresh token / Auth0 session (the
      // invalid_grant → logout path would never fire), or an out-of-band
      // identity link/unlink. Force one refresh-grant per page load —
      // exactly what cacheMode:'off' used to do — but off the load-blocking
      // path: it doesn't gate isAuthResolved, and processAccessToken
      // re-applies whatever it learns when it lands.
      const startFreshClaimsPass = () => {
        if (freshClaimsRequestedRef.current) {
          return
        }
        freshClaimsRequestedRef.current = true
        getAccessTokenSilently({...tokenFetchOpts, cacheMode: 'off'})
          .then((token) => processAccessToken(token, {isFresh: true}))
          .catch((err) => {
            // Reported either way (deduped per page load); invalid_grant
            // and login_required are reported quietly, see
            // Auth0/authFailureCodes.js.
            reportAuthFailure(AUTH_STEPS.TOKEN_REFRESH, err)
            if (err.error === 'invalid_grant') {
              logout(endSessionLogoutOptions())
            }
            // Anything else is non-fatal here: the cached-token pass
            // already established a working session; this pass only exists
            // to refresh claims.
          })
      }

      // The fresh pass is started only once the cached call has SETTLED,
      // never alongside it. auth0-spa-js (2.0.2, getTokenSilently)
      // coalesces concurrent calls through one in-flight promise per key
      // `${clientId}::${audience}::${scope}` — cacheMode is not part of the
      // key — so a cacheMode:'off' call issued while this cacheMode:'on'
      // call is pending just receives the cached token. That silently
      // defeated the pass (no refresh grant, so no pendingReauth flip and
      // no invalid_grant logout on boot) and made it report a cached token
      // as `isFresh`. Don't "simplify" this back into a parallel call.
      // The SDK drops the key in a .finally on that same promise, so by the
      // time the handlers below run the key is free again.
      //
      // Chained after the .finally, so it can't delay isAuthResolved; and
      // the cached pass is processed first, so the fresh claims are the
      // ones left applied. Skipped when the cached call says the session
      // is gone — login_required (signed out) or invalid_grant (logout
      // already under way) — where a forced refresh could only fail the
      // same way; the parallel call used to coalesce into that same
      // failure, so this is the old net behavior. Any other error is
      // rethrown as before and also skips it. The ref claim is inside
      // startFreshClaimsPass, so a navigation re-run whose cached call
      // succeeds can still start the page's one pass.
      getAccessTokenSilently(tokenFetchOpts)
        .then((token) => {
          processAccessToken(token)
          return true
        })
        .catch((err) => {
          // This effect re-runs on every navigation and repeats the fetch;
          // reportAuthFailure reports one (step, code) once per page load.
          // Anything other than invalid_grant / login_required used to be
          // rethrown here, reaching Sentry only as an untagged unhandled
          // rejection; reported, it is settled like a signed-out pass
          // instead (no fresh-claims pass, isAuthResolved still flips).
          reportAuthFailure(AUTH_STEPS.TOKEN_RESTORE, err)
          if (err.error === 'invalid_grant') {
            // The refresh token is dead, so end the Auth0 session too and
            // come back to the origin signed out (Auth0/logoutOptions.js).
            // A full navigation, so the in-place authPassRef race above
            // does not arise here.
            logout(endSessionLogoutOptions())
          }
          return false
        })
        .finally(() => {
          // Superseded (the user signed out in place while this fetch ran):
          // the newer pass has recorded its own settlement, so leave it. See
          // authPassRef. Navigation re-runs of the SAME state don't advance
          // the generation, so they still settle as before.
          // isAuthResolved itself is still guaranteed to flip, as
          // authLoadGate.js relies on ("BaseRoutes always flips
          // isAuthResolved in its .finally"); it is only the `for` that this
          // pass can no longer vouch for, so it records none (null matches
          // no sign-in state, and the newer pass's settlement replaces it).
          if (authPassRef.current.generation !== authPassGeneration) {
            if (!useStore.getState().isAuthResolved) {
              setIsAuthResolved(true, null)
            }
            return
          }
          // For `true` even when the fetch failed (login_required): this pass
          // is the signed-in state's settlement, and a reader waiting on it
          // must not wait for one that never comes.
          setIsAuthResolved(true, true)
        })
        .then((isSessionLive) => {
          if (isSessionLive) {
            startFreshClaimsPass()
          }
        })
    }
  }, [
    appPrefix,
    setAppPrefix,
    basePath,
    installPrefix,
    location,
    navigate,
    isLoading,
    isAuthenticated,
    getAccessTokenSilently,
    setAccessToken,
    setAppMetadata,
    setHasGithubIdentity,
    setIsAuthResolved,
    logout,
    processAccessToken,
  ])

  return (
    <>
      <CssBaseline enableColorScheme>
        <ThemeProvider theme={theme}>
          <Styles theme={theme}/>
          <SentryRoutes>
            <Route path={basePath} element={<Outlet/>}>
              <Route
                path='share/*'
                element={
                  testElt || (
                    <ShareRoutes
                      installPrefix={installPrefix}
                      appPrefix={`${appPrefix}`}
                    />
                  )
                }
              />
              <Route path='about' element={<About/>}/>
              <Route path='privacy' element={<Privacy/>}/>
              <Route path='tos' element={<TOS/>}/>
              <Route path='ipsum' element={<Ipsum/>}/>
              <Route path='blog/*' element={<BlogRoutes/>}/>
            </Route>
            <Route path='popup-auth' element={<PopupAuth/>}/>
            <Route path='popup-callback' element={<PopupCallback/>}/>
          </SentryRoutes>
        </ThemeProvider>
      </CssBaseline>

      {/* Reauthentication Modal */}
      <Dialog open={reauthModalOpen} onClose={() => setReauthModalOpen(false)}>
        <DialogTitle>Reauthentication Required</DialogTitle>
        <DialogContent>
          Your session requires reauthentication with GitHub. Please click the button below to proceed.
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              openAuthPopup(`/popup-auth?scope=${reauthScope}&connection=github`, {connection: 'github', flow: 'scope'})
              setReauthModalOpen(false)
            }}
          >
            Reauthenticate
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
