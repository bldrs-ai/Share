/**
 * What each row of the new shell's Versions list says (VersionsList.jsx;
 * design/new/interface-shell.md §2.1, Follow-up C, #2486), from the commits
 * useVersions already fetches. No new data: the message, author, date and
 * sha a commit already carries, and the route's ref.
 */


/** The length of a commit's full sha, as VersionsTimeline tells a sha ref from a branch */
const SHA_LENGTH = 40


/** How many characters of a sha a row shows, as GitHub abbreviates one */
export const SHORT_SHA_LENGTH = 7


/**
 * Which commit the model on screen is: the one the route pins, or the
 * newest when the route names a branch. VersionsTimeline's rule (its
 * `active`), held here for the new shell's list; the old timeline keeps
 * its own copy so the old shell is not touched.
 *
 * @param {Array<object>} commits Newest first, as useVersions returns them
 * @param {string} currentRef The route's branch or sha
 * @return {number} the index, or -1 where the pinned sha isn't listed
 */
export function currentCommitIndex(commits, currentRef) {
  if (typeof currentRef === 'string' && currentRef.length === SHA_LENGTH) {
    return commits.findIndex((commit) => commit.sha === currentRef)
  }
  return commits.length > 0 ? 0 : -1
}


/**
 * @param {string} ref The route's branch or sha
 * @return {string} a sha shortened, a branch as it is: the list header's
 *   right-hand text
 */
export function refName(ref) {
  return typeof ref === 'string' && ref.length === SHA_LENGTH ? shortSha(ref) : (ref ?? '')
}


/**
 * @param {string} sha
 * @return {string} its first SHORT_SHA_LENGTH characters
 */
export function shortSha(sha) {
  return typeof sha === 'string' ? sha.slice(0, SHORT_SHA_LENGTH) : ''
}


/**
 * @param {string} message A commit message
 * @return {string} its first line, the row's title (the whole message is
 *   the row's tooltip)
 */
export function commitTitle(message) {
  return typeof message === 'string' ? message.split('\n')[0].trim() : ''
}


const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const WEEK_DAYS = 7


/**
 * When a commit was made, as the mocks say it: "2 hours ago", "Yesterday",
 * "3 days ago", "Last week", then the date ("12 Nov", with the year when it
 * isn't this year's). Calendar days in the reader's time zone, so a commit
 * from late last night is Yesterday.
 *
 * @param {string} isoDate The commit's date (`commit.author.date`)
 * @param {Date} [now] For tests
 * @param {string} [locale] For tests; the reader's own by default
 * @return {string} '' for a date that doesn't parse
 */
export function commitWhen(isoDate, now = new Date(), locale = undefined) {
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const relative = new Intl.RelativeTimeFormat(locale, {numeric: 'auto'})
  const elapsedMs = Math.max(0, now.getTime() - date.getTime())
  if (elapsedMs < MINUTE_MS) {
    return capitalize(relative.format(0, 'second'))
  }
  if (elapsedMs < HOUR_MS) {
    return capitalize(relative.format(-Math.floor(elapsedMs / MINUTE_MS), 'minute'))
  }
  const days = calendarDaysBetween(date, now)
  if (days === 0) {
    return capitalize(relative.format(-Math.floor(elapsedMs / HOUR_MS), 'hour'))
  }
  if (days < WEEK_DAYS) {
    return capitalize(relative.format(-days, 'day'))
  }
  if (days < 2 * WEEK_DAYS) {
    return capitalize(relative.format(-1, 'week'))
  }
  const sameYear = date.getFullYear() === now.getFullYear()
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : {year: 'numeric'}),
  }).format(date)
}


/**
 * A row's second line: who and when, with "Latest" before them on the
 * newest commit (the mocks' `Latest. You, 2 hours ago`; the mocks' "You"
 * needs the signed-in user's GitHub name, which the commits don't carry,
 * so the author's name is used).
 *
 * @param {object} commit `{authorName, commitDate}`
 * @param {boolean} isLatest Whether it is the newest commit
 * @param {Date} [now] For tests
 * @param {string} [locale] For tests
 * @return {string}
 */
export function commitMeta(commit, isLatest, now = new Date(), locale = undefined) {
  const who = [commit.authorName, commitWhen(commit.commitDate, now, locale)].filter(Boolean).join(', ')
  return isLatest ? `Latest. ${who}` : who
}


/**
 * @param {Date} from
 * @param {Date} to
 * @return {number} whole calendar days from one to the other, local time
 */
function calendarDaysBetween(from, to) {
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate())
  return Math.round((end.getTime() - start.getTime()) / DAY_MS)
}


/**
 * @param {string} text
 * @return {string} with its first letter in capitals ("yesterday" → "Yesterday")
 */
function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
