import {
  UNSEEN_NEVER,
  UNSEEN_NEW,
  UNSEEN_NONE,
  UNSEEN_MAX_IDS,
  readUnseenMarker,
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
  it('is never seen without a marker, or with one of another shape', () => {
    expect(unseenState(LIST, null)).toEqual({kind: UNSEEN_NEVER})
    expect(unseenState(LIST, {v: 2, ids: 'c'})).toEqual({kind: UNSEEN_NEVER})
    // The first version's shape (a day and that day's ids), never shipped.
    expect(unseenState(LIST, {v: 1, day: '2026-03-03', ids: ['c']})).toEqual({kind: UNSEEN_NEVER})
  })

  it('counts the items listed since the visit', () => {
    const marker = unseenMarker(LIST.slice(2))
    expect(marker).toEqual({v: 2, ids: ['a']})
    expect(unseenState(LIST, marker)).toEqual({kind: UNSEEN_NEW, count: 2})
  })

  it('is nothing new right after a visit', () => {
    expect(unseenState(LIST, unseenMarker(LIST))).toEqual({kind: UNSEEN_NONE})
  })

  it('counts a backdated item that landed after the visit', () => {
    // #2608 review: a post's date is what its author typed, not when it
    // went live. The visit saw A (dated D) and B (D-10); C lands later,
    // dated D-5, and must be counted.
    const marker = unseenMarker([item('A', '2026-03-20'), item('B', '2026-03-10')])
    const later = [item('A', '2026-03-20'), item('C', '2026-03-15'), item('B', '2026-03-10')]
    expect(unseenState(later, marker)).toEqual({kind: UNSEEN_NEW, count: 1})
  })

  it('counts an item published later on the day of the visit', () => {
    const later = [item('d', '2026-03-03'), ...LIST]
    expect(unseenState(later, unseenMarker(LIST))).toEqual({kind: UNSEEN_NEW, count: 1})
  })

  it('drops an unpublished item out of the count', () => {
    const withoutC = [item('f', '2026-04-04'), ...LIST.slice(1)]
    expect(unseenState(withoutC, unseenMarker(LIST))).toEqual({kind: UNSEEN_NEW, count: 1})
    expect(unseenState(LIST.slice(1), unseenMarker(LIST))).toEqual({kind: UNSEEN_NONE})
  })

  it('keeps and counts only the newest UNSEEN_MAX_IDS items, in any order', () => {
    const dated = (n) => `2026-01-01T${String(n).padStart(6, '0')}`
    // Oldest first, so the cut must sort and not take the first ones.
    const many = Array.from({length: UNSEEN_MAX_IDS + 5}, (_, n) => item(`p${n}`, dated(n)))
    const marker = unseenMarker(many)
    expect(marker.ids).toHaveLength(UNSEEN_MAX_IDS)
    expect(marker.ids).toContain(`p${UNSEEN_MAX_IDS + 4}`)
    expect(marker.ids).not.toContain('p0')
    // The five oldest, past the cap, are neither kept nor counted.
    expect(unseenState(many, marker)).toEqual({kind: UNSEEN_NONE})
    expect(unseenState([...many, item('new', dated(UNSEEN_MAX_IDS + 5))], marker)).toEqual({kind: UNSEEN_NEW, count: 1})
  })

  it('shows nothing for an empty list, seen or not', () => {
    expect(unseenState([], null)).toEqual({kind: UNSEEN_NONE})
    expect(unseenState([], unseenMarker(LIST))).toEqual({kind: UNSEEN_NONE})
  })

  it('writes and reads a marker under the channel key, with no date or time', () => {
    const storage = memoryStorage()
    writeUnseenMarker('news', LIST, storage)
    const raw = storage.getItem(unseenStorageKey('news'))
    expect(JSON.parse(raw)).toEqual({v: 2, ids: ['c', 'b', 'a']})
    expect(raw).not.toMatch(/\d{4}-\d{2}/)
    expect(readUnseenMarker('news', storage)).toEqual({v: 2, ids: ['c', 'b', 'a']})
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
})
