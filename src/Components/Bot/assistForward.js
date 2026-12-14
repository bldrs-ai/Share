import {v4 as uuid} from 'uuid'
import {sessionSummary, storedSessionLabel} from '../../Containers/Shell/chatState'
import {onInAppModelOpen} from '../../app/modelOpenSignal'
import modelIdentity from '../../routes/modelIdentity'
import modelKeyOfPath from '../../routes/modelKeyOfPath'
import useStore from '../../store/useStore'
import {currentModelPathOf} from '../Workspace/useRecordOpenedModel'
import {expiresAt, openAssistLog, sweepAssistLogs} from './assistLog'
import {
  dropEmptyAssistSession,
  putEmptyAssistSession,
  readEmptyAssistSession,
  resetEmptyAssistSessions,
  updateEmptyAssistSession,
} from './assistEmptySessions'
import {
  assistSessionKey,
  isEmptyAssistSessionKey,
  newAssistSessionId,
  newEmptyAssistSessionKey,
  parseAssistSessionKey,
} from './assistSessionKey'
import {
  activeAssistSession,
  assistSessionHolds,
  assistSessionModels,
  forgetAssistSession,
  listAssistSessions,
  noteAssistSession,
  readAssistSessionRow,
  setActiveAssistSession,
  sweepAssistSessions,
} from './assistSessions'
import {
  assistChat,
  assistConversationStore,
  assistInstance,
  initialAssistChat,
  newAssistChat,
  showCreditsExhausted,
} from './assistState'


/**
 * Store-and-forward for the assistant's turns, over the session log
 * (assistLog.js). Every turn the user sends is first a `queued` entry in the
 * log, then forwarded: at once, or, when the hosted relay refused it for
 * credits and said when they come back (`resumeAt`), at that time. A pause
 * is only a queued turn with a `notBefore`. What forwards a turn:
 *  - the send itself;
 *  - the timer at `notBefore` (plus a jitter of a few seconds, so a day's
 *    signed-out users don't all come back at the same UTC midnight), or, if
 *    the page was hidden then, its next becoming visible;
 *  - signing in, or adding a key of one's own, while paused: at once, on the
 *    new tier or the user's key;
 *  - a reload, which restores the log and forwards whatever is due.
 * The log's claim (queued → sent, once, under a Web Lock) is the only way to
 * forward, so none of these can send a turn twice, from this tab or another
 * one on the same model. Without Web Locks there is no safe automatic
 * forward across tabs (assistLog.js "The lock"): when the time comes, the
 * notice offers Resume instead (`paused.awaitingResume`), and only the
 * user's own action in a tab claims the turn.
 *
 * The chat follows the session key: opening another model in the app shows
 * that model's log (or an empty chat), and a paused turn waits on its own
 * model, re-armed when the user comes back to it. Two things keep that true
 * with the panel unmounted (closed, or another mobile drawer tab): this
 * module watches the store's model route itself (listen), and every
 * automatic or resumed forward checks, right before it claims, that the
 * model loaded now is the turn's own (routeIsCurrent). Otherwise it leaves
 * the turn queued and checks again later.
 *
 * The panel's restore runs when the panel first mounts on a model, once
 * Auth0 has settled (BotChat.jsx): a reload with the panel closed restores
 * when it is opened. After that, forwarding is page-level, like the chat
 * itself (assistState.js): a reply that resumes while the panel is closed
 * lands in the chat for when it's back.
 *
 * Saved chats (the new shell's sessions, interface-shell.md "Follow-up E",
 * #2494): a model can have several logs, one per saved chat, and its active
 * one is what the chat shows when it is on screen (assistSessions.js keeps
 * the index and the pointer). {@link startNewAssistSession},
 * {@link switchAssistSession} and {@link deleteAssistSession} move the chat
 * between them; everything keyed by the conversation follows (the log, its
 * forwarding lock, the draft, the token count, a paused turn, which is sent
 * only from its own chat). A switch while a reply streams does what the old
 * New chat does then: the reply stops. The chat it was in keeps the turn as
 * asked and stopped (`interrupted`, `stoppedBy: 'chat'`), as a switch to
 * another model keeps it. The old shell never calls these: with the flag
 * off a model has its one chat, as before.
 *
 * Sessions of several models (Follow-up F, #2497): a session holds the
 * models joined to it ("Add model" under it in the drawer arms
 * {@link armAssistSessionJoin}; the next model opened joins), and its chat is
 * the same on each. When a model comes on screen (attachAssistSession): if
 * the session on screen holds it, or a join is armed, the chat stays (no
 * switch: the draft, the token count and the paused turn stay; only a reply
 * in flight stops, since its tools would act on the model now loading);
 * else the model's active session is shown, as before. A row or model the
 * drawer clicked names its session first (`intent`), which wins. A turn
 * records the model it was asked about, and is forwarded only while that
 * model is on screen (routeIsCurrent); each bubble records the model it was
 * shown with (`modelRoute`), so an element chip never resolves its ref in
 * another model (RefChip.jsx).
 *
 * Sessions with no model (Follow-up Z, #2551): New starts a session with no
 * model ({@link startEmptyAssistSession}). It has no log, since a log is
 * keyed by a model: it is an entry of assistEmptySessions.js, in page memory
 * only, and the chat shows a fresh conversation for it. A message sent in it
 * is held, not sent ({@link submitTurn}): shown as the chat's first bubble
 * with a line asking for a model. The first model then opened in the app
 * joins it once that model is ready (`maybeJoinEmpty`): the session becomes
 * an ordinary saved chat, keyed by that model as every session is, and the
 * held message is sent through submitTurn, the seam the landing page's
 * prompt goes through too, exactly once. The model left on screen behind the
 * empty view never joins it on its own. A session the drawer picks instead
 * (a row, `intent`) is shown as before, and the empty one is dropped unless
 * something is held in it. Nothing about it is stored: left with nothing
 * held, or on a reload, it is gone.
 *
 * What the log holds stays on the device: none of it is sent to analytics,
 * Sentry or the console (assistLog.js says what it holds and when it goes).
 */


/** A resend waits this much past `resumeAt`, chosen at random in the range. */
export const RESUME_JITTER_MIN_MS = 1000
export const RESUME_JITTER_MAX_MS = 4000
/**
 * A resent turn refused again with a `resumeAt` that has already passed (a
 * clock ahead of the relay's) waits this long, doubling per refusal, so the
 * panel can never resend in a loop.
 */
export const REFUSED_AGAIN_MIN_MS = 30000
export const REFUSED_AGAIN_MAX_MS = 15 * 60 * 1000 // eslint-disable-line no-magic-numbers
// setTimeout's delay is a 32-bit int; a free tier's 30-day window resumes
// further out than that, so long waits re-arm in steps.
const MAX_TIMER_MS = 24 * 60 * 60 * 1000 // eslint-disable-line no-magic-numbers
const BUSY_RETRY_MS = 1000
// A resume found another model loaded checks again this often.
const ROUTE_RETRY_MS = 5000
// How long a send waits for an earlier send of its conversation to unwind.
const UNWIND_WAIT_MS = 15000

export const SENT_ELSEWHERE_NOTICE = 'This message was sent from another tab.'
/** Restored under a turn stopped by switching to another model in the app. */
export const INTERRUPTED_NOTICE = 'Stopped when you switched models. Ask again to carry on.'
/** Restored under a turn stopped by switching to another saved chat (the new shell's sessions). */
export const SWITCHED_CHAT_NOTICE = 'Stopped when you switched chats. Ask again to carry on.'
/**
 * How long an armed "Add model" waits for a model to open: the workspace's
 * own capture's TTL (workspace/persistence.ts CAPTURE_TTL_MS), mirrored.
 */
export const JOIN_TTL_MS = 10 * 60 * 1000 // eslint-disable-line no-magic-numbers
/**
 * How long an armed turn carry ({@link carryAssistTurnToNextModel}) waits
 * for the model it opened to reach the route: armed right before the
 * navigation, so a carry still armed after this is one whose open never got
 * there, and the user's next open must not inherit it.
 */
