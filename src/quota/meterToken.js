/**
 * Where the page keeps the anonymous metering token
 * (netlify/functions/_lib/meteringToken.js; design/new/quotas.md §"The
 * metering token"): ONE token in the browser for every metered anonymous
 * feature — the remote-load meter (`anonMeter.js`) and the hosted
 * assistant (`Components/Bot/assistState.js`) both read and write it here,
 * so a visitor's remote loads and AI spend are one identity, one 30-day
 * period. It is written only when a metered feature's answer carries one.
 * Dependency-free, so the assistant can import it without the meter.
 */


/** localStorage key of the anonymous metering token. */
export const METER_TOKEN_KEY = 'bldrs.meter.token'

/** The request header the remote-load meter takes it in (the assistant's relay takes it as a bearer). */
export const METER_TOKEN_HEADER = 'x-bldrs-meter-token'

/**
 * localStorage: the token last carried into an account. The link at
 * sign-in (`anonMeter.js#linkAnonMeter`) is skipped while it matches.
 */
export const METER_LINKED_KEY = 'bldrs.meter.linked'


/**
 * Call on every signed-out use of the token: the next sign-in links again,
 * so what this use adds (a remote load, AI spend) reaches the account.
 * Without it a visitor could link, sign out, spend the rest of the
 * anonymous allowance and sign back in with that spend never counted
 * against the account (codex review on Share#2368). The server carries
 * only the difference, so a link with nothing new writes nothing.
 */
export function forgetMeterLink() {
  try {
    window.localStorage.removeItem(METER_LINKED_KEY)
  } catch {
    // Storage blocked: nothing was remembered either.
  }
}
