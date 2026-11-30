/*
 * Netlify Function: report-auth-error
 * -----------------------------------
 * Relays a login failure from the static Auth0 error page
 * (public/auth/error/) to Sentry, and counts expected sign-in
 * interruptions, the page's and the app's, in GA.
 *
 * When a login fails before Auth0 can return to the app, Auth0 redirects to
 * that page with ?error, error_description, tracking, client_id, connection.
 * The page ships none of the app bundle, so it has no Sentry SDK; it
 * `sendBeacon`s those fields here instead:
 *
 *   POST /.netlify/functions/report-auth-error
 *   Body: {"error": "access_denied", "tracking": "…", "connection": "github",
 *          "client_id": "…", "error_description": "…"}
 *   → 204, or 400 `invalid_auth_error_report`
 *
 * The app sends here too, for one thing only: a count of an expected
 * outcome at one of its own steps (a cancelled sign-in, a popup blocker),
 * since browser GA is off (#2354) and this is its first-party path to GA:
 *
 *   Body: {"step": "callback", "error": "access_denied", "connection": "github"}
 *
 * An app step with any other code is a 400: the app reports real failures
 * to Sentry itself.
 *
 * Where a report goes follows AGENTS.md §"Reported Conditions", as the
 * app's own (src/Auth0/authFailureCodes.js#LEVEL_BY_CODE): a real failure to
 * Sentry, an expected one (a cancel, a declined consent) to GA as
 * `login_interrupted` through the Measurement Protocol, under one fixed
 * client id (RELAY_CLIENT_ID), with the step, code and connection only.
 * Either sink being unconfigured (every context but production, for GA) is
 * a log line and the same 204: the caller is a beacon that can't act on an
 * error, the exception design/new/netlify-functions-testing.md §"Adding a
 * function" makes for client-capabilities.
 *
 * Why a function rather than the page posting to Sentry itself: the DSN
 * stays in this function's env instead of being templated into a public
 * file, the page's CSP only has to allow its own origin, and the fields are
 * re-checked here against the same allowlists the app uses
 * (src/Auth0/authFailureCodes.js), so whatever reaches Sentry is a known
 * step, a well-formed code and nothing else. The endpoint is open by nature
 * (Auth0 sends users to the page signed out); it lets a caller do no more
 * than the app's public browser DSN already does, with tighter input. Three
 * bounds keep a scripted caller from turning it into a Sentry or Netlify
 * bill (codex on #2034): a code outside the ones Auth0 sends the page is
 * filed as `other`, so the issue count stays bounded; a report from an
 * origin that isn't Share's is dropped; and a warm instance captures at
 * most SENTRY_CAPTURES_PER_MINUTE. Per-IP rate limiting needs Netlify's
 * Functions v2 `config.rateLimit`, which a Lambda-compat handler (needed
 * for @sentry/serverless's wrapHandler) can't declare; Sentry's own project
 * rate limit is the backstop past that.
 *
 * Tags match the app's own reports, so `auth.step:*` finds both and
 * `auth0.tracking:<id>` finds the event for a line in Auth0's log. See
 * src/connections/README.md §"Reporting login failures".
 */

import fs from 'fs'
import path from 'path'
import * as Sentry from '@sentry/serverless'
import {
  AUTH_STEPS,
  authFailureTags,
  boundErrorPageCode,
  sanitizeAuthReport,
} from '../../src/Auth0/authFailureCodes.js'
import {gaMeasurementConfig, sendMeasurementProtocolEvent} from './_lib/measurementProtocol.js'
import {isShareOrigin} from './_lib/shareOrigin.js'


// A disabled client when SENTRY_DSN is unset (it doesn't throw), so this
// can stay at module scope; the handler checks the DSN itself and logs the
// skip. No `environment` or `release` here: both are set per event below, to
// match what the app's own events carry (see sentryEnvironment and
// shareRelease). The other functions still use `environment: NODE_ENV`,
// which files a deploy preview's events under `production`.
Sentry.AWSLambda.init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 1.0,
})