export const CARRY_TTL_MS = 60 * 1000 // eslint-disable-line no-magic-numbers
/**
 * Under a message sent in a session with no model (Follow-up Z): it is held
 * until a model is opened, and this asks for one.
 */
export const HELD_PROMPT_NOTICE = 'Open a model to send this: a file, GitHub, Drive or a sample.'
/**
 * The same line for a message typed while a model is already opening into
 * the session (a model's New session, or a model picked before it was
 * typed): it is held only until that model has opened.
 */
export const HELD_OPENING_NOTICE = 'This is sent once the model has opened.'
/** Restored under a turn whose reply a reload cut off. */
export const CUT_OFF_NOTICE = 'The reply was cut off when the page reloaded. Ask again to carry on.'


// `emptyKey`, on a session with no model only (Follow-up Z): its key in
// assistEmptySessions.js. Its `log` is then a memory-only one, never written.
let session = {log: openAssistLog(null), modelRoute: null, scope: null}
// One log object per key for the page, so a saved chat switched away from
// and back to keeps what only this tab's memory holds when storage is
// full or blocked (assistLog.js "Storage failing").
const logs = new Map()
let sender = null
// The send in flight for each conversation: `{seq, log, done}`, the turn's
// own log entry and log. The loop's store API carries no per-send token,
// only the conversation id, so the token is the conversation's ONE send in
// flight: a send waits for an earlier send of its conversation to unwind
// before it starts (forward). That earlier one exists when a model switch
// aborted A's turn and the user is back on A, sending, before it ended
// (Codex rounds 2 and 3 on #2253). So each append lands on its own send's
// turn, in seq order, in the log and in the page's store alike; A's ending
// can't take B's context either, as each forward clears only its own entry.
const forwarding = new Map()
// "Add model" under the session on screen (the drawer): `{key, scope,
// fromRoute, at}` until a model opens, a drawer action replaces it, or
// JOIN_TTL_MS passes. Not disarmed by the Open dialog closing: it closes
// before the file is picked (ProjectsDrawer.jsx's note on its own capture).
let joining = null
// A turn whose own tool opens a model (cad.buildPart, #2577): `{key, scope,
// fromRoute, at}`, armed by the tool right before it navigates and taken by
// the next attach to another model, which then stays in this chat and lets
// the turn run on (attachAssistSession).
let carrying = null
// A session the drawer asked for on a model it is opening (a row, or a
// model under the open session): `{key, scope, modelRoute}`, taken by the
// attach for that model, where it wins over the session on screen.
let intent = null
let timer = null
let refusedAgain = 0
let listening = false
// Counts the models the store has held since the listeners were installed
// (each new `model` object), so a session with no model can tell a model
// opened into it from the one left behind it, without keeping a reference
// to that model (it can be large): `isModelReady` alone can still be the
// last model's for a moment after the route changes.
let modelGeneration = 0


/**
 * The chat on screen, for the new shell's Sessions drawer (which marks it
 * and labels it live) and BotChat's draft: `{key, modelRoute, scope,
 * switches, heldSends}`, an external store for `useSyncExternalStore`. `key` is the
 * saved chat's log key, null until a model's chat is attached. `switches`
 * counts switches between saved chats (new, switch, delete), not model
 * changes: BotChat swaps its input's text to the new chat's draft on one,
 * and keeps what is typed across the other, as it always has. `heldSends`
 * counts messages held in a session with no model and sent as its first
 * model joined (Follow-up Z): the shell opens the chat on one, so the user
 * sees the message go (EmptySession.jsx).
 */
