/**
 * The hosted chat's view controls, for the new shell's chat header
 * (design/new/interface-shell.md §2.6, Follow-up A, #2484).
 *
 * The old shell's panel draws New chat and Settings in BotChat's own header.
 * The new shell draws one header, the frame's (Shell/ChatPanel.jsx#ChatHeader
 * on a desktop, the phone sheet's PanelHeader), outside BotChat's React tree:
 * BotChat is portalled into an element the shell moves between frames
 * (Shell/ChatPanel.jsx#ChatSession). So a hosted BotChat reads its settings
 * view from here instead of its own state, and the header's Settings writes
 * here. The old shell's BotChat doesn't read
 * it; nothing here is persisted or sent anywhere. The header has no New chat
 * (interface-shell.md "Follow-up E", #2494): under the new shell a new chat
 * is a New session, from the Sessions drawer (assistForward.js
 * `startNewAssistSession`).
 */


/**
 * @param {*} initial
 * @return {{get: Function, set: Function, subscribe: Function}} a tiny
 *   external store for `useSyncExternalStore`
 */
function createValue(initial) {
  const listeners = new Set()
  let value = initial
  return {
    get: () => value,
    /** @param {*} next */
    set: (next) => {
      if (next === value) {
        return
      }
      value = next
      listeners.forEach((cb) => cb())
    },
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
}


/** Whether the hosted chat shows its settings (BotSettings) in place of the messages. */
export const hostedSettingsView = createValue(false)