const HTTP_NO_CONTENT = 204
const HTTP_BAD_REQUEST = 400
const HTTP_METHOD_NOT_ALLOWED = 405
// The page sends five short fields; anything much bigger isn't from it.
const MAX_BODY_BYTES = 4096
export const INVALID_REPORT = 'invalid_auth_error_report'
// The app's event name for the same outcome (src/Auth0/reportAuthFailure.js
// #LOGIN_INTERRUPTED_EVENT), written out because that module imports the
// app's analytics, which this bundle shouldn't pull in.
export const LOGIN_INTERRUPTED_EVENT = 'login_interrupted'
/**
 * The GA client id every relayed report goes under, as for
 * client-capabilities#CAPABILITY_CLIENT_ID: one id, so GA counts events and
 * adds no users, and the person's own GA id never reaches the page or this
 * function. The first eight bytes of SHA-256('bldrs-share:report-auth-error')
 * as two uint32s, GA's web client-id shape.
 */
export const RELAY_CLIENT_ID = '1516335253.3352899896'
// Per warm instance. Auth0's error page is reached only when a login can't
// return to the app, so real traffic is a handful a day; this is a ceiling
// for a scripted caller, not a rate any user can meet.
export const SENTRY_CAPTURES_PER_MINUTE = 20
const MINUTE_MS = 60_000
const PRODUCTION_HOSTS = new Set(['bldrs.ai', 'www.bldrs.ai'])


/**
 * A variable that is really set. The build's define tables stringify an
 * unset value, so `"null"` reaches some environments (Jest's, for one) as
 * if it were a name.
 *
 * @param {string|undefined} value
 * @return {boolean}
 */
function isSet(value) {
  return typeof value === 'string' && value !== '' && value !== 'null' && value !== 'undefined'
}


/**
 * The Sentry environment for this function's events, the same one the
 * app's are filed under: `production` for the production deploy and
 * `staging` for everything else (deploy previews, branch deploys,
 * `netlify dev`). `staging` is a hidden environment in the Sentry project,
 * so preview traffic stays out of the default issue view.
 *
 * The app gets it from SENTRY_ENVIRONMENT, set per deploy context in the
 * Netlify UI and compiled into the bundle (tools/esbuild/defines.js). A
 * function has no build step of its own, so this tries what can be read at
 * request time, in order, and says which one decided:
 *  1. SENTRY_ENVIRONMENT, if the Netlify variable is scoped to functions;
 *  2. CONTEXT (`production` | `deploy-preview` | `branch-deploy` | `dev`),
 *     if Netlify exposes it to the function at runtime;
 *  3. the request's Host: bldrs.ai is production, any *.netlify.app or
 *     local host is not. Always present, so this never falls through.
 *
 * @param {object} env process.env
 * @param {object} [headers] the request's headers
 * @return {{environment: string, source: string}}
 */
export function sentryEnvironment(env, headers = {}) {
  if (isSet(env.SENTRY_ENVIRONMENT)) {
    return {environment: env.SENTRY_ENVIRONMENT, source: 'SENTRY_ENVIRONMENT'}
  }
  if (isSet(env.CONTEXT)) {
    return {environment: env.CONTEXT === 'production' ? 'production' : 'staging', source: 'CONTEXT'}
  }
  const host = String(headers.host || headers.Host || '').toLowerCase().replace(/:\d+$/, '')
  return {environment: PRODUCTION_HOSTS.has(host) ? 'production' : 'staging', source: 'host'}
}


// Where netlify.toml's `included_files` puts the version the build wrote
// (tools/updateVersion.mjs): at this repo-relative path under
// LAMBDA_TASK_ROOT when deployed (zip-it-and-ship-it 14.5.4 keeps it, as for
// pro-module's `_pro-modules/`), under `process.cwd()` for `netlify dev`.
// The task-root `_build/` spelling is the same fallback pro-module.js keeps.
// Read at runtime rather than imported: it's a gitignored build output, so a
// fresh checkout (the hook's tests, esmLoad.test.js) has none, and then the
// event simply goes out without a release.
const RELEASE_RELATIVE_PATHS = [
  ['netlify', 'functions', '_build', 'release.json'],
  ['_build', 'release.json'],
]
let cachedRelease


