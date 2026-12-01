/*
 * netlify/functions/_lib/auth0Jwt.js
 * ----------------------------------
 * Local verification of an Auth0 access token against the tenant's JWKS, so
 * `verifyAuth0Bearer` (./auth0.js) does not spend a `/userinfo` round trip on
 * every request.
 *
 * Why: Auth0 rate-limits `/userinfo` PER USER — 5 a minute sustained, bursts
 * of 10, shared by every function that checks a bearer — and answers 429
 * beyond it, which `verifyAuth0Bearer` can only report as a 401. One
 * signed-in session's ordinary traffic reached that: an open (record-load,
 * account-usage), the Export tab's slot read, then `pro-module` and a
 * `record-export` POST per export. The live smoke's Pro account, two
 * browser projects at once, hit it on every run from 2026-11-27 (Sentry
 * SHARE-1ZJ in pro-module, SHARE-1ZK in record-export): exports that never
 * downloaded and history POSTs answered 401. A real user trying three
 * compression settings in a minute is the same shape.
 * (design/new/account-usage.md §"Known gaps" named this; this is its fix.)
 *
 * The verdict is three-way, and only a CONCLUSIVE one is acted on here:
 *  - `{sub}`: signed by a key in this tenant's JWKS, issued by
 *    `https://<AUTH0_DOMAIN>/`, with `/userinfo` among its audiences (so
 *    exactly the tokens `/userinfo` itself would accept), unexpired, with a
 *    sub. Accepted without a round trip.
 *  - `{reject}`: a token from this tenant that is provably bad — expired,
 *    not yet valid, or a signature that fails under the key its `kid`
 *    names. `/userinfo` would refuse it too, so it is refused here.
 *  - `{fallback}`: anything this module can't decide — not a JWT (an opaque
 *    token, the replay fixtures' `user-access-token`), another issuer or
 *    algorithm, no `/userinfo` audience, a `kid` the JWKS doesn't list, or a
 *    JWKS that couldn't be fetched. The caller asks `/userinfo` exactly as
 *    it always did, so nothing that worked before stops working — which is
 *    what identity-decoupling-decisions.md Q5 chose `/userinfo` for (any
 *    audience, a future Bldrs-specific one included).
 *
 * The JWKS URL is built from AUTH0_DOMAIN, never from the token: a token
 * naming its own issuer or key URL must not choose who vouches for it.
 *
 * What `/userinfo` gave that this doesn't: it is answered by Auth0 at call
 * time, so a user deleted since the token was minted fails there, and a
 * signature can't tell. So this is used only for callers that opt in
 * (`verifyAuth0Bearer`'s `acceptLocalJwt`) because they read the account
 * through the Management API next (`getUserAppMetadata`, which 404s for a
 * deleted user) and refuse when that read fails: pro-module and
 * record-export. The gh-oauth broker does no such read and keeps /userinfo
 * (Codex P1 on Share#2398).
 */

import {createPublicKey, verify as cryptoVerify} from 'crypto'


const MS_PER_S = 1000
const S_PER_MIN = 60
const MS_PER_MIN = S_PER_MIN * MS_PER_S

/** How long a fetched key set is trusted before it is fetched again. */
const JWKS_TTL_MS = 10 * MS_PER_MIN

/**
 * The least time between two fetches forced by an unknown `kid`, so a stream
 * of tokens naming made-up keys can't turn each request into a JWKS fetch.
 */
const JWKS_MIN_REFETCH_MS = MS_PER_MIN

const JWKS_TIMEOUT_MS = 3000

// Module scope: a warm Lambda instance reuses it across requests.
let jwksCache = null


/** For tests: forget the cached key set. */
export function resetJwksCache() {
  jwksCache = null
}


/**
 * @param {string} domain AUTH0_DOMAIN as configured: a host, maybe with a
 *   scheme or a trailing slash
 * @return {string} the bare host
 */
export function normalizeAuth0Domain(domain) {
  return String(domain).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
}


/**
 * @param {string} segment base64url
 * @return {?object} the JSON it encodes, or null
 */
