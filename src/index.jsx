import React, {ReactElement, StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import {FlagsProvider} from 'react-feature-flags'
import {Helmet, HelmetProvider} from 'react-helmet-async'
import {BrowserRouter} from 'react-router-dom'
import {ErrorBoundary} from '@sentry/react'
import Auth0ProviderWithHistory from './Auth0/Auth0ProviderWithHistory'
import BaseRoutes from './BaseRoutes'
import ApplicationError from './Components/ApplicationError'
import {reportPageVisit} from './app/pageVisit'
import {forgetVisitorIdUnderGpc} from './privacy/visitorId'
import {forgetLegacyKey} from './Components/Bot/legacyKey'
import Auth0BridgeRegistrar from './connections/Auth0BridgeRegistrar'
import {flags, isFeatureEnabled} from './FeatureFlags'
import './compat'
import setupEsbuildWatch from './index/esbuild'
import setupGa from './index/ga'
import setupMSW from './index/msw'
import setupSentry from './index/sentry'
import useStore from './store/useStore'
import {requestPaint} from './viewer/three/renderDemand'
import './index.css'
import '@fontsource/roboto/latin-300.css'
import '@fontsource/roboto/latin-400.css'
import '@fontsource/roboto/latin-500.css'
import '@fontsource/roboto/latin-700.css'


// First, so its buffered observers and rAF clock cover as much of startup
// as possible (open-205 §9.1 measurement; utils/mainThreadTrace.js).
// Only in a build made with MEASUREMENT_TOOLS (tools/esbuild/vars.prod.js):
// the define folds this branch away otherwise, and esbuild drops the module
// with it, so a normal build carries none of the tracer. The page is
// code-split (tools/esbuild/pageBuilds.js), so the tracer is fetched, and its
// observers rely on `buffered` for what ran before it arrived.
if (process.env.MEASUREMENT_TOOLS && isFeatureEnabled('mainThreadTrace')) {
  import('./utils/mainThreadTrace').then(({installMainThreadTrace}) => {
    installMainThreadTrace({store: useStore, requestPaint})
  })
}
setupSentry()
// After setupSentry: ga.js reports init failures via captureException.
setupGa()
// One cookieless report of this page load (app/pageVisit.js,
// design/new/model-open-counts.md §"Page visits"): GA's visit count, now that
// there is no GA tag in the browser. Under GA's own host rule, so dev and E2E
// send nothing.
reportPageVisit()
// Global Privacy Control deletes a held visitor id on every load, whatever the
// host, not only where a report is sent (design/new/analytics-consent.md
// §"The visitor id").
forgetVisitorIdUnderGpc()
setupMSW()
setupEsbuildWatch()
// The old bot chat's plaintext OpenRouter key, deleted on every start
// whether or not the assistant is used again (Components/Bot/legacyKey.js).
forgetLegacyKey()

const root = createRoot(document.getElementById('root'))

/** @return {ReactElement} The app with its context. */
function AppWithContext() {
  return (
    <FlagsProvider value={flags}>
      <HelmetProvider>
        <Helmet>
          <title>Bldrs.ai</title>
        </Helmet>
        <BrowserRouter>
          <Auth0ProviderWithHistory>
            <Auth0BridgeRegistrar/>
            <BaseRoutes/>
          </Auth0ProviderWithHistory>
        </BrowserRouter>
      </HelmetProvider>
    </FlagsProvider>
  )
}

// In prod use Sentry error tracking.  In local dev and testing use StrictMode.
root.render(
  process.env.NODE_ENV === 'production' ? (
    <ErrorBoundary fallback={<ApplicationError/>}>
      <AppWithContext/>
    </ErrorBoundary>
  ) : (
    <StrictMode>
      <AppWithContext/>
    </StrictMode>
  ),
)
