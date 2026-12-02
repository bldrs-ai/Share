import {
  VISITOR_ID_PATTERN,
  VISITOR_KEY,
  VISITOR_OFF,
  forgetVisitorIdUnderGpc,
  hasGlobalPrivacyControl,
  isValidVisitorId,
  isVisitorCountingOn,
  isVisitorIdShape,
  setVisitorCounting,
  visitorId,
  visitorIdExpiryS,
} from './visitorId'


/* eslint-disable no-magic-numbers */
const NOW_MS = Date.UTC(2026, 11, 1, 12)
const NOW_S = NOW_MS / 1000
const DAY_S = 86400
const HOST = 'bldrs.ai'
// 2025-11-01 12:00 UTC: the 13-month anniversary of which is NOW_MS.
const THIRTEEN_MONTHS_AGO_S = Date.UTC(2025, 10, 1, 12) / 1000


/** @return {object} a Storage-like map, so each test starts empty */
function memoryStorage() {
  const data = new Map()
  return {
    getItem: jest.fn((k) => (data.has(k) ? data.get(k) : null)),
    setItem: jest.fn((k, v) => data.set(k, String(v))),
    removeItem: jest.fn((k) => data.delete(k)),
    data,
  }
}


/**
 * @param {number} word the random word the draw returns
 * @return {object} a crypto stand-in
 */
function fixedCrypto(word) {
  return {getRandomValues: (arr) => {
    arr[0] = word
    return arr
  }}
}


