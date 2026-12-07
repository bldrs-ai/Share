import {
  ASSIST_SESSION_INDEX_PREFIX,
  assistActiveSessionKey,
  assistSessionKey,
  assistSessionRowKey,
  assistSessionRowPrefix,
  isAssistLogKey,
  parseAssistSessionKey,
} from './assistSessionKey'


/**
 * The saved chats' index (design/new/interface-shell.md "Follow-up E",
 * #2494): what the new shell's Sessions drawer lists without parsing every
 * conversation log, and which of a model's saved chats is its active one.
 *
 * Under `?feature=shell2` a session is, for now, a saved chat: one
 * assistant conversation about one model, its log in assistLog.js under a
 * key from assistSessionKey.js. A model can have many; one of them is its
 * active chat, the one the bld chat shows when the model is on screen. This
 * is a first, small step toward the session document of
 * design/new/workspace-sessions.md (`WorkspaceSession`), and deliberately
 * not named after it: no project, no several models, no op logs.
 *
 * ## Shape
 *
 * One localStorage item per saved chat and one per model with an active
 * pointer, never one shared blob, so two tabs on the same model can't lose
 * each other's chats: each tab writes only its own rows, and the worst a
 * race does is the last writer winning on one row or one pointer.
 *
 *   row:     `bldrs.assist.chats.v1|row|<scope>|<log key>` →
 *            {v: 1, key, modelRoute, path, summary, updatedAt, expiresAt}
 *   pointer: `bldrs.assist.chats.v1|active|<scope>|<modelRoute>` →
 *            {v: 1, key, at}
 *
 * - `key` is the chat's log key; `modelRoute` the model's identity
 *   (routes/modelIdentity.ts), which the log key also holds.
 * - `path` is the model's route as WorkspaceSlice's model rows keep it
 *   (`useRecordOpenedModel#currentModelPathOf`), so a row can open its
 *   model the way the drawer's model rows do. Null until the chat has been
 *   seen with its model on screen (a chat from before sessions existed).
 * - `summary` is the row's label, chatState.js#sessionSummary of the chat,
 *   written by assistForward.js as the chat changes. A chat with no label
 *   (no messages) has no row and is not listed.
 * - `updatedAt` / `expiresAt` are the log's (assistLog.js#expiresAt): a row
 *   lives exactly as long as its log, LOG_MAX_AGE_MS after its last write.
 *
 * A model with no pointer, or whose pointer names a log that has gone,
 * shows its first chat: the two-part key every model had before sessions
 * (assistSessionKey.js). That is also what the old shell always shows, so a
 * user with the flag off never writes a pointer through this module; the
 * old shell's New chat clears that one chat in place, as before.
 *
 * ## The migration
 *
 * A conversation log with no row (one written before this index existed,
 * or a row lost to a full storage) is adopted the first time the scope's
 * chats are listed: its row is written from the log itself, through the
 * `adopt` callback the caller gives (assistForward.js, which knows how a
 * log reads as a chat). Nothing is moved or rewritten, so every log keeps
 * its key and `isAssistLogKey` and the log sweep find it as before.
 *
 * ## Storage failing
 *
 * As assistLog.js: every read and write is guarded, and with no storage
 * (blocked, full) the rows and pointers this page writes live in its
 * memory, so the drawer still lists this page's chats and a switch still
 * works; a reload forgets them. Unreadable entries are dropped. Nothing is
 * reported anywhere: a full or blocked storage is the browser's limit, not
 * something to fix (interface-shell.md "Follow-up E", Reported Conditions).
 *
 * ## Privacy
 *
 * Rows hold the chat's label (the user's or the model's words), the model's
 * URL and route, all of which stay on the device. Nothing here is sent to
 * analytics, Sentry or the console.
 */


export const ASSIST_SESSION_INDEX_VERSION = 1


/**
 * @return {?Storage} localStorage, or null when the page may not use it
 */
function defaultStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}


// Rows and pointers this page couldn't store, by storage key: the fallback
// with no storage. A later successful write of the same key drops its entry.
const memory = new Map()
const listeners = new Set()
let version = 0
let listeningForOtherTabs = false


/**
 * The index, as an external store for `useSyncExternalStore`: `get` is a
 * count that moves on every change this page makes and every change another
 * tab makes (the `storage` event), so a reader re-lists then.
 */
export const assistSessionList = {
  get: () => version,
  /**
   * @param {Function} cb
   * @return {Function} unsubscribe
   */
  subscribe: (cb) => {
    listeners.add(cb)
    listenForOtherTabs()
    return () => {
      listeners.delete(cb)
    }
  },
}


/** Tell readers the index changed. */
function changed() {
  version++
  listeners.forEach((cb) => cb())
}


/** Another tab's row or pointer write moves the count here too. */
function listenForOtherTabs() {
  if (listeningForOtherTabs || typeof window === 'undefined') {
    return
  }
  listeningForOtherTabs = true
  window.addEventListener('storage', (event) => {
    // A cleared storage has no key; a log's change can add or drop a chat.
    if (event.key === null || event.key.startsWith(ASSIST_SESSION_INDEX_PREFIX) || isAssistLogKey(event.key)) {
      changed()
    }
  })
}


