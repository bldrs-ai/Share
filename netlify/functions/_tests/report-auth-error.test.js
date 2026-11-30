/*
 * Tests for the report-auth-error Netlify Function, the relay from the
 * static Auth0 error page (public/auth/error/) to Sentry. What it may send
 * is the point: allowlisted tags only, never the raw description.
 *
 * In `_tests/` rather than beside its subject: Netlify bundles every
 * top-level `.js` under `netlify/functions/` AS a function.
 */

import fs from 'fs'
import os from 'os'
import path from 'path'
import * as Sentry from '@sentry/serverless'
import {sendMeasurementProtocolEvent} from '../_lib/measurementProtocol.js'
import {
  INVALID_REPORT,
  LOGIN_INTERRUPTED_EVENT,
  RELAY_CLIENT_ID,
  SENTRY_CAPTURES_PER_MINUTE,
  _resetCaptureBudgetForTests,
  _resetReleaseForTests,
  handler,
  sentryEnvironment,
  shareRelease,
} from '../report-auth-error.js'


/* eslint-disable no-magic-numbers */
jest.mock('@sentry/serverless', () => ({
  AWSLambda: {
    init: jest.fn(),
    wrapHandler: (fn) => fn,
  },
  captureMessage: jest.fn(),
  captureException: jest.fn(),
  // The handler adds an event processor to a scope it captures inside.
  withScope: jest.fn((fn) => fn({addEventProcessor: (processor) => mockScopeProcessors.push(processor)})),
}))


jest.mock('../_lib/measurementProtocol.js', () => ({
  ...jest.requireActual('../_lib/measurementProtocol.js'),
  sendMeasurementProtocolEvent: jest.fn(() => Promise.resolve()),
}))


// Event processors the handler registered, run in order as Sentry would.
let mockScopeProcessors = []
const PREVIEW_HOST = 'deploy-preview-2034--bldrs-share-prod.netlify.app'


/**
 * Lay out a task root the way the deployed bundle has it: the version
 * tools/updateVersion.mjs wrote, at its repo-relative path.
 *
 * @param {string} version
 * @return {string} the root directory
 */
function writeRelease(version) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'report-auth-error-'))
  const dir = path.join(root, 'netlify', 'functions', '_build')
  fs.mkdirSync(dir, {recursive: true})
  fs.writeFileSync(path.join(dir, 'release.json'), JSON.stringify({version}))
  return root
}


/**
 * @param {object} sentryEvent
 * @return {object} the event after the handler's scope processors
 */
function processed(sentryEvent) {
  return mockScopeProcessors.reduce((ev, processor) => processor(ev), sentryEvent)
}


/**
 * @param {object|string} body
 * @param {object} [overrides]
 * @return {object} a Netlify Functions event, as sendBeacon delivers it
 */
function beacon(body, overrides = {}) {
  return {
    httpMethod: 'POST',
    // Host decides the Sentry environment (a preview here); Origin decides
    // whether an expected outcome is counted (production only).
    headers: {'content-type': 'text/plain;charset=UTF-8', 'host': PREVIEW_HOST, 'origin': 'https://bldrs.ai'},
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...overrides,
  }
}


