// What a user has not seen yet in a list that grows: the News badge on the
// landing page today (design/new/interface-shell.md §2.9, Follow-up AL, D21),
// chats and issues later. One rule for every channel:
//
// - never seen: no marker is stored. The badge is a dot with no number;
// - N new: N items were published since the last visit;
// - nothing new: no badge.
//
// The marker is written where the user looks at the list: for News, the
// marketing site's /blog index (marketing/src/components/news/NewsVisit.tsx
// through marketing/src/lib/newsList.mjs, which calls writeUnseenMarker
// here, so both sides share one key and one shape). It is a user-interface
// state on the device only:
// no identifier, the visit's day and never a time of day, never sent
// anywhere (design/new/analytics-consent.md, "Where the line is").
//
// Items carry a day-granular date (`YYYY-MM-DD`), so "published after the
// visit" can't be a date compare: an item published later on the day of
// the visit would be counted as seen. The marker therefore keeps the ids of
// the newest day's items as they were at the visit, and an item is new when
// it is dated after that day, or on that day and not among those ids. Only
// when none of those ids is listed any more (unpublished) does it fall back
// to the visit's day. This file imports nothing, so the marketing build and
// its tests under plain Node load it as it is.


/** No marker stored: the user has never looked at the list. */
export const UNSEEN_NEVER = 'never'


/** Items were published since the user last looked. */
export const UNSEEN_NEW = 'new'


/** Nothing was published since the user last looked. */
export const UNSEEN_NONE = 'none'


/** The marker's shape version, for a later change of what it holds. */
const MARKER_VERSION = 1


const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const DAY_LENGTH = 'YYYY-MM-DD'.length


/**
 * @param {string} channel e.g. 'news'
 * @return {string} the localStorage key its marker is kept under
 */
export function unseenStorageKey(channel) {
  return `bldrs:unseen:${channel}`
}


/**
 * @param {Date} [now]
 * @return {string} the day, `YYYY-MM-DD` in UTC: the marker keeps no finer time
 */
export function unseenDay(now = new Date()) {
  return now.toISOString().slice(0, DAY_LENGTH)
}


/**
 * The marker a visit to the list leaves.
 *
 * @param {Array<{id: string, date: string}>} items The list as it was seen
 * @param {string} day The visit's day, `YYYY-MM-DD`
 * @return {{v: number, day: string, ids: Array<string>}}
 */
export function unseenMarker(items, day) {
  const newest = items.reduce((max, item) => (item.date > max ? item.date : max), '')
  return {v: MARKER_VERSION, day, ids: items.filter((item) => item.date === newest).map((item) => item.id)}
}


/**
 * @param {*} value A parsed marker, or anything a stored item held
 * @return {{v: number, day: string, ids: Array<string>}|null} it, when it is one
 */
function validMarker(value) {
  if (!value || typeof value !== 'object' || value.v !== MARKER_VERSION ||
    typeof value.day !== 'string' || !DAY_PATTERN.test(value.day) || !Array.isArray(value.ids)) {
    return null
  }
  return {v: MARKER_VERSION, day: value.day, ids: value.ids.filter((id) => typeof id === 'string')}
}


/**
 * @param {Array<{id: string, date: string}>} items The published items
 * @param {object|null} marker The stored marker (unseenMarker), or null
 * @return {{kind: string, count: (number|undefined)}} UNSEEN_NEVER, UNSEEN_NEW with
 *   its count, or UNSEEN_NONE. An empty list is UNSEEN_NONE: there is
 *   nothing to see.
 */
export function unseenState(items, marker) {
  if (items.length === 0) {
    return {kind: UNSEEN_NONE}
  }
  const seen = validMarker(marker)
  if (seen === null) {
    return {kind: UNSEEN_NEVER}
  }
  const ids = new Set(seen.ids)
  const listed = items.filter((item) => ids.has(item.id))
  let count
  if (listed.length > 0) {
    const anchor = listed.reduce((max, item) => (item.date > max ? item.date : max), '')
    count = items.filter((item) => item.date > anchor || (item.date === anchor && !ids.has(item.id))).length
  } else {
    count = items.filter((item) => item.date > seen.day).length
  }
  return count > 0 ? {kind: UNSEEN_NEW, count} : {kind: UNSEEN_NONE}
}


/**
 * The stored marker. A storage that is missing or throws (a private
 * window, blocked site data) reads as never seen, and is not reported:
 * the badge is a convenience and the dot is a fair answer.
 *
 * `storage` has no default value on purpose: where site data is blocked,
 * reading `globalThis.localStorage` itself throws a SecurityError, and a
 * default parameter is evaluated before the `try` (found in review of
 * #2608). siteStorage reads it inside the guard.
 *
 * @param {string} channel
 * @param {Storage} [storage] For tests; the page's localStorage when omitted
 * @return {object|null}
 */
export function readUnseenMarker(channel, storage) {
  try {
    const raw = siteStorage(storage)?.getItem(unseenStorageKey(channel))
    return raw ? validMarker(JSON.parse(raw)) : null
  } catch {
    return null
  }
}


/**
 * Record a visit to the list. Never throws, for the reasons above.
 *
 * @param {string} channel
 * @param {Array<{id: string, date: string}>} items The list as it was seen
 * @param {Storage} [storage] For tests; the page's localStorage when omitted
 * @param {Date} [now]
 */
export function writeUnseenMarker(channel, items, storage, now = new Date()) {
  try {
    siteStorage(storage)?.setItem(unseenStorageKey(channel), JSON.stringify(unseenMarker(items, unseenDay(now))))
  } catch {
    // Full or unavailable: the next read is "never seen".
  }
}


/**
 * Call only inside a `try`: the `localStorage` getter throws where site
 * data is blocked.
 *
 * @param {Storage|undefined} storage One given by a test, or none
 * @return {Storage|undefined} it, or the page's localStorage
 */
function siteStorage(storage) {
  return storage === undefined ? globalThis.localStorage : storage
}
