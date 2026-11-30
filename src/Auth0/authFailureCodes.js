/*
 * What a login failure is, independent of where it is reported from.
 *
 * Shared by the app's Sentry reporter (reportAuthFailure.js) and the
 * report-auth-error Netlify Function, which relays failures from the static
 * Auth0 error page (public/auth/error/). Kept free of imports so the function
 * bundle pulls in nothing but this file.
 *
 * Everything here turns untrusted input into values safe to put in a Sentry
 * tag or context: an Auth0 error code, connection, tracking id or sub that
 * doesn't match its allowlist is dropped, never escaped. Design and the
 * Sentry search: src/connections/README.md §"Reporting login failures".
 */


/**
 * Where in the login flows a failure happened: the `auth.step` tag.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const AUTH_STEPS = Object.freeze({
  // window.open('/popup-auth…') returned null: a popup blocker.
  POPUP_OPEN: 'popup_open',
  // PopupAuth's loginWithRedirect threw before leaving for Auth0.
  AUTHORIZE: 'authorize',
  // /popup-callback: Auth0 came back with ?error=, or the code exchange
  // failed. One step per flow, so a failed account link or GitHub scope
  // re-consent is told apart from a plain sign-in.
  CALLBACK: 'callback',
  LINK_CALLBACK: 'link_callback',
  SCOPE_CALLBACK: 'scope_callback',
  // The provider's own handleRedirectCallback, for a full-page redirect
  // back to the app (not the popup), and its boot-time checkSession.
  REDIRECT_CALLBACK: 'redirect_callback',
  SESSION_RESTORE: 'session_restore',
  // getAccessTokenSilently: BaseRoutes' boot pass (cached token, then the
  // fresh-claims pass), the opener picking up a popup sign-in, and the
  // token bridge the cloud-source providers call.
  TOKEN_RESTORE: 'token_restore',
  TOKEN_REFRESH: 'token_refresh',
  POPUP_COMPLETE: 'popup_complete',
  TOKEN_BRIDGE: 'token_bridge',
  // ManageProfile: starting a link, re-reading identities afterwards, and
  // unlinking (the unlink-identity function).
  LINK_START: 'link_start',
  LINK_REFRESH: 'link_refresh',
  UNLINK: 'unlink',
  // Auth0's own redirect to public/auth/error/, relayed by report-auth-error.
  ERROR_PAGE: 'error_page',
})


const STEP_VALUES = new Set(Object.values(AUTH_STEPS))
const CODE_RE = /^[A-Za-z0-9_.-]{1,64}$/
const CONNECTION_RE = /^[A-Za-z0-9_.-]{1,64}$/
const TRACKING_RE = /^[A-Za-z0-9_-]{1,128}$/
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
// Auth0 subs are `<provider>|<id>`: github|123, google-oauth2|123, auth0|abc.
const SUB_RE = /^[A-Za-z0-9_.-]{1,64}\|[A-Za-z0-9_.-]{1,128}$/
const MAX_DESCRIPTION_LENGTH = 200
// C0/C1 controls, zero-width marks and the bidi embeddings, overrides and
// isolates. Built from a string so the source stays plain ASCII.
// eslint-disable-next-line no-control-regex
const UNPRINTABLE_RE = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069]', 'g')
const TAG_RE = /<[^>]*>/g
const EMAIL_RE = /[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/g
// Credential-shaped values an error_description could quote (codex on
// #2034): an Authorization scheme and a value long enough to be one (16+, so prose
// like "Bearer token missing" reads on), a `name=value` or `name: value` whose
// name is a token, code, secret or password, and any long opaque run (a
// JWT, or an authorization code, refresh token or API key at full length). Each
// is replaced, not trimmed, so the description still reads.
const AUTH_SCHEME_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi
const SECRET_PARAM_RE =
  /\b([A-Za-z_]*(?:token|code|secret|password|passwd|assertion|key))(["']?\s*[=:]\s*["']?)[^\s&"',;]+/gi
const OPAQUE_RUN_RE = /[A-Za-z0-9_\-+/=.~]{32,}/g


/*
 * Where each outcome goes, by the routing rule in AGENTS.md §"Reported
 * Conditions": Sentry gets only what someone should go fix; an expected or
 * self-healing outcome is counted in GA instead. Anything not listed is an
 * `error`.
 *
 * - breadcrumb: the session has simply ended. A cached user whose refresh
 *   fails with login_required is signed out, which the app already handles;
 *   a count per occurrence would be pure noise. (A visitor who was never
 *   signed in doesn't get here at all: checkSession swallows it.)
 * - analytics: the user said no, or the browser stopped us. Cancelling at
 *   the provider (access_denied), declining consent, a popup blocker, a
 *   refresh token Auth0 has retired (invalid_grant after its lifetime or a
 *   logout elsewhere; the app signs out). Nothing to fix, but worth
 *   counting: a GA `login_interrupted` event (reportAuthFailure.js), or a
 *   Measurement Protocol send from the error-page relay.
 * - warning: the network, not the login (an offline or filtering client).
 *   Sentry, at warning level.
 */
const LEVEL_BY_CODE = {
  login_required: 'breadcrumb',
  access_denied: 'analytics',
  consent_required: 'analytics',
  interaction_required: 'analytics',
  popup_blocked: 'analytics',
  invalid_grant: 'analytics',
  network: 'warning',
  timeout: 'warning',
}


/*
 * The `error` values Auth0 sends to the custom error page that the relay
 * files under their own name: the OAuth 2.0 (RFC 6749 §4.1.2.1) and OIDC
 * Core (§3.1.2.6) authorization errors, plus the Auth0-specific ones its
 * docs list for the page. The relay is an open endpoint, so any other
 * well-formed code is filed as `other` (with the code itself left out):
 * otherwise a caller could mint a new Sentry issue per request by varying
 * it (codex on #2034). Auth0's tracking id still names the log line.
 */
