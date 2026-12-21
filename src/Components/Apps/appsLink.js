/**
 * The `apps` link's value, as text: which apps are open and each one's own
 * state (design/new/app-packaging.md §"An app's link").
 *
 *   apps:                        the listing, nothing running
 *   apps:railing                 Railing is open
 *   apps:railing~a6.5_u9         Railing is open, in the state it reported
 *   apps:railing~a6.5_u9,events  and the Event Logger runs beside it
 *   apps:,events                 the listing, the Event Logger running
 *
 * Entries are separated by `,`. The first is the app Apps is open on, empty
 * for the listing; the rest are the other running apps, in the order they
 * were opened. An entry is the app's link name (its registry `id`), then
 * optionally `~` and the app's state. The state is the app's own text
 * (AppsMessagesHandler.js `setState`), percent-encoded here, so it can never
 * hold a separator of this grammar or of the hash (`;`, `:`). `=` is left as
 * written: no separator here, and the most likely character in a state of
 * named values (`across=7_up=12`), where `%3D` would triple it.
 */

// The most an app's state may hold. A link is pasted into chats and mail,
// so an app keeps what it needs to reopen where it was (a few inputs), not
// its document.
export const APP_STATE_MAX_CHARS = 512

const ENTRY_SEP = ','
const STATE_SEP = '~'


/**
 * @typedef {object} AppsLinkEntry
 * @property {string} name The app as the link names it, '' for the listing
 *   (first entry only)
 * @property {string} state The app's state, '' for none
 */


/**
 * @param {Array<AppsLinkEntry>} entries Open app (or `{name: ''}`) first
 * @return {string} the token's value
 */
export function formatAppsLink(entries) {
  return entries
    .map(({name, state}) => (state ? `${name}${STATE_SEP}${encodeState(state)}` : name))
    .join(ENTRY_SEP)
    // `apps:` alone is the listing: no trailing separators for no entries.
    .replace(/,+$/, '')
}


/**
 * @param {string} value The token's value as written, possibly by hand
 * @return {Array<AppsLinkEntry>} every entry, the first being the open app
 *   (`name: ''` for the listing). An entry that doesn't decode keeps its
 *   name and loses its state: a mangled state must not stop the app opening
 */
export function parseAppsLink(value) {
  return (value ?? '').split(ENTRY_SEP).map((entry) => {
    const at = entry.indexOf(STATE_SEP)
    const rawName = at < 0 ? entry : entry.substring(0, at)
    const rawState = at < 0 ? '' : entry.substring(at + 1)
    return {name: decodeOr(rawName, ''), state: decodeOr(rawState, '')}
  })
}


/**
 * @param {string} state
 * @return {string} percent-encoded, but for `=`
 */
function encodeState(state) {
  return encodeURIComponent(state).replaceAll('%3D', '=')
}


/**
 * @param {string} text
 * @param {string} fallback
 * @return {string}
 */
function decodeOr(text, fallback) {
  try {
    return decodeURIComponent(text)
  } catch {
    return fallback
  }
}
