// What a user has not seen yet in a list that grows: the News badge on the
// landing page today (design/new/interface-shell.md §2.9, Follow-up AL, D21),
// chats and issues later. One rule for every channel:
//
// - never seen: no marker is stored. The badge is a dot with no number;
// - N new: N items are listed that were not listed at the last visit;
// - nothing new: no badge.
//
// The marker is written where the user looks at the list: for News, the
// marketing site's /blog index (marketing/src/components/news/NewsVisit.tsx
// through marketing/src/lib/newsList.mjs, which calls writeUnseenMarker
// here, so both sides share one key and one shape). It is a user-interface
// state on the device only: no identifier, no date or time, never sent
// anywhere (design/new/analytics-consent.md, "Where the line is").
//
// The marker is the set of ids listed at the visit, and an item is new
// when its id is not in it. Not a date: an item's date is what its author
// typed, not when it went live, and posts are often backdated, so "dated
// after the newest one seen" missed a post that landed after the visit
// with an earlier date (found in review of #2608). An item unpublished
// since the visit drops out of the count by itself. Only the newest
// UNSEEN_MAX_IDS items by date are kept, and counted, so a pathological
// list can't fill storage. This file imports nothing, so the marketing
// build and its tests under plain Node load it as it is.


/** No marker stored: the user has never looked at the list. */
export const UNSEEN_NEVER = 'never'


/** Items were published since the user last looked. */
export const UNSEEN_NEW = 'new'


/** Nothing was published since the user last looked. */
export const UNSEEN_NONE = 'none'


/**
 * The marker's shape version. 1 was a day and that day's ids (never
 * shipped); a stored value of any other version reads as never seen.
 */
const MARKER_VERSION = 2


/**
 * How many ids a marker keeps: the newest by date. A list longer than this
 * is counted over its newest UNSEEN_MAX_IDS items too, so an item older than
 * that is neither kept nor counted, rather than counted as new forever.
 * News has a few dozen posts; a few hundred slugs is a few kilobytes.
 */
export const UNSEEN_MAX_IDS = 300


/**
 * @param {string} channel e.g. 'news'
 * @return {string} the localStorage key its marker is kept under
 */
export function unseenStorageKey(channel) {
  return `bldrs:unseen:${channel}`
}


/**
 * @param {Array<{id: string, date: string}>} items
 * @return {Array<{id: string, date: string}>} the newest UNSEEN_MAX_IDS of
 *   them by date, whatever order they came in. A stable sort, so ties keep
 *   their order and the marker and the count cut at the same item.
 */
function newestItems(items) {
  return [...items]
    .sort((a, b) => (a.date === b.date ? 0 : (a.date < b.date ? 1 : -1)))
    .slice(0, UNSEEN_MAX_IDS)
}


/**
 * The marker a visit to the list leaves: the ids it listed.
 *
 * @param {Array<{id: string, date: string}>} items The list as it was seen
 * @return {{v: number, ids: Array<string>}}
 */
export function unseenMarker(items) {
  return {v: MARKER_VERSION, ids: newestItems(items).map((item) => item.id)}
}


/**
 * @param {*} value A parsed marker, or anything a stored item held
 * @return {{v: number, ids: Array<string>}|null} it, when it is one
 */
function validMarker(value) {
  if (!value || typeof value !== 'object' || value.v !== MARKER_VERSION || !Array.isArray(value.ids)) {
    return null
  }
  return {v: MARKER_VERSION, ids: value.ids.filter((id) => typeof id === 'string')}
}


/**
 * @param {Array<{id: string, date: string}>} items The published items, in any order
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
  const count = newestItems(items).filter((item) => !ids.has(item.id)).length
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
 */
export function writeUnseenMarker(channel, items, storage) {
  try {
    siteStorage(storage)?.setItem(unseenStorageKey(channel), JSON.stringify(unseenMarker(items)))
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
