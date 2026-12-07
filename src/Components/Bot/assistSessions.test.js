import {
  assistActiveSessionKey,
  assistScope,
  assistSessionKey,
  assistSessionRowKey,
  assistStorageKeys,
  isAssistLogKey,
  newAssistSessionId,
  parseAssistSessionKey,
} from './assistSessionKey'
import {
  activeAssistSession,
  assistSessionList,
  forgetAssistSession,
  listAssistSessions,
  noteAssistSession,
  readAssistSessionRow,
  resetAssistSessionMemory,
  setActiveAssistSession,
  sweepAssistSessions,
} from './assistSessions'


/* eslint-disable no-magic-numbers */
const A = 'https://bldrs.ai/a.ifc'
const B = 'https://bldrs.ai/b.ifc'
const NOW = Date.parse('2026-12-06T12:00:00.000Z')
const LATER = NOW + 60000
const noAdopt = () => undefined


/**
 * @param {number} updatedAt
 * @param {string} summary
 * @param {string} [path]
 * @return {object} a row's fields
 */
function fields(updatedAt, summary, path) {
  return {summary, updatedAt, expiresAt: updatedAt + 3600000, ...(path ? {path} : {})}
}


describe('Bot/assistSessions', () => {
  beforeEach(() => {
    localStorage.clear()
    resetAssistSessionMemory()
  })


  describe('keys', () => {
    it('gives a saved chat a third key part, read back and found by the log sweep; the lock is not a log', () => {
      const first = assistSessionKey({modelRoute: A, scope: 'anonymous'})
      const id = newAssistSessionId()
      const other = assistSessionKey({modelRoute: A, scope: 'anonymous', sessionId: id})
      expect(other).not.toBe(first)
      expect(other.startsWith(first)).toBe(true)
      expect(isAssistLogKey(first)).toBe(true)
      expect(isAssistLogKey(other)).toBe(true)
      expect(isAssistLogKey(assistStorageKeys(first).lock)).toBe(false)
      expect(isAssistLogKey(assistStorageKeys(other).lock)).toBe(false)
      expect(parseAssistSessionKey(first)).toEqual({scope: 'anonymous', modelRoute: A, sessionId: null})
      expect(parseAssistSessionKey(other)).toEqual({scope: 'anonymous', modelRoute: A, sessionId: id})
      // The index's own keys are never taken for logs.
      expect(isAssistLogKey(assistSessionRowKey(other))).toBe(false)
      expect(isAssistLogKey(assistActiveSessionKey({scope: 'anonymous', modelRoute: A}))).toBe(false)
    })

    it('refuses a session id it didn\'t make', () => {
      expect(() => assistSessionKey({modelRoute: A, scope: 'anonymous', sessionId: 'forward'})).toThrow(TypeError)
      expect(() => assistSessionKey({modelRoute: A, scope: 'anonymous', sessionId: 's-x|y'})).toThrow(TypeError)
    })
  })


  it('lists a scope\'s saved chats newest first, with their labels, models and routes', () => {
    const one = assistSessionKey({modelRoute: A, scope: 'anonymous'})
    const two = assistSessionKey({modelRoute: B, scope: 'anonymous'})
    const three = assistSessionKey({modelRoute: A, scope: 'anonymous', sessionId: newAssistSessionId()})
    noteAssistSession(one, fields(NOW, 'first', '/share/v/p/a.ifc'))
    noteAssistSession(two, fields(NOW + 2, 'second'))
    noteAssistSession(three, fields(NOW + 1, 'You: third'))
    const rows = listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW})
    expect(rows.map((row) => row.summary)).toEqual(['second', 'You: third', 'first'])
    expect(rows[2]).toEqual({key: one, modelRoute: A, path: '/share/v/p/a.ifc', summary: 'first', updatedAt: NOW})
    expect(rows[0].path).toBeNull()
  })

  it('keeps a row\'s path when a later write doesn\'t know it, and drops the row of a chat with no label', () => {
    const key = assistSessionKey({modelRoute: A, scope: 'anonymous'})
    noteAssistSession(key, fields(NOW, 'hello', '/share/v/p/a.ifc'))
    noteAssistSession(key, fields(NOW + 5, 'hello again'))
    expect(readAssistSessionRow(key)).toMatchObject({summary: 'hello again', path: '/share/v/p/a.ifc'})
    noteAssistSession(key, {summary: null, updatedAt: NOW, expiresAt: NOW})
    expect(readAssistSessionRow(key)).toBeNull()
    expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW})).toEqual([])
  })

  it('keeps sign-in scopes apart', () => {
    const user = assistScope({isAuthenticated: true, userSub: 'github|1'})
    noteAssistSession(assistSessionKey({modelRoute: A, scope: 'anonymous'}), fields(NOW, 'signed out'))
    noteAssistSession(assistSessionKey({modelRoute: A, scope: user}), fields(NOW, 'signed in'))
    expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW}).map((r) => r.summary))
      .toEqual(['signed out'])
    expect(listAssistSessions({scope: user, adopt: noAdopt}, {now: () => NOW}).map((r) => r.summary))
      .toEqual(['signed in'])
  })

  it('leaves out, and removes, rows past their log\'s expiry and unreadable rows', () => {
    const key = assistSessionKey({modelRoute: A, scope: 'anonymous'})
    noteAssistSession(key, {summary: 'old', updatedAt: NOW - 10, expiresAt: NOW - 1})
    const corrupt = assistSessionRowKey(assistSessionKey({modelRoute: B, scope: 'anonymous'}))
    localStorage.setItem(corrupt, '{not json')
    expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW})).toEqual([])
    expect(localStorage.getItem(assistSessionRowKey(key))).toBeNull()
    expect(localStorage.getItem(corrupt)).toBeNull()
  })

  it('adopts every log of the scope that has no row, and only those (the migration)', () => {
    const legacy = assistSessionKey({modelRoute: A, scope: 'anonymous'})
    const listed = assistSessionKey({modelRoute: B, scope: 'anonymous'})
    const elsewhere = assistSessionKey({modelRoute: A, scope: 'user-1234abcd'})
    localStorage.setItem(legacy, '{}')
    localStorage.setItem(listed, '{}')
    localStorage.setItem(elsewhere, '{}')
    noteAssistSession(listed, fields(NOW, 'listed'))
    const adopted = []
    listAssistSessions({scope: 'anonymous', adopt: (key) => {
      adopted.push(key)
      noteAssistSession(key, fields(NOW + 1, 'adopted'))
    }}, {now: () => NOW})
    expect(adopted).toEqual([legacy])
    expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW}).map((r) => r.summary))
      .toEqual(['adopted', 'listed'])
  })

  it('points each model at its active chat, its first one without a pointer', () => {
    const first = assistSessionKey({modelRoute: A, scope: 'anonymous'})
    const other = assistSessionKey({modelRoute: A, scope: 'anonymous', sessionId: newAssistSessionId()})
    expect(activeAssistSession({scope: 'anonymous', modelRoute: A})).toBe(first)
    setActiveAssistSession(other)
    expect(activeAssistSession({scope: 'anonymous', modelRoute: A})).toBe(other)
    // Another model, and another scope on the same model, have their own.
    expect(activeAssistSession({scope: 'anonymous', modelRoute: B})).toBe(assistSessionKey({modelRoute: B, scope: 'anonymous'}))
    expect(activeAssistSession({scope: 'user-1234abcd', modelRoute: A}))
      .toBe(assistSessionKey({modelRoute: A, scope: 'user-1234abcd'}))
  })

  it('forgets a chat\'s row, and its model\'s pointer only when it names it', () => {
    const first = assistSessionKey({modelRoute: A, scope: 'anonymous'})
    const other = assistSessionKey({modelRoute: A, scope: 'anonymous', sessionId: newAssistSessionId()})
    noteAssistSession(first, fields(NOW, 'first'))
    noteAssistSession(other, fields(NOW, 'other'))
    setActiveAssistSession(other)
    forgetAssistSession(first)
    expect(readAssistSessionRow(first)).toBeNull()
    expect(activeAssistSession({scope: 'anonymous', modelRoute: A})).toBe(other)
    forgetAssistSession(other)
    expect(activeAssistSession({scope: 'anonymous', modelRoute: A})).toBe(first)
  })

  it('tells its readers when it changes', () => {
    const seen = jest.fn()
    const unsubscribe = assistSessionList.subscribe(seen)
    const before = assistSessionList.get()
    noteAssistSession(assistSessionKey({modelRoute: A, scope: 'anonymous'}), fields(NOW, 'x'))
    expect(seen).toHaveBeenCalled()
    expect(assistSessionList.get()).not.toBe(before)
    unsubscribe()
  })

  it('keeps this page\'s rows and pointers in memory when storage refuses writes', () => {
    const full = {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => undefined,
    }
    const key = assistSessionKey({modelRoute: A, scope: 'anonymous', sessionId: newAssistSessionId()})
    expect(() => noteAssistSession(key, fields(NOW, 'kept'), {storage: full})).not.toThrow()
    expect(() => setActiveAssistSession(key, {storage: full})).not.toThrow()
    expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {storage: full, now: () => NOW}).map((r) => r.summary))
      .toEqual(['kept'])
    expect(activeAssistSession({scope: 'anonymous', modelRoute: A}, {storage: full})).toBe(key)
    // No storage at all reads the same way.
    expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {storage: null, now: () => LATER}).map((r) => r.summary))
      .toEqual(['kept'])
  })

  // Once storage refuses writes, what this page wrote is in memory while the
  // value before it may still be in storage: reads take memory's (#2496
  // review). Storage that also refuses removals keeps the old value, so only
  // reading memory first gets this right there.
  it.each([
    ['refuses writes', false],
    ['refuses writes and removals', true],
  ])('reads what this page last wrote once storage %s, not the value before it', (_name, isRemoveBlocked) => {
    let isFull = false
    const items = new Map()
    const fills = {
      get length() {
        return items.size
      },
      key: (i) => [...items.keys()][i] ?? null,
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => {
        if (isFull) {
          throw new Error('QuotaExceededError')
        }
        items.set(key, String(value))
      },
      removeItem: (key) => {
        if (isFull && isRemoveBlocked) {
          throw new Error('SecurityError')
        }
        items.delete(key)
      },
    }
    const first = assistSessionKey({modelRoute: A, scope: 'anonymous'})
    const other = assistSessionKey({modelRoute: A, scope: 'anonymous', sessionId: newAssistSessionId()})
    noteAssistSession(first, fields(NOW, 'before'), {storage: fills})
    setActiveAssistSession(first, {storage: fills})
    isFull = true
    noteAssistSession(first, fields(NOW + 1, 'after'), {storage: fills})
    setActiveAssistSession(other, {storage: fills})
    expect(readAssistSessionRow(first, {storage: fills})).toMatchObject({summary: 'after'})
    expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {storage: fills, now: () => NOW}).map((r) => r.summary))
      .toEqual(['after'])
    expect(activeAssistSession({scope: 'anonymous', modelRoute: A}, {storage: fills})).toBe(other)
    // Where removals land, the stale values are out of storage too, for
    // another tab or a reload: the row is adopted again, the pointer is the first chat.
    expect(items.has(assistSessionRowKey(first))).toBe(isRemoveBlocked)
    expect(items.has(assistActiveSessionKey({scope: 'anonymous', modelRoute: A}))).toBe(isRemoveBlocked)
  })

  it('a sweep removes rows and pointers whose log has gone, and keeps the rest', () => {
    const gone = assistSessionKey({modelRoute: A, scope: 'anonymous'})
    const kept = assistSessionKey({modelRoute: B, scope: 'anonymous'})
    localStorage.setItem(kept, '{}')
    noteAssistSession(gone, fields(NOW, 'gone'))
    noteAssistSession(kept, fields(NOW, 'kept'))
    setActiveAssistSession(gone)
    expect(sweepAssistSessions()).toBe(2)
    expect(readAssistSessionRow(gone)).toBeNull()
    expect(readAssistSessionRow(kept)).toMatchObject({summary: 'kept'})
    expect(localStorage.getItem(assistActiveSessionKey({scope: 'anonymous', modelRoute: A}))).toBeNull()
  })
})
