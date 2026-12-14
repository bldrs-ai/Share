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
 * for the panel to open, up to its expiry.
 *
 * Whatever ends the turn ends its questions: Stop, New chat and a switch of
 * model all abort the session, and the request's `signal` declines here. A
 * question unanswered for the loop's expiry (assist/turnClock.ts
 * APPROVAL_EXPIRY_MS, ten minutes) declines through its `expired` signal,
 * and the loop tells the model it was not run.
 */


/** callId → settle(approved). */
const pending = new Map()


/**
 * Ids two calls of one turn shared, by the turn's abort signal: every
 * later question under such an id in that turn is declined too. The
 * chat's tasks are matched by id, so the calls share one task, and a
 * third call asking after the first two were declined would wait behind a
 * task their denials have already closed. Per turn, not per page: a
 * provider that numbers its calls from zero each turn reuses ids honestly.
 */
const collided = new WeakMap()
const collidedWithoutSignal = new Set()


/**
 * @param {AbortSignal} [signal] the turn's
 * @return {Set<string>} the ids that have collided in that turn
 */
function collidedIn(signal) {
  if (!signal) {
    return collidedWithoutSignal
  }
  if (!collided.has(signal)) {
    collided.set(signal, new Set())
  }
  return collided.get(signal)
}


/**
 * `policy.confirm` for Share's assistant.
 *
 * @param {object} request the loop's ApprovalRequest (assist/session.ts)
 * @return {Promise<boolean>} true only when the user pressed Approve
 */
export function confirmInChat({callId, signal, expired}) {
  return new Promise((resolve) => {
    if (typeof callId !== 'string' || signal?.aborted || expired?.aborted || collidedIn(signal).has(callId)) {
      resolve(false)
      return
    }
    if (pending.has(callId)) {
      collidedIn(signal).add(callId)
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
        expired?.removeEventListener('abort', onAbort)
        resolve(approved === true)
      }
    }
    pending.set(callId, settle)
    signal?.addEventListener('abort', onAbort, {once: true})
    expired?.addEventListener('abort', onAbort, {once: true})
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
