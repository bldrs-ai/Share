import {HTTP_FORBIDDEN} from '../http'


// GitHub's primary rate limit, as its REST API reports it: a 403 (or 429)
// whose `x-ratelimit-remaining` is 0, with `x-ratelimit-reset` the epoch
// second the window ends
// (https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).
// GitHub exposes these headers to CORS callers, so the page can read them.
const HTTP_TOO_MANY_REQUESTS = 429
const MS_PER_S = 1000
const MS_PER_MINUTE = 60000
// How long a refusal with no usable `x-ratelimit-reset` holds the gate. A
// primary-limit window is one hour from its first request, so whenever a
// refusal arrives the window ends within the hour: holding that long never
// outlasts the real reset, and is what the message ("It resets within the
// hour") promises.
const FALLBACK_GATE_MS = 3600000

/** The alert type loadFailure.js raises and AlertDialog renders for one. */
export const GITHUB_RATE_LIMIT_ALERT = 'githubRateLimit'


/**
 * GitHub refused a request because the caller's hourly budget is spent.
 * Expected and self-healing (it resets within the hour), so neither Sentry
 * nor a retry: the message says when it resets and what raises it.
 *
 * `status` stays 403 so Containers/authLoadGate.js#isAuthShapedLoadError still
 * retries the load once a GitHub token arrives: a signed-in request draws on
 * a different, larger budget.
 */
export class GitHubRateLimitError extends Error {
  /**
   * @param {object} opts
   * @param {number|null} opts.resetAtMs when the budget resets, or null if
   *   GitHub didn't say
   * @param {number|null} opts.limit the hourly budget, as GitHub reported it
   * @param {boolean} opts.isSignedIn whether the refused request carried a token
   */
  constructor({resetAtMs, limit, isSignedIn}) {
    super(isSignedIn ? 'GitHub hourly API limit reached' : 'GitHub hourly limit for signed-out requests reached')
    this.name = 'GitHubRateLimitError'
    this.status = HTTP_FORBIDDEN
    this.resetAtMs = resetAtMs
    this.limit = limit
    this.isSignedIn = isSignedIn
  }
}


// Each caller's refusal and until when it holds, by token ('' for signed
// out). A request asked before then is refused here, never sent: a page that
// keeps asking only pushes its own users further into the limit.
/** @type {Map<string, {error: GitHubRateLimitError, untilMs: number}>} */
const limitedUntil = new Map()


/**
 * @param {*} error what Octokit threw
 * @param {string} accessToken the token the request carried, '' for none
 * @return {GitHubRateLimitError|null} the rate-limit refusal, or null for any
 *   other failure (a secondary-limit 403 with requests remaining, a private
 *   repository's 404, …)
 */
export function rateLimitErrorOf(error, accessToken) {
  if (error instanceof GitHubRateLimitError) {
    return error
  }
  if (error?.status !== HTTP_FORBIDDEN && error?.status !== HTTP_TOO_MANY_REQUESTS) {
    return null
  }
  const headers = error.response?.headers ?? {}
  if (String(headers['x-ratelimit-remaining']) !== '0') {
    return null
  }
  const resetS = parseInt(headers['x-ratelimit-reset'], 10)
  const limit = parseInt(headers['x-ratelimit-limit'], 10)
  return new GitHubRateLimitError({
    resetAtMs: Number.isFinite(resetS) ? resetS * MS_PER_S : null,
    limit: Number.isFinite(limit) ? limit : null,
    isSignedIn: Boolean(accessToken),
  })
}


/**
 * Send a GitHub read unless this caller's budget is known to be spent, and
 * turn a rate-limit refusal into a {@link GitHubRateLimitError}.
 *
 * @param {string} accessToken
 * @param {function(): Promise<any>} send the request, not yet sent
 * @param {function(): number} [now]
 * @return {Promise<any>}
 */
export async function sendUnlessRateLimited(accessToken, send, now = Date.now) {
  const token = accessToken || ''
  const refused = limitedUntil.get(token)
  if (refused) {
    if (now() < refused.untilMs) {
      throw refused.error
    }
    limitedUntil.delete(token)
  }
  try {
    return await send()
  } catch (error) {
    const limited = rateLimitErrorOf(error, token)
    if (limited) {
      const untilMs = limited.resetAtMs ?? (now() + FALLBACK_GATE_MS)
      limitedUntil.set(token, {error: limited, untilMs})
      throw limited
    }
    throw error
  }
}


/** Forget every caller's spent budget. For tests. */
export function forgetRateLimits() {
  limitedUntil.clear()
}


/**
 * What the dialog says. Names no repository or file: the route that hit the
 * limit may be a private one's.
 *
 * @param {GitHubRateLimitError} error
 * @param {number} [nowMs]
 * @return {string}
 */
export function rateLimitMessage(error, nowMs = Date.now()) {
  const limit = error.limit ? ` (${error.limit.toLocaleString('en-US')} requests an hour)` : ''
  const spent = error.isSignedIn ?
    `GitHub's hourly API limit for your account${limit} has been reached.` :
    `GitHub's hourly limit for signed-out requests from your network${limit} has been reached.`
  let resets = 'It resets within the hour.'
  if (error.resetAtMs !== null && error.resetAtMs !== undefined) {
    const at = new Date(error.resetAtMs).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})
    const minutes = Math.max(1, Math.ceil((error.resetAtMs - nowMs) / MS_PER_MINUTE))
    resets = `It resets at ${at}, in about ${minutes} minute${minutes === 1 ? '' : 's'}.`
  }
  const raise = error.isSignedIn ? '' : ' Sign in with GitHub to get a much higher limit.'
  return `${spent} ${resets}${raise}`
}