export const assistCurrentSession = (() => {
  const listeners = new Set()
  let value = {key: null, modelRoute: null, scope: null, switches: 0, heldSends: 0}
  return {
    get: () => value,
    /** @param {object} next */
    set: (next) => {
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
})()


/**
 * @param {?string} key a log key, or null for a memory-only log
 * @return {object} the page's log object for it
 */
function openLog(key) {
  if (key === null) {
    return openAssistLog(null)
  }
  let log = logs.get(key)
  if (!log) {
    log = openAssistLog(key)
    logs.set(key, log)
  }
  return log
}


/**
 * @param {object} next the session: `{log, modelRoute, scope}`
 * @param {object} [options]
 * @param {boolean} [options.isSwitch] a switch between saved chats, not a model change
 * @param {boolean} [options.isHeldSend] a session with no model joined, with a message held to send
 */
function setSession(next, {isSwitch = false, isHeldSend = false} = {}) {
  session = next
  const current = assistCurrentSession.get()
  assistCurrentSession.set({key: next.emptyKey ?? next.log.key, modelRoute: next.modelRoute, scope: next.scope,
    switches: current.switches + (isSwitch ? 1 : 0), heldSends: current.heldSends + (isHeldSend ? 1 : 0)})
}


/**
 * The panel's turn runner (BotChat.jsx `runTurn`): given a claimed turn whose
 * bubble is shown and whose `streamingTurn` is set, runs it and resolves to
 * `{refusal: {resumeAt, tier}}` when the relay refused it for credits with a
 * time to come back, else `{}`.
 *
 * @param {Function} fn
 */
export function setTurnSender(fn) {
  sender = fn
}


/**
 * The conversation store the assistant is built with: the page's memory
 * store, and each turn's messages appended to the session log as the loop
 * hands them over. The loop appends a turn's messages once, when the turn
 * has ended, and keeps only the user's message for a failed one (loop.ts:
 * a half-done turn can end in a tool call with no result, which a provider
 * refuses as history); that commit is what reaches the log.
 */
export const assistLoggedConversationStore = {
  load: (conversationId) => assistConversationStore.load(conversationId),
  append: async (conversationId, messages) => {
    await assistConversationStore.append(conversationId, messages)
    const context = forwarding.get(conversationId)
    if (context) {
      context.log.appendMessages(context.seq, messages)
    }
  },
}


/**
 * Point the chat at this model and sign-in's session (assistSessionKey).
 *  - The first call on a page sweeps expired logs and restores this one's,
 *    unless the page has a chat going already.
 *  - Another model (in-app navigation, A → B): the turn in flight stops, the
 *    chat shows B's log (or starts empty), and B's queued turn is re-armed.
 *    A's log, paused turn included, stays for when the user is back on A,
 *    where it is restored and re-armed the same way.
 *  - Another scope on the same model is a sign-in change: the old log is
 *    cleared (it was asked under the old tier, and can hold model data), the
 *    chat on screen carries on in a fresh log, and a paused turn is sent at
 *    once on the new tier.
 *
 * @param {object} inputs
 * @param {?string} inputs.modelRoute modelIdentity of the route, or null with no model
 * @param {string} inputs.scope assistSessionKey.js assistScope
 * @return {Promise<void>} once the chat shows the session
 */
export function attachAssistSession({modelRoute, scope}) {
  if (session.emptyKey && modelRoute && scope) {
    return attachToEmpty(modelRoute, scope)
  }
  if (!modelRoute || !scope || (session.modelRoute === modelRoute && session.scope === scope)) {
    return Promise.resolve()
  }
  const previous = session
  listen()
  if (previous.modelRoute === null) {
    sweepAssistLogs()
    sweepAssistSessions()
    setSession({log: openLog(activeAssistSession({scope, modelRoute})), modelRoute, scope})
    return restore({replace: false})
  }
  clearTimer()
  if (previous.modelRoute !== modelRoute) {
    // The turn in flight opened this model itself (a tool that builds one):
    // the model is what the turn is about, so its tools acting on it is the
    // point, and the turn goes on in this chat to check and report it.
    const isCarried = carrying !== null && carrying.key === previous.log.key && carrying.scope === scope &&
      carrying.fromRoute === previous.modelRoute && Date.now() - carrying.at <= CARRY_TTL_MS
    carrying = null
    if (isCarried) {
      intent = null
      joining = null
      stayInSession(modelRoute, {keepTurn: true})
      return Promise.resolve()
    }
    // Its tools would act on the model now loading, not the one it was asked about.
    assistInstance.current?.session?.abort()
    const wanted = intent?.modelRoute === modelRoute && intent.scope === scope ? intent.key : null
    const isJoining = joining !== null && joining.key === previous.log.key && joining.scope === scope &&
      Date.now() - joining.at <= JOIN_TTL_MS
    intent = null
    joining = null
    const isStaying = previous.log.key !== null && previous.scope === scope && (wanted ?
      wanted === previous.log.key :
      isJoining || assistSessionHolds(readAssistSessionRow(previous.log.key), modelRoute))
    if (isStaying) {
      stayInSession(modelRoute)
      return Promise.resolve()
    }
    refusedAgain = 0
    // The model's active saved chat (assistSessions.js): its first chat
    // unless the new shell's Sessions drawer picked another.
    setSession({log: openLog(wanted ?? activeAssistSession({scope, modelRoute})), modelRoute, scope})
    return restore({replace: true})
  }
  previous.log.clear()
  noteRow(previous.log)
  // The chat carries on in the new scope's active chat, begun afresh, as it
  // always has; unless that one holds a saved chat of the account's, which
  // the new shell lists: then in a new saved chat, so it isn't overwritten.
  let key = activeAssistSession({scope, modelRoute})
  if ((openLog(key).load()?.entries.length ?? 0) > 0) {
    key = assistSessionKey({modelRoute, scope, sessionId: newAssistSessionId()})
    setActiveAssistSession(key)
  }
  setSession({log: openLog(key), modelRoute, scope})
  const chat = assistChat.get()
  // The new log starts from here: the turns before the sign-in stay on
  // screen and in the page's history, but not on the device.
  session.log.begin(chat.conversationId)
  const {paused} = chat
  if (paused) {
    const seq = session.log.appendTurn({text: paused.text})
    // Signing in is the user's own action in this tab.
    void forward(seq, {text: paused.text, messageId: paused.messageId, manual: true})
  }
  noteRow(session.log)
  return Promise.resolve()
}


/**
 * A model came on screen while a session with no model is shown
 * (Follow-up Z). A session the drawer picked for it (`intent`) is shown, as
 * from any session. Otherwise the model is the one opened into the empty
 * session: it joins once it is ready (`maybeJoinEmpty`), whichever way it
 * was opened. The model left behind the empty view, attached again (the
 * drawer and the chat each attach on mount), is not.
 *
 * @param {string} modelRoute
 * @param {string} scope
 * @return {Promise<void>}
 */
function attachToEmpty(modelRoute, scope) {
  listen()
  const key = session.emptyKey
  if (scope !== session.scope) {
    // A sign-in while it is shown: it is the new scope's now, as a chat on
    // a model is carried into the account.
    updateEmptyAssistSession(key, {scope})
    setSession({...session, scope})
  }
  const wanted = intent?.modelRoute === modelRoute && intent.scope === scope ? intent.key : null
  if (wanted) {
    intent = null
    joining = null
    leaveEmpty()
    refusedAgain = 0
    setSession({log: openLog(wanted), modelRoute, scope}, {isSwitch: true})
    return restore({replace: true})
  }
  const entry = readEmptyAssistSession(key)
  if (entry && (entry.joinRoute !== null || modelRoute !== entry.backdropRoute)) {
    if (entry.joinRoute !== modelRoute) {
      // Called from the store listener on the route change, before the
      // model the route names reaches the store (CadView's load, or a kept
      // session's bind, both follow the route): only a model after this
      // one joins.
      setJoinRoute(key, modelRoute)
    }
    maybeJoinEmpty()
  }
  return Promise.resolve()
}


/**
 * New (the new shell's Sessions drawer, Follow-up Z, #2551): a session with
 * no model, shown at once. The chat that was open stays saved as its own
 * session, and a reply streaming in it stops, as on any switch. A session
 * with no model already shown is dropped first unless a message is held in
 * it. Refused while an undo waits, as every switch is.
 *
 * With `modelRoute` (a model row's New session): the session starts with
 * that model. On screen, it joins at once; else the caller opens it in the
 * app and it joins when it is ready, as any first model does.
 *
 * @param {object} inputs
 * @param {?string} inputs.scope assistSessionKey.js assistScope
 * @param {?string} [inputs.projectId] the project it is listed in; null for Recents
 * @param {?string} [inputs.modelRoute] a model to start it with (modelIdentity)
 * @return {boolean} whether it was started
 */
export function startEmptyAssistSession({scope, projectId = null, modelRoute = null}) {
  if (!scope || assistChat.get().undoPending) {
    return false
  }
  listen()
  joining = null
  intent = null
  stopForSwitch()
  leaveEmpty()
  const key = newEmptyAssistSessionKey()
  const route = currentModelRoute()
  // Aborts the reply in flight, and opens a fresh conversation on the
  // assistant (assistState.js), as the old New chat does.
  newAssistChat()
  putEmptyAssistSession({
    key, scope, projectId, heldPrompt: null, conversationId: assistChat.get().conversationId,
    joinRoute: null, joinGeneration: null, backdropRoute: route,
  })
  setSession({log: openAssistLog(null), modelRoute: null, scope, emptyKey: key}, {isSwitch: true})
  if (modelRoute !== null) {
    if (modelRoute === route) {
      joinEmpty(route)
    } else {
      // The caller opens it after this returns, so its model comes later.
      setJoinRoute(key, modelRoute)
    }
  }
  return true
}


/**
 * The user opened a model in the app (app/modelOpenSignal.js, noted by
 * `navigateToModel` before it navigates). An open of the model behind the
 * session with no model on screen changes no route (Share.jsx keeps the
 * model path for the same model), so the attach never sees it: it joins
 * here instead, whichever way it was opened (the Open dialog's tabs, a
 * sample card, a drawer row). Ready, it joins at once; still loading, it
 * waits as any model opened into the session does (`maybeJoinEmpty`). An
 * open of another model is the attach's, through its route change, and
 * nothing is done here without a session with no model on screen.
 *
 * Picked twice quickly, it still joins once: the first join drops the
 * entry, and a session with no model is then no longer on screen.
 *
 * @param {string} path the in-app path being opened
 */
function joinOpenedBackdrop(path) {
  const key = session.emptyKey
  if (!key) {
    return
  }
  const route = currentModelRoute()
  const opened = modelKeyOfPath(path.split(/[?#]/)[0])
  if (route === null || opened !== route) {
    return
  }
  const entry = readEmptyAssistSession(key)
  if (!entry) {
    return
  }
  const {model, isModelReady} = useStore.getState()
  if (model && isModelReady) {
    joinEmpty(route)
    return
  }
  // The backdrop is still loading: it joins when ready, by the route join's
  // rule. CadView puts the model in the store a moment before it says ready
  // (job.set({model}) then {isModelReady: true}), so a model already there
  // but not ready is this load's, already counted: the generation before it
  // is the one to be newer than. With none there yet, its model is still to
  // come and the current generation is.
  setJoinRoute(key, route, model ? modelGeneration - 1 : modelGeneration)
  maybeJoinEmpty()
}


/**
 * Leave the session with no model on screen (the caller shows another):
 * forgotten when nothing is held in it, so it leaves no row; kept, with its
 * held message, otherwise (it waits in the list for the user to come back).
 */
function leaveEmpty() {
  const key = session.emptyKey
  if (!key) {
    return
  }
  const entry = readEmptyAssistSession(key)
  if (entry?.heldPrompt === null) {
    dropEmptyAssistSession(key)
  } else if (entry) {
    updateEmptyAssistSession(key, {joinRoute: null, joinGeneration: null})
  }
}


/**
 * Show a session with no model again (its row in the drawer): its chat,
 * with what is held in it, over whatever model is on screen now, which
 * becomes the one behind it.
 *
 * @param {string} key
 * @return {string} 'shown' or 'refused'
 */
function showEmpty(key) {
  const entry = readEmptyAssistSession(key)
  if (!entry || assistChat.get().undoPending) {
    return 'refused'
  }
  if (session.emptyKey === key) {
    return 'shown'
  }
  joining = null
  intent = null
  stopForSwitch()
  assistInstance.current?.session?.abort()
  leaveEmpty()
  updateEmptyAssistSession(key, {joinRoute: null, joinGeneration: null, backdropRoute: currentModelRoute()})
  const chat = {...initialAssistChat(), conversationId: entry.conversationId,
    messages: entry.heldPrompt === null ? [] : heldMessages(key, entry.heldPrompt, null)}
  assistChat.update(() => chat)
  const instance = assistInstance.current
  if (instance) {
    instance.session = instance.assist.open(chat.conversationId)
  }
  setSession({log: openAssistLog(null), modelRoute: null, scope: entry.scope, emptyKey: key}, {isSwitch: true})
  return 'shown'
}


/**
 * The model opened into the session with no model, once it is ready: the
 * route is the one being opened, the store says ready, and its model came
 * after the open (`joinGeneration`, recorded with `joinRoute`).
 *
 * The generation is read when the open is, not when the session was shown:
 * the model on screen then may still have been loading, and finish behind
 * the empty view before the user picks another. Its model would then be
 * newer than the session, ready, and still in the store for a moment after
 * the route moves on (the store's model follows the route only once the next
 * load or a kept session's bind writes it), so a check against the session's
 * start would join and send a held message with the old model on screen
 * (review of #2567).
 */
function maybeJoinEmpty() {
  const entry = readEmptyAssistSession(session.emptyKey)
  if (!entry || entry.joinRoute === null) {
    return
  }
  const {isModelReady} = useStore.getState()
  if (currentModelRoute() === entry.joinRoute && isModelReady && modelGeneration > entry.joinGeneration) {
    joinEmpty(entry.joinRoute)
  }
}


/**
 * Point the session with no model `key` at the model being opened into it,
 * with the generation its model has to be newer than (see
 * `maybeJoinEmpty`). Every write of a `joinRoute` goes through here, so the
 * two never disagree.
 *
 * A message already held keeps its line: a load that fails leaves
 * `joinRoute` set (no single signal says a load ended without a model,
 * "Follow-up Z"), so a line changed here to "sent once the model has opened"
 * would then be wrong. Only a message typed while a model opens gets that
 * line (`holdPrompt`).
 *
 * @param {string} key
 * @param {string} route the model being opened (modelIdentity)
 * @param {number} [generation] the generation to be newer than; the current one by default
 */
function setJoinRoute(key, route, generation = modelGeneration) {
  updateEmptyAssistSession(key, {joinRoute: route, joinGeneration: generation})
}


/**
 * The session with no model on screen takes `route` as its first model: it
 * becomes an ordinary saved chat, keyed by that model like every session
 * (so nothing about keys or stored rows changes), its chat stays (no switch:
 * what is typed stays), and it is listed where it was. A message held in it
 * is then sent, once: the entry is dropped first, so nothing sends it again.
 *
 * @param {string} route
 */
function joinEmpty(route) {
  const entry = dropEmptyAssistSession(session.emptyKey)
  if (!entry) {
    return
  }
  const {scope} = session
  const key = assistSessionKey({modelRoute: route, scope, sessionId: newAssistSessionId()})
  setActiveAssistSession(key)
  const log = openLog(key)
  // The held bubble and its line go: submitTurn shows the message again as
  // the turn it now is.
  const held = heldMessageIds(entry.key)
  assistChat.update((chat) => ({...chat, messages: chat.messages.filter((m) => !held.includes(m.id))}))
  setSession({log, modelRoute: route, scope}, {isHeldSend: entry.heldPrompt !== null})
  log.begin(assistChat.get().conversationId)
  // Never archived (the user just made it), and listed where it was: its
  // project stored only when its model alone wouldn't place it there, as
  // New's always was (interface-shell.md "Follow-up F").
  const shownPath = currentModelPathOf(window.location.pathname)
  const natural = useStore.getState().workspaceProjects
    ?.find((project) => project.models.some((m) => m.path === shownPath))?.id ?? null
  noteRow(log, {archived: false, ...(entry.projectId === natural ? {} : {projectId: entry.projectId})})
  if (entry.heldPrompt !== null) {
    void submitTurn(entry.heldPrompt)
  }
}


/**
 * @param {string} key a session with no model's
 * @return {Array<string>} the ids of its held bubble and the line under it
 */
function heldMessageIds(key) {
  return [`${key}|held`, `${key}|ask`]
}


/**
 * @param {string} key a session with no model's
 * @param {string} text what is held
 * @param {?string} joinRoute the model being opened into it, or null
 * @return {Array<object>} the chat's bubbles for it: the user's, and the
 *   line asking for a model, or saying it goes once the one opening has
 */
function heldMessages(key, text, joinRoute) {
  const [heldId, askId] = heldMessageIds(key)
  return [{id: heldId, kind: 'user', text},
    {id: askId, kind: 'notice', text: joinRoute === null ? HELD_PROMPT_NOTICE : HELD_OPENING_NOTICE}]
}


/**
 * A message sent in a session with no model: held, never sent to the
 * assistant (it has no model to be about). A second one is added to it as a
 * new paragraph, so the first turn holds everything the user said.
 *
 * @param {string} text
 */
function holdPrompt(text) {
  const key = session.emptyKey
  const entry = readEmptyAssistSession(key)
  if (!entry) {
    return
  }
  const held = entry.heldPrompt === null ? text : `${entry.heldPrompt}\n\n${text}`
  updateEmptyAssistSession(key, {heldPrompt: held})
  const ids = heldMessageIds(key)
  assistChat.update((chat) => ({
    ...chat,
    messages: [...chat.messages.filter((m) => !ids.includes(m.id)), ...heldMessages(key, held, entry.joinRoute)],
  }))
}


/**
 * New session (the new shell's Sessions drawer): an empty chat on the model
 * on screen, as its new active saved chat. The chat that was open stays
 * saved as its own session. A reply streaming in it stops, as the old New
 * chat stops it; refused while an undo waits, as New chat is disabled then.
 *
 * When the chat isn't attached to that model yet (it hasn't been opened on
 * this page), only the pointer moves: the chat shows the new one when it
 * attaches (attachAssistSession reads the pointer).
 *
 * @param {object} inputs
 * @param {?string} inputs.modelRoute the model on screen (modelIdentity), or null
 * @param {?string} inputs.scope assistSessionKey.js assistScope
 * @param {?string} [inputs.projectId] where it is placed (assistSessions.js
 *   `projectId`); absent, by its model, like any session with none stored
 * @return {boolean} whether a new chat was started
 */
export function startNewAssistSession({modelRoute, scope, ...placement}) {
  if (!modelRoute || !scope || assistChat.get().undoPending) {
    return false
  }
  joining = null
  const key = assistSessionKey({modelRoute, scope, sessionId: newAssistSessionId()})
  setActiveAssistSession(key)
  const log = openLog(key)
  if (session.modelRoute === modelRoute && session.scope === scope) {
    stopForSwitch()
    setSession({log, modelRoute, scope}, {isSwitch: true})
    // Aborts the reply in flight, and opens a fresh conversation on the
    // assistant (assistState.js), as the old New chat does.
    newAssistChat()
  }
  // Stored at once, empty, so the pointer names a log that exists (a model
  // whose pointer names none shows its first chat) and a reload finds this.
  log.begin(session.log.key === key ? assistChat.get().conversationId : initialAssistChat().conversationId)
  // Its row at once, so it holds its model and, given one, the project of
  // the session it was started from (interface-shell.md "Follow-up F").
  // Never archived, whatever its model's entry says: the user just asked for it.
  noteRow(log, {
    archived: false,
    ...(Object.prototype.hasOwnProperty.call(placement, 'projectId') ? {projectId: placement.projectId} : {}),
  })
  return true
}


/**
 * Show a saved chat (a row of the new shell's Sessions drawer). When it
 * holds the model on screen it becomes that model's active chat and, with
 * the chat attached, replaces the chat now; the one that was open stays
 * saved. Otherwise the caller opens the model it reopens on
 * ({@link assistSessionReopenModel}: the one it last showed, else its first)
 * in the app, and the chat shows it when it attaches to that model.
 *
 * @param {string} sessionKey the saved chat's log key
 * @param {object} [options]
 * @param {string} [options.modelRoute] one of its models to reopen it on
 *   instead, when none is on screen: a model clicked under a session that
 *   isn't the open one (the Sessions drawer's model list, Follow-up W,
 *   #2547); ignored when the session doesn't hold it
 * @return {string} 'shown' (on screen now, or will be when the chat opens on
 *   this model), 'otherModel' (open its model), or 'refused' (not a saved
 *   chat's key, or an undo is running)
 */
export function switchAssistSession(sessionKey, {modelRoute: wantedRoute} = {}) {
  if (isEmptyAssistSessionKey(sessionKey)) {
    return showEmpty(sessionKey)
  }
  const parsed = parseAssistSessionKey(sessionKey)
  if (!parsed || assistChat.get().undoPending) {
    return 'refused'
  }
  joining = null
  const row = readAssistSessionRow(sessionKey) ?? {modelRoute: parsed.modelRoute, path: null}
  const route = currentModelRoute()
  if (route === null || !assistSessionHolds(row, route)) {
    const target = (wantedRoute && assistSessionModels(row).find((m) => m.modelRoute === wantedRoute)) ||
      assistSessionReopenModel(row)
    setActiveAssistSession(sessionKey, {modelRoute: target.modelRoute})
    intent = {key: sessionKey, scope: parsed.scope, modelRoute: target.modelRoute}
    return 'otherModel'
  }
  setActiveAssistSession(sessionKey, {modelRoute: route})
  if (session.emptyKey) {
    // From a session with no model to one holding the model behind it.
    stopForSwitch()
    leaveEmpty()
    setSession({log: openLog(sessionKey), modelRoute: route, scope: parsed.scope}, {isSwitch: true})
    void restore({replace: true})
    return 'shown'
  }
  if (session.log.key === sessionKey || session.modelRoute !== route || session.scope !== parsed.scope) {
    // Already shown, or not attached here yet: the pointer is enough.
    return 'shown'
  }
  stopForSwitch()
  assistInstance.current?.session?.abort()
  setSession({log: openLog(sessionKey), modelRoute: route, scope: parsed.scope}, {isSwitch: true})
  void restore({replace: true})
  return 'shown'
}


/**
 * The model a click on a session's row opens when none of its models is on
 * screen: the one it was last shown with, else its first.
 *
 * @param {object} row a saved chat's row, as stored or listed
 * @return {{modelRoute: string, path: ?string}}
 */
export function assistSessionReopenModel(row) {
  const models = assistSessionModels(row)
  return models.find((m) => m.modelRoute === row.lastModelRoute) ?? models[0]
}


/**
 * "Add model" under the session on screen: the next model opened, within
 * {@link JOIN_TTL_MS}, joins it, and the chat stays. Refused (false) with no
 * chat attached.
 *
 * @return {boolean}
 */
export function armAssistSessionJoin() {
  if (session.log.key === null || session.modelRoute === null) {
    return false
  }
  joining = {key: session.log.key, scope: session.scope, fromRoute: session.modelRoute, at: Date.now()}
  return true
}


/**
 * A tool of the turn in flight is about to open a model it made
 * (cad.buildPart's STEP, #2577): the attach for that model, within
 * {@link CARRY_TTL_MS}, keeps this chat on screen and leaves the turn
 * running, where any other switch to another model stops it. The model
 * joins the chat as "Add model" would join it. Refused (false) with no chat
 * attached or no turn in flight: then the open is an ordinary switch.
 *
 * @return {boolean}
 */
export function carryAssistTurnToNextModel() {
  if (session.log.key === null || session.modelRoute === null || assistChat.get().streamingTurn === null) {
    return false
  }
  carrying = {key: session.log.key, scope: session.scope, fromRoute: session.modelRoute, at: Date.now()}
  return true
}


/** Forget an armed "Add model" (any other drawer action does). */
export function disarmAssistSessionJoin() {
  joining = null
}


/**
 * Move a session to a project, or to Recents (null). The session on screen
 * is stored first if it has never been (an empty chat holds no log yet).
 *
 * @param {string} sessionKey
 * @param {?string} projectId
 */
export function moveAssistSession(sessionKey, projectId) {
  if (isEmptyAssistSessionKey(sessionKey)) {
    updateEmptyAssistSession(sessionKey, {projectId})
    return
  }
  if (!parseAssistSessionKey(sessionKey)) {
    return
  }
  const log = session.log.key === sessionKey ? session.log : openLog(sessionKey)
  if (log === session.log) {
    log.ensure(assistChat.get().conversationId)
  }
  noteRow(log, {projectId})
}


/**
 * Archive a session, or unarchive it (interface-shell.md "Follow-up W",
 * #2547): it only hides it in the Sessions drawer; its chat, models and
 * project stay, and the session on screen stays on screen (its model isn't
 * closed). Stored first if it never has been, as a move is.
 *
 * @param {string} sessionKey
 * @param {boolean} isArchived
 */
export function archiveAssistSession(sessionKey, isArchived) {
  if (!parseAssistSessionKey(sessionKey)) {
    return
  }
  const log = session.log.key === sessionKey ? session.log : openLog(sessionKey)
  if (log === session.log) {
    log.ensure(assistChat.get().conversationId)
  }
  noteRow(log, {archived: isArchived === true})
}


/**
 * The session on screen stays on the model coming on screen (it holds it,
 * or "Add model" joined it): no switch, so the chat, its draft, token count
 * and paused turn stay. A reply in flight is stopped (aborted by the caller,
 * and marked stopped here): its tools would act on this model with the last
 * one's refs; unless the turn opened this model itself (`keepTurn`,
 * {@link carryAssistTurnToNextModel}), when it runs on. The model joins
 * the session's row if it wasn't one of its models.
 *
 * @param {string} modelRoute
 * @param {object} [options]
 * @param {boolean} [options.keepTurn]
 */
function stayInSession(modelRoute, {keepTurn = false} = {}) {
  const {log, scope} = session
  // A send still in flight was asked about the model before: it never goes
  // on against this one. A streaming reply's session was aborted above; a
  // page's first send may still be waiting for the runtime to load, with no
  // session to abort, so it is marked stopped as Stop marks it, and runTurn
  // ends it with the stopped notice before it sends (BotChat.jsx). The
  // chat's conversation is the same, so nothing else would stop it.
  if (!keepTurn && assistChat.get().streamingTurn !== null) {
    assistChat.update((chat) => ({...chat, stoppedTurn: chat.streamingTurn}))
  }
  setSession({log, modelRoute, scope})
  setActiveAssistSession(log.key, {modelRoute})
  log.ensure(assistChat.get().conversationId)
  noteRow(log)
  if (assistChat.get().paused) {
    // Sent only on the model it was asked about (routeIsCurrent).
    arm()
  }
}


/**
 * Delete a saved chat: its log, its row and, if it is its model's active
 * one, the pointer. Deleting the chat on screen also starts a new empty one
 * there, as the old New chat clears it in place.
 *
 * @param {string} sessionKey
 * @return {boolean} whether it was deleted (not while an undo runs in it)
 */
export function deleteAssistSession(sessionKey) {
  if (isEmptyAssistSessionKey(sessionKey)) {
    return deleteEmpty(sessionKey)
  }
  const parsed = parseAssistSessionKey(sessionKey)
  if (!parsed) {
    return false
  }
  if (session.log.key === sessionKey) {
    if (assistChat.get().undoPending) {
      return false
    }
    stopForSwitch()
    session.log.clear()
    forgetAssistSession(sessionKey)
    return startNewAssistSession({modelRoute: session.modelRoute, scope: session.scope})
  }
  openLog(sessionKey).clear()
  forgetAssistSession(sessionKey)
  return true
}


/**
 * Delete a session with no model: it goes, with what is held in it. When it
 * is the one shown, the chat goes back to the model on screen's active
 * session, as if it had never been started.
 *
 * @param {string} key
 * @return {boolean} whether it was deleted
 */
function deleteEmpty(key) {
  if (session.emptyKey === key && assistChat.get().undoPending) {
    return false
  }
  if (!dropEmptyAssistSession(key)) {
    return false
  }
  if (session.emptyKey !== key) {
    return true
  }
  const route = currentModelRoute()
  const {scope} = session
  stopForSwitch()
  if (route === null) {
    setSession({log: openAssistLog(null), modelRoute: null, scope: null}, {isSwitch: true})
    newAssistChat()
    return true
  }
  setSession({log: openLog(activeAssistSession({scope, modelRoute: route})), modelRoute: route, scope}, {isSwitch: true})
  void restore({replace: true})
  return true
}


/**
 * The saved chats of a sign-in scope, newest first, for the Sessions
 * drawer: the index's rows (assistSessions.js). Reads only, so it can run
 * while the drawer renders; {@link adoptSavedAssistChats} writes the rows
 * of logs that have none. A label stored before #2501 can hold a link's
 * markup, so each is read as text here (chatState.js#storedSessionLabel)
 * rather than rewritten in storage.
 *
 * @param {string} scope
 * @return {Array<object>} rows `{key, modelRoute, path, summary, updatedAt}`
 */
export function listSavedAssistChats(scope) {
  return listAssistSessions({scope, adopt: () => undefined})
    .map((row) => ({...row, summary: storedSessionLabel(row.summary)}))
}


/**
 * Write a row for every log of the scope that has none (assistSessions.js
 * "The migration"): a chat saved before sessions existed becomes its
 * model's first session. Run by the drawer once it is open, not while it
 * renders, since the writes notify the index's readers.
 *
 * @param {string} scope
 */
export function adoptSavedAssistChats(scope) {
  listAssistSessions({scope, adopt: (key) => noteRow(openLog(key))})
}


/**
 * Before a switch between saved chats: no wait carries over (a paused turn
 * is armed again only in its own chat), and a reply in flight, which the
 * caller aborts, is recorded in its own chat as stopped by the switch.
 */
function stopForSwitch() {
  clearTimer()
  refusedAgain = 0
  const context = forwarding.get(assistChat.get().conversationId)
  if (context) {
    context.stoppedBy = 'chat'
  }
}


/**
 * Write a saved chat's row in the index from its log: its label (the bld
 * chip's summary of it, chatState.js#sessionSummary), its times, and, when
 * it is the chat on screen, the model on screen (which joins its models and
 * is the one it was last shown with) and that model's route, to reopen it
 * from the drawer. A log that has gone (cleared) drops its row.
 *
 * @param {object} log
 * @param {object} [extra] `{projectId}` to move it, `{archived}` to archive it (assistSessions.js)
 */
function noteRow(log, extra = {}) {
  if (!log?.key) {
    return
  }
  const record = log.load()
  if (!record) {
    forgetAssistSession(log.key)
    return
  }
  const summary = sessionSummary(chatFromRecord(record).chat.messages)
  const isOnScreen = session.log.key === log.key && session.modelRoute !== null &&
    session.modelRoute === currentModelRoute()
  const shownPath = isOnScreen ? currentModelPathOf(window.location.pathname) : null
  // Until its first write a session has no row, and the Sessions drawer
  // lists it in its model's row's place, archived while that model's
  // workspace entry is (groupByProject.js). Its first write carries that
  // flag onto its row, so a first message (or a move, or Add model) in an
  // archived model's session doesn't unarchive it (Follow-up W, #2547).
  // Not when the write says: New passes `archived: false`.
  const carried = !Object.prototype.hasOwnProperty.call(extra, 'archived') &&
    readAssistSessionRow(log.key) === null && isModelArchivedInWorkspace(log.key, isOnScreen ? shownPath : null) ?
    {archived: true} : {}
  noteAssistSession(log.key, {
    summary,
    updatedAt: record.updatedAt,
    expiresAt: expiresAt(record),
    ...(isOnScreen ? {modelRoute: session.modelRoute, path: shownPath} : {}),
    ...carried,
    ...extra,
  })
}


/**
 * Whether the workspace keeps a session's first model archived: an entry
 * of the path it is on screen at, or, off screen (Add model has moved on to
 * another model), any entry that opens its key's model (modelKeyOfPath, as
 * the Sessions drawer matches a model with no recorded path).
 *
 * @param {string} sessionKey
 * @param {?string} shownPath its first model's path while that is on screen
 * @return {boolean}
 */
function isModelArchivedInWorkspace(sessionKey, shownPath) {
  const parsed = parseAssistSessionKey(sessionKey)
  if (!parsed) {
    return false
  }
  const {workspaceProjects = [], ungroupedModels = []} = useStore.getState()
  const isFirstOnScreen = shownPath !== null && session.modelRoute === parsed.modelRoute
  return [...workspaceProjects.flatMap((project) => project.models), ...ungroupedModels].some((entry) => {
    if (entry.archived !== true) {
      return false
    }
    if (isFirstOnScreen) {
      return entry.path === shownPath
    }
    try {
      return modelKeyOfPath(entry.path) === parsed.modelRoute
    } catch {
      return false
    }
  })
}


/**
 * Send a turn the user just wrote: its bubble, then its log entry, then
 * forward it.
 *
 * @param {string} text
 * @return {Promise<void>}
 */
export function submitTurn(text) {
  if (session.emptyKey) {
    // No model to be about yet (Follow-up Z): held until one joins.
    holdPrompt(text)
    return Promise.resolve()
  }
  const messageId = uuid()
  const turn = uuid()
  assistChat.update((chat) => ({
    ...chat,
    messages: [...chat.messages, {id: messageId, kind: 'user', text}],
    streamingTurn: turn,
  }))
  session.log.ensure(assistChat.get().conversationId)
  const seq = session.log.appendTurn({text, modelRoute: session.modelRoute ?? undefined})
  noteRow(session.log)
  return forward(seq, {text, messageId, turn, manual: true})
}


/**
 * Stop the reply streaming and send `text` as the next turn (the chat's
 * stop-and-send, ai-workspace.md §9 "Timeouts"), in the chat it was typed
 * in. Waits for the stopped turn's forward to finish, its transcript saved
 * included (`forward` saves synchronously after its `done` settles), so the
 * new bubble isn't saved with the stopped turn too (Codex on #2593). A chat
 * or model switched to meanwhile is not where it was typed: nothing is sent.
 *
 * @param {string} text
 * @param {Function} abort stops the session's turn
 * @param {Function} [beforeSend] called just before it is sent (the panel clears its input)
 * @return {Promise<boolean>} whether it was sent, as soon as the new turn has started (not when it
 *   ends); false leaves the text with the caller
 */
export async function stopAndSubmitTurn(text, abort, beforeSend = () => undefined) {
  const {conversationId, streamingTurn} = assistChat.get()
  const logKey = session.log.key
  assistChat.update((chat) => ({...chat, stoppedTurn: streamingTurn}))
  const inFlight = forwarding.get(conversationId)
  abort()
  const unwound = inFlight ? inFlight.done : whenStreamingEnds(streamingTurn)
  await Promise.race([unwound, new Promise((resolve) => setTimeout(resolve, UNWIND_WAIT_MS))])
  // Past `done`'s settling, so past the stopped forward's own save.
  await Promise.resolve()
  const chat = assistChat.get()
  if (chat.conversationId !== conversationId || session.log.key !== logKey || chat.streamingTurn !== null) {
    return false
  }
  beforeSend()
  // Not awaited: submitTurn's promise runs until the new reply has ended,
  // and the panel's guard against a second Enter is for the stop's unwind
  // only. The new turn is on screen (`streamingTurn`) once it returns
  // (Codex round 2 on #2593).
  void submitTurn(text)
  return true
}


/**
 * @param {?string} turn a `streamingTurn` id
 * @return {Promise<void>} once the chat no longer streams it
 */
function whenStreamingEnds(turn) {
  return new Promise((resolve) => {
    if (turn === null || assistChat.get().streamingTurn !== turn) {
      resolve()
      return
    }
    const unsubscribe = assistChat.subscribe(() => {
      if (assistChat.get().streamingTurn !== turn) {
        unsubscribe()
        resolve()
      }
    })
  })
}


/**
 * Forward the paused turn now, from this tab, ignoring its `notBefore`: the
 * user added a key of their own, or pressed Resume (offered without Web
 * Locks once its time has come). A no-op when nothing is paused.
 *
 * @return {Promise<void>}
 */
export function resumePausedTurnNow() {
  return resume({ignoreNotBefore: true, manual: true})
}


/**
 * Cancel the paused turn: its log entry is cancelled (and its text dropped
 * from the log), its bubble removed, and its text handed back for the input.
 *
 * @return {?string} the text, or null when nothing was paused
 */
export function cancelPausedTurn() {
  const {paused} = assistChat.get()
  if (!paused) {
    return null
  }
  clearTimer()
  session.log.cancel(paused.seq)
  noteRow(session.log)
  assistChat.update((chat) => ({
    ...chat,
    paused: null,
    messages: chat.messages.filter((message) => message.id !== paused.messageId),
  }))
  return paused.text
}


/** New chat (the old shell's): the log of the old one goes, and so does any wait. */
export function forgetAssistConversation() {
  clearTimer()
  refusedAgain = 0
  session.log.clear()
  noteRow(session.log)
}


/** For tests: forget the session and every timer, as a reload would. */
export function resetAssistForward() {
  clearTimer()
  logs.clear()
  setSession({log: openAssistLog(null), modelRoute: null, scope: null})
  forwarding.clear()
  refusedAgain = 0
  joining = null
  carrying = null
  intent = null
  modelGeneration = 0
  resetEmptyAssistSessions()
}


/**
 * Claim a queued turn and run it, then record how it ended. The claim
 * decides: a turn another tab (or an earlier timer) already sent is left
 * alone.
 *
 * @param {number} seq its log entry
 * @param {object} turn
 * @param {string} turn.text
 * @param {string} turn.messageId its bubble
 * @param {string} [turn.turn] the `streamingTurn` already set by submitTurn; else set here
 * @param {boolean} [turn.ignoreNotBefore]
 * @param {boolean} [turn.manual] the user's own action in this tab (assistLog.js "The lock")
 * @return {Promise<void>}
 */
async function forward(seq, {text, messageId, turn, ignoreNotBefore = false, manual = false}) {
  const {log} = session
  if (!turn && !routeIsCurrent(log, seq)) {
    // A timer, restore or Resume for a turn whose model isn't the one loaded
    // (the panel was closed when the user moved on): its tools would act on
    // the wrong model. It stays queued; this checks again, and a return to
    // its model re-arms it anyway.
    clearTimer()
    timer = setTimeout(arm, ROUTE_RETRY_MS)
    return
  }
  const chat = assistChat.get()
  const {conversationId} = chat
  const turnId = turn ?? uuid()
  if (!turn) {
    if (chat.streamingTurn !== null || chat.undoPending) {
      // Something else is running; try again shortly.
      timer = setTimeout(arm, BUSY_RETRY_MS)
      return
    }
    assistChat.update((c) => ({...c, streamingTurn: turnId, paused: null}))
  }
  const claimed = sender !== null && await log.claim(seq, {ignoreNotBefore, manual})
  if (!claimed) {
    const entry = log.turn(seq)
    // Without Web Locks an automatic claim never runs: wait for Resume.
    const awaitingResume = entry?.state === 'queued' && !manual && !log.canAutoForward()
    assistChat.update((c) => {
      const next = {...c, streamingTurn: c.streamingTurn === turnId ? null : c.streamingTurn}
      if (entry?.state === 'queued') {
        // Not due yet, the lock was busy, or it waits for Resume: still paused.
        next.paused = {seq, text, notBefore: entry.notBefore, tier: entry.tier, messageId, awaitingResume}
      } else if (entry?.state === 'sent' || entry?.state === 'answered') {
        next.messages = [...c.messages, {id: uuid(), kind: 'notice', text: SENT_ELSEWHERE_NOTICE}]
      }
      return next
    })
    if (entry?.state === 'queued' && !awaitingResume) {
      clearTimer()
      timer = setTimeout(arm, BUSY_RETRY_MS)
    }
    return
  }
  const earlier = forwarding.get(conversationId)
  if (earlier) {
    // An aborted send of this conversation still unwinding: let its
    // messages land on its own turn first (the note on `forwarding`). An
    // aborted turn ends promptly; the cap only keeps a stuck one from
    // blocking the user.
    await Promise.race([earlier.done, new Promise((resolve) => setTimeout(resolve, UNWIND_WAIT_MS))])
  }
  let finished
  const context = {seq, log, done: new Promise((resolve) => {
    finished = resolve
  })}
  forwarding.set(conversationId, context)
  let outcome
  try {
    outcome = await sender({text, messageId, turn: turnId, conversationId})
  } finally {
    if (forwarding.get(conversationId) === context) {
      forwarding.delete(conversationId)
    }
    finished()
  }
  // A New chat or another model while it ran: the outcome goes to this
  // turn's own log, and the chat on screen, another one's, is left alone.
  // By key: a return to this model opens a new log object over the same key.
  const onScreen = assistChat.get().conversationId === conversationId && session.log.key === log.key
  if (outcome?.refusal) {
    const notBefore = nextNotBefore(outcome.refusal.resumeAt, Boolean(!turn))
    const tier = outcome.refusal.tier ?? null
    let next = log.requeue(seq, {notBefore, tier})
    if (next === null && onScreen) {
      log.ensure(conversationId)
      next = log.appendTurn({text, notBefore, tier, modelRoute: log.turn(seq)?.modelRoute})
    }
    if (onScreen) {
      assistChat.update((c) => ({...c, paused: {seq: next, text, notBefore, tier, messageId, awaitingResume: false}}))
      arm()
    }
    noteRow(log)
    return
  }
  refusedAgain = 0
  const shown = onScreen ? shownSince(messageId) : []
  if (shown.length === 0) {
    // Stopped by a switch to another model (attachAssistSession aborts it)
    // or to another saved chat (stopForSwitch marks the context), and its
    // bubbles went with the chat: kept as interrupted, which a return to
    // this model or chat shows with its question, and never resends.
    log.settle(seq, 'interrupted', {stoppedBy: context.stoppedBy ?? null})
    noteRow(log)
    return
  }
  log.settle(seq, 'answered')
  log.appendShown(seq, shown)
  noteRow(log)
}


/**
 * @param {number} resumeAt the relay's
 * @param {boolean} wasResend whether the refused send was itself a resume
 * @return {number} when to try again
 */
function nextNotBefore(resumeAt, wasResend) {
  const jitter = RESUME_JITTER_MIN_MS + Math.floor(Math.random() * (RESUME_JITTER_MAX_MS - RESUME_JITTER_MIN_MS))
  if (!wasResend) {
    refusedAgain = 0
    return resumeAt + jitter
  }
  refusedAgain++
  const backoff = Math.min(REFUSED_AGAIN_MAX_MS, REFUSED_AGAIN_MIN_MS * (2 ** (refusedAgain - 1)))
  return Math.max(resumeAt, Date.now() + backoff) + jitter
}


/**
 * @param {object} [options]
 * @param {boolean} [options.ignoreNotBefore]
 * @param {boolean} [options.manual]
 * @return {Promise<void>}
 */
function resume({ignoreNotBefore = false, manual = false} = {}) {
  const {paused} = assistChat.get()
  if (!paused) {
    return Promise.resolve()
  }
  clearTimer()
  return forward(paused.seq, {text: paused.text, messageId: paused.messageId, ignoreNotBefore, manual})
}


/** Wait for the paused turn's time, or forward it if it has come and the page is visible. */
function arm() {
  clearTimer()
  const {paused} = assistChat.get()
  if (!paused) {
    return
  }
  const wait = (paused.notBefore ?? 0) - Date.now()
  if (wait > 0) {
    timer = setTimeout(arm, Math.min(wait, MAX_TIMER_MS))
    return
  }
  if (!session.log.canAutoForward()) {
    // No Web Locks: the time has come, and the notice offers Resume.
    if (!paused.awaitingResume) {
      assistChat.update((c) => (c.paused ? {...c, paused: {...c.paused, awaitingResume: true}} : c))
    }
    return
  }
  if (isHidden()) {
    // Background tabs' timers are throttled and their user isn't looking:
    // the visibilitychange listener forwards it when they are back.
    return
  }
  void resume()
}


/**
 * Show the session's log in the chat and arm its queued turn.
 *
 * @param {object} options
 * @param {boolean} options.replace false on a page's first session: leave a
 *   chat already going (it carries on, logged from its next turn); true on a
 *   model switch: the chat becomes this model's, or empty
 * @return {Promise<void>}
 */
async function restore({replace}) {
  const isBusy = () => assistInstance.current !== null || assistChat.get().messages.length > 0
  if (!replace && isBusy()) {
    return
  }
  const {log} = session
  const record = log.load()
  const restored = record ? chatFromRecord(record) : {chat: initialAssistChat(), messages: []}
  if (restored.messages.length > 0 &&
      (await assistConversationStore.load(restored.chat.conversationId)).length === 0) {
    // The history the next turn carries. A model this page has shown before
    // still has its own in the page's store, so it isn't added twice.
    await assistConversationStore.append(restored.chat.conversationId, restored.messages)
  }
  if (session.log !== log || (!replace && isBusy())) {
    // Switched again, or the user started a chat, while that ran.
    return
  }
  assistChat.update(() => restored.chat)
  const instance = assistInstance.current
  if (instance) {
    instance.session = instance.assist.open(restored.chat.conversationId)
  }
  const {paused} = restored.chat
  if (paused) {
    if (Number.isFinite(paused.notBefore)) {
      // The meter shows the wall, as it did before; the dialog and its
      // quota_limit_reached were that refusal's, already counted.
      showCreditsExhausted(paused.tier)
    }
    arm()
  }
  // Its row learns the route of the model it is shown on, so the drawer can
  // reopen it (a chat saved before sessions existed has none yet).
  noteRow(log)
}


/**
 * @param {object} record a session log's
 * @return {{chat: object, messages: Array<object>}} the chat it shows, and the history it holds
 */
function chatFromRecord(record) {
  const messages = record.entries.filter((e) => e.kind === 'messages').flatMap((e) => e.messages)
  const shownTurns = new Set(record.entries.filter((e) => e.kind === 'shown').map((e) => e.turn))
  const bubbles = []
  let paused = null
  for (const entry of record.entries) {
    if (entry.kind === 'shown') {
      bubbles.push(...entry.bubbles)
    } else if (entry.kind === 'turn' && !shownTurns.has(entry.seq) &&
        (entry.state === 'queued' || entry.state === 'sent' || entry.state === 'interrupted')) {
      // A queued turn waits (or is due). A sent one with nothing shown was
      // cut off by a reload, and an interrupted one by a switch to another
      // model: each is shown as asked, with why it has no reply, and not
      // sent again (it may have run tools); the user can ask again.
      const messageId = `turn-${entry.seq}`
      bubbles.push({id: messageId, kind: 'user', text: entry.text,
        ...(typeof entry.modelRoute === 'string' ? {modelRoute: entry.modelRoute} : {})})
      if (entry.state === 'queued') {
        paused = {seq: entry.seq, text: entry.text, notBefore: entry.notBefore, tier: entry.tier, messageId,
          awaitingResume: false}
      } else {
        let notice = CUT_OFF_NOTICE
        if (entry.state === 'interrupted') {
          notice = entry.stoppedBy === 'chat' ? SWITCHED_CHAT_NOTICE : INTERRUPTED_NOTICE
        }
        bubbles.push({id: `turn-${entry.seq}-stopped`, kind: 'notice', text: notice})
      }
    }
  }
  // A bubble records the model it was shown with (stampModel; a shown
  // turn's bubbles are logged with it, a turn's entry has its own); one
  // from before sessions of several models was about the key's own.
  const keyModel = parseAssistSessionKey(record.key ?? '')?.modelRoute ?? null
  const stamped = keyModel ? bubbles.map((b) => (b.modelRoute ? b : {...b, modelRoute: keyModel})) : bubbles
  return {chat: {...initialAssistChat(), conversationId: record.conversationId, messages: stamped, paused}, messages}
}


/**
 * @param {string} messageId the turn's user bubble
 * @return {Array<object>} the turn's bubbles from that one on, as the log keeps them: no live
 *   stream, and no Undo, which belongs to this page's session and can't come back after a reload
 */
function shownSince(messageId) {
  const {messages} = assistChat.get()
  const start = messages.findIndex((message) => message.id === messageId)
  const turn = start < 0 ? [] : messages.slice(start)
  return JSON.parse(JSON.stringify(turn.map((message) => ({
    ...message,
    live: false,
    ...(message.kind === 'tasks' ? {tasks: message.tasks.map((task) => ({...task, undoable: false}))} : {}),
  }))))
}


/** Stop waiting: the paused turn's timer, or a busy retry. */
function clearTimer() {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}


/** @return {boolean} whether the page is in the background */
function isHidden() {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}


/**
 * @param {object} log the turn's
 * @param {number} seq the turn
 * @return {boolean} whether the model loaded now is the turn's own (a
 *   memory-only log, which has no model, always is)
 */
function routeIsCurrent(log, seq) {
  if (log.key === null) {
    return true
  }
  // The turn's own model and sign-in, and its own saved chat: a paused turn
  // is sent only from the chat it was asked in, on the model it was asked
  // about (recorded on the turn since Follow-up F; before, the key's).
  const parsed = parseAssistSessionKey(log.key)
  const route = currentModelRoute()
  const turnModel = log.turn(seq)?.modelRoute ?? parsed?.modelRoute
  return parsed !== null && route !== null && session.scope !== null &&
    turnModel === route && parsed.scope === session.scope && session.log.key === log.key
}


/** @return {?string} the model loaded now, by the store's route (not the panel's) */
function currentModelRoute() {
  const {modelPath} = useStore.getState()
  return modelPath ? modelIdentity(modelPath) : null
}


/**
 * Each new bubble records the model it was shown with (`modelRoute`), so a
 * session of several models never resolves an element chip's ref in another
 * model (RefChip.jsx; interface-shell.md "Follow-up F"). Run on every change
 * of the chat; the update it makes finds nothing left to stamp.
 */
function stampModel() {
  const route = session.modelRoute
  const {messages} = assistChat.get()
  if (route === null || messages.every((m) => m.modelRoute)) {
    return
  }
  assistChat.update((chat) => ({
    ...chat,
    messages: chat.messages.map((m) => (m.modelRoute ? m : {...m, modelRoute: route})),
  }))
}


/** The page-level listeners, installed with the first session. */
function listen() {
  if (listening || typeof window === 'undefined') {
    return
  }
  listening = true
  assistChat.subscribe(stampModel)
  onInAppModelOpen(joinOpenedBackdrop)
  // The model route, watched here rather than only by the panel, which is
  // unmounted while closed: a switch to another model with the panel away
  // still moves the chat to that model's session and stops A's timer.
  useStore.subscribe((state, previous) => {
    if (state.model !== previous.model && state.model) {
      modelGeneration++
    }
    if (state.modelPath !== previous.modelPath && session.scope !== null) {
      const route = currentModelRoute()
      if (route !== null) {
        void attachAssistSession({modelRoute: route, scope: session.scope})
      }
    }
    // A model opened into a session with no model joins it once ready.
    if (session.emptyKey && (state.model !== previous.model || state.isModelReady !== previous.isModelReady)) {
      maybeJoinEmpty()
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (!isHidden()) {
      arm()
    }
  })
  // Another tab on the same model wrote the log: if it sent our paused
  // turn, stop waiting for it here.
  window.addEventListener('storage', (event) => {
    const {paused} = assistChat.get()
    if (!paused || event.key !== session.log.key) {
      return
    }
    const state = session.log.turn(paused.seq)?.state
    if (state === 'queued') {
      return
    }
    clearTimer()
    assistChat.update((chat) => ({
      ...chat,
      paused: null,
      messages: state === 'sent' || state === 'answered' ?
        [...chat.messages, {id: uuid(), kind: 'notice', text: SENT_ELSEWHERE_NOTICE}] : chat.messages,
    }))
  })
}