function decodeSegment(segment) {
  try {
    const value = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'))
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}


/**
 * The tenant's signing keys, from cache or fetched.
 *
 * @param {string} host bare AUTH0_DOMAIN
 * @param {Function} httpGet axios.get, or a stand-in
 * @param {number} now millis
 * @param {boolean} isForced fetch again because a `kid` was not found
 * @return {Promise<?Array<object>>} the JWKS `keys`, or null when unavailable
 */
async function signingKeys(host, httpGet, now, isForced) {
  const cached = jwksCache !== null && jwksCache.host === host ? jwksCache : null
  if (cached && !isForced && now - cached.fetchedAt < JWKS_TTL_MS) {
    return cached.keys
  }
  if (cached && isForced && now - cached.fetchedAt < JWKS_MIN_REFETCH_MS) {
    return cached.keys
  }
  try {
    const response = await httpGet(`https://${host}/.well-known/jwks.json`, {timeout: JWKS_TIMEOUT_MS})
    const keys = response?.data?.keys
    if (!Array.isArray(keys)) {
      return stillFresh(cached, now)
    }
    jwksCache = {host, keys, fetchedAt: now}
    return keys
  } catch (err) {
    // Self-healing: the caller falls back to /userinfo. A log line, not
    // Sentry (CLAUDE.md "Reported Conditions": not immediately actionable).
    console.warn(`auth0Jwt: JWKS fetch failed (${err?.response?.status ?? err?.code ?? 'error'}); using /userinfo`)
    return stillFresh(cached, now)
  }
}


/**
 * The cached keys if they are inside their TTL, else null — so a refresh
 * that fails never extends a key set's life. Past the TTL, a key Auth0 has
 * since revoked (an emergency rotation after a compromise) must not go on
 * verifying tokens; the caller falls back to /userinfo instead (Codex on
 * Share#2398). Inside the TTL, a failed forced refetch (an unknown `kid`)
 * still has the fresh set to answer from.
 *
 * @param {?{keys: Array<object>, fetchedAt: number}} cached
 * @param {number} now millis
 * @return {?Array<object>}
 */
function stillFresh(cached, now) {
  return cached !== null && now - cached.fetchedAt < JWKS_TTL_MS ? cached.keys : null
}


/**
 * Verify an access token locally. Never throws.
 *
 * @param {string} token the bearer
 * @param {object} options
 * @param {string} options.domain AUTH0_DOMAIN
 * @param {Function} options.httpGet axios.get, or a stand-in
 * @param {number} [options.now] millis, for tests
 * @return {Promise<{sub: string}|{reject: string}|{fallback: string}>}
 */
export async function verifyAuth0Jwt(token, {domain, httpGet, now = Date.now()}) {
  const parts = typeof token === 'string' ? token.split('.') : []
  if (parts.length !== 3 || parts.some((part) => part === '')) {
    return {fallback: 'not_a_jwt'}
  }
  const [headerPart, payloadPart, signaturePart] = parts
  const header = decodeSegment(headerPart)
  const payload = decodeSegment(payloadPart)
  if (header === null || payload === null) {
    return {fallback: 'not_a_jwt'}
  }
  // RS256 only: Auth0's default, and what its JWKS publishes. Anything else
  // — HS256, `none` — is never verified here.
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    return {fallback: 'unsupported_alg'}
  }
  const host = normalizeAuth0Domain(domain)
  if (payload.iss !== `https://${host}/`) {
    return {fallback: 'other_issuer'}
  }
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
  if (!audiences.includes(`https://${host}/userinfo`)) {
    return {fallback: 'no_userinfo_audience'}
  }

  let keys = await signingKeys(host, httpGet, now, false)
  let jwk = keys?.find((key) => key.kid === header.kid) ?? null
  if (keys !== null && jwk === null) {
    // Auth0 rotated its signing key since the cache was filled.
    keys = await signingKeys(host, httpGet, now, true)
    jwk = keys?.find((key) => key.kid === header.kid) ?? null
  }
  if (jwk === null) {
    return {fallback: keys === null ? 'jwks_unavailable' : 'unknown_kid'}
  }

  let isSigned
  try {
    isSigned = cryptoVerify('RSA-SHA256', Buffer.from(`${headerPart}.${payloadPart}`),
      createPublicKey({key: jwk, format: 'jwk'}), Buffer.from(signaturePart, 'base64url'))
  } catch {
    return {fallback: 'unusable_key'}
  }
  if (!isSigned) {
    return {reject: 'bad_signature'}
  }
  // Checked only once the signature holds, so the claims are the tenant's.
  const nowS = now / MS_PER_S
  if (typeof payload.exp !== 'number' || payload.exp <= nowS) {
    return {reject: 'expired'}
  }
  if (typeof payload.nbf === 'number' && payload.nbf > nowS) {
    return {reject: 'not_yet_valid'}
  }
  if (typeof payload.sub !== 'string' || payload.sub === '') {
    return {reject: 'no_sub'}
  }
  return {sub: payload.sub}
}
