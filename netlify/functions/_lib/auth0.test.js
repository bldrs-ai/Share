/*
 * Tests for the verifyAuth0Bearer helper used by the gh-oauth Netlify
 * Functions to enforce primary auth at the broker boundary.
 */

import {generateKeyPairSync, sign as cryptoSign} from 'crypto'
import axios from 'axios'
import * as Sentry from '@sentry/serverless'
import {
  ManagementApiError,
  getUserAppMetadata,
  managementApiFailureDetail,
  patchUserAppMetadata,
  resetManagementApiTokenCache,
  verifyAuth0Bearer,
} from './auth0.js'
import {resetJwksCache} from './auth0Jwt.js'


/* eslint-disable no-magic-numbers */
jest.mock('axios')
jest.mock('@sentry/serverless', () => ({
  captureMessage: jest.fn(),
  captureException: jest.fn(),
  setUser: jest.fn(),
}))


describe('verifyAuth0Bearer', () => {
  const ORIGINAL_AUTH0_DOMAIN = process.env.AUTH0_DOMAIN

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.AUTH0_DOMAIN = 'bldrs.us.auth0.com.test'
  })

  afterAll(() => {
    process.env.AUTH0_DOMAIN = ORIGINAL_AUTH0_DOMAIN
  })

  it('skips enforcement and returns sub=null when AUTH0_DOMAIN is unset', async () => {
    delete process.env.AUTH0_DOMAIN

    const result = await verifyAuth0Bearer({headers: {}})

    expect(result).toEqual({ok: true, sub: null})
    expect(axios.get).not.toHaveBeenCalled()
  })

  it('logs a one-shot Sentry warning when AUTH0_DOMAIN is unset', async () => {
    // Use isolated modules so the per-process `bypassWarningSent` flag in
    // auth0.js is freshly false for this case (other tests in this suite
    // may have already triggered the bypass branch).
    delete process.env.AUTH0_DOMAIN
    jest.resetModules()
    // Re-mock for the isolated module graph.
    jest.doMock('@sentry/serverless', () => ({
      captureMessage: jest.fn(),
      captureException: jest.fn(),
      setUser: jest.fn(),
    }))
    const SentryFresh = require('@sentry/serverless')
    const {verifyAuth0Bearer: freshVerify} = require('./auth0.js')

    await freshVerify({headers: {}})
    await freshVerify({headers: {}})
    await freshVerify({headers: {}})

    expect(SentryFresh.captureMessage).toHaveBeenCalledTimes(1)
    expect(SentryFresh.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining('AUTH0_DOMAIN missing'),
      'warning',
    )
  })

  it('does not fire the bypass warning when AUTH0_DOMAIN is set', async () => {
    Sentry.captureMessage.mockClear()
    axios.get.mockResolvedValueOnce({data: {sub: 'github|1'}})

    await verifyAuth0Bearer({headers: {authorization: 'Bearer ok'}})

    expect(Sentry.captureMessage).not.toHaveBeenCalled()
  })

  it('returns 401 when Authorization header is missing', async () => {
    const result = await verifyAuth0Bearer({headers: {}})

    expect(result.ok).toBe(false)
    expect(result.response.statusCode).toBe(401)
    expect(JSON.parse(result.response.body)).toMatchObject({
      error: 'missing_auth0_token',
    })
    expect(axios.get).not.toHaveBeenCalled()
  })

  it('returns 401 when Authorization header is malformed', async () => {
    const result = await verifyAuth0Bearer({headers: {authorization: 'NotBearer abc'}})

    expect(result.ok).toBe(false)
    expect(result.response.statusCode).toBe(401)
    expect(JSON.parse(result.response.body)).toMatchObject({
      error: 'missing_auth0_token',
    })
  })

  it('accepts capitalised "Authorization" header (Netlify normalises but be defensive)', async () => {
    axios.get.mockResolvedValueOnce({data: {sub: 'google-oauth2|123'}})

    const result = await verifyAuth0Bearer({headers: {Authorization: 'Bearer good-token'}})

    expect(result).toEqual({ok: true, sub: 'google-oauth2|123'})
  })

  it('calls /userinfo with the bearer token and returns sub on success', async () => {
    axios.get.mockResolvedValueOnce({data: {sub: 'github|999'}})

    const result = await verifyAuth0Bearer({headers: {authorization: 'Bearer good-token'}})

    expect(axios.get).toHaveBeenCalledWith(
      'https://bldrs.us.auth0.com.test/userinfo',
      {headers: {Authorization: 'Bearer good-token'}},
    )
    expect(result).toEqual({ok: true, sub: 'github|999'})
  })

  it('returns 401 when /userinfo rejects (invalid/expired token)', async () => {
    axios.get.mockRejectedValueOnce(Object.assign(new Error('401'), {response: {status: 401}}))

    const result = await verifyAuth0Bearer({headers: {authorization: 'Bearer expired-token'}})

    expect(result.ok).toBe(false)
    expect(result.response.statusCode).toBe(401)
    expect(JSON.parse(result.response.body)).toMatchObject({
      error: 'invalid_auth0_token',
    })
  })

  it('returns 401 when /userinfo response is missing sub', async () => {
    axios.get.mockResolvedValueOnce({data: {}})

    const result = await verifyAuth0Bearer({headers: {authorization: 'Bearer good-token'}})

    expect(result.ok).toBe(false)
    expect(result.response.statusCode).toBe(401)
    expect(JSON.parse(result.response.body)).toMatchObject({
      error: 'invalid_auth0_token',
    })
  })

  it('treats Auth0 5xx as 401 (don\'t leak upstream status to caller)', async () => {
    axios.get.mockRejectedValueOnce(Object.assign(new Error('500'), {response: {status: 500}}))

    const result = await verifyAuth0Bearer({headers: {authorization: 'Bearer good-token'}})

    expect(result.response.statusCode).toBe(401)
  })

  describe('a JWT from this tenant', () => {
    const DOMAIN = 'bldrs.us.auth0.com.test'
    const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048})
    const JWKS = {keys: [{...publicKey.export({format: 'jwk'}), kid: 'k1'}]}
    const mint = (claims) => {
      const enc = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
      const input = `${enc({alg: 'RS256', typ: 'JWT', kid: 'k1'})}.${enc(claims)}`
      return `${input}.${cryptoSign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')}`
    }
    const claims = {
      iss: `https://${DOMAIN}/`,
      sub: 'auth0|jwt-user',
      aud: ['https://api.github.com/', `https://${DOMAIN}/userinfo`],
      exp: Math.floor(Date.now() / 1000) + 3600,
    }

    beforeEach(() => {
      resetJwksCache()
      axios.get.mockImplementation((url) => url.endsWith('/.well-known/jwks.json') ?
        Promise.resolve({data: JWKS}) :
        Promise.reject(Object.assign(new Error('429'), {response: {status: 429}})))
    })

    afterEach(() => {
      axios.get.mockReset()
    })

    // The live smoke's Pro account, two projects at once, hit Auth0's
    // per-user /userinfo limit (Sentry SHARE-1ZJ, SHARE-1ZK): every request
    // past it was a 401. A valid JWT never asks /userinfo now, so a 429 there
    // (mocked above for every non-JWKS URL) can't reach the caller.
    it('is accepted without a /userinfo round trip, however many requests', async () => {
      for (let i = 0; i < 12; i++) {
        expect(await verifyAuth0Bearer({headers: {authorization: `Bearer ${mint(claims)}`}}, {acceptLocalJwt: true}))
          .toEqual({ok: true, sub: 'auth0|jwt-user'})
      }
      expect(axios.get.mock.calls.map(([url]) => url)).toEqual([`https://${DOMAIN}/.well-known/jwks.json`])
      expect(Sentry.setUser).toHaveBeenCalledWith({id: 'auth0|jwt-user'})
    })

    it('is refused 401 when expired, without /userinfo and without Sentry', async () => {
      const result = await verifyAuth0Bearer({headers: {authorization: `Bearer ${mint({...claims, exp: 1})}`}}, {acceptLocalJwt: true})
      expect(result.response.statusCode).toBe(401)
      expect(JSON.parse(result.response.body)).toMatchObject({error: 'invalid_auth0_token'})
      expect(axios.get.mock.calls.map(([url]) => url)).toEqual([`https://${DOMAIN}/.well-known/jwks.json`])
      expect(Sentry.captureException).not.toHaveBeenCalled()
    })

    // A signature can't say the user still exists; /userinfo can. A caller
    // that doesn't read the account next (the gh-oauth broker) keeps it
    // (Codex P1 on Share#2398).
    it('still goes to /userinfo for a caller that did not opt in', async () => {
      axios.get.mockImplementation((url) => (url.endsWith('/userinfo') ?
        Promise.reject(Object.assign(new Error('401'), {response: {status: 401}})) :
        Promise.resolve({data: JWKS})))
      const result = await verifyAuth0Bearer({headers: {authorization: `Bearer ${mint(claims)}`}})
      expect(result.response.statusCode).toBe(401)
      expect(axios.get.mock.calls.map(([url]) => url)).toEqual([`https://${DOMAIN}/userinfo`])
    })

    it('goes to /userinfo when its audience lacks /userinfo', async () => {
      axios.get.mockImplementation(() => Promise.resolve({data: {sub: 'auth0|via-userinfo'}}))
      const token = mint({...claims, aud: 'https://api.github.com/'})
      expect(await verifyAuth0Bearer({headers: {authorization: `Bearer ${token}`}}, {acceptLocalJwt: true}))
        .toEqual({ok: true, sub: 'auth0|via-userinfo'})
      expect(axios.get).toHaveBeenCalledWith(`https://${DOMAIN}/userinfo`, {headers: {Authorization: `Bearer ${token}`}})
    })
  })
})


