import {main, pruneLegacySlotRows, splitLegacyRows} from './pruneLegacySlotRows.mjs'
import {createAuth0Admin} from '../live-smoke/auth0Management.js'


/* eslint-disable no-magic-numbers */
// Synthetic clock and tenant: nothing here is a real user or date.
const NOW = Date.parse('2030-06-15T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const ago = (days) => new Date(NOW - (days * DAY)).toISOString()
const ENV = {AUTH0_DOMAIN: 'tenant.example.auth0.com', AUTH0_CLIENT_ID: 'm2m-id', AUTH0_CLIENT_SECRET: 'm2m-secret'}
const noSleep = () => Promise.resolve()


/**
 * A fake Auth0 tenant behind `fetch`: the token grant, the v3 user search
 * (the `created_at` range query, `include_totals`, page/per_page, the
 * 1000-result cap, here `cap`, which caps `total` too, and the uncapped
 * count a `per_page=0` request returns), and GET/PATCH of one user with Auth0's
 * top-level `app_metadata` merge.
 *
 * @param {Array<object>} users
 * @param {object} [opts]
 * @param {number} [opts.cap] the search result cap to enforce
 * @param {Array<number>} [opts.statusQueue] statuses to answer the next requests with, before serving them
 * @return {{fetchImpl: Function, users: Map<string, object>, calls: Array<{method: string, path: string}>}}
 */
function fakeTenant(users, {cap = 1000, statusQueue = []} = {}) {
  const byId = new Map(users.map((u) => [u.user_id, structuredClone(u)]))
  const calls = []
  const json = (status, body, headers = {}) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: {get: (name) => headers[name.toLowerCase()] ?? null},
    json: () => Promise.resolve(body),
  })
  const fetchImpl = (url, init) => Promise.resolve(serve(url, init))
  const serve = (url, init) => {
    const {pathname, searchParams} = new URL(url)
    calls.push({method: init.method, path: pathname, query: searchParams.toString()})
    if (statusQueue.length > 0) {
      return json(statusQueue.shift(), {error: 'too_many_requests'}, {'retry-after': '2'})
    }
    if (pathname === '/oauth/token') {
      return json(200, {access_token: 'mgmt-token'})
    }
    if (pathname === '/api/v2/users' && init.method === 'GET') {
      let matches = [...byId.values()]
      const q = searchParams.get('q')
      if (q) {
        const m = /^created_at:\["([^"]+)" TO "([^"]+)"\]$/.exec(q)
        if (!m) {
          return json(400, {errorCode: 'invalid_query'})
        }
        const from = Date.parse(m[1])
        const to = Date.parse(m[2])
        matches = matches.filter((u) => Date.parse(u.created_at) >= from && Date.parse(u.created_at) <= to)
      }
      matches.sort((a, b) => a.user_id.localeCompare(b.user_id))
      const page = Number(searchParams.get('page'))
      const perPage = Number(searchParams.get('per_page'))
      if (perPage === 0) {
        // Auth0's one uncapped count: no results, the real total.
        return json(200, {users: [], total: matches.length, start: 0, limit: 0})
      }
      if ((page + 1) * perPage > cap) {
        return json(400, {errorCode: 'too_many_results'})
      }
      const slice = matches.slice(page * perPage, (page + 1) * perPage)
      // Like Auth0, the total is capped along with the results.
      return json(200, {users: structuredClone(slice), total: Math.min(matches.length, cap), start: page * perPage,
        limit: perPage})
    }
    const one = /^\/api\/v2\/users\/(.+)$/.exec(pathname)
    if (one) {
      const found = byId.get(decodeURIComponent(one[1]))
      if (!found) {
        return json(404, {errorCode: 'inexistent_user'})
      }
      if (init.method === 'PATCH') {
        const {app_metadata: patch} = JSON.parse(init.body)
        found.app_metadata = {...(found.app_metadata || {}), ...patch}
      }
      return json(200, structuredClone(found))
    }
    return json(404, {})
  }
  return {fetchImpl, users: byId, calls}
}


