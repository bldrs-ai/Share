/**
 * Sessions with no model yet (the new shell's New, design/new/
 * interface-shell.md "Follow-up Z", #2551): the page-memory list the
 * Sessions drawer and the empty view read, and assistForward.js writes.
 *
 * Nothing here is stored. A session is keyed by its first model
 * (assistSessionKey.js), and one with no model has none, so it has a key of
 * its own kind (`newEmptyAssistSessionKey`) and lives only here until a
 * model joins it, when assistForward.js makes it an ordinary saved chat
 * keyed by that model and drops it from this list. So an empty session left
 * with nothing typed leaves nothing behind, a reload included, and no record
 * written before this change has to be read differently.
 *
 * An entry: `{key, scope, projectId, heldPrompt, conversationId, joinRoute,
 * joinGeneration, backdropRoute}`.
 * - `projectId`: where it is listed, a project's id or null for Recents
 *   (it has no model to be placed by).
 * - `heldPrompt`: text the user sent before any model, held (never sent to
 *   the assistant) until its first model is ready; null for none.
 * - `conversationId`: its chat's, so a return to it shows the same chat.
 * - `joinRoute`: the model being opened into it (modelIdentity), or null.
 * - `joinGeneration`: assistForward.js's model generation when `joinRoute`
 *   was set (null with no `joinRoute`). Only a model the store gets after
 *   that joins, so a model that finished loading before the open (the one
 *   left on screen, still loading when New was pressed) never does.
 * - `backdropRoute`: the model left on screen behind the empty view when it
 *   was shown, which never joins it on its own.
 *
 * What it holds stays on the device, in memory: none of it goes to
 * analytics or Sentry.
 */


let entries = []
const listeners = new Set()


/**
 * The list, as an external store for `useSyncExternalStore`: `get` returns
 * the same array until a change, a new one after.
 */
export const assistEmptySessionList = {
  get: () => entries,
  /**
   * @param {Function} cb
   * @return {Function} unsubscribe
   */
  subscribe: (cb) => {
    listeners.add(cb)
    return () => {
      listeners.delete(cb)
    }
  },
}


/** @param {Array<object>} next */
function publish(next) {
  entries = next
  listeners.forEach((cb) => cb())
}


/**
 * @param {?string} key
 * @return {?object} its entry, or null
 */
export function readEmptyAssistSession(key) {
  return entries.find((entry) => entry.key === key) ?? null
}


/**
 * Add an entry, newest first.
 *
 * @param {object} entry
 */
export function putEmptyAssistSession(entry) {
  publish([entry, ...entries.filter((e) => e.key !== entry.key)])
}


/**
 * @param {string} key
 * @param {object} patch fields to change
 */
export function updateEmptyAssistSession(key, patch) {
  if (!readEmptyAssistSession(key)) {
    return
  }
  publish(entries.map((entry) => (entry.key === key ? {...entry, ...patch} : entry)))
}


/**
 * @param {string} key
 * @return {?object} the entry dropped, or null
 */
export function dropEmptyAssistSession(key) {
  const entry = readEmptyAssistSession(key)
  if (entry) {
    publish(entries.filter((e) => e.key !== key))
  }
  return entry
}


/** For tests, and assistForward.js's reset: forget them all. */
export function resetEmptyAssistSessions() {
  publish([])
}