/**
 * @param {?Storage} storage
 * @param {string} key
 * @return {*} the parsed JSON under it, or null. Memory's first: an entry is
 *   in memory only while its last write failed (a write that lands deletes
 *   it), so storage may still hold the value before it (#2496 review).
 */
function readJson(storage, key) {
  if (memory.has(key)) {
    return memory.get(key)
  }
  let raw = null
  if (storage) {
    try {
      raw = storage.getItem(key)
    } catch {
      raw = null
    }
  }
  if (raw === null) {
    return memory.get(key) ?? null
  }
  try {
    return JSON.parse(raw)
  } catch {
    remove(storage, key)
    return null
  }
}


/**
 * @param {?Storage} storage
 * @param {string} key
 * @param {object} value
 */
function writeJson(storage, key, value) {
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify(value))
      memory.delete(key)
      return
    } catch {
      // Full or blocked: this page keeps it (the header's "Storage failing").
      // The value before it, if storage holds one, is taken out, so another
      // tab or a reload doesn't read it as current: a row missing is adopted
      // again from its log, a pointer missing means the model's first chat.
      // A removal frees space, so it lands where the write didn't.
      try {
        storage.removeItem(key)
      } catch {
        // Blocked outright: the old value stays for other pages; this page reads memory's.
      }
    }
  }
  memory.set(key, value)
}


/**
 * @param {?Storage} storage
 * @param {string} key
 */
function remove(storage, key) {
  memory.delete(key)
  if (storage) {
    try {
      storage.removeItem(key)
    } catch {
      // ignore
    }
  }
}


/**
 * @param {*} row what was stored
 * @param {string} key the log key it should name
 * @return {boolean} whether it is a well-formed row of that log
 */
function isRow(row, key) {
  return Boolean(row) && row.v === ASSIST_SESSION_INDEX_VERSION && row.key === key &&
    typeof row.modelRoute === 'string' && typeof row.summary === 'string' && row.summary !== '' &&
    Number.isFinite(row.updatedAt) && Number.isFinite(row.expiresAt) &&
    (row.path === null || typeof row.path === 'string')
}


/**
 * @param {string} sessionKey a log key
 * @param {object} [deps]
 * @param {?Storage} [deps.storage]
 * @return {?object} its row, or null
 */
export function readAssistSessionRow(sessionKey, {storage = defaultStorage()} = {}) {
  const rowKey = assistSessionRowKey(sessionKey)
  const row = readJson(storage, rowKey)
  return isRow(row, sessionKey) ? row : null
}


/**
 * Write a saved chat's row, or drop it when the chat has no label (it has
 * no messages: not listed). Fields not given keep the stored row's: a chat
 * whose model isn't on screen keeps the `path` it was last seen with.
 *
 * @param {string} sessionKey the chat's log key
 * @param {object} fields
 * @param {?string} fields.summary chatState.js#sessionSummary of the chat; null drops the row
 * @param {number} fields.updatedAt the log's
 * @param {number} fields.expiresAt the log's (assistLog.js#expiresAt)
 * @param {?string} [fields.path] the model's route, when its model is on screen
 * @param {object} [deps]
 * @param {?Storage} [deps.storage]
 */
export function noteAssistSession(sessionKey, {summary, updatedAt, expiresAt, path}, {storage = defaultStorage()} = {}) {
  const parsed = parseAssistSessionKey(sessionKey)
  if (!parsed) {
    return
  }
  const rowKey = assistSessionRowKey(sessionKey)
  if (typeof summary !== 'string' || summary === '') {
    if (readJson(storage, rowKey) !== null) {
      remove(storage, rowKey)
      changed()
    }
    return
  }
  const before = readAssistSessionRow(sessionKey, {storage})
  const row = {
    v: ASSIST_SESSION_INDEX_VERSION,
    key: sessionKey,
    modelRoute: parsed.modelRoute,
    path: typeof path === 'string' && path !== '' ? path : (before?.path ?? null),
    summary,
    updatedAt,
    expiresAt,
  }
  if (before && JSON.stringify(before) === JSON.stringify(row)) {
    return
  }
  writeJson(storage, rowKey, row)
  changed()
}


/**
 * Forget a saved chat's row, and its model's pointer if it names it. The
 * log itself is the caller's to clear (assistForward.js, which may hold it open).
 *
 * @param {string} sessionKey
 * @param {object} [deps]
 * @param {?Storage} [deps.storage]
 */
export function forgetAssistSession(sessionKey, {storage = defaultStorage()} = {}) {
  const parsed = parseAssistSessionKey(sessionKey)
  if (!parsed) {
    return
  }
  remove(storage, assistSessionRowKey(sessionKey))
  const pointerKey = assistActiveSessionKey(parsed)
  if (readJson(storage, pointerKey)?.key === sessionKey) {
    remove(storage, pointerKey)
  }
  changed()
}