/**
 * @param {string} id
 * @param {object} appMetadata
 * @param {number} [createdDaysAgo]
 * @return {object} a synthetic Auth0 user
 */
function user(id, appMetadata, createdDaysAgo = 100) {
  return {user_id: id, created_at: ago(createdDaysAgo), app_metadata: appMetadata}
}


/** @return {{write: Function, text: Function}} */
function sink() {
  const out = []
  return {write: (s) => out.push(s), text: () => out.join('')}
}


describe('splitLegacyRows', () => {
  it('prunes only rows older than 7 days and keeps unreadable ones', () => {
    const rows = [
      {key: 'a', loadedAt: ago(20)},
      {key: 'b', loadedAt: ago(7.01)},
      {key: 'c', loadedAt: ago(6.99)},
      {key: 'd', loadedAt: 'not a date'},
      {key: 'e', loadedAt: ago(1)},
    ]
    const {kept, pruned} = splitLegacyRows(rows, NOW)
    expect(pruned.map((r) => r.key)).toEqual(['a', 'b'])
    expect(kept.map((r) => r.key)).toEqual(['c', 'd', 'e'])
  })
})


describe('pruneLegacySlotRows', () => {
  const legacy = () => [
    // Opened 20–25 days ago, freed by the old rule; would chain into a
    // period still running.
    user('auth0|old', {
      subscriptionStatus: 'free',
      stripeCustomerId: 'cus_synthetic',
      usageQuota: {loads: [{key: 'k1', loadedAt: ago(25)}, {key: 'k2', loadedAt: ago(20)}], anonymous: {remote: 2}},
    }),
    user('auth0|mixed', {usageQuota: {loads: [{key: 'k3', loadedAt: ago(9)}, {key: 'k4', loadedAt: ago(2)}]}}),
    user('auth0|fresh', {usageQuota: {loads: [{key: 'k5', loadedAt: ago(3)}]}}),
    user('auth0|none', {}),
  ]

  it('report mode never writes, and counts what apply would do', async () => {
    const tenant = fakeTenant(legacy())
    const before = structuredClone([...tenant.users.values()])
    const out = sink()
    const code = await main([], ENV, {fetchImpl: tenant.fetchImpl, sleep: noSleep, stdout: out, now: NOW})
    expect(code).toBe(0)
    expect(tenant.calls.filter((c) => c.method !== 'GET' && c.path !== '/oauth/token')).toEqual([])
    expect([...tenant.users.values()]).toEqual(before)
    const summary = JSON.parse(out.text().trim().split('\n').pop())
    expect(summary).toMatchObject({
      mode: 'report',
      tenantTotal: 4,
      usersScanned: 4,
      usersWithLoads: 3,
      usersWithRowsToPrune: 2,
      rowsToPrune: 3,
      // 'old' drops from 2 slots to 0 and 'mixed' from 2 to 1: both were at
      // the free limit of 2 and fall below it. 'fresh' keeps its one.
      usersRegainingSlots: 2,
      usersUnblocked: 2,
      usersWritten: 0,
    })
  })

  it('apply removes only rows older than 7 days and leaves the rest of app_metadata as it was', async () => {
    const tenant = fakeTenant(legacy())
    const out = sink()
    const code = await main(['--apply'], ENV, {fetchImpl: tenant.fetchImpl, sleep: noSleep, stdout: out, now: NOW})
    expect(code).toBe(0)
    expect(tenant.users.get('auth0|old').app_metadata).toEqual({
      subscriptionStatus: 'free',
      stripeCustomerId: 'cus_synthetic',
      usageQuota: {loads: [], anonymous: {remote: 2}},
    })
    expect(tenant.users.get('auth0|mixed').app_metadata).toEqual({usageQuota: {loads: [{key: 'k4', loadedAt: ago(2)}]}})
    expect(tenant.users.get('auth0|fresh').app_metadata).toEqual({usageQuota: {loads: [{key: 'k5', loadedAt: ago(3)}]}})
    // Only the two users with something to prune are written.
    expect(tenant.calls.filter((c) => c.method === 'PATCH').map((c) => c.path).sort())
      .toEqual(['/api/v2/users/auth0%7Cmixed', '/api/v2/users/auth0%7Cold'])
    expect(JSON.parse(out.text().trim().split('\n').pop())).toMatchObject({usersWritten: 2, rowsRemoved: 3, usersFailed: 0})
  })

  it('prints no user id, key or email', async () => {
    const tenant = fakeTenant(legacy())
    const out = sink()
    await main(['--apply'], ENV, {fetchImpl: tenant.fetchImpl, sleep: noSleep, stdout: out, now: NOW})
    expect(out.text()).not.toMatch(/auth0\||cus_synthetic|"k\d"/)
  })

  it('pages within a window and splits a window over the search cap, reaching every user once', async () => {
    // 9 users, a cap of 4 and pages of 2: the whole-range window (9) and
    // some halves must split, and every window that fits takes 2+ pages.
    const users = Array.from({length: 9}, (_, i) =>
      user(`auth0|u${i}`, {usageQuota: {loads: [{key: `m${i}`, loadedAt: ago(10)}]}}, 10 + (i * 37)))
    const tenant = fakeTenant(users, {cap: 4})
    const admin = createAuth0Admin({domain: ENV.AUTH0_DOMAIN, clientId: 'x', clientSecret: 'y'},
      {fetchImpl: tenant.fetchImpl, sleep: noSleep})
    const summary = await pruneLegacySlotRows({admin, apply: true, now: NOW, cap: 4, pageSize: 2})
    expect(summary.tenantTotal).toBe(9)
    expect(summary.usersScanned).toBe(9)
    expect(summary.usersWritten).toBe(9)
    for (const u of tenant.users.values()) {
      expect(u.app_metadata.usageQuota.loads).toEqual([])
    }
    // Some search asked for a page past the first.
    expect(tenant.calls.some((c) => c.path === '/api/v2/users' && /(^|&)page=[1-9]/.test(c.query))).toBe(true)
  })

  it('splits a window holding exactly the cap, whose capped total looks like it fits', async () => {
    const users = Array.from({length: 4}, (_, i) =>
      user(`auth0|c${i}`, {usageQuota: {loads: [{key: `m${i}`, loadedAt: ago(10)}]}}, 10 + (i * 37)))
    const tenant = fakeTenant([...users, user('auth0|c4', {}, 300)], {cap: 4})
    const admin = createAuth0Admin({domain: ENV.AUTH0_DOMAIN, clientId: 'x', clientSecret: 'y'},
      {fetchImpl: tenant.fetchImpl, sleep: noSleep})
    const summary = await pruneLegacySlotRows({admin, apply: false, now: NOW, cap: 4, pageSize: 4})
    expect(summary).toMatchObject({tenantTotal: 5, usersScanned: 5, rowsToPrune: 4})
  })

  it('retries a 429 and finishes the walk', async () => {
    // The token grant and then the first search are refused once each.
    const tenant = fakeTenant(legacy(), {statusQueue: [429, 429]})
    const waits = []
    const out = sink()
    const code = await main(['--apply'], ENV, {
      fetchImpl: tenant.fetchImpl,
      sleep: (ms) => {
        waits.push(ms)
        return Promise.resolve()
      },
      stdout: out,
      now: NOW,
    })
    expect(code).toBe(0)
    expect(waits).toEqual([2000, 2000])
    expect(tenant.users.get('auth0|old').app_metadata.usageQuota.loads).toEqual([])
  })

  it('refuses an unknown argument and missing credentials without calling Auth0', async () => {
    const tenant = fakeTenant(legacy())
    expect(await main(['--aply'], ENV, {fetchImpl: tenant.fetchImpl, stdout: sink(), now: NOW})).toBe(2)
    expect(await main(['--apply'], {}, {fetchImpl: tenant.fetchImpl, stdout: sink(), now: NOW})).toBe(2)
    expect(tenant.calls).toEqual([])
  })
})
