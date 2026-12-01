/*
 * The first-party visitor id (owner, 2026-12-01; design/new/analytics-consent.md
 * §"The visitor id").
 *
 * A random id the cookieless reports carry (page_visit, model_open_count), so
 * GA can count people and connect a visit to the next one. It is kept to the
 * conditions of CNIL's audience-measurement exemption, in every region:
 *
 * - first party: written here, on our origin, read only by our functions;
 * - our statistics only: never sent with an account, never stored beside one;
 * - at most 13 months, never extended: the draw time is part of the id, and an
 *   older id is replaced by an unrelated one;
 * - an opt-out (About's "Count my visits") and Global Privacy Control both
 *   turn it off.
 *
 * The shape is GA's web client id, `<uint32>.<unix seconds>`: a random word and
 * the second it was drawn. The functions use it as the Measurement Protocol
 * `client_id` and never as an event parameter.
 *
 * This module is a base leaf (`src/privacy`, design/tracks/open-t200/layering.md):
 * the functions import the shape and age checks from it, the page the rest.
 * Nothing runs at import.
 */

/**
 * The report field that carries it (pageVisitReport.js,
 * modelOpenCountReport.js). The functions take it out of the parameters and
 * send it as GA's client id.
 */
export const VISITOR_ID_FIELD = 'visitor_id'

/** Where the id lives: `localStorage`, on our origin. */
export const VISITOR_KEY = 'bldrs.visitor'

/**
 * What the key holds once the visitor turns counting off. Remembering the
 * choice is strictly necessary for honouring it; it identifies nothing.
 */
export const VISITOR_OFF = 'off'

/** GA's web client-id shape: two decimal words, the second the draw time. */
export const VISITOR_ID_PATTERN = /^\d{1,10}\.\d{1,10}$/

const SECONDS_PER_DAY = 86400
const MS_PER_SECOND = 1000

// CNIL's cap on such an identifier's lifetime, in calendar months.
const MAX_AGE_MONTHS = 13
const MONTHS_PER_YEAR = 12


/**
 * When an id drawn at `drawnS` stops being in force: the 13-month calendar
 * anniversary of the draw, in UTC. A fixed day count would run past it for
 * draws in short months (codex on #2414: 396 days from 1 February reaches 4
 * March). A draw on a day the target month lacks (31 January) ends on that
 * month's last day, never spilling into the next.
 *
 * @param {number} drawnS the draw time, unix seconds
 * @return {number} the expiry, unix seconds; an id is in force strictly before it
 */
export function visitorIdExpiryS(drawnS) {
  const drawn = new Date(drawnS * MS_PER_SECOND)
  const months = drawn.getUTCMonth() + MAX_AGE_MONTHS
  const year = drawn.getUTCFullYear() + Math.floor(months / MONTHS_PER_YEAR)
  const month = months % MONTHS_PER_YEAR
  // Day 0 of the next month is the last day of this one.
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const expiry = Date.UTC(year, month, Math.min(drawn.getUTCDate(), lastDay),
    drawn.getUTCHours(), drawn.getUTCMinutes(), drawn.getUTCSeconds())
  return Math.floor(expiry / MS_PER_SECOND)
}

/**
 * The one host where an id is kept. `localStorage` is per origin, so an
 * opt-out stored on bldrs.ai can't reach www.bldrs.ai or a deploy preview,
 * which the report senders also accept (index/ga.js#shouldInitGa). Keeping the
 * id here only means the opt-out here covers every place an id can exist.
 * Anywhere else no id is kept, a held one is deleted, and reports go under the
 * fixed id (codex on #2414, twice).
 */
export const VISITOR_ID_HOSTNAMES = Object.freeze(['bldrs.ai'])

// A draw time this far ahead of the clock is a skewed or forged id, not ours.
const FUTURE_SLACK_S = SECONDS_PER_DAY

const UINT32_RANGE = 0x100000000


/**
 * Whether `id` has a visitor id's shape: two decimal words, the first a uint32.
 * A report whose id fails this is malformed and refused whole; one whose id is
 * well formed but out of date (isValidVisitorId) keeps its count and loses the
 * id, since a visitor's clock can be off by days.
 *
 * @param {*} id
 * @return {boolean}
 */
export function isVisitorIdShape(id) {
  return typeof id === 'string' && VISITOR_ID_PATTERN.test(id) && Number(id.split('.')[0]) < UINT32_RANGE
}


/**
 * Whether `id` is a visitor id in force at `nowMs`: the shape, a draw time no
 * more than 13 months back, and not ahead of the clock. Used by the page before
 * reusing a held id, and by the functions before trusting one from a body.
 *
 * @param {*} id
 * @param {number} [nowMs]
 * @return {boolean}
 */
export function isValidVisitorId(id, nowMs = Date.now()) {
  if (!isVisitorIdShape(id)) {
    return false
  }
  const drawnS = Number(id.split('.')[1])
  const nowS = Math.floor(nowMs / MS_PER_SECOND)
  return drawnS <= nowS + FUTURE_SLACK_S && nowS < visitorIdExpiryS(drawnS)
}


/**
 * @param {object} [nav] navigator
 * @return {boolean} whether the browser sends Global Privacy Control, which we
 *   read as an opt-out
 */
