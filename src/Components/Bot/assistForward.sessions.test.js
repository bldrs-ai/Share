import {openAssistLog} from './assistLog'
import {assistSessionKey} from './assistSessionKey'


/**
 * The new shell's sessions as saved chats (design/new/interface-shell.md
 * "Follow-up E", #2494), driven through assistForward.js as the Sessions
 * drawer drives it. The harness is assistForward.test.js's: a fresh copy of
 * the modules per page load, over the one jsdom localStorage.
 */


/* eslint-disable no-magic-numbers */
const A = 'https://bldrs.ai/a.ifc'
const B = 'https://bldrs.ai/b.ifc'
const SCOPE = 'anonymous'
const START = Date.parse('2026-12-06T12:00:00.000Z')


/**
 * @param {Array<object>} outcomes what each send resolves to, in order (default `{}`: answered)
 * @return {object} the modules and the sender's calls
 */
function page(outcomes = []) {
  let forward
  let state
  let store
  let sessions
  jest.isolateModules(() => {
    forward = require('./assistForward')
    state = require('./assistState')
    sessions = require('./assistSessions')
    store = require('../../store/useStore').default
  })
  store.setState({modelPath: {downloadUrl: A}})
  const sends = []
  forward.setTurnSender(async ({text, turn, conversationId}) => {
    sends.push(text)
    const outcome = outcomes.shift() ?? {}
    if (outcome.wait) {
      await outcome.wait
    }
    if (!outcome.refusal) {
      await forward.assistLoggedConversationStore.append(conversationId,
        [{role: 'user', content: text}, {role: 'assistant', content: `re: ${text}`}])
    }
    // As runTurn does: updates land only in the chat they were sent in.
    state.assistChat.update((chat) => (chat.conversationId !== conversationId ? chat : {...chat,
      streamingTurn: chat.streamingTurn === turn ? null : chat.streamingTurn,
      messages: outcome.refusal ? chat.messages :
        [...chat.messages, {id: `reply-${sends.length}`, kind: 'assistant', text: `re: ${text}`}]}))
    return outcome.refusal ? {refusal: outcome.refusal} : {}
  })
  return {forward, state, store, sessions, sends}
}


/**
 * @param {object} tab
 * @param {string} modelRoute
 */
async function goTo(tab, modelRoute) {
  tab.store.setState({modelPath: {downloadUrl: modelRoute}})
  await tab.forward.attachAssistSession({modelRoute, scope: SCOPE})
  await flush()
}


/** Let pending promises run. */
async function flush() {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve()
  }
}


/** @param {number} ms */
async function advance(ms) {
  const STEP = 250
  for (let t = 0; t < ms; t += STEP) {
    jest.advanceTimersByTime(Math.min(STEP, ms - t))
    await flush()
  }
}


/**
 * @param {object} tab
 * @return {Array<Array<string>>} the chat's bubbles as [kind, text]
 */
function shown(tab) {
  return tab.state.assistChat.get().messages.map((m) => [m.kind, m.text])
}


/**
 * @param {object} tab
 * @return {Array<string>} the saved chats' labels, newest first
 */
function labels(tab) {
  tab.forward.adoptSavedAssistChats(SCOPE)
  return tab.forward.listSavedAssistChats(SCOPE).map((row) => row.summary)
}