describe('getUserAppMetadata', () => {
  const ORIGINAL_ENV = {
    AUTH0_DOMAIN: process.env.AUTH0_DOMAIN,
    AUTH0_CLIENT_ID: process.env.AUTH0_CLIENT_ID,
    AUTH0_CLIENT_SECRET: process.env.AUTH0_CLIENT_SECRET,
  }

  beforeEach(() => {
    jest.clearAllMocks()
    resetManagementApiTokenCache()
    process.env.AUTH0_DOMAIN = 'bldrs.us.auth0.com.test'
    process.env.AUTH0_CLIENT_ID = 'test-mgmt-client'
    process.env.AUTH0_CLIENT_SECRET = 'test-mgmt-secret'
    axios.post.mockResolvedValue({data: {access_token: 'mgmt-token', expires_in: 86400}})
  })

  afterAll(() => {
    Object.assign(process.env, ORIGINAL_ENV)
  })

  it('names the unset credential before any request is made', async () => {
    // A Netlify deploy context without the client credentials is the first
    // thing a 502 on a preview has to rule in or out (#1837 smoke). It is
    // reported by NAME — the value never leaves the function — and without
    // a round trip that could only fail less specifically.
    delete process.env.AUTH0_CLIENT_SECRET

    const error = await getUserAppMetadata('google-oauth2|1').catch((e) => e)

    expect(error).toBeInstanceOf(ManagementApiError)
    expect(error.step).toBe('mgmt_config')
    expect(error.missing).toEqual(['AUTH0_CLIENT_SECRET'])
    expect(error.message).toContain('AUTH0_CLIENT_SECRET')
    expect(error.message).not.toContain('test-mgmt-secret')
    expect(axios.post).not.toHaveBeenCalled()
    expect(axios.get).not.toHaveBeenCalled()
  })

  it('reports the token step and what Auth0 answered when the grant is refused', async () => {
    axios.post.mockRejectedValue(Object.assign(new Error('Request failed with status code 401'), {response: {status: 401}}))

    const error = await getUserAppMetadata('google-oauth2|1').catch((e) => e)

    expect(error).toBeInstanceOf(ManagementApiError)
    expect(error.step).toBe('mgmt_token')
    expect(error.upstreamStatus).toBe(401)
    expect(axios.get).not.toHaveBeenCalled()
  })

  it('reports the lookup step when the user read fails after a good token', async () => {
    axios.get.mockRejectedValue(Object.assign(new Error('Request failed with status code 429'), {response: {status: 429}}))

    const error = await getUserAppMetadata('google-oauth2|1').catch((e) => e)

    expect(error.step).toBe('user_lookup')
    expect(error.upstreamStatus).toBe(429)
  })

  it('reports the patch step when the write fails', async () => {
    axios.patch.mockRejectedValue(new Error('socket hang up'))

    const error = await patchUserAppMetadata('google-oauth2|3', {exports: []}).catch((e) => e)

    expect(error.step).toBe('user_patch')
    // No HTTP response at all — a network failure — is reported as such
    // rather than as some status.
    expect(error.upstreamStatus).toBeNull()
  })

  it('projects only the diagnostic fields, from any error', () => {
    expect(managementApiFailureDetail(new ManagementApiError('mgmt_config', {missing: ['AUTH0_CLIENT_ID']})))
      .toEqual({step: 'mgmt_config', upstreamStatus: null, missing: ['AUTH0_CLIENT_ID']})
    // An error that isn't ours still yields a well-formed body.
    expect(managementApiFailureDetail(new Error('boom')))
      .toEqual({step: 'unknown', upstreamStatus: null, missing: []})
  })

  it('reads app_metadata through the Management API, not from any client claim', async () => {
    axios.get.mockResolvedValue({data: {app_metadata: {subscriptionStatus: 'sharePro'}}})

    const appMetadata = await getUserAppMetadata('google-oauth2|1')

    expect(appMetadata).toEqual({subscriptionStatus: 'sharePro'})
    const [url, config] = axios.get.mock.calls[0]
    expect(url).toContain('/api/v2/users/google-oauth2%7C1')
    expect(config.headers.Authorization).toBe('Bearer mgmt-token')
  })

  it('returns an empty object for a user with no app_metadata', async () => {
    // The caller compares a field on the result, so `undefined` here would
    // throw instead of denying — a fail-open shape.
    axios.get.mockResolvedValue({data: {}})

    expect(await getUserAppMetadata('google-oauth2|2')).toEqual({})
  })

  it('patches only the keys it is given, so sibling app_metadata survives', async () => {
    // Auth0 merges app_metadata one top-level key at a time. Sending a whole
    // object assembled by a caller would silently drop `usageQuota` /
    // `subscriptionStatus`, which other writers own.
    axios.patch.mockResolvedValue({data: {}})

    await patchUserAppMetadata('google-oauth2|3', {exports: [{id: 'a'}]})

    const [url, body, config] = axios.patch.mock.calls[0]
    expect(url).toContain('/api/v2/users/google-oauth2%7C3')
    expect(body).toEqual({app_metadata: {exports: [{id: 'a'}]}})
    expect(config.headers.Authorization).toBe('Bearer mgmt-token')
  })
})
