/**
 * The free tier's export rule as a deploy shows it — the slot line, the
 * `X-Bldrs-Model-Slots` header, the `usageQuota.loads` rows — read back into
 * numbers and dates a live spec can compare. For the slot rule of 2026-10-27
 * (glb-export-premium.md §4.8): a free user exports any model holding one of
 * their 2 model slots as often as they like, and a model holding none takes a
 * slot on its first export.
 *
 * The rule's numbers and wording are restated here, NOT imported from
 * `src/export/exportSlots.js` or `ExportSection.jsx`, on purpose: this is the
 * oracle the deploy is checked against, and a check that imports the
 * implementation's constants agrees with whatever the implementation does. If
 * the owner changes the rule, this file changes with it, in the same PR, as a
 * visible decision.
 *
 * Free of any Playwright import, for `freeAllowance.test.js`.
 */


export const FREE_MODEL_SLOTS = 2
// The per-user 30-day metering period (owner, 2026-11-25; a rolling 7 days
// before): a period starts at the first slot taken after the last one ended,
// and every slot in it frees up at its end.
export const SLOT_WINDOW_DAYS = 30
const HOURS_PER_DAY = 24
const MS_PER_HOUR = 3_600_000
export const SLOT_WINDOW_MS = SLOT_WINDOW_DAYS * HOURS_PER_DAY * MS_PER_HOUR

/**
 * How the Export tab writes "next one frees up <date>", which the spec
 * re-creates IN THE PAGE (same locale, same time zone) with
 * `toLocaleString(undefined, this)` and compares character for character —
 * `exportSlots.js#formatNextFreeSlot`.
 */
export const NEXT_FREE_DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

export type SlotsHeader = {limit: number, used: number, remaining: number, nextFreeAt: string | null, taken: boolean,
  public: boolean}
export type SlotRow = {key?: string, loadedAt?: string, via?: string}
export type LedgerRow = {id?: string, free?: boolean, exportedAt?: string, key?: string | null,
  bytes?: number | null, format?: string}


/** The slot line for a public model: unlimited export, no slot. */
export const PUBLIC_CAPTION = 'Public model: unlimited export'

/** The slot line for a model that already holds a slot. */
export const HELD_CAPTION =
  `This model holds one of your ${FREE_MODEL_SLOTS} free model slots: unlimited export`


/**
 * @param remaining slots free
 * @return the slot line for a model holding no slot while one is free
 */
export function takeCaption(remaining: number): string {
  return `Exporting takes one of your ${FREE_MODEL_SLOTS} free model slots (${remaining} left this period),` +
    ' then unlimited export'
}


/**
 * @param formattedDate the next free slot, formatted in the page
 * @return the slot line when every slot holds another model
 */
export function fullCaption(formattedDate: string): string {
  return `Your ${FREE_MODEL_SLOTS} free model slots this period hold other models · they free up ${formattedDate}`
}


/**
 * @param formattedDate the next free slot, formatted in the page
 * @return the slots-full gate's help, as `ExportSection#slotsFullHelp` writes it
 */
export function slotsFullHelpText(formattedDate: string): string {
  return `Your ${FREE_MODEL_SLOTS} free model slots for this ${SLOT_WINDOW_DAYS}-day period hold other models.` +
    ' A model with a slot, or a public one: unlimited export. This one needs a free slot.' +
    ` Your slots free up ${formattedDate}, when the period ends.`
}


/**
 * Parse `X-Bldrs-Model-Slots`, the slots after a free delivery, as
 * `pro-module` sends it (`exportSlots.js#slotsHeaderValue`). Throws on anything that is not a whole slots
 * statement: a header that is present and malformed is a defect, not a
 * missing feature.
 *
 * @param value the header's value
 * @return the slots
 */
export function parseSlotsHeader(value: string | null | undefined): SlotsHeader {
  if (value === null || value === undefined) {
    throw new Error('X-Bldrs-Model-Slots is missing')
  }
  const parsed = JSON.parse(value)
  const isCount = (n: unknown) => Number.isInteger(n) && (n as number) >= 0
  if (!parsed || !isCount(parsed.limit) || !isCount(parsed.used) || !isCount(parsed.remaining) ||
      typeof parsed.taken !== 'boolean' || typeof parsed.public !== 'boolean') {
    throw new Error(`X-Bldrs-Model-Slots is not a slots statement: ${value}`)
  }
  const nextFreeAt = parsed.nextFreeAt ?? null
  if (nextFreeAt !== null && !Number.isFinite(Date.parse(nextFreeAt))) {
    throw new Error(`X-Bldrs-Model-Slots has an unreadable nextFreeAt: ${value}`)
  }
  // `public` too: whether the delivery was a public model's, served with no
  // slot (pro-module.js, `slotsHeaderValue`). Left out before, so the free
  // spec's `public: true` could never match (live run 46076192823).
  return {limit: parsed.limit, used: parsed.used, remaining: parsed.remaining, nextFreeAt, taken: parsed.taken,
    public: parsed.public}
}


/**
 * The slots held at `now`, worked out independently from the ledger: keyed,
 * stamped rows in the period `now` is in, chained oldest first (the first row
 * starts a period, the first at or after its end starts the next).
 *
 * @param rows `app_metadata.usageQuota.loads`, read from Auth0
 * @param now millis since epoch
 * @return the held rows
 */
export function heldSlots(rows: SlotRow[], now: number): SlotRow[] {
  const start = currentPeriodStart(rows, now)
  return start === null ? [] : stampedRows(rows).filter((row) => {
    const at = Date.parse(row.loadedAt as string)
    return at >= start && at < start + SLOT_WINDOW_MS
  })
}


/**
 * @param rows
 * @return the keyed rows with a readable stamp
 */
function stampedRows(rows: SlotRow[]): SlotRow[] {
  return rows.filter((row) => typeof row.key === 'string' && Number.isFinite(Date.parse(row.loadedAt ?? '')))
}


/**
 * @param rows
 * @param now millis since epoch
 * @return the start of the period `now` is in, or null when none is running
 */
function currentPeriodStart(rows: SlotRow[], now: number): number | null {
  let start: number | null = null
  for (const at of stampedRows(rows).map((row) => Date.parse(row.loadedAt as string)).sort((a, b) => a - b)) {
    if (start === null || at >= start + SLOT_WINDOW_MS) {
      start = at
    }
  }
  return start !== null && now >= start && now < start + SLOT_WINDOW_MS ? start : null
}


/**
 * When the slots free up: the end of the period they are held in, the
 * oldest held slot plus 30 days — what the header, the slot line and the
 * gate's help must all say.
 *
 * @param rows `app_metadata.usageQuota.loads`
 * @param now millis since epoch
 * @return ISO timestamp, or null when no slot is held
 */
export function expectedNextFreeSlot(rows: SlotRow[], now: number): string | null {
  const held = heldSlots(rows, now).map((row) => Date.parse(row.loadedAt as string))
  return held.length === 0 ? null : new Date(Math.min(...held) + SLOT_WINDOW_MS).toISOString()
}


/**
 * The history rows a step added: in `after`, with an id `before` did not have.
 *
 * @param before `app_metadata.exports` before the step
 * @param after the same, after it
 * @return the new rows, in `after`'s order (newest first)
 */
export function newRows(before: LedgerRow[], after: LedgerRow[]): LedgerRow[] {
  const seen = new Set(before.map((row) => row.id))
  return after.filter((row) => !seen.has(row.id))
}
