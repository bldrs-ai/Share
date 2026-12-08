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
  assistSessionHolds,
  assistSessionList,
  assistSessionModels,
  forgetAssistSession,
  listAssistSessions,
  noteAssistSession,
  noteAssistSessionModelPath,
  readAssistSessionRow,
  resetAssistSessionMemory,
  sessionChangedAt,
  sessionOrderTime,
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
    expect(rows[2]).toEqual({
      key: one, modelRoute: A, path: '/share/v/p/a.ifc', summary: 'first', updatedAt: NOW, changedAt: NOW,
      // Its first model, from its key and the path written with it.
      models: [{modelRoute: A, path: '/share/v/p/a.ifc'}], lastModelRoute: A,
    })
    expect(rows[0].path).toBeNull()
  })

  it('keeps a row\'s path when a later write doesn\'t know it, and keeps the row of a chat with no label', () => {
    const key = assistSessionKey({modelRoute: A, scope: 'anonymous'})
    noteAssistSession(key, fields(NOW, 'hello', '/share/v/p/a.ifc'))
    noteAssistSession(key, fields(NOW + 5, 'hello again'))
    expect(readAssistSessionRow(key)).toMatchObject({summary: 'hello again', path: '/share/v/p/a.ifc'})
    // An empty chat keeps its row (Follow-up F): it may already hold models
    // and a project, and the drawer lists it while it is on screen.
    noteAssistSession(key, {summary: null, updatedAt: NOW, expiresAt: NOW + 10})
    expect(readAssistSessionRow(key)).toMatchObject({summary: null, path: '/share/v/p/a.ifc'})
    expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW}).map((row) => row.summary))
      .toEqual([null])
  })

  describe('the order: when a session changed (Follow-up O, #2520)', () => {
    const key = assistSessionKey({modelRoute: A, scope: 'anonymous'})
    const LOOK = LATER + 60000
    // A stored session, last changed at NOW, then written again at LOOK.
    const seeded = () => {
      noteAssistSession(key, {...fields(NOW, 'first', '/share/v/p/a.ifc'), modelRoute: A}, {now: () => NOW})
    }
    const changedAt = () => readAssistSessionRow(key).changedAt
    const again = (extra = {}) => noteAssistSession(key, {...fields(NOW, 'first'), ...extra}, {now: () => LOOK})

    it('a new session is listed by its log\'s time: New at the top, an adopted chat keeps its age', () => {
      noteAssistSession(key, fields(NOW, null), {now: () => LOOK})
      expect(changedAt()).toBe(NOW)
    })

    it('a message sent or a reply received (a log write) is a change', () => {
      seeded()
      noteAssistSession(key, fields(LATER, 'first'), {now: () => LOOK})
      expect(changedAt()).toBe(LOOK)
    })

    it('a new label is a change', () => {
      seeded()
      again({summary: 'renamed'})
      expect(changedAt()).toBe(LOOK)
    })

    it('a model joining (Add model) is a change', () => {
      seeded()
      again({modelRoute: B, path: '/share/v/p/b.ifc'})
      expect(changedAt()).toBe(LOOK)
      expect(readAssistSessionRow(key).models.map((m) => m.modelRoute)).toEqual([A, B])
    })

    it('a model leaving is a change', () => {
      const before = {key, updatedAt: NOW, summary: 's', models: [{modelRoute: A, path: null}, {modelRoute: B, path: null}]}
      const next = {...before, models: [{modelRoute: A, path: null}]}
      expect(sessionChangedAt(before, next, LOOK)).toBe(LOOK)
    })

    it('a move to a project, and back to Recents, is a change', () => {
      seeded()
      again({projectId: 'p1'})
      expect(changedAt()).toBe(LOOK)
      noteAssistSession(key, {...fields(NOW, 'first'), projectId: null}, {now: () => LOOK + 1})
      expect(changedAt()).toBe(LOOK + 1)
    })

    it('opening it, showing another of its models, or a restore is not', () => {
      seeded()
      // Set up: B joined it at NOW (a change, at NOW), so it holds two models.
      noteAssistSession(key, {...fields(NOW, 'first', '/share/v/p/b.ifc'), modelRoute: B}, {now: () => NOW})
      expect(changedAt()).toBe(NOW)
      // Shown again on its first model: only lastModelRoute moves.
      again({modelRoute: A, path: '/share/v/p/a.ifc'})
      expect(readAssistSessionRow(key).lastModelRoute).toBe(A)
      expect(changedAt()).toBe(NOW)
      // A restore notes the row as it was.
      again()
      expect(changedAt()).toBe(NOW)
    })

    it('a model\'s path found later is not', () => {
      noteAssistSession(key, {...fields(NOW, 'first'), modelRoute: A}, {now: () => NOW})
      noteAssistSession(key, {...fields(NOW, 'first'), modelRoute: B}, {now: () => NOW})
      noteAssistSessionModelPath(key, B, '/share/v/p/b.ifc')
      expect(readAssistSessionRow(key).models[1].path).toBe('/share/v/p/b.ifc')
      expect(changedAt()).toBe(NOW)
    })

    it('lists by it, newest change first; a row from before has none and reads as its updatedAt', () => {
      const other = assistSessionKey({modelRoute: B, scope: 'anonymous'})
      noteAssistSession(key, fields(NOW, 'older log, changed later'), {now: () => NOW})
      noteAssistSession(other, fields(LATER, 'newer log'), {now: () => LATER})
      noteAssistSession(key, {...fields(NOW, 'older log, changed later'), projectId: 'p1'}, {now: () => LOOK})
      expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW}).map((row) => row.summary))
        .toEqual(['older log, changed later', 'newer log'])
      expect(sessionOrderTime({updatedAt: NOW})).toBe(NOW)
      expect(sessionOrderTime({updatedAt: NOW, changedAt: LATER})).toBe(LATER)
    })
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

  describe('a session of several models (Follow-up F)', () => {
    const C = 'https://bldrs.ai/c.ifc'
    const shown = (at, modelRoute, path) => ({...fields(at, 'chat'), modelRoute, path})

    it('adds each model shown with it once, in the order they joined, and remembers the last shown', () => {
      const key = assistSessionKey({modelRoute: A, scope: 'anonymous'})
      noteAssistSession(key, shown(NOW, A, '/a'))
      noteAssistSession(key, shown(NOW + 1, B, '/b'))
      noteAssistSession(key, shown(NOW + 2, C, '/c'))
      noteAssistSession(key, shown(NOW + 3, B, '/b2'))
      const row = readAssistSessionRow(key)
      expect(assistSessionModels(row)).toEqual([
        {modelRoute: A, path: '/a'}, {modelRoute: B, path: '/b2'}, {modelRoute: C, path: '/c'},
      ])
      expect(row.lastModelRoute).toBe(B)
      // The first model's path stays the row's `path`, as #2494 read it.
      expect(row.path).toBe('/a')
      // A write with no model on screen (the chat changed elsewhere) keeps them.
      noteAssistSession(key, fields(NOW + 4, 'later'))
      expect(readAssistSessionRow(key)).toMatchObject({lastModelRoute: B, summary: 'later'})
      expect(assistSessionModels(readAssistSessionRow(key))).toHaveLength(3)
      expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW})[0])
        .toMatchObject({lastModelRoute: B, models: assistSessionModels(row)})
    })

    it('a row from before reads as its one model', () => {
      const key = assistSessionKey({modelRoute: A, scope: 'anonymous'})
      localStorage.setItem(assistSessionRowKey(key), JSON.stringify({
        v: 1, key, modelRoute: A, path: '/a', summary: 'old', updatedAt: NOW, expiresAt: LATER,
      }))
      const row = readAssistSessionRow(key)
      expect(assistSessionModels(row)).toEqual([{modelRoute: A, path: '/a'}])
      expect(assistSessionHolds(row, A)).toBe(true)
      expect(assistSessionHolds(row, B)).toBe(false)
    })

    it('a model in several sessions: its pointer names any of them, and only one that holds it', () => {
      const first = assistSessionKey({modelRoute: A, scope: 'anonymous'})
      const other = assistSessionKey({modelRoute: B, scope: 'anonymous', sessionId: newAssistSessionId()})
      noteAssistSession(first, shown(NOW, A, '/a'))
      noteAssistSession(first, shown(NOW, B, '/b'))
      noteAssistSession(other, shown(NOW, B, '/b'))
      setActiveAssistSession(first, {modelRoute: B})
      expect(activeAssistSession({scope: 'anonymous', modelRoute: B})).toBe(first)
      setActiveAssistSession(other, {modelRoute: B})
      expect(activeAssistSession({scope: 'anonymous', modelRoute: B})).toBe(other)
      // A pointer naming a session that doesn't hold the model is ignored.
      setActiveAssistSession(other, {modelRoute: C})
      expect(activeAssistSession({scope: 'anonymous', modelRoute: C}))
        .toBe(assistSessionKey({modelRoute: C, scope: 'anonymous'}))
    })

    it('forgetting a session drops every pointer naming it, and leaves another session\'s', () => {
      const first = assistSessionKey({modelRoute: A, scope: 'anonymous'})
      const other = assistSessionKey({modelRoute: C, scope: 'anonymous'})
      noteAssistSession(first, shown(NOW, A, '/a'))
      noteAssistSession(first, shown(NOW, B, '/b'))
      noteAssistSession(other, shown(NOW, C, '/c'))
      setActiveAssistSession(first, {modelRoute: A})
      setActiveAssistSession(first, {modelRoute: B})
      setActiveAssistSession(other, {modelRoute: C})
      forgetAssistSession(first)
      expect(localStorage.getItem(assistActiveSessionKey({scope: 'anonymous', modelRoute: A}))).toBeNull()
      expect(localStorage.getItem(assistActiveSessionKey({scope: 'anonymous', modelRoute: B}))).toBeNull()
      expect(activeAssistSession({scope: 'anonymous', modelRoute: C})).toBe(other)
    })

    it('stores a project on a move, keeps it on later writes, and null means Recents', () => {
      const key = assistSessionKey({modelRoute: A, scope: 'anonymous'})
      noteAssistSession(key, fields(NOW, 'chat'))
      expect(Object.prototype.hasOwnProperty.call(readAssistSessionRow(key), 'projectId')).toBe(false)
      noteAssistSession(key, {...fields(NOW, 'chat'), projectId: 'p1'})
      noteAssistSession(key, fields(NOW + 1, 'chat again'))
      expect(readAssistSessionRow(key).projectId).toBe('p1')
      noteAssistSession(key, {...fields(NOW + 2, 'chat again'), projectId: null})
      expect(readAssistSessionRow(key).projectId).toBeNull()
      expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW})[0].projectId).toBeNull()
    })
  })

  // Follow-up W (#2547): archiving only hides a session in the drawer.
  describe('archived', () => {
    it('stores archived on the row, keeps it on later writes, and an unarchive drops the field', () => {
      const key = assistSessionKey({modelRoute: A, scope: 'anonymous'})
      noteAssistSession(key, {...fields(NOW, 'chat'), projectId: 'p1'})
      noteAssistSession(key, {...fields(NOW, 'chat'), archived: true})
      expect(readAssistSessionRow(key).archived).toBe(true)
      // Nothing else on the row changes: its project stays.
      expect(readAssistSessionRow(key).projectId).toBe('p1')
      noteAssistSession(key, fields(NOW + 1, 'chat again'))
      expect(readAssistSessionRow(key).archived).toBe(true)
      expect(listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW})[0].archived).toBe(true)
      noteAssistSession(key, {...fields(NOW + 1, 'chat again'), archived: false})
      expect(Object.prototype.hasOwnProperty.call(readAssistSessionRow(key), 'archived')).toBe(false)
      expect(Object.prototype.hasOwnProperty.call(
        listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW})[0], 'archived')).toBe(false)
    })

    it('a row written before reads as not archived, and is still listed', () => {
      const key = assistSessionKey({modelRoute: A, scope: 'anonymous'})
      localStorage.setItem(assistSessionRowKey(key), JSON.stringify({
        v: 1, key, modelRoute: A, path: null, summary: 'old chat', updatedAt: NOW, expiresAt: NOW + 3600000,
      }))
      const [row] = listAssistSessions({scope: 'anonymous', adopt: noAdopt}, {now: () => NOW})
      expect(row.key).toBe(key)
      expect(row.archived).toBeUndefined()
      // A malformed flag makes the row unreadable, as any malformed field does.
      localStorage.setItem(assistSessionRowKey(key), JSON.stringify({
        v: 1, key, modelRoute: A, path: null, summary: 'old chat', updatedAt: NOW, expiresAt: NOW + 3600000,
        archived: 'yes',
      }))
      expect(readAssistSessionRow(key)).toBeNull()
    })

    it('archiving and unarchiving keep the session\'s place in the order', () => {
      const key = assistSessionKey({modelRoute: A, scope: 'anonymous'})
      noteAssistSession(key, fields(NOW, 'chat'), {now: () => NOW})
      noteAssistSession(key, {...fields(NOW, 'chat'), archived: true}, {now: () => LATER})
      expect(sessionOrderTime(readAssistSessionRow(key))).toBe(NOW)
      noteAssistSession(key, {...fields(NOW, 'chat'), archived: false}, {now: () => LATER})
      expect(sessionOrderTime(readAssistSessionRow(key))).toBe(NOW)
    })
  })
})