/**
 * The Sentry release the app tags its events with,
 * `bldrs-share@<major>.<PR>.<sha>` (src/index/sentry.js), so both paths'
 * events group under one release.
 *
 * @param {object} [env] process.env
 * @return {string|undefined} undefined where no build has written it
 */
export function shareRelease(env = process.env) {
  if (cachedRelease !== undefined) {
    return cachedRelease || undefined
  }
  cachedRelease = ''
  const roots = [env.LAMBDA_TASK_ROOT, process.cwd()].filter(Boolean)
  for (const root of roots) {
    for (const relative of RELEASE_RELATIVE_PATHS) {
      try {
        const {version} = JSON.parse(fs.readFileSync(path.resolve(root, ...relative), 'utf8'))
        if (typeof version === 'string' && /^[\w.-]+$/.test(version)) {
          cachedRelease = `bldrs-share@${version}`
          return cachedRelease
        }
      } catch {
        // Try the next candidate.
      }
    }
  }
  return undefined
}


/** Test-only: forget the release read from disk. */
export function _resetReleaseForTests() {
  cachedRelease = undefined
}


// Capture times in the last minute, on this warm instance.
let recentCaptures = []


/**
 * @param {number} now ms
 * @return {boolean} whether this instance may capture one more event now
 */
function takeCaptureBudget(now) {
  recentCaptures = recentCaptures.filter((t) => now - t < MINUTE_MS)
  if (recentCaptures.length >= SENTRY_CAPTURES_PER_MINUTE) {
    return false
  }
  recentCaptures.push(now)
  return true
}


/** Test-only: a fresh capture budget. */
export function _resetCaptureBudgetForTests() {
  recentCaptures = []
}


/**
 * An expected outcome is INFO in the function log: Netlify labels each line
 * by its console method.
 *
 * @param {string} message
 */
function logInfo(message) {
  // eslint-disable-next-line no-console -- an expected outcome is INFO, not a warning
  console.log(message)
}


/**
 * Count an expected interruption in GA. Best-effort: a missing config or a
 * failed send is a log line, never a different answer.
 *
 * @param {object} report from sanitizeAuthReport, code already bounded
 * @return {Promise<void>}
 */
async function countInGa(report) {
  const config = gaMeasurementConfig(process.env)
  if (!config) {
    logInfo(`report-auth-error: ${report.code} not sent to GA: GA4_MEASUREMENT_ID and GA4_API_SECRET are not both set`)
    return
  }
  try {
    // Awaited: Lambda freezes the process when the handler returns.
    await sendMeasurementProtocolEvent({
      config,
      clientId: RELAY_CLIENT_ID,
      name: LOGIN_INTERRUPTED_EVENT,
      params: {
        auth_step: report.step,
        auth_error: report.code,
        ...(report.connection && {auth_connection: report.connection}),
      },
    })
  } catch (err) {
    console.warn(`report-auth-error: ${report.code} not sent to GA: ${err.message}`)
  }
}


/**
 * @param {string} origin a Share origin (isShareOrigin)
 * @return {boolean} whether it is bldrs.ai itself (PRODUCTION_HOSTS, over https)
 */
function isProductionOrigin(origin) {
  try {
    const url = new URL(origin)
    return url.protocol === 'https:' && PRODUCTION_HOSTS.has(url.hostname)
  } catch {
    return false
  }
}


/**
 * @param {object} event Netlify Functions event
 * @return {object|null} the parsed report body, or null if it isn't one
 */
function parseBody(event) {
  if (typeof event.body !== 'string' || event.body.length > MAX_BODY_BYTES) {
    return null
  }
  const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body
  try {
    const body = JSON.parse(text)
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null
  } catch {
    return null
  }
}


