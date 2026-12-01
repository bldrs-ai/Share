#!/usr/bin/env node
/**
 * One-time cleanup at the metering-period deploy (Share#2368, owner decision
 * (b)): drop every `app_metadata.usageQuota.loads` row older than 7 days,
 * for every Auth0 user.
 *
 *   node tools/quota/pruneLegacySlotRows.mjs            # report: counts only, writes nothing
 *   node tools/quota/pruneLegacySlotRows.mjs --apply    # also writes
 *
 * Why: the old `record-load` counted a row for a rolling 7 days but pruned
 * the ledger only when it wrote, so a free user who opened two private
 * models 20–29 days ago and none since still holds those rows. Period
 * chaining (`src/quota/period.js`) would start a period at them that hasn't
 * ended, taking back for up to 22 days slots the 7-day rule had already
 * returned. Under the old rule a row older than 7 days counted for nothing,
 * so removing it changes nothing anyone was owed; rows inside 7 days stay
 * and chain as design/new/quotas.md §"Existing ledgers at the switch" says.
 *
 * Reads the DEPLOY's Management API credentials, under the names the
 * functions use (`AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`;
 * `netlify/functions/_lib/auth0.js`): that application already has
 * `read:users` and `update:users_app_metadata`, because `record-load`
 * writes this ledger with it. The client is the live smoke harness's
 * (`tools/live-smoke/auth0Management.js`), not `_lib/auth0.js`, because a
 * walk over every user needs what only the former has: a 429 retried after
 * Auth0's `retry-after`, an injectable `fetch` for the tests, and no Sentry.
 *
 * Shape, same as `reconcile-subscriptions`' report/apply modes
 * (design/new/netlify-functions-testing.md): report is the default and
 * never writes; `--apply` must be passed. Apply re-reads each user from the
 * primary store before writing (the search index lags) and patches
 * `usageQuota` with only `loads` changed — every other `usageQuota` field
 * and every other `app_metadata` key is left as it was
 * (`limits.js#usageQuotaWithLoads`; Auth0 merges `app_metadata` one
 * top-level key at a time). It is idempotent: a second run finds nothing.
 *
 * Paging: Auth0 serves at most 1000 results of one search however it is
 * paged, and caps the `total` it reports the same way, so the walk splits
 * the tenant by `created_at` until each window's total is under the cap,
 * and pages within each window. The tenant's own uncapped user count
 * (a `per_page=0` request) is read first and compared with the count
 * walked.
 *
 * Output: counts only. No user id, email or model key is printed, and a
 * failure is reported by its HTTP status. Exit codes: 0 done, 1 some users
 * failed or the walk came up short, 2 not configured or bad arguments.
 *
 * A record-load write racing an apply write is last-write-wins, as it is
 * between any two writers of this key: either a fresh row is lost (the
 * user's favour) or an old row survives, which a second run removes.
 */

import {FREE_PRIVATE_MODEL_LIMIT, loadsInCurrentPeriod, usageQuotaWithLoads} from '../../src/quota/limits.js'
import {isProSubscriptionStatus} from '../../src/quota/proStatus.js'
import {createAuth0Admin, normalizeDomain} from '../live-smoke/auth0Management.js'


/** The rolling window the old record-load counted a row in. */
export const LEGACY_WINDOW_DAYS = 7
/** Auth0's ceiling on the results of one search query. */
export const SEARCH_RESULT_CAP = 1000
const PAGE_SIZE = 100
const MS_PER_DAY = 86400000
const FIELDS = ['user_id', 'created_at', 'app_metadata']
// The walk's lower bound on `created_at`; the Bldrs tenant is younger.
const EARLIEST_CREATED_AT = Date.parse('2015-01-01T00:00:00.000Z')
// A walk over the whole tenant runs long enough to meet Auth0's rate limit
// more than once in a row; the client waits `retry-after` between tries.
const MAX_RETRIES = 8
const PROGRESS_EVERY = 500

