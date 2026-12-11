import {uriTransformer} from 'react-markdown'
import {MENTION_MIME, asMention, mentionMarkdown} from '../Bot/chatMentions'
import {REF_SCHEME, refOfLinkUri} from '../../tools/refLinks'


/**
 * Element mentions in the new shell's Notes (design/new/interface-shell.md
 * §2.3, §2.4 and "Follow-up AB", #2488). A selection chip dropped on a
 * note's or a comment's editor, or a new issue started from a chip's menu,
 * writes the chat's mention text, `[Wand-036](ref:g2O2Fr$t4X7Zf8NOew3FLOH)`
 * (Bot/chatMentions.js), into the field at its caret. The editors are plain
 * text fields, so the mention stays that text while it is edited; saved, it
 * is the issue's or comment's Markdown, a link GitHub shows as its label
 * (a `ref:` target is not a web link there), and the hosted Notes panel
 * draws it as the assistant's element chip (NoteContent.jsx with
 * `isHosted`), which selects and frames the element. A ref the model on
 * screen doesn't have (another model, a deleted element) is drawn as the
 * chip's disabled form with its reason, never an error.
 *
 * Only the hosted Notes (`isHosted`) do any of this: the old shell's Notes
 * render and edit as before.
 */


/**
 * Put a mention into a field's text at its caret, replacing what is
 * selected, with a space either side unless one is there.
 *
 * @param {string} text the field's text
 * @param {number|null} start selectionStart, null for none (the end)
 * @param {number|null} end selectionEnd
 * @param {{label: string, ref: string}} mention
 * @return {{text: string, caret: number}} the new text and the caret after
 *   the mention
 */
export function insertMentionText(text, start, end, mention) {
  const source = typeof text === 'string' ? text : ''
  const from = Number.isInteger(start) ? Math.max(0, Math.min(start, source.length)) : source.length
  const to = Number.isInteger(end) ? Math.max(from, Math.min(end, source.length)) : from
  const before = source.substring(0, from)
  const after = source.substring(to)
  const lead = before === '' || /\s$/.test(before) ? '' : ' '
  const trail = after === '' || /^\s/.test(after) ? '' : ' '
  const inserted = `${lead}${mentionMarkdown(mention)}${trail}`
  return {text: `${before}${inserted}${after}`, caret: before.length + inserted.length}
}


/**
 * @param {DataTransfer|null} dataTransfer a drag's
 * @return {boolean} it carries a selection chip's mention
 */
export function isMentionDrag(dataTransfer) {
  return Array.from(dataTransfer?.types ?? []).includes(MENTION_MIME)
}


/**
 * @param {DataTransfer|null} dataTransfer a drop's
 * @return {{label: string, ref: string}|null}
 */
export function mentionOfDrop(dataTransfer) {
  try {
    return asMention(JSON.parse(dataTransfer?.getData(MENTION_MIME) || 'null'))
  } catch {
    return null
  }
}


/**
 * Handlers that let a plain text field take a selection chip's drop: the
 * mention goes in at the field's caret, its insertion point (a textarea
 * gives no way to place a caret under the pointer for a drag of this
 * type), the end if it has none.
 * Any other drag is left to the field and the page.
 *
 * @param {Function} getValue `() => string`, the field's text now
 * @param {Function} setValue `(text) => void`
 * @return {{onDragOver: Function, onDrop: Function}} for the textarea
 */
export function mentionDropHandlers(getValue, setValue) {
  return {
    onDragOver: (event) => {
      if (isMentionDrag(event.dataTransfer)) {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }
    },
    onDrop: (event) => {
      if (!isMentionDrag(event.dataTransfer)) {
        return
      }
      event.preventDefault()
      const mention = mentionOfDrop(event.dataTransfer)
      if (!mention) {
        return
      }
      // A textarea keeps its caret when the drag's press takes focus away
      // (the chip is a button), so the caret is the user's last place in it.
      const field = event.currentTarget
      const {text, caret} = insertMentionText(getValue(), field.selectionStart ?? null, field.selectionEnd ?? null, mention)
      setValue(text)
      // After React writes the value, the caret goes after the mention.
      requestAnimationFrame(() => {
        field.focus()
        field.setSelectionRange?.(caret, caret)
      })
    },
  }
}


/**
 * The hosted Notes' link filter: a well-formed `ref:` mention is kept for
 * its chip, a malformed one dropped (its label shows as text), anything
 * else goes through react-markdown's own filter, as the old shell's Notes do.
 *
 * @param {string} uri
 * @return {string}
 */
export function noteLinkUri(uri) {
  if (typeof uri === 'string' && uri.startsWith(REF_SCHEME)) {
    return refOfLinkUri(uri) === null ? '' : uri
  }
  return uriTransformer(uri)
}


// "Mention in a new issue" requests the hosted issue form hasn't taken yet.
// The chip's menu asks before the form is drawn; the form takes them as it
// mounts, or at once if it is open. Page memory only.
let pending = []
const listeners = new Set()


/**
 * @param {{label: string, ref: string}} mention
 * @return {boolean} false when it isn't a mention
 */
export function requestNoteMention(mention) {
  const valid = asMention(mention)
  if (!valid) {
    return false
  }
  pending = [...pending, valid]
  listeners.forEach((listener) => listener())
  return true
}


/** @return {Array<object>} the requests waiting, which are then forgotten */
export function takeNoteMentionRequests() {
  const taken = pending
  pending = []
  return taken
}


/**
 * @param {Function} listener
 * @return {Function} unsubscribe
 */
export function subscribeNoteMentionRequests(listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}


/** For tests: forget every request. */
export function resetNoteMentionRequests() {
  pending = []
}