// wrapHandler awaits the result and flushes the capture before the Lambda
// freezes.
export const handler = Sentry.AWSLambda.wrapHandler(async (event) => {
  if (event.httpMethod !== 'POST') {
    return {statusCode: HTTP_METHOD_NOT_ALLOWED, body: 'Method Not Allowed'}
  }
  const body = parseBody(event)
  // The error page sends no step. The app sends one for an expected outcome
  // it counts here (src/Auth0/reportAuthFailure.js#sendInterruptedSignIn),
  // since browser GA is off (#2354).
  const isAppCount = body && body.step !== undefined
  const parsed = body && sanitizeAuthReport({
    step: isAppCount ? body.step : AUTH_STEPS.ERROR_PAGE,
    code: body.error,
    connection: body.connection,
    tracking: body.tracking,
    clientId: body.client_id,
    description: body.error_description,
  })
  // No well-formed error code: not a report from the page (which only sends
  // when Auth0 gave it one).
  if (!parsed || parsed.code === 'unknown') {
    return {statusCode: HTTP_BAD_REQUEST, body: INVALID_REPORT}
  }
  // An app step is accepted only as a count of an expected outcome, whose
  // code is then one of authFailureCodes.js#LEVEL_BY_CODE's few (so bounded
  // like ERROR_PAGE_CODES): the app reports its own failures to Sentry,
  // and this open endpoint must not capture on an app step's behalf.
  if (isAppCount &&
      (parsed.step === 'unknown' || parsed.step === AUTH_STEPS.ERROR_PAGE || parsed.level !== 'analytics')) {
    return {statusCode: HTTP_BAD_REQUEST, body: INVALID_REPORT}
  }
  // Dropped quietly, as client-capabilities does: telling a caller why helps
  // only a caller trying to get through.
  const origin = event.headers?.origin ?? event.headers?.Origin
  if (!isShareOrigin(origin)) {
    logInfo(`report-auth-error: ${boundErrorPageCode(parsed.code)} dropped: origin not Share's`)
    return {statusCode: HTTP_NO_CONTENT, body: ''}
  }
  // A page under automation (E2E) marks its report; it is test traffic, so
  // neither sink gets it (codex on #2034). The app's own count is gated in
  // the page already (sendInterruptedSignIn: shouldInitGa's host rule).
  if (body.automated === true) {
    logInfo(`report-auth-error: ${boundErrorPageCode(parsed.code)} dropped: automated`)
    return {statusCode: HTTP_NO_CONTENT, body: ''}
  }
  const report = isAppCount ? parsed : {...parsed, code: boundErrorPageCode(parsed.code)}

  // A breadcrumb (login_required) has no event of its own in the browser;
  // here there is nothing for it to ride on, so it is counted like the
  // other expected outcomes.
  if (report.level === 'analytics' || report.level === 'breadcrumb') {
    // Only production is usage. Local dev and deploy previews (manual
    // testing; the error page has no gaEnableInPreview opt-in to honour, and
    // the relay can't see the app's) are never counted, whatever GA secrets
    // the context carries (codex on #2034).
    if (!isProductionOrigin(origin)) {
      logInfo(`report-auth-error: ${report.code} not counted: not a production origin`)
      return {statusCode: HTTP_NO_CONTENT, body: ''}
    }
    await countInGa(report)
    return {statusCode: HTTP_NO_CONTENT, body: ''}
  }

  if (!isSet(process.env.SENTRY_DSN)) {
    console.warn(`report-auth-error: ${report.code} not sent to Sentry: SENTRY_DSN is not set`)
    return {statusCode: HTTP_NO_CONTENT, body: ''}
  }
  if (!takeCaptureBudget(Date.now())) {
    console.warn(`report-auth-error: ${report.code} not sent to Sentry: over ${SENTRY_CAPTURES_PER_MINUTE}/min`)
    return {statusCode: HTTP_NO_CONTENT, body: ''}
  }
  const {environment, source} = sentryEnvironment(process.env, event.headers)
  const release = shareRelease()
  const captureContext = {
    level: report.level,
    tags: authFailureTags(report),
    fingerprint: ['auth-failure', report.step, report.code],
    contexts: {auth: {description: report.description, clientId: report.clientId, environmentSource: source}},
  }
  Sentry.withScope((scope) => {
    // After the client's own defaults are applied, so these win.
    scope.addEventProcessor((sentryEvent) => ({...sentryEvent, environment, ...(release && {release})}))
    if (report.level === 'error') {
      Sentry.captureException(new Error(`Login failed at ${report.step}: ${report.code}`), captureContext)
    } else {
      // warning: the network, not the login.
      Sentry.captureMessage(`Login ${report.code} at ${report.step}`, captureContext)
    }
  })
  return {statusCode: HTTP_NO_CONTENT, body: ''}
})