/**
 * @param {object} inputs
 * @param {string} inputs.scope
 * @param {string} inputs.modelRoute
 * @param {object} [deps]
 * @param {?Storage} [deps.storage]
 * @return {string} the log key of the model's active chat: its pointer's,
 *   else its first chat's (the two-part key)
 */
export function activeAssistSession({scope, modelRoute}, {storage = defaultStorage()} = {}) {
  const pointer = readJson(storage, assistActiveSessionKey({scope, modelRoute}))
  const key = pointer?.v === ASSIST_SESSION_INDEX_VERSION ? pointer.key : null
  const parsed = key ? parseAssistSessionKey(key) : null
  if (parsed && parsed.scope === scope && parsed.modelRoute === modelRoute) {
    return key
  }
  return assistSessionKey({modelRoute, scope})
}


/**
 * Make a saved chat its model's active one: what the bld chat shows when
 * that model is on screen, from now on and after a reload.
 *
 * @param {string} sessionKey
 * @param {object} [deps]
 * @param {?Storage} [deps.storage]
 * @param {Function} [deps.now]
 */
export function setActiveAssistSession(sessionKey, {storage = defaultStorage(), now = Date.now} = {}) {
  const parsed = parseAssistSessionKey(sessionKey)
  if (!parsed) {
    return
  }
  writeJson(storage, assistActiveSessionKey(parsed), {v: ASSIST_SESSION_INDEX_VERSION, key: sessionKey, at: now()})
  changed()
}


/**
 * Every saved chat of a sign-in scope, newest first: the rows whose logs
 * haven't expired, after adopting any log that has no row yet (the header's
 * "The migration").
 *
 * @param {object} inputs
 * @param {string} inputs.scope from assistSessionKey.js assistScope
 * @param {Function} inputs.adopt `(logKey) => void`: write the row of a log
 *   that has none (assistForward.js reads the log and calls noteAssistSession)
 * @param {object} [deps]
 * @param {?Storage} [deps.storage]
 * @param {Function} [deps.now]
 * @return {Array<object>} rows `{key, modelRoute, path, summary, updatedAt}`
 */
export function listAssistSessions({scope, adopt}, {storage = defaultStorage(), now = Date.now} = {}) {
  const prefix = assistSessionRowPrefix(scope)
  const before = allKeys(storage)
  for (const key of before) {
    if (isAssistLogKey(key) && parseAssistSessionKey(key)?.scope === scope &&
        !before.has(assistSessionRowKey(key))) {
      adopt(key)
    }
  }
  const rows = []
  const nowMs = now()
  for (const rowKey of allKeys(storage)) {
    if (!rowKey.startsWith(prefix)) {
      continue
    }
    const row = readJson(storage, rowKey)
    let logKey = null
    try {
      logKey = decodeURIComponent(rowKey.slice(prefix.length))
    } catch {
      logKey = null
    }
    if (!logKey || !isRow(row, logKey) || row.expiresAt <= nowMs) {
      // Unreadable, or its log has expired with it (assistLog.js
      // LOG_MAX_AGE_MS): the log sweep takes the log, and this the row.
      remove(storage, rowKey)
      continue
    }
    rows.push({key: row.key, modelRoute: row.modelRoute, path: row.path, summary: row.summary, updatedAt: row.updatedAt})
  }
  return rows.sort((a, b) => b.updatedAt - a.updatedAt)
}


/**
 * @param {?Storage} storage
 * @return {Set<string>} every key in storage and in this page's memory fallback
 */
function allKeys(storage) {
  const keys = new Set(memory.keys())
  if (storage) {
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i)
        if (typeof key === 'string') {
          keys.add(key)
        }
      }
    } catch {
      // Storage went away mid-read: what was read, and memory, is listed.
    }
  }
  return keys
}


/**
 * Remove the rows whose log has gone (expired and swept, cleared by another
 * tab, or cleared with the site's data), and the pointers that name one.
 * Run with the log sweep, once per page.
 *
 * @param {object} [deps]
 * @param {?Storage} [deps.storage]
 * @return {number} how many entries were removed
 */
export function sweepAssistSessions({storage = defaultStorage()} = {}) {
  if (!storage) {
    return 0
  }
  let removed = 0
  try {
    const keys = []
    for (let i = 0; i < storage.length; i++) {
      keys.push(storage.key(i))
    }
    const present = new Set(keys)
    for (const key of keys) {
      if (typeof key !== 'string' || !key.startsWith(ASSIST_SESSION_INDEX_PREFIX)) {
        continue
      }
      let named = null
      try {
        named = JSON.parse(storage.getItem(key))?.key ?? null
      } catch {
        named = null
      }
      if (!isAssistLogKey(named) || !present.has(named)) {
        storage.removeItem(key)
        removed++
      }
    }
  } catch {
    // Storage went away mid-sweep: the rest waits for the next load.
  }
  if (removed > 0) {
    changed()
  }
  return removed
}


/** For tests: forget this page's memory fallback. */
export function resetAssistSessionMemory() {
  memory.clear()
}
