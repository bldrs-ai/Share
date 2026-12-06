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
 * next. Page memory only: never stored, never sent, never reported. BotChat
 * clears it on send and on New chat by setting it to ''.
 */


const drafts = new Map()


/**
 * @param {object} session
 * @param {?string} session.modelRoute the model's identity, or null with no model
 * @param {string} session.scope from assistSessionKey.js `assistScope`
 * @return {string} the draft's key
 */
export function assistDraftKey({modelRoute, scope}) {
  // JSON, so no route or scope can be read as another pair.
  return JSON.stringify([scope, modelRoute ?? null])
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
