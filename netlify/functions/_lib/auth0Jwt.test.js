/*
 * Tests for auth0Jwt.js: local verification of an Auth0 access token.
 * Signed with a real RSA key made here, so the signature check is the one
 * the function runs, not a stand-in.
 */

import {generateKeyPairSync, sign as cryptoSign} from 'crypto'
import {normalizeAuth0Domain, resetJwksCache, verifyAuth0Jwt} from './auth0Jwt.js'


/* eslint-disable no-magic-numbers */
const HOST = 'tenant.example.auth0.com'
const NOW = Date.parse('2026-11-30T12:00:00Z')
const NOW_S = NOW / 1000
const KID = 'key-1'

const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048})
const other = generateKeyPairSync('rsa', {modulusLength: 2048})
const JWK = {...publicKey.export({format: 'jwk'}), kid: KID, alg: 'RS256', use: 'sig'}


/**
 * @param {object} payload claims
 * @param {object} [options]
 * @return {string} a signed JWT
 */
function mint(payload, {header = {alg: 'RS256', typ: 'JWT', kid: KID}, key = privateKey} = {}) {
  const enc = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const signingInput = `${enc(header)}.${enc(payload)}`
  const signature = cryptoSign('RSA-SHA256', Buffer.from(signingInput), key).toString('base64url')
  return `${signingInput}.${signature}`
}

const GOOD_CLAIMS = {
  iss: `https://${HOST}/`,
  sub: 'auth0|abc',
  aud: ['https://api.github.com/', `https://${HOST}/userinfo`],
  iat: NOW_S - 60,
  exp: NOW_S + 3600,
}


