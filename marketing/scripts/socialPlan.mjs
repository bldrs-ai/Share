/**
 * The News social calendar (marketing/SOCIAL.md), as a pure function of the
 * posts' frontmatter so it can be tested without a file system
 * (tools/marketing/socialPlan.test.js) and printed by socialPlanCli.mjs.
 *
 * The rules, in the owner's words (2026-12-07): "a major update being a
 * pinned post for a while, and minor updates being posted every few days".
 *
 * - Pin: the newest major update on or before `start` is posted and pinned
 *   on `start`. A major update dated after `start` is posted and pinned on
 *   its own date. A pin lasts PIN_DAYS, or until the next major replaces it,
 *   whichever comes first; the planner emits the unpin.
 * - Drip: everything else goes out one post every DRIP_DAYS, oldest first,
 *   on weekdays (a slot on a Saturday or Sunday moves to Monday). An older
 *   major in the drip goes out as a regular post: the pin stays with the
 *   newest one. A minor dated after `start` joins the queue no earlier than
 *   its own date.
 *
 * Drafts (`draft: true`, not launched yet) are left out, as the site leaves
 * them out. Posts the site lists but that predate the drip (the two pre-2026 posts,
 * with no `social.hook`) are left out: they have nothing to say on social.
 */

/** How long a major update stays pinned. */
export const PIN_DAYS = 14

/** Days between drip posts. */
export const DRIP_DAYS = 3

const DAY_MS = 24 * 60 * 60 * 1000


/**
 * @param {string} iso YYYY-MM-DD
 * @param {number} days
 * @return {string} YYYY-MM-DD, `days` later (UTC)
 */
export function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + (days * DAY_MS)).toISOString().slice(0, 10)
}


/**
 * @param {string} iso YYYY-MM-DD
 * @return {string} The same day, or the next Monday if it is a weekend
 */
export function weekday(iso) {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay()
  if (dow === 6) {
    return addDays(iso, 2)
  }
  if (dow === 0) {
    return addDays(iso, 1)
  }
  return iso
}


/**
 * @param {Array<{slug: string, date: string, update?: string, social?: {hook: string}}>} posts
 * @param {object} [opts]
 * @param {string} opts.start YYYY-MM-DD, the first day of the calendar
 * @param {number} [opts.pinDays]
 * @param {number} [opts.dripDays]
 * @return {Array<{date: string, action: 'pin'|'post'|'unpin', slug: string}>} Sorted by date
 */
export function planSocial(posts, {start, pinDays = PIN_DAYS, dripDays = DRIP_DAYS}) {
  const social = posts.filter((p) => p.social?.hook && !p.draft).sort((a, b) => (a.date < b.date ? -1 : 1))
  const isMajor = (p) => p.update === 'major'
  const pastMajors = social.filter((p) => isMajor(p) && p.date <= start)
  const leadPin = pastMajors[pastMajors.length - 1]
  const pins = [
    ...(leadPin ? [{date: start, slug: leadPin.slug}] : []),
    ...social.filter((p) => isMajor(p) && p.date > start).map((p) => ({date: p.date, slug: p.slug})),
  ]
  const queue = social.filter((p) => !pins.some((pin) => pin.slug === p.slug))

  const events = []
  pins.forEach((pin, i) => {
    events.push({date: pin.date, action: 'pin', slug: pin.slug})
    const expires = addDays(pin.date, pinDays)
    const next = pins[i + 1]
    // The next pin replaces this one; only an expiry before it needs an unpin.
    if (!next || expires < next.date) {
      events.push({date: expires, action: 'unpin', slug: pin.slug})
    }
  })

  // The first drip post goes out a slot after the opening pin, so the pin
  // has the floor to itself for a few days.
  let slot = addDays(start, dripDays)
  for (const post of queue) {
    const day = weekday(post.date > slot ? post.date : slot)
    events.push({date: day, action: 'post', slug: post.slug})
    slot = addDays(day, dripDays)
  }

  const order = {unpin: 0, pin: 1, post: 2}
  return events.sort((a, b) => (a.date === b.date ? order[a.action] - order[b.action] : (a.date < b.date ? -1 : 1)))
}