describe('netlify/functions/report-auth-error', () => {
  const savedEnv = {}
  for (const key of ['SENTRY_ENVIRONMENT', 'CONTEXT', 'SENTRY_DSN', 'GA4_MEASUREMENT_ID', 'GA4_API_SECRET']) {
    savedEnv[key] = process.env[key]
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockScopeProcessors = []
    _resetReleaseForTests()
    _resetCaptureBudgetForTests()
    process.env.SENTRY_DSN = 'https://public@o0.ingest.sentry.io/0'
    process.env.GA4_MEASUREMENT_ID = 'G-TEST0001'
    process.env.GA4_API_SECRET = 'mp-secret-test'
    // As on a deploy preview where neither reaches the function: the
    // request's host decides.
    delete process.env.SENTRY_ENVIRONMENT
    delete process.env.CONTEXT
  })

  afterAll(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  })

  // AGENTS.md §"Reported Conditions": a cancel is nothing to fix, so GA.
  it('counts a cancelled sign-in in GA under the relay id, and sends Sentry nothing', async () => {
    const res = await handler(beacon({
      error: 'access_denied',
      tracking: 'abc123',
      connection: 'github',
      client_id: 'xyz',
      error_description: 'User cancelled',
    }))

    expect(res.statusCode).toBe(204)
    expect(Sentry.captureException).not.toHaveBeenCalled()
    expect(Sentry.captureMessage).not.toHaveBeenCalled()
    expect(sendMeasurementProtocolEvent).toHaveBeenCalledTimes(1)
    expect(sendMeasurementProtocolEvent).toHaveBeenCalledWith({
      config: {measurementId: 'G-TEST0001', apiSecret: 'mp-secret-test'},
      clientId: RELAY_CLIENT_ID,
      name: LOGIN_INTERRUPTED_EVENT,
      params: {auth_step: 'error_page', auth_error: 'access_denied', auth_connection: 'github'},
    })
  })

  // The app's own count (src/Auth0/reportAuthFailure.js#sendInterruptedSignIn),
  // since browser GA is off (#2354).
  it('counts an expected outcome at an app step, under the relay id', async () => {
    const res = await handler(beacon({step: 'popup_open', error: 'popup_blocked', connection: 'github'}))

    expect(res.statusCode).toBe(204)
    expect(Sentry.captureException).not.toHaveBeenCalled()
    expect(Sentry.captureMessage).not.toHaveBeenCalled()
    expect(sendMeasurementProtocolEvent).toHaveBeenCalledWith({
      config: {measurementId: 'G-TEST0001', apiSecret: 'mp-secret-test'},
      clientId: RELAY_CLIENT_ID,
      name: LOGIN_INTERRUPTED_EVENT,
      params: {auth_step: 'popup_open', auth_error: 'popup_blocked', auth_connection: 'github'},
    })
  })

  // An open endpoint must not capture to Sentry on an app step's behalf: the
  // app has its own SDK, so an app step carries only an expected code.
  it.each([
    [{step: 'callback', error: 'server_error'}, 'an app step with a real failure'],
    [{step: 'callback', error: 'login_required'}, 'an app step with an ended session'],
    [{step: 'error_page', error: 'access_denied'}, 'the error page named as a step'],
    [{step: 'made_up_step', error: 'access_denied'}, 'an unknown step'],
  ])('refuses %j (%s) with 400 and sends nothing', async (body) => {
    const res = await handler(beacon(body))

    expect(res).toEqual({statusCode: 400, body: INVALID_REPORT})
    expect(Sentry.captureException).not.toHaveBeenCalled()
    expect(Sentry.captureMessage).not.toHaveBeenCalled()
    expect(sendMeasurementProtocolEvent).not.toHaveBeenCalled()
  })

  // codex on #2034: test and dev traffic must not count as usage.
  it('drops a report the page marked automated: no Sentry, no GA', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    try {
      for (const error of ['access_denied', 'invalid_request']) {
        expect((await handler(beacon({error, automated: true}))).statusCode).toBe(204)
      }
      expect(Sentry.captureException).not.toHaveBeenCalled()
      expect(Sentry.captureMessage).not.toHaveBeenCalled()
      expect(sendMeasurementProtocolEvent).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalledWith(expect.stringContaining('dropped: automated'))
    } finally {
      log.mockRestore()
    }
  })

  it('counts an expected outcome only from production, never local dev or a deploy preview', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    try {
      for (const origin of ['http://localhost:8080', 'http://localhost:8888', `https://${PREVIEW_HOST}`]) {
        const event = beacon({error: 'access_denied'})
        event.headers = {...event.headers, origin}
        expect((await handler(event)).statusCode).toBe(204)
        const appEvent = beacon({step: 'popup_open', error: 'popup_blocked'})
        appEvent.headers = {...appEvent.headers, origin}
        expect((await handler(appEvent)).statusCode).toBe(204)
      }
      expect(sendMeasurementProtocolEvent).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalledWith(expect.stringContaining('not counted: not a production origin'))
      for (const origin of ['https://bldrs.ai', 'https://www.bldrs.ai']) {
        const event = beacon({error: 'access_denied'})
        event.headers = {...event.headers, origin}
        await handler(event)
      }
      expect(sendMeasurementProtocolEvent).toHaveBeenCalledTimes(2)
    } finally {
      log.mockRestore()
    }
  })

  it('answers 204 and logs when GA is not configured or the send fails', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      delete process.env.GA4_API_SECRET
      expect((await handler(beacon({error: 'consent_required'}))).statusCode).toBe(204)
      expect(sendMeasurementProtocolEvent).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalledWith(expect.stringContaining('consent_required not sent to GA'))

      process.env.GA4_API_SECRET = 'mp-secret-test'
      sendMeasurementProtocolEvent.mockRejectedValueOnce(new Error('GA answered 500'))
      expect((await handler(beacon({error: 'access_denied'}))).statusCode).toBe(204)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('access_denied not sent to GA: GA answered 500'))
    } finally {
      log.mockRestore()
      warn.mockRestore()
    }
  })

  it('files the event under the app\'s environment and release, not NODE_ENV', async () => {
    const root = writeRelease('1.2034.0aa7ea1f')
    process.env.LAMBDA_TASK_ROOT = root
    try {
      await handler(beacon({error: 'invalid_request'}))
    } finally {
      delete process.env.LAMBDA_TASK_ROOT
      fs.rmSync(root, {recursive: true, force: true})
    }

    // What the SDK filled in from its own options is replaced.
    expect(processed({environment: 'production', message: 'm'})).toEqual({
      environment: 'staging',
      release: 'bldrs-share@1.2034.0aa7ea1f',
      message: 'm',
    })
  })

  it('reports anything else as an exception', async () => {
    const res = await handler(beacon({error: 'invalid_request', tracking: 't1'}))

    expect(res.statusCode).toBe(204)
    expect(Sentry.captureException).toHaveBeenCalledTimes(1)
    const [err, context] = Sentry.captureException.mock.calls[0]
    expect(err.message).toBe('Login failed at error_page: invalid_request')
    expect(context.level).toBe('error')
    expect(context.tags['auth0.tracking']).toBe('t1')
  })

  it('drops malformed fields and cleans the description', async () => {
    await handler(beacon({
      error: 'invalid_request',
      tracking: 'abc<script>',
      connection: '"><svg>',
      error_description: '<img src=x onerror=alert(1)>Denied for someone@example.com',
    }))

    const context = Sentry.captureException.mock.calls[0][1]
    expect(context.tags['auth0.tracking']).toBeUndefined()
    expect(context.tags['auth.connection']).toBeUndefined()
    expect(context.contexts.auth.description).toBe('Denied for [email]')
  })

  // codex on #2034: an open endpoint mustn't mint a Sentry issue per request.
  it('files a code Auth0 does not send the page as other', async () => {
    await handler(beacon({error: 'made_up_code_17'}))
    await handler(beacon({error: 'made_up_code_18'}))

    expect(Sentry.captureException).toHaveBeenCalledTimes(2)
    for (const [err, context] of Sentry.captureException.mock.calls) {
      expect(err.message).toBe('Login failed at error_page: other')
      expect(context.fingerprint).toEqual(['auth-failure', 'error_page', 'other'])
      expect(context.tags['auth.error']).toBe('other')
    }
  })

  it('drops a report from an origin that is not Share\'s', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    try {
      for (const origin of ['https://elsewhere.example', undefined]) {
        const event = beacon({error: 'invalid_request'})
        event.headers = {...event.headers, origin}
        expect((await handler(event)).statusCode).toBe(204)
      }
      expect(Sentry.captureException).not.toHaveBeenCalled()
      expect(sendMeasurementProtocolEvent).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })

  it('stops capturing past the per-minute budget, and logs the skip', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      for (let i = 0; i <= SENTRY_CAPTURES_PER_MINUTE; i++) {
        expect((await handler(beacon({error: 'server_error'}))).statusCode).toBe(204)
      }
      expect(Sentry.captureException).toHaveBeenCalledTimes(SENTRY_CAPTURES_PER_MINUTE)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('not sent to Sentry: over'))
    } finally {
      warn.mockRestore()
    }
  })

  // A beacon can't act on a 500 (netlify-functions-testing.md §"Adding a
  // function"), so a missing DSN is a log line naming it, and the same 204.
  it('logs and answers 204 when SENTRY_DSN is not set', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      delete process.env.SENTRY_DSN
      expect((await handler(beacon({error: 'invalid_request'}))).statusCode).toBe(204)
      expect(Sentry.captureException).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('SENTRY_DSN is not set'))
    } finally {
      warn.mockRestore()
    }
  })

  it('accepts a base64-encoded body', async () => {
    const body = Buffer.from(JSON.stringify({error: 'access_denied'})).toString('base64')
    const res = await handler(beacon(body, {isBase64Encoded: true}))
    expect(res.statusCode).toBe(204)
  })

  it.each([
    ['no error code', {}],
    ['a malformed code', {error: '<script>'}],
    ['an array', []],
    ['not JSON', 'error=access_denied'],
    ['an oversized body', {error: 'access_denied', error_description: 'x'.repeat(5000)}],
  ])('refuses %s without reporting', async (_, body) => {
    const res = await handler(beacon(body))
    expect(res).toEqual({statusCode: 400, body: INVALID_REPORT})
    expect(Sentry.captureMessage).not.toHaveBeenCalled()
    expect(Sentry.captureException).not.toHaveBeenCalled()
  })

  it('refuses anything but POST', async () => {
    const res = await handler({httpMethod: 'GET', headers: {}})
    expect(res.statusCode).toBe(405)
  })

  describe('sentryEnvironment', () => {
    it.each([
      ['SENTRY_ENVIRONMENT wins when the function can see it', {SENTRY_ENVIRONMENT: 'staging', CONTEXT: 'production'},
        'bldrs.ai', 'staging', 'SENTRY_ENVIRONMENT'],
      ['production context', {CONTEXT: 'production'}, PREVIEW_HOST, 'production', 'CONTEXT'],
      ['deploy-preview context', {CONTEXT: 'deploy-preview'}, 'bldrs.ai', 'staging', 'CONTEXT'],
      ['branch-deploy context', {CONTEXT: 'branch-deploy'}, 'bldrs.ai', 'staging', 'CONTEXT'],
      ['netlify dev context', {CONTEXT: 'dev'}, 'localhost:8888', 'staging', 'CONTEXT'],
      ['production host', {NODE_ENV: 'production'}, 'bldrs.ai', 'production', 'host'],
      ['www host', {}, 'www.bldrs.ai', 'production', 'host'],
      ['preview host', {NODE_ENV: 'production'}, PREVIEW_HOST, 'staging', 'host'],
      ['deploy permalink host', {}, '6543210fedcba--bldrs-share-prod.netlify.app', 'staging', 'host'],
      ['local host with a port', {}, 'localhost:8888', 'staging', 'host'],
      ['no host at all', {}, undefined, 'staging', 'host'],
      ['a stringified unset variable is ignored', {SENTRY_ENVIRONMENT: 'null', CONTEXT: 'undefined'}, 'bldrs.ai',
        'production', 'host'],
    ])('%s', (_, env, host, environment, source) => {
      expect(sentryEnvironment(env, host === undefined ? {} : {host})).toEqual({environment, source})
    })
  })

  describe('shareRelease', () => {
    let roots = []

    afterEach(() => {
      jest.restoreAllMocks()
      for (const root of roots) {
        fs.rmSync(root, {recursive: true, force: true})
      }
      roots = []
    })

    it('reads the version the build wrote, at its repo-relative path under the task root', () => {
      const root = writeRelease('1.2034.0aa7ea1f')
      roots.push(root)
      expect(shareRelease({LAMBDA_TASK_ROOT: root})).toBe('bldrs-share@1.2034.0aa7ea1f')
    })

    it('leaves the release off where no build wrote one, as in a fresh checkout', () => {
      const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'report-auth-error-'))
      roots.push(empty)
      jest.spyOn(process, 'cwd').mockReturnValue(empty)
      expect(shareRelease({LAMBDA_TASK_ROOT: empty})).toBeUndefined()
    })

    it('ignores a malformed version', () => {
      const root = writeRelease('1.2034.<x>')
      roots.push(root)
      jest.spyOn(process, 'cwd').mockReturnValue(root)
      expect(shareRelease({LAMBDA_TASK_ROOT: root})).toBeUndefined()
    })
  })
})