describe('verifyAuth0Jwt', () => {
  let httpGet

  beforeEach(() => {
    resetJwksCache()
    httpGet = jest.fn().mockResolvedValue({data: {keys: [JWK]}})
  })

  const verify = (token, at = NOW) => verifyAuth0Jwt(token, {domain: HOST, httpGet, now: at})

  it('accepts a token signed by the tenant, with sub, and fetches the JWKS from AUTH0_DOMAIN', async () => {
    expect(await verify(mint(GOOD_CLAIMS))).toEqual({sub: 'auth0|abc'})
    expect(httpGet).toHaveBeenCalledWith(`https://${HOST}/.well-known/jwks.json`, expect.anything())
  })

  it('serves later tokens from the cached key set, without another fetch', async () => {
    await verify(mint(GOOD_CLAIMS))
    await verify(mint({...GOOD_CLAIMS, sub: 'auth0|other'}))
    expect(httpGet).toHaveBeenCalledTimes(1)
  })

  it('takes a configured domain with a scheme and a trailing slash', async () => {
    expect(normalizeAuth0Domain(`https://${HOST}/`)).toBe(HOST)
    expect(await verifyAuth0Jwt(mint(GOOD_CLAIMS), {domain: `https://${HOST}/`, httpGet, now: NOW}))
      .toEqual({sub: 'auth0|abc'})
  })

  it('rejects a token signed by another key under a listed kid', async () => {
    expect(await verify(mint(GOOD_CLAIMS, {key: other.privateKey}))).toEqual({reject: 'bad_signature'})
  })

  it('rejects a token whose claims were changed after signing', async () => {
    const [h, , s] = mint(GOOD_CLAIMS).split('.')
    const forged = Buffer.from(JSON.stringify({...GOOD_CLAIMS, sub: 'auth0|victim'})).toString('base64url')
    expect(await verify(`${h}.${forged}.${s}`)).toEqual({reject: 'bad_signature'})
  })

  it('rejects an expired token, and one not yet valid', async () => {
    expect(await verify(mint({...GOOD_CLAIMS, exp: NOW_S - 1}))).toEqual({reject: 'expired'})
    expect(await verify(mint({...GOOD_CLAIMS, exp: undefined}))).toEqual({reject: 'expired'})
    expect(await verify(mint({...GOOD_CLAIMS, nbf: NOW_S + 60}))).toEqual({reject: 'not_yet_valid'})
  })

  it('rejects a signed token with no sub', async () => {
    expect(await verify(mint({...GOOD_CLAIMS, sub: undefined}))).toEqual({reject: 'no_sub'})
  })

  it('leaves an opaque token to /userinfo', async () => {
    expect(await verify('user-access-token')).toEqual({fallback: 'not_a_jwt'})
    expect(await verify('a.b.c')).toEqual({fallback: 'not_a_jwt'})
    expect(httpGet).not.toHaveBeenCalled()
  })

  it('never verifies another algorithm, including none and HS256', async () => {
    expect(await verify(mint(GOOD_CLAIMS, {header: {alg: 'none', kid: KID}}))).toEqual({fallback: 'unsupported_alg'})
    expect(await verify(mint(GOOD_CLAIMS, {header: {alg: 'HS256', kid: KID}}))).toEqual({fallback: 'unsupported_alg'})
    expect(httpGet).not.toHaveBeenCalled()
  })

  it('leaves another issuer to /userinfo, never fetching keys from the token\'s own issuer', async () => {
    expect(await verify(mint({...GOOD_CLAIMS, iss: 'https://evil.example/'}))).toEqual({fallback: 'other_issuer'})
    expect(httpGet).not.toHaveBeenCalled()
  })

  it('leaves a token without the /userinfo audience to /userinfo', async () => {
    expect(await verify(mint({...GOOD_CLAIMS, aud: 'https://api.github.com/'}))).toEqual({fallback: 'no_userinfo_audience'})
  })

  it('refetches once for an unknown kid (a key rotation), then leaves it to /userinfo', async () => {
    const rotated = {...other.publicKey.export({format: 'jwk'}), kid: 'key-2'}
    await verify(mint(GOOD_CLAIMS))
    httpGet.mockResolvedValueOnce({data: {keys: [JWK, rotated]}})
    const later = NOW + (2 * 60 * 1000)
    expect(await verify(mint(GOOD_CLAIMS, {header: {alg: 'RS256', kid: 'key-2'}, key: other.privateKey}), later))
      .toEqual({sub: 'auth0|abc'})
    expect(httpGet).toHaveBeenCalledTimes(2)
    expect(await verify(mint(GOOD_CLAIMS, {header: {alg: 'RS256', kid: 'made-up'}}), later)).toEqual({fallback: 'unknown_kid'})
    // Within a minute of the last fetch: no fetch per made-up kid.
    expect(httpGet).toHaveBeenCalledTimes(2)
  })

  it('never verifies with a stale key set when its refresh fails: /userinfo instead', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await verify(mint(GOOD_CLAIMS))).toEqual({sub: 'auth0|abc'})
    // Past the TTL, Auth0 unreachable: a key it may have revoked meanwhile
    // must not go on accepting tokens.
    httpGet.mockRejectedValueOnce(Object.assign(new Error('down'), {response: {status: 503}}))
    const stale = NOW + (11 * 60 * 1000)
    expect(await verify(mint({...GOOD_CLAIMS, exp: (stale / 1000) + 60}), stale)).toEqual({fallback: 'jwks_unavailable'})
    // A malformed answer past the TTL is the same.
    httpGet.mockResolvedValueOnce({data: {}})
    expect(await verify(mint({...GOOD_CLAIMS, exp: (stale / 1000) + 60}), stale + 1)).toEqual({fallback: 'jwks_unavailable'})
    warn.mockRestore()
  })

  it('answers from a fresh key set when a forced refetch for an unknown kid fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    await verify(mint(GOOD_CLAIMS))
    httpGet.mockRejectedValueOnce(new Error('down'))
    const later = NOW + (2 * 60 * 1000)
    expect(await verify(mint(GOOD_CLAIMS, {header: {alg: 'RS256', kid: 'made-up'}}), later)).toEqual({fallback: 'unknown_kid'})
    expect(await verify(mint(GOOD_CLAIMS), later)).toEqual({sub: 'auth0|abc'})
    warn.mockRestore()
  })

  it('leaves the token to /userinfo when the JWKS cannot be fetched', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    httpGet.mockRejectedValueOnce(Object.assign(new Error('down'), {response: {status: 503}}))
    expect(await verify(mint(GOOD_CLAIMS))).toEqual({fallback: 'jwks_unavailable'})
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('503'))
    warn.mockRestore()
  })
})