const EXIT_OK = 0
const EXIT_INCOMPLETE = 1
const EXIT_USAGE = 2

const USAGE = 'Usage: node tools/quota/pruneLegacySlotRows.mjs [--apply]\n'


/**
 * Split a ledger into the rows to keep and the rows the old rule had
 * already freed. A row whose `loadedAt` can't be read is kept: it is not
 * this cleanup's to judge, and the period chain ignores it anyway.
 *
 * @param {*} loads `usageQuota.loads`
 * @param {number} now millis since epoch
 * @return {{kept: Array<*>, pruned: Array<*>}}
 */
export function splitLegacyRows(loads, now) {
  if (!Array.isArray(loads)) {
    return {kept: [], pruned: []}
  }
  const cutoff = now - (LEGACY_WINDOW_DAYS * MS_PER_DAY)
  const kept = []
  const pruned = []
  for (const row of loads) {
    const at = row && typeof row === 'object' ? Date.parse(row.loadedAt) : NaN
    if (Number.isFinite(at) && at < cutoff) {
      pruned.push(row)
    } else {
      kept.push(row)
    }
  }
  return {kept, pruned}
}


/**
 * What the cleanup would do to one user, or null when there is nothing to
 * prune.
 *
 * @param {*} appMetadata
 * @param {number} now
 * @return {?{kept: Array<*>, pruned: number, slotsBefore: number, slotsAfter: number, isPro: boolean}}
 */
export function planUser(appMetadata, now) {
  const meta = appMetadata && typeof appMetadata === 'object' ? appMetadata : {}
  const loads = meta.usageQuota?.loads
  const {kept, pruned} = splitLegacyRows(loads, now)
  if (pruned.length === 0) {
    return null
  }
  return {
    kept,
    pruned: pruned.length,
    slotsBefore: slotsHeld(loads, now),
    slotsAfter: slotsHeld(kept, now),
    isPro: isProSubscriptionStatus(meta.subscriptionStatus),
  }
}


/**
 * @param {*} loads
 * @param {number} now
 * @return {number} distinct models holding a slot in the running period
 */
function slotsHeld(loads, now) {
  return new Set(loadsInCurrentPeriod(loads, now).map((row) => row.key)).size
}


/**
 * @param {number} from millis, inclusive
 * @param {number} to millis, inclusive
 * @return {string} the Lucene range query for users created in [from, to]
 */
export function createdBetween(from, to) {
  return `created_at:["${new Date(from).toISOString()}" TO "${new Date(to).toISOString()}"]`
}


/**
 * Every user created in [from, to], each once. A window whose total reaches
 * the search cap is halved (the halves don't overlap: [from, mid] and
 * [mid + 1 ms, to]); one that fits is paged through.
 *
 * @param {object} admin
 * @param {object} args
 * @param {number} args.from
 * @param {number} args.to
 * @param {number} [args.cap]
 * @param {number} [args.pageSize]
 * @yields {object} an Auth0 user with `user_id`, `created_at`, `app_metadata`
 */
export async function* usersCreatedBetween(admin, {from, to, cap = SEARCH_RESULT_CAP, pageSize = PAGE_SIZE}) {
  const q = createdBetween(from, to)
  const first = await admin.searchUsers({q, page: 0, perPage: pageSize, fields: FIELDS})
  // Auth0 caps `total` at the cap too (codex review on Share#2368), so a
  // window reporting exactly the cap may hold more: split it.
  if (first.total >= cap) {
    if (to <= from) {
      throw new Error(`more than ${cap} users were created in one millisecond; the walk can't split them`)
    }
    const mid = Math.floor((from + to) / 2)
    yield* usersCreatedBetween(admin, {from, to: mid, cap, pageSize})
    yield* usersCreatedBetween(admin, {from: mid + 1, to, cap, pageSize})
    return
  }
  yield* first.users
  let seen = first.users.length
  for (let page = 1; seen < first.total; page++) {
    const {users} = await admin.searchUsers({q, page, perPage: pageSize, fields: FIELDS})
    if (users.length === 0) {
      // The window shrank under us (a user deleted mid-walk): stop, and let
      // the tenant-total comparison say whether anything was missed.
      return
    }
    yield* users
    seen += users.length
  }
}


