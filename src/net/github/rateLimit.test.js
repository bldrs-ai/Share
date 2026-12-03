/* eslint-disable no-magic-numbers */
import {
  GitHubRateLimitError,
  rateLimitErrorOf,
  rateLimitMessage,
  sendUnlessRateLimited,
} from './rateLimit'


const NOW_MS = Date.UTC(2026, 11, 2, 15, 0, 0)
const RESET_S = (NOW_MS / 1000) + (14 * 60) + 30


/**
 * @param {number} status
 * @param {object} headers
 * @return {Error} shaped like Octokit's RequestError
 */
function requestError(status, headers) {
  return Object.assign(new Error('API rate limit exceeded for 203.0.113.7.'), {status, response: {headers}})
}

const spent = () => requestError(403, {
  'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(RESET_S), 'x-ratelimit-limit': '60'})


describe('net/github/rateLimit', () => {
  describe('rateLimitErrorOf', () => {
    it('reads a 403 or 429 with no requests remaining as the limit', () => {
      const e = rateLimitErrorOf(spent(), '')
      expect(e).toBeInstanceOf(GitHubRateLimitError)
      expect(e.status).toBe(403)
      expect(e.resetAtMs).toBe(RESET_S * 1000)
      expect(e.limit).toBe(60)
      expect(e.isSignedIn).toBe(false)
      expect(rateLimitErrorOf(requestError(429, {'x-ratelimit-remaining': '0'}), 'token').isSignedIn).toBe(true)
    })

    it('leaves every other failure alone', () => {
      expect(rateLimitErrorOf(requestError(403, {'x-ratelimit-remaining': '12'}), '')).toBeNull()
      expect(rateLimitErrorOf(requestError(404, {'x-ratelimit-remaining': '0'}), '')).toBeNull()
      expect(rateLimitErrorOf(new Error('Request timed out'), '')).toBeNull()
    })
  })

  describe('sendUnlessRateLimited', () => {
    it('refuses in the page, unsent, until the limit resets, and only for that caller', async () => {
      let now = NOW_MS
      const clock = () => now
      const refusing = jest.fn(() => Promise.reject(spent()))
      await expect(sendUnlessRateLimited('', refusing, clock)).rejects.toBeInstanceOf(GitHubRateLimitError)
      const send = jest.fn(() => Promise.resolve('ok'))
      await expect(sendUnlessRateLimited('', send, clock)).rejects.toBeInstanceOf(GitHubRateLimitError)
      expect(send).not.toHaveBeenCalled()
      // A signed-in request draws on its own budget.
      await expect(sendUnlessRateLimited('token', send, clock)).resolves.toBe('ok')
      now = (RESET_S * 1000) + 1
      await expect(sendUnlessRateLimited('', send, clock)).resolves.toBe('ok')
      expect(send).toHaveBeenCalledTimes(2)
    })

    // Codex round 2 on #2439: a refusal with no usable reset used to hold the
    // gate for the rest of the page's life.
    it('without a reset time, holds the gate for the hour and no longer', async () => {
      let now = NOW_MS
      const clock = () => now
      const noReset = requestError(403, {'x-ratelimit-remaining': '0'})
      await expect(sendUnlessRateLimited('', () => Promise.reject(noReset), clock))
        .rejects.toBeInstanceOf(GitHubRateLimitError)
      const send = jest.fn(() => Promise.resolve('ok'))
      now = NOW_MS + (60 * 60 * 1000) - 1
      await expect(sendUnlessRateLimited('', send, clock)).rejects.toBeInstanceOf(GitHubRateLimitError)
      expect(send).not.toHaveBeenCalled()
      now = NOW_MS + (60 * 60 * 1000)
      await expect(sendUnlessRateLimited('', send, clock)).resolves.toBe('ok')
    })

    it('passes any other failure through, and keeps sending', async () => {
      const notFound = requestError(404, {})
      await expect(sendUnlessRateLimited('', () => Promise.reject(notFound))).rejects.toBe(notFound)
      await expect(sendUnlessRateLimited('', () => Promise.resolve('ok'))).resolves.toBe('ok')
    })
  })

  describe('rateLimitMessage', () => {
    it('says what it is, when it resets and what raises it, signed out', () => {
      const message = rateLimitMessage(rateLimitErrorOf(spent(), ''), NOW_MS)
      expect(message).toMatch(
        /^GitHub's hourly limit for signed-out requests from your network \(60 requests an hour\) has been reached\. /)
      expect(message).toMatch(/It resets at .+, in about 15 minutes\./)
      expect(message).toMatch(/Sign in with GitHub to get a much higher limit\.$/)
      expect(message).not.toMatch(/203\.0\.113\.7|HttpError/)
    })

    it('signed in, names the account and offers nothing to sign in to', () => {
      const e = new GitHubRateLimitError({resetAtMs: NOW_MS + 60000, limit: 5000, isSignedIn: true})
      expect(rateLimitMessage(e, NOW_MS)).toMatch(
        /^GitHub's hourly API limit for your account \(5,000 requests an hour\) has been reached\. It resets at .+, in about 1 minute\.$/)
    })

    it('without a reset time, says within the hour', () => {
      const e = new GitHubRateLimitError({resetAtMs: null, limit: null, isSignedIn: false})
      expect(rateLimitMessage(e, NOW_MS)).toBe(
        'GitHub\'s hourly limit for signed-out requests from your network has been reached. It resets within the hour. ' +
        'Sign in with GitHub to get a much higher limit.')
    })
  })
})
