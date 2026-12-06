/**
 * Session tokens (design/new/interface-shell.md §4, "Session tokens in the
 * chat"; Slice 7): the tokens the agent loop reported for the chat on
 * screen, summed from its `{type: 'usage'}` events (assist/loop.ts emits one
 * when each send finishes, from the AI SDK's `totalUsage`, which sums the
 * send's steps). BotChat's turn runner feeds them in; the new shell's chat
 * shows the total.
 *
 * "The chat" is the conversation the events were sent in: a New chat, or
 * another model's chat (assistForward.js), starts from zero, and a reload
 * does too, since a restored log carries no usage. Page memory only: the
 * numbers are the provider's, for the user to see, and go nowhere else.
 */


/**
 * @param {number|undefined} n a count the provider reported, or not
 * @return {number} it when it is a positive finite number, else 0
 */
function count(n) {
  return Number.isFinite(n) && n > 0 ? n : 0
}


/**
 * Fold one usage event into the running sum.
 *
 * @param {?object} state the sum so far, `{conversationId, inputTokens,
 *   outputTokens, totalTokens}`, or null before any
 * @param {string} conversationId the chat the event's send was made in
 * @param {object} event a `{type: 'usage', inputTokens, outputTokens,
 *   totalTokens}` AssistEvent; any count may be missing (a provider that
 *   reported none)
 * @return {object} the next sum: this chat's, restarted if the last was
 *   another chat's
 */
export function addUsage(state, conversationId, event) {
  const base = state?.conversationId === conversationId ? state :
    {conversationId, inputTokens: 0, outputTokens: 0, totalTokens: 0}
  const input = count(event.inputTokens)
  const output = count(event.outputTokens)
  // The provider's total when it gives one; else the two parts it gave.
  const total = count(event.totalTokens) || (input + output)
  return {
    conversationId,
    inputTokens: base.inputTokens + input,
    outputTokens: base.outputTokens + output,
    totalTokens: base.totalTokens + total,
  }
}


/**
 * @param {?object} state the sum
 * @param {string} conversationId the chat on screen
 * @return {number} that chat's total tokens, 0 when the sum is another chat's
 */
export function chatTokens(state, conversationId) {
  return state?.conversationId === conversationId ? state.totalTokens : 0
}


const listeners = new Set()
let usage = null


/**
 * The sum, as an external store for `useSyncExternalStore`.
 */
export const assistUsage = {
  get: () => usage,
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


/**
 * Add a send's usage to the sum (BotChat.jsx `runTurn`).
 *
 * @param {string} conversationId
 * @param {object} event a usage AssistEvent
 */
export function noteAssistUsage(conversationId, event) {
  usage = addUsage(usage, conversationId, event)
  listeners.forEach((cb) => cb())
}


/** For tests: forget the sum. */
export function resetAssistUsage() {
  usage = null
  listeners.forEach((cb) => cb())
}