/**
 * The tenant's real user count. A search's `total` is capped like its
 * results, but a request for zero results per page returns the uncapped
 * count (Auth0's "obtain users per tenant total number" support article).
 *
 * @param {object} admin
 * @return {Promise<number>}
 */
async function tenantUserCount(admin) {
  return (await admin.searchUsers({q: '', page: 0, perPage: 0})).total
}


/**
 * @typedef {object} PruneSummary
 * @property {'report'|'apply'} mode whether this run writes
 * @property {number} tenantTotal users the tenant reported before the walk
 * @property {number} usersScanned users walked, each once
 * @property {number} usersWithLoads users with a non-empty `usageQuota.loads`
 * @property {number} usersWithRowsToPrune users holding a row older than 7 days
 * @property {number} rowsToPrune rows older than 7 days
 * @property {number} usersRegainingSlots non-Pro users whose slots held in the running period fall
 * @property {number} usersUnblocked of those, users at the free limit who drop below it
 * @property {number} usersWritten apply only
 * @property {number} rowsRemoved apply only
 * @property {number} usersFailed apply only: a read or write that failed after its retries
 * @property {{[status: string]: number}} failuresByStatus apply only: failed users by HTTP status
 */


/**
 * Walk every user; in apply mode, prune each one that needs it.
 *
 * @param {object} args
 * @param {object} args.admin
 * @param {boolean} args.apply
 * @param {number} args.now millis since epoch, fixed for the whole run
 * @param {function(string): void} [args.log] progress lines
 * @param {number} [args.cap] tests only
 * @param {number} [args.pageSize] tests only
 * @return {Promise<PruneSummary>}
 */
export async function pruneLegacySlotRows({admin, apply, now, log = () => undefined, cap, pageSize}) {
  /** @type {PruneSummary} */
  const summary = {
    mode: apply ? 'apply' : 'report',
    tenantTotal: await tenantUserCount(admin),
    usersScanned: 0,
    usersWithLoads: 0,
    usersWithRowsToPrune: 0,
    rowsToPrune: 0,
    usersRegainingSlots: 0,
    usersUnblocked: 0,
    usersWritten: 0,
    rowsRemoved: 0,
    usersFailed: 0,
    failuresByStatus: {},
  }
  const seenIds = new Set()
  for await (const user of usersCreatedBetween(admin, {from: EARLIEST_CREATED_AT, to: now, cap, pageSize})) {
    if (!user || typeof user.user_id !== 'string' || seenIds.has(user.user_id)) {
      continue
    }
    seenIds.add(user.user_id)
    summary.usersScanned++
    if (summary.usersScanned % PROGRESS_EVERY === 0) {
      log(`scanned ${summary.usersScanned} of ${summary.tenantTotal}`)
    }
    const loads = user.app_metadata?.usageQuota?.loads
    if (Array.isArray(loads) && loads.length > 0) {
      summary.usersWithLoads++
    }
    const plan = planUser(user.app_metadata, now)
    if (plan === null) {
      continue
    }
    summary.usersWithRowsToPrune++
    summary.rowsToPrune += plan.pruned
    if (!plan.isPro && plan.slotsAfter < plan.slotsBefore) {
      summary.usersRegainingSlots++
      if (plan.slotsBefore >= FREE_PRIVATE_MODEL_LIMIT && plan.slotsAfter < FREE_PRIVATE_MODEL_LIMIT) {
        summary.usersUnblocked++
      }
    }
    if (apply) {
      try {
        // The search index can lag a record-load write by seconds; decide
        // the write from the primary store.
        const fresh = (await admin.getUser(user.user_id)).app_metadata || {}
        const freshPlan = planUser(fresh, now)
        if (freshPlan !== null) {
          await admin.patchAppMetadata(user.user_id, {usageQuota: usageQuotaWithLoads(fresh.usageQuota, freshPlan.kept)})
          summary.usersWritten++
          summary.rowsRemoved += freshPlan.pruned
        }
      } catch (err) {
        summary.usersFailed++
        const status = String(err?.status ?? 'network')
        summary.failuresByStatus[status] = (summary.failuresByStatus[status] || 0) + 1
      }
    }
  }
  return summary
}


