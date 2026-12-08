/**
 * The chat's answer to the loop's approval question (#2570). A tool whose
 * policy is 'confirm' (the `edit.*` write tools, tools/editTools.js) does
 * not run until the host says yes: the loop sends an `approval-request`
 * event and then awaits `policy.confirm` (assist/loop.ts `runTool`). The
 * chat shows the event as a card on the task (TaskChip.jsx) and this module
 * holds the question open until the user answers it there.
 *
 * Kept outside React, as the turn is (assistForward.js): a turn runs whether
 * or not the panel is mounted, so a question asked while it is closed waits
 * for the panel to open.
 *
 * Whatever ends the turn ends its questions: Stop, New chat and a switch of
 * model all abort the session, and the request's `signal` declines here.
 * Nothing else times a question out.
 */


/** callId → settle(approved). */
const pending = new Map()


/**
 * `policy.confirm` for Share's assistant.
 *
 * @param {object} request the loop's ApprovalRequest (assist/session.ts)
 * @return {Promise<boolean>} true only when the user pressed Approve
 */
export function confirmInChat({callId, signal}) {
  return new Promise((resolve) => {
    if (typeof callId !== 'string' || signal?.aborted) {
      resolve(false)
      return
    }
    if (pending.has(callId)) {
      // Two calls in flight under one id (a provider that repeats ids):
      // the chat's tasks are matched by id, so one card would stand for
      // both and the denial of this one would take the other's buttons
      // away while it still waited. Neither runs.
      pending.get(callId)(false)
      resolve(false)
      return
    }
    const onAbort = () => settle(false)
    const settle = (approved) => {
      if (pending.get(callId) === settle) {
        pending.delete(callId)
        signal?.removeEventListener('abort', onAbort)
        resolve(approved === true)
      }
    }
    pending.set(callId, settle)
    signal?.addEventListener('abort', onAbort, {once: true})
  })
}


/**
 * The user's answer, from the card.
 *
 * @param {string} callId
 * @param {boolean} approved
 * @return {boolean} whether a question was waiting for it
 */
export function answerApproval(callId, approved) {
  const settle = pending.get(callId)
  if (!settle) {
    return false
  }
  settle(approved)
  return true
}


/**
 * @param {string} callId
 * @return {boolean} whether the call is still waiting for an answer
 */
export function isApprovalPending(callId) {
  return pending.has(callId)
}