export const ERROR_PAGE_CODES = new Set([
  'access_denied',
  'invalid_request',
  'unauthorized_client',
  'unsupported_response_type',
  'invalid_scope',
  'server_error',
  'temporarily_unavailable',
  'interaction_required',
  'login_required',
  'account_selection_required',
  'consent_required',
  'invalid_request_uri',
  'invalid_request_object',
  'request_not_supported',
  'request_uri_not_supported',
  'registration_not_supported',
  'invalid_grant',
  'invalid_client',
  'invalid_connection',
  'unauthorized',
  'mfa_required',
  'too_many_attempts',
  'blocked_user',
  'password_leaked',
  'invalid_invitation',
])


/**
 * @param {string} code a sanitized code
 * @return {string} code when the error page files it under its own name, else `other`
 */
export function boundErrorPageCode(code) {
  return ERROR_PAGE_CODES.has(code) ? code : 'other'
}


/**
 * The Auth0 error code for a failure, as an `auth.error` tag value.
 *
 * auth0-spa-js errors carry the OAuth `error` field (GenericError,
 * MissingRefreshTokenError, TimeoutError, auth0-react's OAuthError), so that
 * is the code when it is well-formed. A few failures are plain Errors and are
 * named here from their message; anything else is `unknown`.
 *
 * @param {Error|object|string|null|undefined} err
 * @return {string}
 */
export function authErrorCode(err) {
  if (typeof err === 'string') {
    return CODE_RE.test(err) ? err : 'unknown'
  }
  if (!err || typeof err !== 'object') {
    return 'unknown'
  }
  if (typeof err.error === 'string' && CODE_RE.test(err.error)) {
    return err.error
  }
  const message = typeof err.message === 'string' ? err.message : ''
  // auth0-spa-js handleRedirectCallback with no stored transaction: a
  // reloaded or replayed callback URL, or a state mismatch.
  if (message === 'Invalid state') {
    return 'invalid_state'
  }
  if (/timeout/i.test(message)) {
    return 'timeout'
  }
  if (err.name === 'TypeError' && /fetch|network|load failed/i.test(message)) {
    return 'network'
  }
  return 'unknown'
}


/**
 * @param {string} code from authErrorCode
 * @return {'breadcrumb'|'analytics'|'warning'|'error'}
 */
export function authFailureLevel(code) {
  return Object.prototype.hasOwnProperty.call(LEVEL_BY_CODE, code) ? LEVEL_BY_CODE[code] : 'error'
}


/**
 * @param {*} value
 * @param {RegExp} re
 * @return {string|undefined} value trimmed if it matches re
 */
function allow(value, re) {
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return re.test(trimmed) ? trimmed : undefined
}


/**
 * error_description reduced to something safe to store: one line of plain
 * text, markup and control characters removed, email addresses masked (an
 * Auth0 Action's deny reason could quote one), credential-shaped values
 * masked, capped. Raw descriptions never leave the browser.
 *
 * @param {*} value
 * @return {string|undefined}
 */
export function cleanAuthDescription(value) {
  if (typeof value !== 'string') {
    return undefined
  }
  const flat = value
    .replace(TAG_RE, ' ')
    .replace(UNPRINTABLE_RE, ' ')
    .replace(EMAIL_RE, '[email]')
    .replace(AUTH_SCHEME_RE, '$1 [redacted]')
    .replace(SECRET_PARAM_RE, '$1$2[redacted]')
    .replace(OPAQUE_RUN_RE, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
  if (!flat) {
    return undefined
  }
  return flat.length > MAX_DESCRIPTION_LENGTH ? `${flat.slice(0, MAX_DESCRIPTION_LENGTH)}…` : flat
}


/**
 * Everything a report carries, reduced to allowlisted values. Missing or
 * malformed fields come back undefined so the caller can omit them; Sentry
 * drops undefined tags rather than sending a blank.
 *
 * @param {object} fields
 * @param {string} fields.step one of AUTH_STEPS
 * @param {string} fields.code from authErrorCode, or a raw code
 * @param {string} [fields.connection]
 * @param {string} [fields.tracking] Auth0's log tracking id
 * @param {string} [fields.clientId]
 * @param {string} [fields.sub] Auth0 user id
 * @param {string} [fields.description] error_description, raw
 * @return {object} {step, code, level, connection?, tracking?, clientId?, sub?, description?}
 */
export function sanitizeAuthReport({step, code, connection, tracking, clientId, sub, description}) {
  const safeStep = STEP_VALUES.has(step) ? step : 'unknown'
  const safeCode = allow(code, CODE_RE) || 'unknown'
  return {
    step: safeStep,
    code: safeCode,
    level: authFailureLevel(safeCode),
    connection: allow(connection, CONNECTION_RE),
    tracking: allow(tracking, TRACKING_RE),
    clientId: allow(clientId, CLIENT_ID_RE),
    sub: allow(sub, SUB_RE),
    description: cleanAuthDescription(description),
  }
}


/**
 * Sentry tags for a sanitized report. Dotted names, so `auth.step:*` finds
 * every login failure and `auth0.tracking:<id>` the one Auth0's log names.
 *
 * @param {object} report from sanitizeAuthReport
 * @return {object}
 */
export function authFailureTags(report) {
  return {
    'auth.step': report.step,
    'auth.error': report.code,
    'auth.connection': report.connection,
    'auth0.tracking': report.tracking,
  }
}
