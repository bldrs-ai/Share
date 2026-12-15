import {REF_SCHEME, refOfLinkUri} from '../../tools/refLinks'


/**
 * Element mentions in the user's own messages (#2498; design/new/
 * interface-shell.md §2.6 and "Follow-up G"). A selection chip dragged into
 * the new shell's composer, or put there by its card's "Mention in chat",
 * becomes an inline chip; in the message text it is written in the syntax
 * the assistant already uses for the elements it names (#1673,
 * tools/refLinks.js): `[Wand-036](ref:g2O2Fr$t4X7Zf8NOew3FLOH)`. So:
 *
 * - The composer's value, its saved draft (assistDraft.js) and the text a
 *   send hands to the assistant are one plain string, as before. Nothing
 *   about drafts, logs or sessions had to learn a new shape.
 * - The assistant reads the mention as the link it would write itself, and
 *   the ref inside is one its tools take (tools/refs.js).
 * - A sent message's mention renders with the assistant's own chip
 *   (RefChip.jsx), which selects and frames the element.
 *
 * Here: the string side (label rules, write, parse) and the requests the
 * card's "Mention in chat" leaves for the composer. The DOM side is
 * mentionDom.js, the composer MentionInput.jsx.
 */


/**
 * The drag's data type. Only this type is set on a selection chip's drag,
 * not `text/plain`, so a drop on any other field (the path search, a note)
 * does nothing, as the owner asked: a drop outside the composer is not a
 * mention.
 */
export const MENTION_MIME = 'application/x-bldrs-element'

/** Longest label a mention carries; the rest is cut with an ellipsis. */
export const MENTION_LABEL_MAX = 80

// One mention in message text: `[label](ref:<ref>)` on one line. The target
// is checked by refOfLinkUri below, so a malformed ref stays text.
const MENTION_LINK = /\[([^\]\n]+)\]\((ref:[^()\s]*)\)/g


/**
 * A mention's label, made safe to sit inside `[…]`: brackets and line
 * breaks become spaces, runs of space collapse, and it is cut at
 * MENTION_LABEL_MAX.
 *
 * @param {string} raw the element's name as the chip shows it
 * @return {string} '' when nothing is left
 */
export function mentionLabel(raw) {
  const clean = String(raw ?? '').replace(/[[\]\r\n]/g, ' ').replace(/\s+/g, ' ').trim()
  return clean.length > MENTION_LABEL_MAX ? `${clean.substring(0, MENTION_LABEL_MAX - 1).trimEnd()}…` : clean
}


/**
 * @param {*} value anything: a drop's parsed data, a request
 * @return {{label: string, ref: string}|null} a mention when it has a label
 *   and a well-formed ref (`g`, `e`, `o` or `n`, refLinks.js#refOfLinkUri),
 *   else null
 */
export function asMention(value) {
  if (!value || typeof value !== 'object') {
    return null
  }
  const label = mentionLabel(value.label)
  const ref = typeof value.ref === 'string' ? value.ref : ''
  if (label === '' || refOfLinkUri(`${REF_SCHEME}${ref}`) === null) {
    return null
  }
  return {label, ref}
}


/**
 * @param {{label: string, ref: string}} mention
 * @return {string} the mention as message text. A scene-graph name path
 *   (`n` ref) can hold parentheses, which would end a Markdown link target,
 *   so they are percent-encoded; refs.js decodes the segment back to the
 *   same name.
 */
export function mentionMarkdown({label, ref}) {
  const target = ref.replace(/\(/g, '%28').replace(/\)/g, '%29')
  return `[${mentionLabel(label)}](${REF_SCHEME}${target})`
}


/**
 * Split message text into its words and its mentions. A link whose target
 * is not a well-formed `ref:` stays text, so a user's own Markdown link is
 * shown as typed.
 *
 * @param {string} text
 * @return {Array<object>} `{type: 'text', text}` and
 *   `{type: 'mention', label, ref}`, in order; adjacent text is one segment
 */
export function parseMentions(text) {
  const source = typeof text === 'string' ? text : ''
  const segments = []
  const pushText = (piece) => {
    if (piece === '') {
      return
    }
    const last = segments[segments.length - 1]
    if (last?.type === 'text') {
      last.text += piece
    } else {
      segments.push({type: 'text', text: piece})
    }
  }
  let at = 0
  for (const match of source.matchAll(MENTION_LINK)) {
    const [whole, label, target] = match
    const ref = refOfLinkUri(target)
    pushText(source.substring(at, match.index))
    if (ref === null) {
      pushText(whole)
    } else {
      segments.push({type: 'mention', label, ref})
    }
    at = match.index + whole.length
  }
  pushText(source.substring(at))
  return segments
}


/**
 * @param {Array<object>} segments from {@link parseMentions}
 * @return {string} the text again
 */
export function serializeMentions(segments) {
  return segments.map((segment) => (segment.type === 'mention' ? mentionMarkdown(segment) : segment.text)).join('')
}


/**
 * @param {string} text
 * @return {boolean} it holds at least one mention
 */
export function hasMention(text) {
  return parseMentions(text).some((segment) => segment.type === 'mention')
}


// "Mention in chat" requests the composer hasn't taken yet. The card can
// ask while the chat is closed: the composer mounts as the chat opens and
// takes them then. Page memory only, like the draft.
let pending = []
const listeners = new Set()


/**
 * Ask the new shell's composer to insert a mention at its caret (the end if
 * it has none) and take focus. Taken by MentionInput, now if it is mounted,
 * else when it next mounts.
 *
 * With `around`, the mention comes with text either side of it, inserted as
 * one piece with the caret after it: the Edit pencil's `Edit <mention>: `
 * (Shell/editInChat.js). The text is plain; brackets in it stay text.
 *
 * @param {{label: string, ref: string}} mention
 * @param {object} [around]
 * @param {string} [around.before] text before the mention
 * @param {string} [around.after] text after it
 * @return {boolean} false when it isn't a mention (asMention)
 */
export function requestMention(mention, {before = '', after = ''} = {}) {
  const valid = asMention(mention)
  if (!valid) {
    return false
  }
  pending = [...pending, (before || after) ? {...valid, before: String(before), after: String(after)} : valid]
  listeners.forEach((listener) => listener())
  return true
}


/** @return {Array<object>} the requests waiting, which are then forgotten */
export function takeMentionRequests() {
  const taken = pending
  pending = []
  return taken
}


/** @return {number} how many requests wait */
export function pendingMentionCount() {
  return pending.length
}


/**
 * @param {Function} listener called after each request
 * @return {Function} unsubscribe
 */
export function subscribeMentionRequests(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}


/** For tests: forget every request. */
export function resetMentionRequests() {
  pending = []
}
