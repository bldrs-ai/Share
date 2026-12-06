const MS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60
const MS_PER_MINUTE = SECONDS_PER_MINUTE * MS_PER_SECOND
const MINUTES_PER_HOUR = 60
const HOURS_PER_DAY = 24
const DAYS_IN_WORDS = 6


/**
 * When a note or comment was written, in the words the new shell's Notes
 * panel uses (design/new/interface-shell.md, "Follow-up B"; the mocks'
 * `10 min ago`, `1 h ago`, `Yesterday`, `2 days ago`), then a date past a
 * week. The old shell's NoteCard prints GitHub's timestamp as it comes.
 *
 * Connections/RecentFilesList.jsx has a private formatter of its own with
 * other wording (`5m ago`, `3d ago`); this one follows the mocks.
 *
 * @param {string} isoDate GitHub's `created_at`, ISO 8601
 * @param {number} [now] The time to count from, in ms; the clock by default
 * @return {string} the phrase, or '' for a missing or unparseable date
 */
export default function noteWhen(isoDate, now = Date.now()) {
  const ms = Date.parse(isoDate)
  if (!isoDate || isNaN(ms)) {
    return ''
  }
  const mins = Math.floor((now - ms) / MS_PER_MINUTE)
  if (mins < 1) {
    return 'Just now'
  }
  if (mins < MINUTES_PER_HOUR) {
    return `${mins} min ago`
  }
  const hours = Math.floor(mins / MINUTES_PER_HOUR)
  if (hours < HOURS_PER_DAY) {
    return `${hours} h ago`
  }
  const days = Math.floor(hours / HOURS_PER_DAY)
  if (days === 1) {
    return 'Yesterday'
  }
  if (days <= DAYS_IN_WORDS) {
    return `${days} days ago`
  }
  return new Date(ms).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'})
}
