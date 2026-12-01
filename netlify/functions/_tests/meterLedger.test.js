/*
 * Tests for the anonymous metering ledger's races (_lib/meterLedger.js):
 * the network's day bucket is counted before the token's record, so a use
 * the token then doesn't count must give the network its count back.
 */
import {anonRecordKey, ipBucketKey, recordUse} from '../_lib/meterLedger.js'
import {PERIOD_MS} from '../../../src/quota/period.js'
import {createFakeBlobs} from './fakeBlobs.js'


const START = Date.parse('2030-03-01T00:00:00.000Z')
const PERIOD = {start: START, end: START + PERIOD_MS}
const BUCKET = {key: ipBucketKey('2030-03-02', 'net-hash'), limit: 20}


/**
 * @param {object} fake
 * @return {number} the network bucket's count
 */
function networkCount(fake) {
  const entry = fake.data.get([...fake.data.keys()].find((path) => path.endsWith(BUCKET.key)))
  return entry ? JSON.parse(entry.body).count : 0
}


/**
 * @param {object} store
 * @param {string} anonId
 * @param {string} digest
 * @return {Promise<object>}
 */
function use(store, anonId, digest) {
  return recordUse(store, {anonId, period: PERIOD, feature: 'remote_load', digest, limit: 2, ipBucket: BUCKET})
}


describe('meterLedger network bucket', () => {
  it('counts the network once when several tabs open the same new model together', async () => {
    const fake = createFakeBlobs({delayMs: 1})
    const results = await Promise.all([1, 2, 3, 4].map(() => use(fake.store, 'a1', 'm1')))
    expect(results.filter((r) => r.allowed && !r.alreadyCounted)).toHaveLength(1)
    expect(networkCount(fake)).toBe(1)
    expect(fake.data.has([...fake.data.keys()].find((path) => path.endsWith(anonRecordKey('a1', PERIOD))))).toBe(true)
  })

  it('gives the network back the uses that lost the race to the token\'s limit', async () => {
    const fake = createFakeBlobs({delayMs: 1})
    const results = await Promise.all(['m1', 'm2', 'm3', 'm4'].map((digest) => use(fake.store, 'a2', digest)))
    expect(results.filter((r) => r.allowed)).toHaveLength(2)
    expect(networkCount(fake)).toBe(2)
  })

  it('still counts every distinct counted use', async () => {
    const fake = createFakeBlobs({delayMs: 1})
    await use(fake.store, 'a3', 'm1')
    await use(fake.store, 'a4', 'm1')
    await use(fake.store, 'a4', 'm1')
    expect(networkCount(fake)).toBe(2)
  })
})
