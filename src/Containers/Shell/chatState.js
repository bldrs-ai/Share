import {DEFAULT_MODEL_LABEL} from '../../tools/assistModels'
import {BLD_SUMMARY_MAX_CHARS} from './shellLayout'


/**
 * The bld chip's and the chat's small decisions (design/new/
 * interface-shell.md §2.3, §2.6, Slice 7), kept out of the components so
 * each is tested on its own.
 */


/** The chat's title: the desktop header's, the phone sheet's, and its region's name. */
export const CHAT_TITLE = 'bld'


/**
 * What the bld chip says about the last reply: the first line of the
 * newest assistant bubble that has text, with its Markdown line marks
 * (heading `#`, quote `>`, list `-`/`*`/`+`/`1.`) and inline emphasis and
 * code ticks taken off, whitespace collapsed, cut at `maxChars` with an
 * ellipsis. While a reply streams it is the reply so far.
 *
 * Not a summary the model wrote: nothing asks for one (no extra request, no
 * spend); the chat holds only the bubbles, so the chip shows the reply's
 * own opening line. Errors, notices, the user's own words and task chips
 * are not replies.
 *
 * @param {Array<object>} messages the chat's (assistState.js `assistChat`)
 * @param {number} [maxChars]
 * @return {string|null} the line, or null when no reply has text yet
 */
export function replySummary(messages, maxChars = BLD_SUMMARY_MAX_CHARS) {
  const reply = [...(messages ?? [])].reverse()
    .find((message) => message.kind === 'assistant' && typeof message.text === 'string' && message.text.trim() !== '')
  if (!reply) {
    return null
  }
  const firstLine = reply.text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  const plain = firstLine
    .replace(/^(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)+/, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (plain === '') {
    return null
  }
  return clip(plain, maxChars)
}


/** What a saved chat's label starts with while it has the user's words and no reply yet (the mocks' "You: "). */
export const SESSION_SUMMARY_YOU = 'You: '


/**
 * A saved chat's label in the Sessions drawer (interface-shell.md §2.5,
 * "Follow-up E"): the bld chip's summary of it ({@link replySummary}), the
 * same function, so a row and the chip never say different things about a
 * chat with a reply. Before any reply, the chip says "Ask bld", which is a
 * prompt, not a label; the row says the user's own newest message instead,
 * as the mocks' rows do: "You: " and its first line, whitespace collapsed,
 * cut at `maxChars`. A chat with neither has no label, and isn't listed.
 *
 * @param {Array<object>} messages the chat's bubbles (assistChat's, or a saved log's)
 * @param {number} [maxChars]
 * @return {string|null}
 */
export function sessionSummary(messages, maxChars = BLD_SUMMARY_MAX_CHARS) {
  const reply = replySummary(messages, maxChars)
  if (reply !== null) {
    return reply
  }
  const mine = [...(messages ?? [])].reverse()
    .find((message) => message.kind === 'user' && typeof message.text === 'string' && message.text.trim() !== '')
  if (!mine) {
    return null
  }
  const firstLine = mine.text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  return clip(`${SESSION_SUMMARY_YOU}${firstLine.replace(/\s+/g, ' ')}`, maxChars)
}


/**
 * @param {string} text
 * @param {number} maxChars
 * @return {string} it, or cut to `maxChars` with an ellipsis
 */
function clip(text, maxChars) {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1).trimEnd()}…` : text
}


/**
 * The chip's model button's label: what BotSettings would say answers next.
 *
 * @param {object} choice assistModelChoice.js's `{freeModels, model}`
 * @param {boolean} hasKey a key of the user's own is set (that transport
 *   always uses the default model, BotSettings.tsx)
 * @return {string}
 */
export function modelChoiceLabel(choice, hasKey) {
  if (hasKey) {
    return DEFAULT_MODEL_LABEL
  }
  if (choice?.freeModels) {
    return 'Free models'
  }
  return choice?.model ?? DEFAULT_MODEL_LABEL
}


/** Escape leaves full-scene first (§2.6). */
export const ESCAPE_LEAVE_FULL_SCENE = 'leaveFullScene'


/** Then it closes the chat. */
export const ESCAPE_CLOSE = 'close'


/**
 * The chat's step on the Escape ladder (§3.4): what one Escape that reached
 * the chat does. Steps above it (a menu or select open inside the chat or
 * hanging from the chip) take their own Escape and mark it handled before
 * it gets here, so a `defaultPrevented` Escape is not the chat's; below it,
 * an Escape the chat didn't take goes on to the canvas's handler as before.
 *
 * @param {object} args
 * @param {boolean} args.isFullScene
 * @param {boolean} args.isMobile a phone draws no full-scene
 * @return {string} ESCAPE_LEAVE_FULL_SCENE or ESCAPE_CLOSE
 */
export function chatEscapeStep({isFullScene, isMobile}) {
  return (isFullScene && !isMobile) ? ESCAPE_LEAVE_FULL_SCENE : ESCAPE_CLOSE
}
