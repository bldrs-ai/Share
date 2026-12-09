import {openAssistLog} from './assistLog'
import {assistSessionKey, newAssistSessionId} from './assistSessionKey'
import modelKeyOfPath from '../../routes/modelKeyOfPath'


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
  // Empty chats are listed too (summary null; Follow-up F), but the drawer
  // shows one only while it is on screen, so these are the chats with words.
  return tab.forward.listSavedAssistChats(SCOPE).map((row) => row.summary).filter((label) => label !== null)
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

  it('records the hosted home model\'s route with an element selected, so its chat reopens it from another model', async () => {
    // The owner's report: a chat on the home model showed "Open index.ifc
    // to see this chat" from another model. Its key is the view's own.
    const home = modelKeyOfPath('/share/v/p/index.ifc/12/34')
    expect(home).toBe(modelKeyOfPath('/share/v/p/index.ifc'))
    window.history.pushState({}, '', '/share/v/p/index.ifc/12/34')
    const tab = page()
    await goTo(tab, home)
    await tab.forward.submitTurn('about home')
    await flush()
    window.history.pushState({}, '', '/share/v/p/b.ifc')
    await goTo(tab, B)
    const row = tab.forward.listSavedAssistChats(SCOPE).find((r) => r.summary === 're: about home')
    expect(tab.forward.switchAssistSession(row.key)).toBe('otherModel')
    expect(tab.forward.assistSessionReopenModel(row)).toEqual({modelRoute: home, path: '/share/v/p/index.ifc'})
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


  describe('a session of several models (Follow-up F)', () => {
    const C = 'https://bldrs.ai/c.ifc'
    const models = (tab, key) => tab.sessions.assistSessionModels(tab.sessions.readAssistSessionRow(key))
      .map((m) => m.modelRoute)

    it('Add model: the next model opened joins the session on screen, and its chat stays', async () => {
      const tab = page()
      await goTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      const switches = tab.forward.assistCurrentSession.get().switches
      expect(tab.forward.armAssistSessionJoin()).toBe(true)
      await goTo(tab, B)
      expect(tab.forward.assistCurrentSession.get()).toMatchObject({key, modelRoute: B, switches})
      expect(shown(tab)).toEqual([['user', 'about a'], ['assistant', 're: about a']])
      expect(models(tab, key)).toEqual([A, B])
      expect(tab.sessions.readAssistSessionRow(key).lastModelRoute).toBe(B)
      // B's chat is now this one, after a reload too.
      expect(tab.sessions.activeAssistSession({scope: SCOPE, modelRoute: B})).toBe(key)
      // Back on A: it holds A, so it stays, even with A's pointer naming
      // another of A's sessions (a model in several, made active in another tab).
      const elsewhere = assistSessionKey({modelRoute: A, scope: SCOPE, sessionId: newAssistSessionId()})
      openAssistLog(elsewhere).begin('conversation-elsewhere')
      tab.sessions.setActiveAssistSession(elsewhere, {modelRoute: A})
      await goTo(tab, A)
      expect(tab.forward.assistCurrentSession.get()).toMatchObject({key, modelRoute: A, switches})
      // A reload on B shows it.
      const reload = page()
      await goTo(reload, B)
      expect(reload.forward.assistCurrentSession.get().key).toBe(key)
      expect(shown(reload).map(([, text]) => text)).toEqual(['about a', 're: about a'])
    })

    it('without Add model, another model shows its own chat; an armed join expires', async () => {
      const tab = page()
      await goTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      await goTo(tab, B)
      expect(tab.forward.assistCurrentSession.get().key).toBe(assistSessionKey({modelRoute: B, scope: SCOPE}))
      expect(shown(tab)).toEqual([])
      expect(models(tab, key)).toEqual([A])
      await goTo(tab, A)
      expect(tab.forward.armAssistSessionJoin()).toBe(true)
      jest.advanceTimersByTime(tab.forward.JOIN_TTL_MS + 1)
      await goTo(tab, C)
      expect(tab.forward.assistCurrentSession.get().key).toBe(assistSessionKey({modelRoute: C, scope: SCOPE}))
      expect(models(tab, key)).toEqual([A])
      // Disarmed by hand, too.
      await goTo(tab, A)
      tab.forward.armAssistSessionJoin()
      tab.forward.disarmAssistSessionJoin()
      await goTo(tab, B)
      expect(tab.forward.assistCurrentSession.get().key).not.toBe(key)
    })

    it('a reply streaming when the view moves to another model of the session is stopped', async () => {
      // Its tools would act on the model now on screen with refs about the
      // last one, so the move stops it (the assistant's session aborts, and
      // the chat shows the runtime's own stopped notice, BotChat.jsx).
      let release
      const tab = page([{wait: new Promise((resolve) => {
        release = resolve
      })}])
      await goTo(tab, A)
      void tab.forward.submitTurn('slow')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      let aborts = 0
      tab.state.assistInstance.current = {
        session: {abort: () => {
          aborts++
        }},
        // What a restore reopens the conversation with, were the move a switch.
        assist: {open: () => ({abort: () => undefined})},
      }
      tab.forward.armAssistSessionJoin()
      await goTo(tab, B)
      expect(aborts).toBeGreaterThan(0)
      expect(tab.forward.assistCurrentSession.get().key).toBe(key)
      tab.state.assistInstance.current = null
      release()
      await flush()
    })

    it('a turn that opens a model itself carries on there, in this chat (cad.buildPart, #2577)', async () => {
      // The opposite of the test above: the turn's own tool opened the model
      // and armed the carry, so the move neither aborts nor stops it.
      let release
      const tab = page([{wait: new Promise((resolve) => {
        release = resolve
      })}])
      await goTo(tab, A)
      void tab.forward.submitTurn('build a part')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      const turn = tab.state.assistChat.get().streamingTurn
      expect(turn).not.toBeNull()
      let aborts = 0
      tab.state.assistInstance.current = {
        session: {abort: () => {
          aborts++
        }},
        assist: {open: () => ({abort: () => undefined})},
      }
      expect(tab.forward.carryAssistTurnToNextModel()).toBe(true)
      await goTo(tab, B)
      expect(aborts).toBe(0)
      expect(tab.state.assistChat.get()).toMatchObject({streamingTurn: turn, stoppedTurn: null})
      expect(tab.forward.assistCurrentSession.get()).toMatchObject({key, modelRoute: B})
      expect(models(tab, key)).toEqual([A, B])
      tab.state.assistInstance.current = null
      release()
      await flush()
      expect(shown(tab)).toEqual([['user', 'build a part'], ['assistant', 're: build a part']])
      // Taken once: the next model opened is an ordinary switch.
      await goTo(tab, C)
      expect(tab.forward.assistCurrentSession.get().key).toBe(assistSessionKey({modelRoute: C, scope: SCOPE}))
    })

    it('a turn carry is refused with no turn in flight, and expires', async () => {
      const tab = page()
      await goTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      expect(tab.forward.carryAssistTurnToNextModel()).toBe(false)
      await goTo(tab, B)
      expect(tab.forward.assistCurrentSession.get().key).not.toBe(key)
      // Armed while a turn streams, but the open never reached the route in time.
      let release
      const slow = page([{wait: new Promise((resolve) => {
        release = resolve
      })}])
      await goTo(slow, A)
      void slow.forward.submitTurn('slow')
      await flush()
      const slowKey = slow.forward.assistCurrentSession.get().key
      expect(slow.forward.carryAssistTurnToNextModel()).toBe(true)
      jest.advanceTimersByTime(slow.forward.CARRY_TTL_MS + 1)
      await goTo(slow, C)
      expect(slow.forward.assistCurrentSession.get().key).not.toBe(slowKey)
      release()
      await flush()
    })

    it('each bubble records the model it was shown with, after a reload too', async () => {
      const tab = page()
      await goTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      tab.forward.armAssistSessionJoin()
      await goTo(tab, B)
      await tab.forward.submitTurn('about b')
      await flush()
      const byText = (t) => Object.fromEntries(t.state.assistChat.get().messages.map((m) => [m.text, m.modelRoute]))
      const expected = {'about a': A, 're: about a': A, 'about b': B, 're: about b': B}
      expect(byText(tab)).toEqual(expected)
      const reload = page()
      await goTo(reload, A)
      expect(byText(reload)).toEqual(expected)
    })

    it('a session of models not on screen: switching to it opens the one it last showed', async () => {
      const tab = page()
      await goTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      tab.forward.armAssistSessionJoin()
      await goTo(tab, B)
      tab.forward.armAssistSessionJoin()
      await goTo(tab, C)
      await goTo(tab, A)
      expect(tab.sessions.readAssistSessionRow(key).lastModelRoute).toBe(A)
      // On a model it doesn't hold, the chat there is another one.
      const elsewhere = 'https://bldrs.ai/d.ifc'
      await goTo(tab, elsewhere)
      expect(tab.forward.assistCurrentSession.get().key).not.toBe(key)
      expect(tab.forward.switchAssistSession(key)).toBe('otherModel')
      const row = tab.forward.listSavedAssistChats(SCOPE).find((r) => r.key === key)
      expect(tab.forward.assistSessionReopenModel(row).modelRoute).toBe(A)
      await goTo(tab, A)
      expect(tab.forward.assistCurrentSession.get().key).toBe(key)
    })

    it('a model of the session shown again keeps this session, over that model\'s own chat', async () => {
      const tab = page()
      await goTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      tab.forward.armAssistSessionJoin()
      await goTo(tab, B)
      // Another session on B becomes B's active one.
      expect(tab.forward.startNewAssistSession({modelRoute: B, scope: SCOPE})).toBe(true)
      await tab.forward.submitTurn('other on b')
      await flush()
      const other = tab.forward.assistCurrentSession.get().key
      expect(tab.sessions.activeAssistSession({scope: SCOPE, modelRoute: B})).toBe(other)
      // Back to the first session (it holds B, on screen): switched in place.
      expect(tab.forward.switchAssistSession(key)).toBe('shown')
      expect(tab.forward.assistCurrentSession.get().key).toBe(key)
      await goTo(tab, A)
      // B under it, clicked: B shows this session, not B's other chat.
      await goTo(tab, B)
      expect(tab.forward.assistCurrentSession.get().key).toBe(key)
    })

    it('switching to a session whose model another session on screen also holds shows the one picked', async () => {
      const tab = page()
      await goTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      const first = tab.forward.assistCurrentSession.get().key
      tab.forward.armAssistSessionJoin()
      await goTo(tab, B)
      // A second session, on B only.
      tab.forward.startNewAssistSession({modelRoute: B, scope: SCOPE})
      const second = tab.forward.assistCurrentSession.get().key
      expect(tab.forward.switchAssistSession(first)).toBe('shown')
      await goTo(tab, A)
      expect(tab.forward.assistCurrentSession.get().key).toBe(first)
      // The second, picked while on A: B opens, and shows it, although the
      // session on screen holds B too.
      expect(tab.forward.switchAssistSession(second)).toBe('otherModel')
      await goTo(tab, B)
      expect(tab.forward.assistCurrentSession.get().key).toBe(second)
    })

    it('a turn waiting to be sent keeps the model it was asked on, after a reload too', async () => {
      const tab = page([{}, {refusal: {resumeAt: START + (3600 * 1000), tier: 'free'}}])
      await goTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      tab.forward.armAssistSessionJoin()
      await goTo(tab, B)
      await tab.forward.submitTurn('about b')
      await flush()
      expect(tab.state.assistChat.get().paused).not.toBeNull()
      const reload = page()
      await goTo(reload, A)
      const waiting = reload.state.assistChat.get().messages.find((m) => m.text === 'about b')
      expect(waiting.modelRoute).toBe(B)
    })

    it('moves a session to a project and back to Recents; New stores the project it is given', async () => {
      const tab = page()
      await goTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      tab.forward.moveAssistSession(key, 'p1')
      expect(tab.sessions.readAssistSessionRow(key).projectId).toBe('p1')
      await tab.forward.submitTurn('again')
      await flush()
      expect(tab.sessions.readAssistSessionRow(key).projectId).toBe('p1')
      tab.forward.moveAssistSession(key, null)
      expect(tab.sessions.readAssistSessionRow(key).projectId).toBeNull()
      expect(tab.forward.startNewAssistSession({modelRoute: A, scope: SCOPE, projectId: 'p2'})).toBe(true)
      const fresh = tab.forward.assistCurrentSession.get().key
      expect(tab.sessions.readAssistSessionRow(fresh)).toMatchObject({projectId: 'p2', summary: null})
      expect(tab.forward.startNewAssistSession({modelRoute: A, scope: SCOPE})).toBe(true)
      const unplaced = tab.forward.assistCurrentSession.get().key
      expect(Object.prototype.hasOwnProperty.call(tab.sessions.readAssistSessionRow(unplaced), 'projectId')).toBe(false)
    })

    it('reopens a session on the model asked for, not the one it last showed (#2547)', async () => {
      const tab = page()
      await goTo(tab, A)
      await tab.forward.submitTurn('first chat')
      await flush()
      const first = tab.forward.assistCurrentSession.get().key
      tab.forward.startNewAssistSession({modelRoute: A, scope: SCOPE})
      await tab.forward.submitTurn('about a')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      tab.forward.armAssistSessionJoin()
      await goTo(tab, B)
      // Last shown on B, and A's pointer names the first chat.
      tab.sessions.setActiveAssistSession(first, {modelRoute: A})
      await goTo(tab, C)
      expect(tab.forward.switchAssistSession(key, {modelRoute: A})).toBe('otherModel')
      await goTo(tab, A)
      expect(tab.forward.assistCurrentSession.get().key).toBe(key)
    })

    it('archives the session on screen without switching it, and unarchives it (#2547)', async () => {
      const tab = page()
      await goTo(tab, A)
      const key = tab.forward.assistCurrentSession.get().key
      // Empty and never stored: archiving stores it, as a move does.
      tab.forward.archiveAssistSession(key, true)
      expect(tab.sessions.readAssistSessionRow(key).archived).toBe(true)
      expect(tab.forward.assistCurrentSession.get().key).toBe(key)
      await tab.forward.submitTurn('about a')
      await flush()
      expect(tab.sessions.readAssistSessionRow(key).archived).toBe(true)
      tab.forward.archiveAssistSession(key, false)
      expect(tab.sessions.readAssistSessionRow(key).archived).toBeUndefined()
      expect(tab.forward.assistCurrentSession.get().key).toBe(key)
    })

    it('a session first stored on an archived model stays archived; a New one does not (#2547)', async () => {
      // The model's workspace entry is archived (its row archived in the
      // Sessions drawer), and the model is opened again: the session on
      // screen, never stored, stands in that row's place.
      const tab = page()
      const path = '/share/v/u/https://bldrs.ai/a.ifc'
      const route = modelKeyOfPath(path)
      tab.store.setState({ungroupedModels: [{id: 'u1', label: 'a.ifc', path, archived: true}]})
      await goTo(tab, route)
      const key = tab.forward.assistCurrentSession.get().key
      expect(tab.sessions.readAssistSessionRow(key)).toBeNull()
      // The first message stores it: archived until the user unarchives it.
      await tab.forward.submitTurn('about a')
      await flush()
      expect(tab.sessions.readAssistSessionRow(key).archived).toBe(true)
      // Later writes keep what is stored, and an unarchive is kept.
      tab.forward.archiveAssistSession(key, false)
      await tab.forward.submitTurn('again')
      await flush()
      expect(tab.sessions.readAssistSessionRow(key).archived).toBeUndefined()
      // New on that model is the user's own new session: never archived.
      tab.forward.startNewAssistSession({modelRoute: route, scope: SCOPE})
      const fresh = tab.forward.assistCurrentSession.get().key
      expect(fresh).not.toBe(key)
      expect(tab.sessions.readAssistSessionRow(fresh).archived).toBeUndefined()
      // A model whose entry isn't archived: nothing carried.
      tab.store.setState({ungroupedModels: [{id: 'u1', label: 'a.ifc', path}]})
      await goTo(tab, B)
      await tab.forward.submitTurn('about b')
      await flush()
      expect(tab.sessions.readAssistSessionRow(tab.forward.assistCurrentSession.get().key).archived).toBeUndefined()
    })

    it('deleting a session of several models frees each model\'s chat', async () => {
      const tab = page()
      await goTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      tab.forward.armAssistSessionJoin()
      await goTo(tab, B)
      await goTo(tab, C)
      expect(tab.forward.deleteAssistSession(key)).toBe(true)
      expect(tab.sessions.readAssistSessionRow(key)).toBeNull()
      expect(tab.sessions.activeAssistSession({scope: SCOPE, modelRoute: B}))
        .toBe(assistSessionKey({modelRoute: B, scope: SCOPE}))
    })
  })
})
