import {
  UNSEEN_NEVER,
  UNSEEN_NEW,
  UNSEEN_NONE,
  readUnseenMarker,
  unseenDay,
  unseenMarker,
  unseenState,
  unseenStorageKey,
  writeUnseenMarker,
} from './unseen'


// Synthetic lists, newest first, as /news.json gives them.
const item = (id, date) => ({id, date})
const LIST = [
  item('c', '2026-03-03'),
  item('b', '2026-02-02'),
  item('a', '2026-01-01'),
]


/** @return {Storage} an in-memory stand-in for localStorage */
function memoryStorage() {
  const values = new Map()
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }
}


/** @return {Storage} a storage that throws on every call, as a blocked one does */
function throwingStorage() {
  const fail = () => {
    throw new Error('SecurityError')
  }
  return {getItem: fail, setItem: fail, removeItem: fail}
}


describe('utils/unseen', () => {
  it('is never seen without a marker', () => {
    expect(unseenState(LIST, null)).toEqual({kind: UNSEEN_NEVER})
    expect(unseenState(LIST, {v: 1, day: 'yesterday', ids: []})).toEqual({kind: UNSEEN_NEVER})
  })

  it('counts the items published since the visit', () => {
    const marker = unseenMarker(LIST.slice(2), '2026-01-01')
    expect(marker).toEqual({v: 1, day: '2026-01-01', ids: ['a']})
    expect(unseenState(LIST, marker)).toEqual({kind: UNSEEN_NEW, count: 2})
  })

  it('is nothing new right after a visit', () => {
    expect(unseenState(LIST, unseenMarker(LIST, '2026-03-03'))).toEqual({kind: UNSEEN_NONE})
  })

  it('counts an item published later on the day of the visit', () => {
    // The visit saw 'c' on 2026-03-03; 'd' was published that same day
    // afterwards. A compare of days alone would call it seen.
    const marker = unseenMarker(LIST, '2026-03-03')
    const later = [item('d', '2026-03-03'), ...LIST]
    expect(unseenState(later, marker)).toEqual({kind: UNSEEN_NEW, count: 1})
  })

  it('keeps every item of the newest day in the marker', () => {
    const sameDay = [item('e', '2026-03-03'), ...LIST]
    expect(unseenMarker(sameDay, '2026-03-04').ids).toEqual(['e', 'c'])
    expect(unseenState(sameDay, unseenMarker(sameDay, '2026-03-04'))).toEqual({kind: UNSEEN_NONE})
  })

  it('falls back to the visit day when the seen item was unpublished', () => {
    const marker = unseenMarker(LIST, '2026-03-05')
    const withoutC = [item('f', '2026-04-04'), item('g', '2026-03-05'), ...LIST.slice(1)]
    // 'g' is dated the visit's day and so reads as seen; 'f' is after it.
    expect(unseenState(withoutC, marker)).toEqual({kind: UNSEEN_NEW, count: 1})
  })

  it('shows nothing for an empty list, seen or not', () => {
    expect(unseenState([], null)).toEqual({kind: UNSEEN_NONE})
    expect(unseenState([], unseenMarker(LIST, '2026-03-03'))).toEqual({kind: UNSEEN_NONE})
  })

  it('writes and reads a marker under the channel key, at day precision', () => {
    const storage = memoryStorage()
    writeUnseenMarker('news', LIST, storage, new Date('2026-03-04T23:59:58.123Z'))
    const raw = storage.getItem(unseenStorageKey('news'))
    expect(JSON.parse(raw)).toEqual({v: 1, day: '2026-03-04', ids: ['c']})
    expect(raw).not.toMatch(/\d{2}:\d{2}/)
    expect(readUnseenMarker('news', storage)).toEqual({v: 1, day: '2026-03-04', ids: ['c']})
    expect(readUnseenMarker('chats', storage)).toBeNull()
    expect(unseenStorageKey('news')).toBe('bldrs:unseen:news')
  })

  it('reads a storage that throws, or a garbled item, as never seen and does not throw', () => {
    expect(() => writeUnseenMarker('news', LIST, throwingStorage())).not.toThrow()
    expect(readUnseenMarker('news', throwingStorage())).toBeNull()
    const storage = memoryStorage()
    storage.setItem(unseenStorageKey('news'), '{not json')
    expect(readUnseenMarker('news', storage)).toBeNull()
    expect(unseenState(LIST, readUnseenMarker('news', storage))).toEqual({kind: UNSEEN_NEVER})
  })

  it('falls back when reaching localStorage itself throws', () => {
    // A browser that blocks site data throws SecurityError from the
    // `localStorage` getter, before any call on it (#2608 review).
    const getter = jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    })
    try {
      expect(readUnseenMarker('news')).toBeNull()
      expect(() => writeUnseenMarker('news', LIST)).not.toThrow()
      expect(getter).toHaveBeenCalled()
    } finally {
      getter.mockRestore()
    }
  })

  it('takes the day in UTC', () => {
    expect(unseenDay(new Date('2026-12-14T00:30:00Z'))).toBe('2026-12-14')
  })
})
