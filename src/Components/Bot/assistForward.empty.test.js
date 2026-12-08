import modelKeyOfPath from '../../routes/modelKeyOfPath'
import {assistSessionKey, isEmptyAssistSessionKey, parseAssistSessionKey} from './assistSessionKey'
import {openAssistLog} from './assistLog'


/**
 * Sessions with no model (design/new/interface-shell.md "Follow-up Z",
 * #2551): New starts one, a message sent in it is held, and the first model
 * opened joins it and sends what was held, once. Driven through
 * assistForward.js as the Sessions drawer and the empty view drive it. The
 * harness is assistForward.sessions.test.js's: a fresh copy of the modules
 * per page load, over the one jsdom localStorage.
 */


/* eslint-disable no-magic-numbers */
const A = 'https://bldrs.ai/a.ifc'
const B = 'https://bldrs.ai/b.ifc'
const C = 'https://bldrs.ai/c.ifc'
const SCOPE = 'anonymous'
const START = Date.parse('2026-12-08T12:00:00.000Z')


/**
 * @return {object} the modules and the sender's calls
 */
function page() {
  let forward
  let state
  let store
  let sessions
  let empties
  let nav
  jest.isolateModules(() => {
    forward = require('./assistForward')
    nav = require('../../app/navigate')
    state = require('./assistState')
    sessions = require('./assistSessions')
    empties = require('./assistEmptySessions')
    store = require('../../store/useStore').default
  })
  store.setState({modelPath: {downloadUrl: A}, model: {id: 'a'}, isModelReady: true})
  const sends = []
  forward.setTurnSender(async ({text, turn, conversationId}) => {
    sends.push(text)
    await forward.assistLoggedConversationStore.append(conversationId,
      [{role: 'user', content: text}, {role: 'assistant', content: `re: ${text}`}])
    state.assistChat.update((chat) => (chat.conversationId !== conversationId ? chat : {...chat,
      streamingTurn: chat.streamingTurn === turn ? null : chat.streamingTurn,
      messages: [...chat.messages, {id: `reply-${sends.length}`, kind: 'assistant', text: `re: ${text}`}]}))
    return {}
  })
  return {forward, state, store, sessions, empties, sends, nav}
}


/** Let pending promises run. */
async function flush() {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve()
  }
}


/**
 * The route moves to a model, as an in-app open does: the store's route
 * first (its listener attaches), with the last model still in the store.
 *
 * @param {object} tab
 * @param {string} modelRoute
 */
async function routeTo(tab, modelRoute) {
  tab.store.setState({modelPath: {downloadUrl: modelRoute}})
  await tab.forward.attachAssistSession({modelRoute, scope: SCOPE})
  await flush()
}


/**
 * The model the route names loads: not ready, a new model, then ready, as
 * CadView raises them.
 *
 * @param {object} tab
 * @param {string} id
 */
async function loadModel(tab, id) {
  tab.store.setState({isModelReady: false, model: null})
  tab.store.setState({model: {id}})
  tab.store.setState({isModelReady: true})
  await flush()
}


/**
 * @param {object} tab
 * @return {Array<Array<string>>} the chat's bubbles as [kind, text]
 */
function shown(tab) {
  return tab.state.assistChat.get().messages.map((m) => [m.kind, m.text])
}


/** @return {Array<string>} every localStorage key, sorted */
function storedKeys() {
  return Object.keys(localStorage).sort()
}


/**
 * @param {object} tab
 * @return {object} the saved chats' rows, newest first
 */
function rows(tab) {
  return tab.forward.listSavedAssistChats(SCOPE)
}