export function hasGlobalPrivacyControl(nav = globalThis.navigator) {
  return nav?.globalPrivacyControl === true
}


/**
 * @param {object} [storage]
 * @return {?Storage} localStorage if it can be used; null in a private window
 *   that refuses it, with site data blocked, or where reading it throws
 */
function usableStorage(storage) {
  try {
    const s = storage ?? globalThis.localStorage
    if (!s) {
      return null
    }
    s.getItem(VISITOR_KEY)
    return s
  } catch (_) {
    return null
  }
}


/**
 * This browser's visitor id, drawing one if none is held or the held one has
 * passed 13 months. Null, with nothing stored, when the visitor turned counting
 * off, when the browser sends Global Privacy Control (any held id is deleted
 * then), or when storage can't be used. The reports then go under the
 * functions' fixed id, as they did before 2026-12-01.
 *
 * Callers are the report senders, which run only on our own hosts
 * (index/ga.js#shouldInitGa), and of those an id is kept on bldrs.ai only
 * (VISITOR_ID_HOSTNAMES), so dev, previews, unit tests and E2E draw nothing.
 * Never throws.
 *
 * @param {object} [env] overrides, for tests
 * @param {object} [env.storage] localStorage
 * @param {object} [env.nav] navigator
 * @param {object} [env.cryptoApi] crypto
 * @param {number} [env.nowMs]
 * @param {string} [env.hostname] this page's host; anywhere but
 *   VISITOR_ID_HOSTNAMES no id is kept and any held one is deleted
 * @return {?string}
 */
export function visitorId({
  storage, nav, cryptoApi = globalThis.crypto, nowMs = Date.now(), hostname = globalThis.location?.hostname,
} = {}) {
  const s = usableStorage(storage)
  if (!s) {
    return null
  }
  try {
    const held = s.getItem(VISITOR_KEY)
    if (held === VISITOR_OFF) {
      return null
    }
    if (!VISITOR_ID_HOSTNAMES.includes(String(hostname ?? '').toLowerCase())) {
      if (held !== null) {
        s.removeItem(VISITOR_KEY)
      }
      return null
    }
    if (hasGlobalPrivacyControl(nav)) {
      forgetVisitorIdUnderGpc({storage: s, nav})
      return null
    }
    if (isValidVisitorId(held, nowMs)) {
      return held
    }
    // None held, or past 13 months (or unreadable): a fresh draw, unrelated to
    // any earlier one. Never re-stamping a held id is what keeps a visit from
    // extending its life.
    const words = new Uint32Array(1)
    cryptoApi.getRandomValues(words)
    const id = `${words[0]}.${Math.floor(nowMs / MS_PER_SECOND)}`
    s.setItem(VISITOR_KEY, id)
    return id
  } catch (_) {
    return null
  }
}


/**
 * Delete a held visitor id when the browser sends Global Privacy Control.
 * Called on every page load (index.jsx), whatever the host, so a held id never
 * outlives GPC on a load that sends no report (a deploy preview without its
 * flag, say); visitorId() and isVisitorCountingOn() call it too. Leaves an
 * `off` in place, since that is the visitor's own choice. Never throws.
 *
 * @param {object} [env]
 * @param {object} [env.storage]
 * @param {object} [env.nav]
 * @return {boolean} whether an id was deleted
 */
export function forgetVisitorIdUnderGpc({storage, nav} = {}) {
  if (!hasGlobalPrivacyControl(nav)) {
    return false
  }
  const s = usableStorage(storage)
  try {
    const held = s?.getItem(VISITOR_KEY) ?? null
    if (held === null || held === VISITOR_OFF) {
      return false
    }
    s.removeItem(VISITOR_KEY)
    return true
  } catch (_) {
    return false
  }
}


/**
 * Whether visits are counted in this browser: what About's "Count my visits"
 * shows. Off after the visitor turned it off, and while the browser sends
 * Global Privacy Control. Where storage can't be used it reads as on: nothing
 * is kept there either way, and the switch can't remember an off.
 *
 * @param {object} [env]
 * @param {object} [env.storage]
 * @param {object} [env.nav]
 * @return {boolean}
 */
export function isVisitorCountingOn({storage, nav} = {}) {
  if (hasGlobalPrivacyControl(nav)) {
    forgetVisitorIdUnderGpc({storage, nav})
    return false
  }
  const s = usableStorage(storage)
  try {
    return s?.getItem(VISITOR_KEY) !== VISITOR_OFF
  } catch (_) {
    return true
  }
}


/**
 * Turn visit counting off or back on in this browser. Off deletes the id (it
 * is replaced by VISITOR_OFF, so the choice is remembered); on forgets the
 * choice, and the next report draws a new id, unrelated to the deleted one.
 *
 * @param {boolean} on
 * @param {object} [env]
 * @param {object} [env.storage]
 * @return {boolean} whether the choice was stored
 */
export function setVisitorCounting(on, {storage} = {}) {
  const s = usableStorage(storage)
  if (!s) {
    return false
  }
  try {
    if (on) {
      s.removeItem(VISITOR_KEY)
    } else {
      s.setItem(VISITOR_KEY, VISITOR_OFF)
    }
    return true
  } catch (_) {
    return false
  }
}
