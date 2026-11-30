import {
  AUTH_STEPS,
  authErrorCode,
  authFailureLevel,
  boundErrorPageCode,
  authFailureTags,
  cleanAuthDescription,
  sanitizeAuthReport,
} from './authFailureCodes'


describe('Auth0/authFailureCodes', () => {
  describe('authErrorCode', () => {
    it('takes the OAuth `error` field the SDK errors carry', () => {
      expect(authErrorCode({error: 'missing_refresh_token', message: 'Missing Refresh Token'})).toBe('missing_refresh_token')
      expect(authErrorCode(Object.assign(new Error('x'), {error: 'invalid_grant'}))).toBe('invalid_grant')
    })

    it('names the plain Errors the SDK throws by message', () => {
      expect(authErrorCode(new Error('Invalid state'))).toBe('invalid_state')
      expect(authErrorCode(new Error('Timeout when executing \'fetch\''))).toBe('timeout')
      expect(authErrorCode(new TypeError('Failed to fetch'))).toBe('network')
    })

    it('accepts a code string, and falls back to unknown', () => {
      expect(authErrorCode('popup_blocked')).toBe('popup_blocked')
      expect(authErrorCode('<script>')).toBe('unknown')
      expect(authErrorCode({error: 'a b'})).toBe('unknown')
      expect(authErrorCode(new Error('boom'))).toBe('unknown')
      expect(authErrorCode(null)).toBe('unknown')
    })
  })

  it('keeps expected outcomes out of the error level', () => {
    expect(authFailureLevel('login_required')).toBe('breadcrumb')
    expect(authFailureLevel('access_denied')).toBe('analytics')
    expect(authFailureLevel('popup_blocked')).toBe('analytics')
    expect(authFailureLevel('invalid_grant')).toBe('analytics')
    expect(authFailureLevel('network')).toBe('warning')
    expect(authFailureLevel('missing_refresh_token')).toBe('error')
    expect(authFailureLevel('invalid_state')).toBe('error')
    // A prototype key is not a level.
    expect(authFailureLevel('constructor')).toBe('error')
  })

  it('cleans a description: no markup, controls or emails; one capped line', () => {
    expect(cleanAuthDescription('<b>Denied</b>\nfor‮ someone@example.com')).toBe('Denied for [email]')
    const MAX = 200
    // Short words, so the long-opaque-run mask below doesn't take it first.
    expect(cleanAuthDescription('ab '.repeat(MAX))).toHaveLength(MAX + 1)
    expect(cleanAuthDescription('  ')).toBeUndefined()
    expect(cleanAuthDescription(null)).toBeUndefined()
  })

  // codex on #2034: tokens must not survive into Sentry's auth context.
  it('masks credential-shaped values in a description and keeps the prose', () => {
    const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJnaXRodWJ8MSJ9.c2lnbmF0dXJl'
    expect(cleanAuthDescription(`Invalid id_token ${jwt} for client`)).toBe('Invalid id_token [redacted] for client')
    expect(cleanAuthDescription('Authorization: Bearer abcdEFGH12345678.xyz rejected'))
      .toBe('Authorization: Bearer [redacted] rejected')
    expect(cleanAuthDescription('grant failed: refresh_token=v1.MjAyNi0xMS0y&code=4/0AbC client_secret: s3cr3t'))
      .toBe('grant failed: refresh_token=[redacted]&code=[redacted] client_secret: [redacted]')
    expect(cleanAuthDescription('Unknown code AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-x'))
      .toBe('Unknown code [redacted]')
    // Ordinary messages read as they were.
    expect(cleanAuthDescription('Missing Refresh Token (audience: \'https://api.github.com/\')'))
      .toBe('Missing Refresh Token (audience: \'https://api.github.com/\')')
    expect(cleanAuthDescription('Bearer token missing')).toBe('Bearer token missing')
  })

  it('files an error-page code outside the known set as other', () => {
    expect(boundErrorPageCode('access_denied')).toBe('access_denied')
    expect(boundErrorPageCode('invalid_request')).toBe('invalid_request')
    expect(boundErrorPageCode('made_up_1')).toBe('other')
    expect(boundErrorPageCode('constructor')).toBe('other')
  })

  it('sanitizes a report down to allowlisted values', () => {
    const report = sanitizeAuthReport({
      step: AUTH_STEPS.CALLBACK,
      code: 'access_denied',
      connection: 'github',
      tracking: 'abc<x>',
      clientId: 'client_1',
      sub: 'github|123',
      description: '<img src=x onerror=alert(1)>User cancelled',
    })
    expect(report).toEqual({
      step: 'callback',
      code: 'access_denied',
      level: 'analytics',
      connection: 'github',
      tracking: undefined,
      clientId: 'client_1',
      sub: 'github|123',
      description: 'User cancelled',
    })
    expect(sanitizeAuthReport({step: 'nope', code: 'x', sub: 'someone@example.com'})).toMatchObject({
      step: 'unknown',
      sub: undefined,
    })
  })

  it('names the Sentry tags', () => {
    expect(authFailureTags({step: 'callback', code: 'access_denied', connection: 'github', tracking: 't'})).toEqual({
      'auth.step': 'callback',
      'auth.error': 'access_denied',
      'auth.connection': 'github',
      'auth0.tracking': 't',
    })
  })
})