describe('Bot/assistForward: saved chats', () => {
  beforeEach(() => {
    jest.useFakeTimers({now: START})
    localStorage.clear()
    const tails = new Map()
    Object.defineProperty(navigator, 'locks', {configurable: true, value: {
      request: (name, cb) => {
        const run = (tails.get(name) ?? Promise.resolve()).then(() => cb())
        tails.set(name, run.catch(() => undefined))
        return run
      },
    }})
  })

  afterEach(() => {
    jest.useRealTimers()
    delete navigator.locks
  })


  it('New session gives an empty chat, keeps the first saved under its label, and is what a reload shows', async () => {
    const tab = page()
    await goTo(tab, A)
    await tab.forward.submitTurn('first question')
    await flush()
    expect(labels(tab)).toEqual(['re: first question'])
    const firstKey = tab.forward.assistCurrentSession.get().key
    expect(firstKey).toBe(assistSessionKey({modelRoute: A, scope: SCOPE}))

    expect(tab.forward.startNewAssistSession({modelRoute: A, scope: SCOPE})).toBe(true)
    expect(shown(tab)).toEqual([])
    const newKey = tab.forward.assistCurrentSession.get().key
    expect(newKey).not.toBe(firstKey)
    expect(tab.forward.assistCurrentSession.get().switches).toBe(1)
    // An empty chat isn't listed; the first is, unchanged.
    expect(labels(tab)).toEqual(['re: first question'])
    expect(tab.sessions.activeAssistSession({scope: SCOPE, modelRoute: A})).toBe(newKey)

    jest.advanceTimersByTime(1000)
    await tab.forward.submitTurn('second question')
    await flush()
    expect(labels(tab)).toEqual(['re: second question', 're: first question'])

    tab.forward.resetAssistForward()
    const reloaded = page()
    await goTo(reloaded, A)
    expect(shown(reloaded)).toEqual([['user', 'second question'], ['assistant', 're: second question']])
  })

  it('a click on another saved chat of this model brings its messages back, the open one staying saved', async () => {
    const tab = page()
    await goTo(tab, A)
    await tab.forward.submitTurn('one')
    await flush()
    const one = tab.forward.assistCurrentSession.get().key
    tab.forward.startNewAssistSession({modelRoute: A, scope: SCOPE})
    jest.advanceTimersByTime(1000)
    await tab.forward.submitTurn('two')
    await flush()
    const two = tab.forward.assistCurrentSession.get().key

    expect(tab.forward.switchAssistSession(one)).toBe('shown')
    await flush()
    expect(shown(tab)).toEqual([['user', 'one'], ['assistant', 're: one']])
    expect(tab.forward.assistCurrentSession.get().key).toBe(one)
    // The history the next turn carries is this chat's.
    expect(await tab.state.assistConversationStore.load(tab.state.assistChat.get().conversationId)).toEqual([
      {role: 'user', content: 'one'}, {role: 'assistant', content: 're: one'}])
    expect(labels(tab)).toEqual(['re: two', 're: one'])

    tab.forward.switchAssistSession(two)
    await flush()
    expect(shown(tab)).toEqual([['user', 'two'], ['assistant', 're: two']])
  })

  it('a saved chat about another model is shown once that model is opened', async () => {
    const tab = page()
    await goTo(tab, B)
    await tab.forward.submitTurn('about b')
    await flush()
    const onB = tab.forward.assistCurrentSession.get().key
    await goTo(tab, A)
    await tab.forward.submitTurn('about a')
    await flush()
    // B has a second chat, the newer; the drawer picks the older.
    expect(tab.forward.switchAssistSession(onB)).toBe('otherModel')
    expect(shown(tab)).toEqual([['user', 'about a'], ['assistant', 're: about a']])
    await goTo(tab, B)
    expect(shown(tab)).toEqual([['user', 'about b'], ['assistant', 're: about b']])
    expect(tab.forward.assistCurrentSession.get().key).toBe(onB)
  })

  it('labels a chat with only the user\'s words "You: …", and lists no chat of another scope', async () => {
    const tab = page([{refusal: {resumeAt: START + 3600000, tier: 'anonymous'}}])
    await goTo(tab, A)
    await tab.forward.submitTurn('are you there')
    await flush()
    expect(labels(tab)).toEqual(['You: are you there'])
    expect(tab.forward.listSavedAssistChats('user-1234abcd')).toEqual([])
  })

  it('records the route of the model a chat was shown on, so the drawer can reopen it', async () => {
    window.history.pushState({}, '', '/share/v/p/a.ifc/12/34')
    const tab = page()
    await goTo(tab, A)
    await tab.forward.submitTurn('hello')
    await flush()
    expect(tab.forward.listSavedAssistChats(SCOPE)[0].path).toBe('/share/v/p/a.ifc')
    window.history.pushState({}, '', '/')
  })

  it('adopts a conversation saved before sessions existed as its model\'s first session', async () => {
    // What the old code left: one log under the model's two-part key.
    const legacy = openAssistLog(assistSessionKey({modelRoute: B, scope: SCOPE}))
    legacy.begin('conv-old')
    const seq = legacy.appendTurn({text: 'old question'})
    legacy.settle(seq, 'answered')
    legacy.appendShown(seq, [{id: 'u', kind: 'user', text: 'old question'}, {id: 'a', kind: 'assistant', text: 'old answer'}])
    const tab = page()
    await goTo(tab, A)
    expect(tab.forward.listSavedAssistChats(SCOPE)).toEqual([])
    tab.forward.adoptSavedAssistChats(SCOPE)
    const rows = tab.forward.listSavedAssistChats(SCOPE)
    expect(rows).toMatchObject([{key: assistSessionKey({modelRoute: B, scope: SCOPE}), modelRoute: B, summary: 'old answer',
      path: null}])
    // Opening its model shows it, as before sessions.
    await goTo(tab, B)
    expect(shown(tab)).toEqual([['user', 'old question'], ['assistant', 'old answer']])
  })

  // Follow-up H (#2501): a row written before the label read links as text
  // holds their markup, cut by the ellipsis; it is read as text, not rewritten.
  it('reads a label stored with a link\'s markup as its text', async () => {
    const tab = page()
    await goTo(tab, A)
    const key = assistSessionKey({modelRoute: B, scope: SCOPE})
    tab.sessions.noteAssistSession(key, {summary: '[Together](ref:e…', updatedAt: START, expiresAt: START + 3600000})
    expect(tab.forward.listSavedAssistChats(SCOPE)).toMatchObject([{key, summary: 'Together…'}])
    expect(tab.sessions.readAssistSessionRow(key).summary).toBe('[Together](ref:e…')
  })

  it('deletes a saved chat; deleting the open one leaves an empty chat on its model', async () => {
    const tab = page()
    await goTo(tab, A)
    await tab.forward.submitTurn('one')
    await flush()
    const one = tab.forward.assistCurrentSession.get().key
    tab.forward.startNewAssistSession({modelRoute: A, scope: SCOPE})
    await tab.forward.submitTurn('two')
    await flush()
    const two = tab.forward.assistCurrentSession.get().key

    expect(tab.forward.deleteAssistSession(one)).toBe(true)
    expect(labels(tab)).toEqual(['re: two'])
    expect(localStorage.getItem(one)).toBeNull()

    expect(tab.forward.deleteAssistSession(two)).toBe(true)
    expect(shown(tab)).toEqual([])
    expect(labels(tab)).toEqual([])
    expect(tab.forward.assistCurrentSession.get().key).not.toBe(two)
  })

  it('a switch while a reply streams stops it, and its chat keeps the turn as stopped by the switch', async () => {
    let release
    const wait = new Promise((resolve) => {
      release = resolve
    })
    const tab = page([{wait}])
    await goTo(tab, A)
    void tab.forward.submitTurn('long one')
    await flush()
    expect(tab.state.assistChat.get().streamingTurn).not.toBeNull()
    const streaming = tab.forward.assistCurrentSession.get().key

    tab.forward.startNewAssistSession({modelRoute: A, scope: SCOPE})
    expect(shown(tab)).toEqual([])
    release()
    await flush()
    // The reply landed nowhere: the new chat is untouched.
    expect(shown(tab)).toEqual([])
    const turn = openAssistLog(streaming).load().entries.find((e) => e.kind === 'turn')
    expect(turn).toMatchObject({state: 'interrupted', stoppedBy: 'chat'})

    tab.forward.switchAssistSession(streaming)
    await flush()
    expect(shown(tab)).toEqual([['user', 'long one'], ['notice', tab.forward.SWITCHED_CHAT_NOTICE]])
  })

  it('a paused turn is sent only from its own chat', async () => {
    const tab = page([{refusal: {resumeAt: START + 5000, tier: 'anonymous'}}])
    await goTo(tab, A)
    await tab.forward.submitTurn('wait for me')
    await flush()
    const paused = tab.forward.assistCurrentSession.get().key
    expect(tab.state.assistChat.get().paused).toMatchObject({text: 'wait for me'})

    tab.forward.startNewAssistSession({modelRoute: A, scope: SCOPE})
    await advance(5000 + tab.forward.RESUME_JITTER_MAX_MS + 1000)
    expect(tab.sends).toEqual(['wait for me'])

    tab.forward.switchAssistSession(paused)
    await flush()
    await advance(1000)
    expect(tab.sends).toEqual(['wait for me', 'wait for me'])
  })

  it('refuses New session and a switch while an undo runs, as New chat is disabled then', async () => {
    const tab = page()
    await goTo(tab, A)
    tab.state.assistChat.update((chat) => ({...chat, undoPending: true}))
    expect(tab.forward.startNewAssistSession({modelRoute: A, scope: SCOPE})).toBe(false)
    expect(tab.forward.switchAssistSession(assistSessionKey({modelRoute: B, scope: SCOPE}))).toBe('refused')
  })
})