/**
 * @param {PruneSummary} s
 * @return {string} what the run found, and did; counts only
 */
export function formatSummary(s) {
  const lines = [
    `Legacy slot-row prune (${s.mode}${s.mode === 'report' ? ': nothing written' : ''})`,
    `  users in tenant:          ${s.tenantTotal}`,
    `  users scanned:            ${s.usersScanned}`,
    `  users with slot rows:     ${s.usersWithLoads}`,
    `  rows older than ${LEGACY_WINDOW_DAYS} days:    ${s.rowsToPrune} (on ${s.usersWithRowsToPrune} users)`,
    `  free users regaining slots: ${s.usersRegainingSlots} (${s.usersUnblocked} of them at the limit today)`,
  ]
  if (s.mode === 'apply') {
    lines.push(`  users written:            ${s.usersWritten} (${s.rowsRemoved} rows removed)`)
    const retry = s.usersFailed > 0 ? ` ${JSON.stringify(s.failuresByStatus)}; run again to retry them` : ''
    lines.push(`  users failed:             ${s.usersFailed}${retry}`)
  }
  if (s.usersScanned < s.tenantTotal) {
    lines.push(`  WARNING: walked ${s.tenantTotal - s.usersScanned} fewer users than the tenant reported. ` +
      'Users created during the run account for some; run again if the gap is large.')
  }
  return lines.join('\n')
}


/**
 * The CLI, injectable for tests.
 *
 * @param {Array<string>} argv
 * @param {object} env
 * @param {object} [io]
 * @param {Function} [io.fetchImpl]
 * @param {function(number): Promise<void>} [io.sleep]
 * @param {{write: function(string): *}} [io.stdout]
 * @param {number} [io.now]
 * @param {number} [io.cap] tests only
 * @param {number} [io.pageSize] tests only
 * @return {Promise<number>} exit code
 */
export async function main(argv, env, {fetchImpl, sleep, stdout = process.stdout, now = Date.now(), cap, pageSize} = {}) {
  const unknown = argv.filter((arg) => arg !== '--apply')
  if (unknown.length > 0) {
    stdout.write(USAGE)
    return EXIT_USAGE
  }
  const vars = /** @type {Record<string, string|undefined>} */ (env)
  const names = ['AUTH0_DOMAIN', 'AUTH0_CLIENT_ID', 'AUTH0_CLIENT_SECRET']
  const missing = names.filter((name) => !vars[name] || String(vars[name]).trim() === '')
  if (missing.length > 0) {
    stdout.write(`Not configured: ${missing.join(', ')} unset\n${USAGE}`)
    return EXIT_USAGE
  }
  const admin = createAuth0Admin({
    domain: normalizeDomain(String(vars.AUTH0_DOMAIN)),
    clientId: String(vars.AUTH0_CLIENT_ID),
    clientSecret: String(vars.AUTH0_CLIENT_SECRET),
  }, {fetchImpl, sleep, maxRetries: MAX_RETRIES})
  const summary = await pruneLegacySlotRows({
    admin,
    apply: argv.includes('--apply'),
    now,
    log: (line) => stdout.write(`${line}\n`),
    cap,
    pageSize,
  })
  stdout.write(`${formatSummary(summary)}\n${JSON.stringify(summary)}\n`)
  return summary.usersFailed > 0 || summary.usersScanned < summary.tenantTotal ? EXIT_INCOMPLETE : EXIT_OK
}


const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  process.exit(await main(process.argv.slice(2), process.env))
}