describe('Bot/assistForward: sessions with no model', () => {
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


  it('New shows a session with no model, an empty chat, and stores nothing; the chat that was open stays saved', async () => {
    const tab = page()
    await routeTo(tab, A)
    await tab.forward.submitTurn('about a')
    await flush()
    const before = storedKeys()
    expect(tab.forward.startEmptyAssistSession({scope: SCOPE})).toBe(true)
    const current = tab.forward.assistCurrentSession.get()
    expect(isEmptyAssistSessionKey(current.key)).toBe(true)
    expect(current.modelRoute).toBeNull()
    expect(shown(tab)).toEqual([])
    expect(storedKeys()).toEqual(before)
    expect(rows(tab).map((row) => row.summary)).toEqual(['re: about a'])
    expect(tab.empties.assistEmptySessionList.get()).toHaveLength(1)
  })

  it('a message sent with no model is held, never sent, and asks for a model', async () => {
    const tab = page()
    await routeTo(tab, A)
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    const before = storedKeys()
    await tab.forward.submitTurn('what is this')
    await flush()
    expect(tab.sends).toEqual([])
    expect(shown(tab)).toEqual([['user', 'what is this'], ['notice', tab.forward.HELD_PROMPT_NOTICE]])
    // A second one joins the first, so the first turn holds both.
    await tab.forward.submitTurn('and its walls')
    expect(shown(tab)).toEqual([['user', 'what is this\n\nand its walls'], ['notice', tab.forward.HELD_PROMPT_NOTICE]])
    expect(storedKeys()).toEqual(before)
  })

  it('the model left behind it never joins: attached again, or ready again', async () => {
    const tab = page()
    await routeTo(tab, A)
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    await tab.forward.submitTurn('held')
    await tab.forward.attachAssistSession({modelRoute: A, scope: SCOPE})
    tab.store.setState({isModelReady: false})
    tab.store.setState({isModelReady: true})
    await flush()
    expect(isEmptyAssistSessionKey(tab.forward.assistCurrentSession.get().key)).toBe(true)
    expect(tab.sends).toEqual([])
  })

  it('the first model opened joins once it is ready, keyed by it, and the held message is sent once', async () => {
    const tab = page()
    await routeTo(tab, A)
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    await tab.forward.submitTurn('what is this')
    await routeTo(tab, B)
    // The route is B's, but the store still has A, ready: no join yet.
    expect(isEmptyAssistSessionKey(tab.forward.assistCurrentSession.get().key)).toBe(true)
    expect(tab.empties.assistEmptySessionList.get()[0].joinRoute).toBe(B)
    expect(tab.sends).toEqual([])
    await loadModel(tab, 'b')
    const key = tab.forward.assistCurrentSession.get().key
    expect(parseAssistSessionKey(key)).toMatchObject({scope: SCOPE, modelRoute: B})
    expect(tab.sends).toEqual(['what is this'])
    expect(shown(tab)).toEqual([['user', 'what is this'], ['assistant', 're: what is this']])
    expect(tab.empties.assistEmptySessionList.get()).toEqual([])
    expect(tab.sessions.readAssistSessionRow(key)).toMatchObject({summary: 're: what is this'})
    expect(tab.sessions.assistSessionModels(tab.sessions.readAssistSessionRow(key)).map((m) => m.modelRoute)).toEqual([B])
    // Nothing sends it again: another ready, or a reload of the session.
    tab.store.setState({isModelReady: false})
    tab.store.setState({isModelReady: true})
    await flush()
    expect(tab.sends).toEqual(['what is this'])
  })

  describe('a model ready before the open never joins (review of #2567)', () => {
    it('New while the model on screen still loads: it finishes behind the view, then another is picked', async () => {
      const tab = page()
      // A is still loading when New is pressed.
      tab.store.setState({model: null, isModelReady: false})
      await routeTo(tab, A)
      tab.forward.startEmptyAssistSession({scope: SCOPE})
      await tab.forward.submitTurn('held')
      // A finishes behind the empty view: a newer model than the session.
      await loadModel(tab, 'a')
      expect(tab.sends).toEqual([])
      // B picked: the route is B's, the store still A's, ready.
      await routeTo(tab, B)
      expect(tab.sends).toEqual([])
      expect(isEmptyAssistSessionKey(tab.forward.assistCurrentSession.get().key)).toBe(true)
      expect(shown(tab)).toEqual([['user', 'held'], ['notice', tab.forward.HELD_PROMPT_NOTICE]])
      await loadModel(tab, 'b')
      expect(parseAssistSessionKey(tab.forward.assistCurrentSession.get().key).modelRoute).toBe(B)
      expect(tab.sends).toEqual(['held'])
    })

    it('shown again over a model still loading: it finishes behind the view, then another is picked', async () => {
      const tab = page()
      await routeTo(tab, A)
      await tab.forward.submitTurn('about a')
      await flush()
      const aKey = tab.forward.assistCurrentSession.get().key
      tab.forward.startEmptyAssistSession({scope: SCOPE})
      const emptyKey = tab.forward.assistCurrentSession.get().key
      await tab.forward.submitTurn('held')
      tab.forward.switchAssistSession(aKey)
      await flush()
      // C opens, and the held session is shown again while C still loads.
      await routeTo(tab, C)
      tab.store.setState({isModelReady: false, model: null})
      expect(tab.forward.switchAssistSession(emptyKey)).toBe('shown')
      await loadModel(tab, 'c')
      expect(tab.sends).toEqual(['about a'])
      await routeTo(tab, B)
      expect(tab.sends).toEqual(['about a'])
      expect(isEmptyAssistSessionKey(tab.forward.assistCurrentSession.get().key)).toBe(true)
      await loadModel(tab, 'b')
      expect(parseAssistSessionKey(tab.forward.assistCurrentSession.get().key).modelRoute).toBe(B)
      expect(tab.sends).toEqual(['about a', 'held'])
    })

    it('a kept model returned to (workspace): its model, bound after the route, joins at once', async () => {
      const tab = page()
      await routeTo(tab, A)
      tab.forward.startEmptyAssistSession({scope: SCOPE})
      await tab.forward.submitTurn('held')
      // The route first, then the kept session's bind writes its model,
      // already ready, in one go (session/modelSession.js#activate_).
      await routeTo(tab, B)
      tab.store.setState({model: {id: 'kept-b'}, isModelReady: true})
      await flush()
      expect(parseAssistSessionKey(tab.forward.assistCurrentSession.get().key).modelRoute).toBe(B)
      expect(tab.sends).toEqual(['held'])
    })
  })

  it('a model that never gets ready leaves the message held; the next model opened takes it', async () => {
    const tab = page()
    await routeTo(tab, A)
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    await tab.forward.submitTurn('held')
    await routeTo(tab, B)
    // B's load fails: not ready, and no model.
    tab.store.setState({isModelReady: false, model: null})
    await flush()
    expect(tab.sends).toEqual([])
    expect(shown(tab)).toEqual([['user', 'held'], ['notice', tab.forward.HELD_PROMPT_NOTICE]])
    await routeTo(tab, C)
    await loadModel(tab, 'c')
    expect(parseAssistSessionKey(tab.forward.assistCurrentSession.get().key).modelRoute).toBe(C)
    expect(tab.sends).toEqual(['held'])
  })

  it('left with nothing held, it leaves no row and no entry; a New after it replaces it', async () => {
    const tab = page()
    await routeTo(tab, A)
    await tab.forward.submitTurn('about a')
    await flush()
    const aKey = tab.forward.assistCurrentSession.get().key
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    const first = tab.forward.assistCurrentSession.get().key
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    expect(tab.empties.assistEmptySessionList.get().map((e) => e.key)).not.toContain(first)
    expect(tab.empties.assistEmptySessionList.get()).toHaveLength(1)
    expect(tab.forward.switchAssistSession(aKey)).toBe('shown')
    await flush()
    expect(tab.forward.assistCurrentSession.get().key).toBe(aKey)
    expect(shown(tab).map(([, text]) => text)).toEqual(['about a', 're: about a'])
    expect(tab.empties.assistEmptySessionList.get()).toEqual([])
    expect(rows(tab).map((row) => row.key)).toEqual([aKey])
  })

  it('left with a message held, it waits; shown again it holds it; nothing is sent into another session', async () => {
    const tab = page()
    await routeTo(tab, A)
    await tab.forward.submitTurn('about a')
    await flush()
    const aKey = tab.forward.assistCurrentSession.get().key
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    const emptyKey = tab.forward.assistCurrentSession.get().key
    await tab.forward.submitTurn('held one')
    tab.forward.switchAssistSession(aKey)
    await flush()
    expect(tab.empties.assistEmptySessionList.get()).toMatchObject([{key: emptyKey, heldPrompt: 'held one'}])
    // A model opened now is the other session's business: no send.
    await routeTo(tab, B)
    await loadModel(tab, 'b')
    expect(tab.sends).toEqual(['about a'])
    // Back to it: its chat holds the message again, over B.
    expect(tab.forward.switchAssistSession(emptyKey)).toBe('shown')
    expect(tab.forward.assistCurrentSession.get().key).toBe(emptyKey)
    expect(shown(tab)).toEqual([['user', 'held one'], ['notice', tab.forward.HELD_PROMPT_NOTICE]])
    // B is behind it now, so it doesn't join; C does, and takes the message.
    await tab.forward.attachAssistSession({modelRoute: B, scope: SCOPE})
    expect(tab.sends).toEqual(['about a'])
    await routeTo(tab, C)
    await loadModel(tab, 'c')
    expect(tab.sends).toEqual(['about a', 'held one'])
    expect(parseAssistSessionKey(tab.forward.assistCurrentSession.get().key).modelRoute).toBe(C)
  })

  it('placed where it was started: in a project, stored on it when its model alone would not put it there', async () => {
    const tab = page()
    await routeTo(tab, A)
    tab.forward.startEmptyAssistSession({scope: SCOPE, projectId: 'p1'})
    await routeTo(tab, B)
    await loadModel(tab, 'b')
    expect(tab.sessions.readAssistSessionRow(tab.forward.assistCurrentSession.get().key).projectId).toBe('p1')
    // In Recents, for a model filed in no project: nothing to store.
    tab.forward.startEmptyAssistSession({scope: SCOPE, projectId: null})
    await routeTo(tab, C)
    await loadModel(tab, 'c')
    expect(tab.sessions.readAssistSessionRow(tab.forward.assistCurrentSession.get().key))
      .not.toHaveProperty('projectId')
  })

  it('moving one before its model only changes where it is listed', () => {
    const tab = page()
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    const key = tab.forward.assistCurrentSession.get().key
    tab.forward.moveAssistSession(key, 'p2')
    expect(tab.empties.assistEmptySessionList.get()[0].projectId).toBe('p2')
    expect(storedKeys()).toEqual([])
  })

  it('a model\'s New session: the model on screen joins at once, a fresh session of it', async () => {
    const tab = page()
    await routeTo(tab, A)
    await tab.forward.submitTurn('about a')
    await flush()
    const aKey = tab.forward.assistCurrentSession.get().key
    expect(tab.forward.startEmptyAssistSession({scope: SCOPE, projectId: null, modelRoute: A})).toBe(true)
    const key = tab.forward.assistCurrentSession.get().key
    expect(key).not.toBe(aKey)
    expect(parseAssistSessionKey(key).modelRoute).toBe(A)
    expect(shown(tab)).toEqual([])
    expect(tab.sessions.readAssistSessionRow(key)).toMatchObject({summary: null})
    expect(tab.empties.assistEmptySessionList.get()).toEqual([])
  })

  it('a model\'s New session for a model not on screen joins when that model is ready', async () => {
    const tab = page()
    await routeTo(tab, A)
    tab.forward.startEmptyAssistSession({scope: SCOPE, projectId: null, modelRoute: B})
    // On its way: the empty view isn't drawn for it (EmptySession.jsx).
    expect(tab.empties.assistEmptySessionList.get()[0].joinRoute).toBe(B)
    // Typed meanwhile: held, saying it goes once that model has opened,
    // not asking for one.
    await tab.forward.submitTurn('while it opens')
    expect(shown(tab)).toEqual([['user', 'while it opens'], ['notice', tab.forward.HELD_OPENING_NOTICE]])
    expect(tab.sends).toEqual([])
    await routeTo(tab, B)
    await loadModel(tab, 'b')
    expect(parseAssistSessionKey(tab.forward.assistCurrentSession.get().key).modelRoute).toBe(B)
    expect(tab.sends).toEqual(['while it opens'])
  })

  it('a saved chat picked while it is shown opens as before, and the empty session goes', async () => {
    const tab = page()
    await routeTo(tab, B)
    await tab.forward.submitTurn('about b')
    await flush()
    const bKey = tab.forward.assistCurrentSession.get().key
    await routeTo(tab, A)
    await loadModel(tab, 'a2')
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    expect(tab.forward.switchAssistSession(bKey)).toBe('otherModel')
    await routeTo(tab, B)
    expect(tab.forward.assistCurrentSession.get().key).toBe(bKey)
    expect(tab.empties.assistEmptySessionList.get()).toEqual([])
    await loadModel(tab, 'b2')
    expect(tab.sends).toEqual(['about b'])
  })

  it('deleting the one shown goes back to the model on screen\'s session', async () => {
    const tab = page()
    await routeTo(tab, A)
    await tab.forward.submitTurn('about a')
    await flush()
    const aKey = tab.forward.assistCurrentSession.get().key
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    await tab.forward.submitTurn('held')
    expect(tab.forward.deleteAssistSession(tab.forward.assistCurrentSession.get().key)).toBe(true)
    await flush()
    expect(tab.forward.assistCurrentSession.get().key).toBe(aKey)
    expect(tab.empties.assistEmptySessionList.get()).toEqual([])
    expect(tab.sends).toEqual(['about a'])
  })

  it('a chat saved before this still reads, and a reload forgets the session with no model', async () => {
    // A model's first chat from before sessions: the two-part key.
    const oldKey = assistSessionKey({modelRoute: A, scope: SCOPE})
    const log = openAssistLog(oldKey)
    log.begin('old-conversation')
    const seq = log.appendTurn({text: 'old question'})
    log.settle(seq, 'answered')
    log.appendShown(seq, [{id: 'u', kind: 'user', text: 'old question'}, {id: 'a', kind: 'assistant', text: 'old answer'}])
    const tab = page()
    await routeTo(tab, A)
    tab.forward.adoptSavedAssistChats(SCOPE)
    tab.forward.startEmptyAssistSession({scope: SCOPE})
    await tab.forward.submitTurn('held')
    expect(rows(tab).map((row) => row.summary)).toEqual(['old answer'])
    // A reload: nothing of it was stored.
    const reloaded = page()
    await routeTo(reloaded, A)
    expect(reloaded.empties.assistEmptySessionList.get()).toEqual([])
    expect(reloaded.forward.assistCurrentSession.get().key).toBe(oldKey)
    expect(shown(reloaded).map(([, text]) => text)).toEqual(['old question', 'old answer'])
  })


  describe('an explicit open of the model behind it (navigateToModel, app/modelOpenSignal.js)', () => {
    // A real in-app path, so the open is compared by the key the view gives
    // its route (routes/modelKeyOfPath.ts), as on the page.
    const PATH = '/share/v/gh/o/r/main/a.ifc'
    const OTHER_PATH = '/share/v/gh/o/r/main/b.ifc'
    const ROUTE = modelKeyOfPath(PATH)
    const OTHER_ROUTE = modelKeyOfPath(OTHER_PATH)

    /**
     * @param {object} tab
     * @param {string} path
     * @return {Function} the router's navigate, a spy
     */
    function open(tab, path) {
      const navigate = jest.fn()
      tab.nav.navigateToModel({pathname: path}, navigate)
      return navigate
    }

    it('joins at once when it is ready, and sends the held message once, picked twice or not', async () => {
      expect(ROUTE).not.toBeNull()
      const tab = page()
      await routeTo(tab, ROUTE)
      tab.forward.startEmptyAssistSession({scope: SCOPE})
      await tab.forward.submitTurn('what is this')
      // The Open dialog's sample, a card or a drawer row naming it, picked
      // twice before anything settles. The router gets it as ever.
      const navigate = open(tab, `${PATH}#c:1,2,3,4,5,6`)
      open(tab, PATH)
      expect(navigate).toHaveBeenCalledWith(`${PATH}#c:1,2,3,4,5,6`)
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      expect(parseAssistSessionKey(key)).toMatchObject({scope: SCOPE, modelRoute: ROUTE})
      expect(tab.sends).toEqual(['what is this'])
      expect(tab.empties.assistEmptySessionList.get()).toEqual([])
      expect(tab.forward.assistCurrentSession.get().heldSends).toBe(1)
      // Opened once more, now that it is the session's: nothing new.
      open(tab, PATH)
      await flush()
      expect(tab.forward.assistCurrentSession.get().key).toBe(key)
      expect(tab.sends).toEqual(['what is this'])
    })

    it('still loading, it joins when it is ready, as a model opened into it does', async () => {
      const tab = page()
      tab.store.setState({modelPath: {downloadUrl: ROUTE}, model: null, isModelReady: false})
      tab.forward.startEmptyAssistSession({scope: SCOPE})
      await tab.forward.submitTurn('held')
      open(tab, PATH)
      await flush()
      // On its way, so the empty view goes (EmptySession.jsx); not joined yet.
      expect(tab.empties.assistEmptySessionList.get()[0].joinRoute).toBe(ROUTE)
      expect(tab.sends).toEqual([])
      await loadModel(tab, 'a')
      expect(parseAssistSessionKey(tab.forward.assistCurrentSession.get().key).modelRoute).toBe(ROUTE)
      expect(tab.sends).toEqual(['held'])
    })

    it('still loading with its model already in the store, not ready yet, it joins when ready', async () => {
      const tab = page()
      tab.store.setState({modelPath: {downloadUrl: ROUTE}, model: null, isModelReady: false})
      tab.forward.startEmptyAssistSession({scope: SCOPE})
      await tab.forward.submitTurn('held')
      // CadView writes the model a moment before it says ready.
      tab.store.setState({model: {id: 'a'}})
      open(tab, PATH)
      await flush()
      expect(tab.sends).toEqual([])
      tab.store.setState({isModelReady: true})
      await flush()
      expect(parseAssistSessionKey(tab.forward.assistCurrentSession.get().key).modelRoute).toBe(ROUTE)
      expect(tab.sends).toEqual(['held'])
    })

    it('with no session with no model on screen, it changes nothing', async () => {
      const tab = page()
      await routeTo(tab, ROUTE)
      await tab.forward.submitTurn('about a')
      await flush()
      const key = tab.forward.assistCurrentSession.get().key
      const before = storedKeys()
      open(tab, PATH)
      await flush()
      expect(tab.forward.assistCurrentSession.get().key).toBe(key)
      expect(tab.sends).toEqual(['about a'])
      expect(storedKeys()).toEqual(before)
    })

    it('a route sync of the same model, or an open of another one, is not a join of the one behind it', async () => {
      const tab = page()
      await routeTo(tab, ROUTE)
      tab.forward.startEmptyAssistSession({scope: SCOPE})
      await tab.forward.submitTurn('held')
      // The route parsed again (a hash or selection change, Share.jsx's
      // listener), with no open behind it.
      await routeTo(tab, ROUTE)
      tab.store.setState({isModelReady: false})
      tab.store.setState({isModelReady: true})
      await flush()
      expect(isEmptyAssistSessionKey(tab.forward.assistCurrentSession.get().key)).toBe(true)
      expect(tab.sends).toEqual([])
      // Another model: left to its route change, which hasn't come yet.
      open(tab, OTHER_PATH)
      await flush()
      expect(isEmptyAssistSessionKey(tab.forward.assistCurrentSession.get().key)).toBe(true)
      expect(tab.empties.assistEmptySessionList.get()[0].joinRoute).toBeNull()
      expect(tab.sends).toEqual([])
      await routeTo(tab, OTHER_ROUTE)
      await loadModel(tab, 'b')
      expect(parseAssistSessionKey(tab.forward.assistCurrentSession.get().key).modelRoute).toBe(OTHER_ROUTE)
      expect(tab.sends).toEqual(['held'])
    })
  })
})
