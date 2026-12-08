import {v4 as uuid} from 'uuid'


/**
 * The storage key of the assistant's local session log (assistLog.js), and
 * every key derived from it. THE ONE PLACE these strings are built: the log
 * and its Web Lock take their names from here, so a new input (below)
 * changes them together and nothing reads or writes a hand-built key.
 *
 * What a session is keyed by today:
 *  - `modelRoute`: the model the conversation is about, as the route's
 *    identity (`routes/modelIdentity.ts`: the download URL, which leaves out
 *    the element path, so selecting an element is the same session). A
 *    paused turn resumes only on the model it was asked about.
 *  - `scope`: whose credits it was asked under ({@link assistScope}), so a
 *    sign-in change maps to a different session, and the old one is cleared
 *    rather than shown to whoever signs in next.
 *
 *  - `sessionId` (optional): which of the model's saved chats this is
 *    (interface-shell.md "Follow-up E": under the new shell a model has many
 *    saved chats, one of them active). The chat a model had before sessions
 *    existed, and the one a model gets until the user starts another, has
 *    none: its key is the two-part key it always had, so nothing is moved
 *    and the old shell keeps writing exactly the key it wrote before. A new
 *    one is {@link newAssistSessionId}'s, a third part.
 *
 * More inputs will come as the workspace's sessions land
 * (design/new/workspace-sessions.md §4: its project, several models), and
 * they go here, as fields of the one object this takes.
 *
 * The saved chats' index (assistSessions.js) keeps its rows and each
 * model's active-chat pointer under keys built here too, with their own
 * prefix, so the log sweep never takes one for a log.
 *
 * The key stays on the device (localStorage). It names a model's URL, which
 * for a private model is private: never send a key to analytics or Sentry.
 */


/** Every log key this module builds starts with this, so a sweep can find them all. */
export const ASSIST_SESSION_KEY_PREFIX = 'bldrs.assist.session.v1|'

/**
 * The saved chats' index keys (assistSessions.js) start with this: a row per
 * saved chat, and a model's active-chat pointer. Not the log prefix, so
 * nothing that sweeps logs can mistake them for one.
 */
export const ASSIST_SESSION_INDEX_PREFIX = 'bldrs.assist.chats.v1|'

const SEPARATOR = '|'
const ROW = 'row'
const ACTIVE = 'active'
// A session id: `s-` and a UUID. Never `forward`, the lock's suffix, so a
// two-part key's lock name can't read as a three-part log key.
const SESSION_ID_RE = /^s-[0-9a-f-]+$/


/**
 * The key of a session with no model yet (the new shell's New,
 * interface-shell.md "Follow-up Z", #2551). Not a log key and never a
 * storage key: such a session lives in page memory only
 * (assistEmptySessions.js) until its first model joins, and is then keyed by
 * that model like every other session ({@link assistSessionKey}). Its own
 * prefix, so neither the log sweep nor the index can take one for theirs.
 */
export const ASSIST_EMPTY_SESSION_PREFIX = 'bldrs.assist.empty|'


/** @return {string} a new key for a session with no model, {@link ASSIST_EMPTY_SESSION_PREFIX}'s */
export function newEmptyAssistSessionKey() {
  return `${ASSIST_EMPTY_SESSION_PREFIX}e-${uuid()}`
}


/**
 * @param {*} key
 * @return {boolean} whether it names a session with no model ({@link newEmptyAssistSessionKey})
 */
export function isEmptyAssistSessionKey(key) {
  return typeof key === 'string' && key.startsWith(ASSIST_EMPTY_SESSION_PREFIX)
}


/**
 * @return {string} the id of a new saved chat, for {@link assistSessionKey}'s `sessionId`
 */
export function newAssistSessionId() {
  return `s-${uuid()}`
}


/**
 * @param {object} inputs
 * @param {string} inputs.modelRoute the model's identity (modelIdentity of the route)
 * @param {string} inputs.scope from {@link assistScope}
 * @param {?string} [inputs.sessionId] from {@link newAssistSessionId}; none
 *   for the model's first chat, whose key is the two-part key it always had
 * @return {string} the session's log key
 * @throws {TypeError} when an input is missing or not a string: a key built
 *   from `undefined` would silently share one session across models
 */