describe('privacy/visitorId', () => {
  describe('visitorId', () => {
    it('draws one id in GA\'s web client-id shape, stamped with the draw time, and stores it', () => {
      const storage = memoryStorage()
      const id = visitorId({storage, nav: {}, cryptoApi: fixedCrypto(42), nowMs: NOW_MS, hostname: HOST})
      expect(id).toBe(`42.${NOW_S}`)
      expect(id).toMatch(VISITOR_ID_PATTERN)
      expect(storage.data.get(VISITOR_KEY)).toBe(id)
    })

    it('reuses a held id without re-stamping it, so a visit never extends its life', () => {
      const storage = memoryStorage()
      const first = visitorId({storage, nav: {}, cryptoApi: fixedCrypto(7), nowMs: NOW_MS, hostname: HOST})
      storage.setItem.mockClear()
      const later = visitorId({storage, nav: {}, cryptoApi: fixedCrypto(8), nowMs: NOW_MS + (300 * DAY_S * 1000), hostname: HOST})
      expect(later).toBe(first)
      expect(storage.setItem).not.toHaveBeenCalled()
    })

    it('replaces an id past 13 months with an unrelated one', () => {
      const storage = memoryStorage()
      storage.setItem(VISITOR_KEY, `7.${THIRTEEN_MONTHS_AGO_S}`)
      const id = visitorId({storage, nav: {}, cryptoApi: fixedCrypto(99), nowMs: NOW_MS, hostname: HOST})
      expect(id).toBe(`99.${NOW_S}`)
      expect(storage.data.get(VISITOR_KEY)).toBe(id)
    })

    it('replaces anything that isn\'t an id', () => {
      const storage = memoryStorage()
      storage.setItem(VISITOR_KEY, 'garbage')
      expect(visitorId({storage, nav: {}, cryptoApi: fixedCrypto(3), nowMs: NOW_MS, hostname: HOST})).toBe(`3.${NOW_S}`)
    })

    it('is null and draws nothing after the visitor turned counting off', () => {
      const storage = memoryStorage()
      setVisitorCounting(false, {storage})
      storage.setItem.mockClear()
      expect(visitorId({storage, nav: {}, cryptoApi: fixedCrypto(1), nowMs: NOW_MS, hostname: HOST})).toBeNull()
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(storage.data.get(VISITOR_KEY)).toBe(VISITOR_OFF)
    })

    it('under Global Privacy Control, is null, draws nothing, and deletes a held id', () => {
      const storage = memoryStorage()
      storage.setItem(VISITOR_KEY, `5.${NOW_S - DAY_S}`)
      storage.setItem.mockClear()
      expect(visitorId({storage, nav: {globalPrivacyControl: true}, cryptoApi: fixedCrypto(1), nowMs: NOW_MS, hostname: HOST})).toBeNull()
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(storage.data.has(VISITOR_KEY)).toBe(false)
    })

    // codex on #2414: localStorage is per origin, so an opt-out on the apex
    // can't reach www. No id is kept on the alias, so the apex's covers all.
    it.each([
      ['www.bldrs.ai'],
      ['deploy-preview-2414--bldrs-share-prod.netlify.app'],
      ['localhost'],
    ])('on %s, keeps no id and deletes a held one; bldrs.ai draws as usual', (hostname) => {
      const storage = memoryStorage()
      storage.setItem(VISITOR_KEY, `5.${NOW_S - DAY_S}`)
      expect(visitorId({storage, nav: {}, cryptoApi: fixedCrypto(1), nowMs: NOW_MS, hostname})).toBeNull()
      expect(storage.data.has(VISITOR_KEY)).toBe(false)
      expect(visitorId({storage, nav: {}, cryptoApi: fixedCrypto(1), nowMs: NOW_MS, hostname: HOST})).toBe(`1.${NOW_S}`)
    })

    it('is null where storage throws (a private window, blocked site data)', () => {
      const throwing = {getItem: () => {
        throw new Error('SecurityError')
      }, setItem: jest.fn(), removeItem: jest.fn()}
      expect(visitorId({storage: throwing, nav: {}, cryptoApi: fixedCrypto(1), nowMs: NOW_MS, hostname: HOST})).toBeNull()
      expect(throwing.setItem).not.toHaveBeenCalled()
    })

    it('is null, not a throw, when the write fails (quota)', () => {
      const storage = memoryStorage()
      storage.setItem.mockImplementation(() => {
        throw new Error('QuotaExceededError')
      })
      expect(visitorId({storage, nav: {}, cryptoApi: fixedCrypto(1), nowMs: NOW_MS, hostname: HOST})).toBeNull()
    })
  })

  describe('the switch', () => {
    it('reads on by default, off once turned off, and on again after', () => {
      const storage = memoryStorage()
      expect(isVisitorCountingOn({storage, nav: {}})).toBe(true)
      expect(setVisitorCounting(false, {storage})).toBe(true)
      expect(isVisitorCountingOn({storage, nav: {}})).toBe(false)
      expect(setVisitorCounting(true, {storage})).toBe(true)
      expect(isVisitorCountingOn({storage, nav: {}})).toBe(true)
      expect(storage.data.has(VISITOR_KEY)).toBe(false)
    })

    it('turning off deletes the held id; turning back on draws an unrelated one', () => {
      const storage = memoryStorage()
      const before = visitorId({storage, nav: {}, cryptoApi: fixedCrypto(11), nowMs: NOW_MS, hostname: HOST})
      setVisitorCounting(false, {storage})
      expect(storage.data.get(VISITOR_KEY)).toBe(VISITOR_OFF)
      setVisitorCounting(true, {storage})
      const after = visitorId({storage, nav: {}, cryptoApi: fixedCrypto(12), nowMs: NOW_MS + 1000, hostname: HOST})
      expect(after).not.toBe(before)
    })

    it('reads off under Global Privacy Control, whatever is stored', () => {
      expect(isVisitorCountingOn({storage: memoryStorage(), nav: {globalPrivacyControl: true}})).toBe(false)
      expect(hasGlobalPrivacyControl({globalPrivacyControl: false})).toBe(false)
      expect(hasGlobalPrivacyControl(undefined)).toBe(false)
    })

    it('can\'t store a choice where storage throws', () => {
      const throwing = {getItem: () => {
        throw new Error('SecurityError')
      }}
      expect(setVisitorCounting(false, {storage: throwing})).toBe(false)
      expect(isVisitorCountingOn({storage: throwing, nav: {}})).toBe(true)
    })
  })

  // codex on #2414: a load that sends no report must still clear a held id.
  describe('forgetVisitorIdUnderGpc', () => {
    it('deletes a held id under GPC, with no report involved', () => {
      const storage = memoryStorage()
      storage.setItem(VISITOR_KEY, `5.${NOW_S - DAY_S}`)
      expect(forgetVisitorIdUnderGpc({storage, nav: {globalPrivacyControl: true}})).toBe(true)
      expect(storage.data.has(VISITOR_KEY)).toBe(false)
    })

    it('leaves the id without GPC, and leaves the visitor\'s own off in place', () => {
      const storage = memoryStorage()
      storage.setItem(VISITOR_KEY, `5.${NOW_S - DAY_S}`)
      expect(forgetVisitorIdUnderGpc({storage, nav: {}})).toBe(false)
      expect(storage.data.has(VISITOR_KEY)).toBe(true)
      storage.setItem(VISITOR_KEY, VISITOR_OFF)
      expect(forgetVisitorIdUnderGpc({storage, nav: {globalPrivacyControl: true}})).toBe(false)
      expect(storage.data.get(VISITOR_KEY)).toBe(VISITOR_OFF)
    })

    it('reading the switch under GPC clears a held id too', () => {
      const storage = memoryStorage()
      storage.setItem(VISITOR_KEY, `5.${NOW_S - DAY_S}`)
      expect(isVisitorCountingOn({storage, nav: {globalPrivacyControl: true}})).toBe(false)
      expect(storage.data.has(VISITOR_KEY)).toBe(false)
    })
  })

  // codex on #2414: the 13-month calendar anniversary, not a day count.
  describe('visitorIdExpiryS', () => {
    const at = (y, m, d) => Date.UTC(y, m, d, 9, 30, 15) / 1000
    it.each([
      ['1 February 2025, a short month away', at(2025, 1, 1), at(2026, 2, 1)],
      ['15 June 2025', at(2025, 5, 15), at(2026, 6, 15)],
      ['31 January 2025: February has no 31st, so its last day', at(2025, 0, 31), at(2026, 1, 28)],
      ['31 January 2027: into a leap February', at(2027, 0, 31), at(2028, 1, 29)],
      ['1 December 2025, across the year end', at(2025, 11, 1), at(2027, 0, 1)],
    ])('%s', (_, drawnS, expected) => {
      expect(visitorIdExpiryS(drawnS)).toBe(expected)
    })

    it('an id drawn 1 February is out of force on 1 March a year later, not days after', () => {
      const drawnS = at(2025, 1, 1)
      expect(isValidVisitorId(`1.${drawnS}`, (at(2026, 2, 1) - 1) * 1000)).toBe(true)
      expect(isValidVisitorId(`1.${drawnS}`, at(2026, 2, 1) * 1000)).toBe(false)
    })
  })

  describe('checks the functions use', () => {
    it.each([
      ['a fresh id', `1.${NOW_S}`, true, true],
      ['13 months less a second', `1.${THIRTEEN_MONTHS_AGO_S + 1}`, true, true],
      ['13 months to the second', `1.${THIRTEEN_MONTHS_AGO_S}`, true, false],
      ['a day ahead of the clock', `1.${NOW_S + DAY_S}`, true, true],
      ['days ahead of the clock', `1.${NOW_S + (2 * DAY_S)}`, true, false],
      ['a first word over uint32', `4294967296.${NOW_S}`, false, false],
      ['a third part', `1.2.${NOW_S}`, false, false],
      ['a number', 1.5, false, false],
      ['the off marker', VISITOR_OFF, false, false],
    ])('%s: shape %s, in force %s', (_, id, shape, valid) => {
      expect(isVisitorIdShape(id)).toBe(shape)
      expect(isValidVisitorId(id, NOW_MS)).toBe(valid)
    })
  })
})
