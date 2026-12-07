/**
 * The message typed in the assistant's input and not sent yet, kept outside
 * BotChat so it survives the panel closing (design/new/interface-shell.md
 * Slice 7, "As built": a draft survives a close). BotChat unmounts whenever
 * it is closed: the new shell's chat by Escape, its Close, the bld chip or a
 * phone sheet replaced by another; the old shell's drawer the same way.
 *
 * Keyed by the session BotChat attaches (assistForward.js
 * `attachAssistSession`: the model route and whose credits), so a draft
 * typed about one model is not offered on another, nor to whoever signs in
 * next; and by the saved chat on screen (the new shell's sessions,
 * assistForward.js `assistCurrentSession`), so each saved chat has its own,
 * the same on every model of a session of several.
 * Page memory only: never stored, never sent, never reported. BotChat
 * clears it on send and on New chat by setting it to ''.
 */


const drafts = new Map()


/**
 * @param {object} session
 * @param {?string} session.modelRoute the model's identity, or null with no model
 * @param {string} session.scope from assistSessionKey.js `assistScope`
 * @param {?string} [session.sessionKey] the saved chat on screen (its log
 *   key), or null before the chat is attached to that model
 * @return {string} the draft's key
 */
export function assistDraftKey({modelRoute, scope, sessionKey = null}) {
  // JSON, so no route, scope or chat can be read as another. With a saved
  // chat, the chat alone: a session of several models (interface-shell.md
  // "Follow-up F") has one draft on each of them. Its key already names its
  // sign-in and first model, so with the flag off, where every model has
  // its one chat, a draft stays per model and sign-in, as before.
  return JSON.stringify(sessionKey ? [sessionKey] : [scope, modelRoute ?? null, null])
}


/**
 * @param {string} key from {@link assistDraftKey}
 * @return {string} the draft, or '' when there is none
 */
export function readAssistDraft(key) {
  return drafts.get(key) ?? ''
}


/**
 * @param {string} key from {@link assistDraftKey}
 * @param {string} text the input's text; '' forgets the draft
 */
export function writeAssistDraft(key, text) {
  if (text) {
    drafts.set(key, text)
  } else {
    drafts.delete(key)
  }
}


/** For tests: forget every draft. */
export function resetAssistDrafts() {
  drafts.clear()
}