export function assistSessionKey({modelRoute, scope, sessionId = null}) {
  for (const [name, value] of [['modelRoute', modelRoute], ['scope', scope]]) {
    if (typeof value !== 'string' || value === '') {
      throw new TypeError(`assistSessionKey: ${name} is required`)
    }
  }
  if (sessionId !== null && !(typeof sessionId === 'string' && SESSION_ID_RE.test(sessionId))) {
    throw new TypeError('assistSessionKey: sessionId is not one newAssistSessionId made')
  }
  // Encoded, so no input can contain the separator and two different inputs
  // can't build one key.
  const key = `${ASSIST_SESSION_KEY_PREFIX}${encodeURIComponent(scope)}${SEPARATOR}${encodeURIComponent(modelRoute)}`
  return sessionId === null ? key : `${key}${SEPARATOR}${sessionId}`
}


/**
 * @param {string} sessionKey from {@link assistSessionKey}
 * @return {?{scope: string, modelRoute: string, sessionId: ?string}} its
 *   inputs, or null when it isn't a log key
 */
export function parseAssistSessionKey(sessionKey) {
  if (!isAssistLogKey(sessionKey)) {
    return null
  }
  const [scope, modelRoute, sessionId = null] = sessionKey.slice(ASSIST_SESSION_KEY_PREFIX.length).split(SEPARATOR)
  try {
    return {scope: decodeURIComponent(scope), modelRoute: decodeURIComponent(modelRoute), sessionId}
  } catch {
    return null
  }
}


/**
 * @param {string} sessionKey from {@link assistSessionKey}
 * @return {{log: string, lock: string}} the storage key of the log, and the
 *   Web Lock name for forwarding (not a storage key)
 */
export function assistStorageKeys(sessionKey) {
  return {
    log: sessionKey,
    lock: `${sessionKey}${SEPARATOR}forward`,
  }
}


/**
 * @param {string} storageKey any localStorage key
 * @return {boolean} whether it is a session log: a model's first chat (two
 *   parts) or another saved chat of it (a third, its session id)
 */
export function isAssistLogKey(storageKey) {
  if (typeof storageKey !== 'string' || !storageKey.startsWith(ASSIST_SESSION_KEY_PREFIX)) {
    return false
  }
  const parts = storageKey.slice(ASSIST_SESSION_KEY_PREFIX.length).split(SEPARATOR)
  return parts.length === 2 || (parts.length === 3 && SESSION_ID_RE.test(parts[2]))
}


/**
 * @param {string} scope from {@link assistScope}
 * @return {string} the prefix of every index row of this scope's saved chats
 */
export function assistSessionRowPrefix(scope) {
  return `${ASSIST_SESSION_INDEX_PREFIX}${ROW}${SEPARATOR}${encodeURIComponent(scope)}${SEPARATOR}`
}


/**
 * @param {string} sessionKey a log key from {@link assistSessionKey}
 * @return {string} the storage key of its row in the saved chats' index
 * @throws {TypeError} when it isn't a log key
 */
export function assistSessionRowKey(sessionKey) {
  const parsed = parseAssistSessionKey(sessionKey)
  if (!parsed) {
    throw new TypeError('assistSessionRowKey: not a session key')
  }
  return `${assistSessionRowPrefix(parsed.scope)}${encodeURIComponent(sessionKey)}`
}


/**
 * @param {object} inputs
 * @param {string} inputs.scope
 * @param {string} inputs.modelRoute
 * @return {string} the storage key of the model's active-chat pointer
 */
export function assistActiveSessionKey({scope, modelRoute}) {
  const parts = [ACTIVE, encodeURIComponent(scope), encodeURIComponent(modelRoute)]
  return `${ASSIST_SESSION_INDEX_PREFIX}${parts.join(SEPARATOR)}`
}


/**
 * Whose session this is: 'anonymous' signed out, else the signed-in user, as
 * a short hash of their Auth0 `sub` (enough to tell two accounts on one
 * browser apart; not a secret, and the raw id never lands in storage).
 *
 * @param {object} auth
 * @param {boolean} auth.isAuthenticated
 * @param {?string} [auth.userSub] Auth0's `user.sub`
 * @return {string}
 */
export function assistScope({isAuthenticated, userSub}) {
  if (!isAuthenticated) {
    return 'anonymous'
  }
  return `user-${fnv1a(String(userSub ?? ''))}`
}


/**
 * FNV-1a, 32-bit, as hex.
 *
 * @param {string} text
 * @return {string}
 */
function fnv1a(text) {
  /* eslint-disable no-magic-numbers -- the FNV-1a offset basis and prime */
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
  /* eslint-enable no-magic-numbers */
}
