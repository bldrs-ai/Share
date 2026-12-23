// jest-fixed-jsdom doesn't expose MessageChannel on globalThis, so
// install a minimal fake before the module under test imports it.
// Tracks onmessage assignment + close() so the dispose tests can
// assert against them.
if (typeof globalThis.MessageChannel === 'undefined') {
  /** Minimal MessagePort stand-in for the dispose contract tests. */
  class FakeMessagePort {
    onmessage = null
    postMessage = jest.fn()
    close = jest.fn()
  }
  /** Minimal MessageChannel stand-in. */
  globalThis.MessageChannel = class FakeMessageChannel {
    /** @return {void} */
    constructor() {
      this.port1 = new FakeMessagePort()
      this.port2 = new FakeMessagePort()
    }
  }
}


import useStore from '../../store/useStore'
import {APP_STATE_MAX_CHARS} from './appsLink'
import {openGeneratedModel} from '../../app/openGeneratedModel'
import {whenOpenedModelSettles} from './openedModelOutcome'
import {onAppModelWanted, showAppModel} from './appModels'
import {IFrameCommunicationChannel, THEME_DAY, THEME_NIGHT} from './AppsMessagesHandler'
import {LIVE_HIDDEN_GRACE_MS, answerReplaceRequest} from './openModelGate'


jest.mock('../../app/openGeneratedModel', () => ({openGeneratedModel: jest.fn()}))
jest.mock('./openedModelOutcome', () => ({whenOpenedModelSettles: jest.fn()}))
jest.mock('./appModels', () => ({showAppModel: jest.fn(), onAppModelWanted: jest.fn()}))


/**
 * Build a minimal iframe stub the channel will postMessage into.
 *
 * @return {object}
 */
function makeIframeStub() {
  return {
    src: 'http://localhost/widget',
    contentWindow: {
      postMessage: jest.fn(),
    },
  }
}


describe('IFrameCommunicationChannel', () => {
  describe('construction', () => {
    it('opens a MessageChannel and posts port2 to the iframe with init', () => {
      const iframe = makeIframeStub()
      const channel = new IFrameCommunicationChannel(iframe)
      expect(channel.channel).toBeInstanceOf(MessageChannel)
      expect(channel.port1).toBe(channel.channel.port1)
      expect(iframe.contentWindow.postMessage).toHaveBeenCalledWith(
        'init',
        'http://localhost',
        expect.any(Array),
      )
      const [, , transferList] = iframe.contentWindow.postMessage.mock.calls[0]
      expect(transferList).toHaveLength(1)
      // We pass the same port2 that the channel exposes — confirming
      // the iframe receives the active counterpart.
      expect(transferList[0]).toBe(channel.channel.port2)
    })

    it('attaches a messageHandler to port1.onmessage', () => {
      const channel = new IFrameCommunicationChannel(makeIframeStub())
      expect(typeof channel.port1.onmessage).toBe('function')
      expect(channel.port1.onmessage).toBe(channel.messageHandler)
    })
  })


  describe('dispose', () => {
    it('clears port1.onmessage so handler closures can be GC\'d', () => {
      const channel = new IFrameCommunicationChannel(makeIframeStub())
      const port1Ref = channel.port1
      channel.dispose()
      expect(port1Ref.onmessage).toBeNull()
    })

    it('closes port1', () => {
      const channel = new IFrameCommunicationChannel(makeIframeStub())
      const closeSpy = jest.spyOn(channel.port1, 'close')
      channel.dispose()
      expect(closeSpy).toHaveBeenCalledTimes(1)
    })

    it('drops references to channel, port1, and iframe', () => {
      const channel = new IFrameCommunicationChannel(makeIframeStub())
      channel.dispose()
      expect(channel.channel).toBeNull()
      expect(channel.port1).toBeNull()
      expect(channel.iframe).toBeNull()
    })

    it('is idempotent — calling twice does not throw', () => {
      const channel = new IFrameCommunicationChannel(makeIframeStub())
      channel.dispose()
      expect(() => channel.dispose()).not.toThrow()
    })

    it('still releases other resources if port1.close throws', () => {
      const channel = new IFrameCommunicationChannel(makeIframeStub())
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
      channel.port1.close = () => {
        throw new Error('close failed')
      }
      expect(() => channel.dispose()).not.toThrow()
      expect(channel.port1).toBeNull()
      expect(channel.channel).toBeNull()
      expect(channel.iframe).toBeNull()
      warnSpy.mockRestore()
    })
  })

  describe('theme', () => {
    it('sends the theme first, then once per change, and answers getTheme with the current one', () => {
      const iframe = makeIframeStub()
      const realChannel = globalThis.MessageChannel
      const sent = []
      // A channel whose port1 records from construction on, so the message
      // posted inside the constructor is seen.
      globalThis.MessageChannel = class {
        /** */
        constructor() {
          this.port1 = {onmessage: null, postMessage: (message) => sent.push(message), close: () => {}}
          this.port2 = {}
        }
      }
      try {
        const channel = new IFrameCommunicationChannel(iframe, [], THEME_NIGHT)
        expect(sent[0]).toEqual({action: 'theme', response: {mode: THEME_NIGHT}})
        const opening = sent.length
        // The same theme again is not a change.
        channel.setTheme(THEME_NIGHT)
        expect(sent).toHaveLength(opening)
        channel.setTheme(THEME_DAY)
        expect(sent[opening]).toEqual({action: 'theme', response: {mode: THEME_DAY}})
        channel.messageHandler({data: 'getTheme'})
        expect(sent[opening + 1]).toEqual({action: 'getTheme', response: {mode: THEME_DAY}})
        // A closed channel is not written to.
        channel.dispose()
        expect(() => channel.setTheme(THEME_NIGHT)).not.toThrow()
        expect(sent).toHaveLength(opening + 2)
      } finally {
        globalThis.MessageChannel = realChannel
      }
    })
  })

  describe('state', () => {
    const APP = {appName: 'Notes App'}
    let sent
    let realChannel

    beforeEach(() => {
      jest.useFakeTimers()
      sent = []
      realChannel = globalThis.MessageChannel
      globalThis.MessageChannel = class {
        /** */
        constructor() {
          this.port1 = {onmessage: null, postMessage: (message) => sent.push(message), close: () => {}}
          this.port2 = {}
        }
      }
      useStore.setState({runningApps: [APP], appStates: {}})
    })

    afterEach(() => {
      globalThis.MessageChannel = realChannel
      jest.useRealTimers()
      useStore.setState({runningApps: [], appStates: {}})
    })

    const open = () => new IFrameCommunicationChannel(makeIframeStub(), [], THEME_DAY, APP.appName)

    it('hands the app the state it last reported as the channel opens, empty for none', () => {
      open()
      expect(sent.at(-1)).toEqual({action: 'state', response: {state: ''}})
      sent.length = 0
      useStore.setState({appStates: {[APP.appName]: 'a=6.5'}})
      open()
      expect(sent.at(-1)).toEqual({action: 'state', response: {state: 'a=6.5'}})
    })

    // An app reads a missing `capabilities` as an older Share, and settles
    // that on `state`: so the order is part of the bridge.
    it('says what it can do beyond the first bridge, before the state', () => {
      open()
      expect(sent.map((message) => message.action)).toEqual(['theme', 'capabilities', 'state'])
      expect(sent[1].response).toEqual({liveModel: true})
    })

    it('an app with no name gets no state and can set none', () => {
      const channel = new IFrameCommunicationChannel(makeIframeStub())
      expect(sent.map((message) => message.action)).toEqual(['theme', 'capabilities'])
      channel.messageHandler({data: {action: 'setState', state: 'x'}})
      jest.runAllTimers()
      expect(sent.at(-1)).toEqual({action: 'setState', response: {ok: false, error: 'unsupported state'}})
      expect(useStore.getState().appStates).toEqual({})
    })

    it('keeps what the app reports once it settles, the last report winning', () => {
      const channel = open()
      channel.messageHandler({data: {action: 'setState', state: 'a=6'}})
      channel.messageHandler({data: {action: 'setState', state: 'a=6.5'}})
      // Not yet: an app reports per keystroke, the link is not rewritten per keystroke.
      expect(useStore.getState().appStates).toEqual({})
      // But the app is answered from what it said.
      channel.messageHandler({data: 'getState'})
      expect(sent[sent.length - 1]).toEqual({action: 'getState', response: {state: 'a=6.5'}})
      jest.runAllTimers()
      expect(useStore.getState().appStates).toEqual({[APP.appName]: 'a=6.5'})
    })

    it('refuses a state that is not short text, and keeps the one it had', () => {
      useStore.setState({appStates: {[APP.appName]: 'kept'}})
      const channel = open()
      for (const state of [{a: 1}, undefined, 'x'.repeat(APP_STATE_MAX_CHARS + 1)]) {
        channel.messageHandler({data: {action: 'setState', state}})
        expect(sent[sent.length - 1]).toEqual({action: 'setState', response: {ok: false, error: 'unsupported state'}})
      }
      jest.runAllTimers()
      expect(useStore.getState().appStates).toEqual({[APP.appName]: 'kept'})
    })

    it('a frame going away keeps the waiting report; a stopped app\'s is dropped', () => {
      const channel = open()
      channel.messageHandler({data: {action: 'setState', state: 'typed'}})
      channel.dispose()
      expect(useStore.getState().appStates).toEqual({[APP.appName]: 'typed'})

      useStore.setState({appStates: {}})
      const stopped = open()
      stopped.messageHandler({data: {action: 'setState', state: 'late'}})
      useStore.setState({runningApps: []})
      jest.runAllTimers()
      expect(useStore.getState().appStates).toEqual({})
    })
  })

  describe('openModel', () => {
    const OBJ = {action: 'openModel', name: 'piece.obj', type: 'obj', text: 'o piece\nv 0 0 0\n'}
    const APP = {appName: 'Maker', id: 'maker'}
    // A model this app made, so opening over it asks nothing.
    const OWN_PATH = '/share/v/local-only/own.obj'
    const USERS_PATH = '/share/v/p/index.ifc'

    /**
     * @param {object} message what the app posts
     * @param {Array<string>} [permissions] the app's grants
     * @return {Promise<object>} the one reply the app gets
     */
    async function replyTo(message, permissions = ['openModel']) {
      const channel = open(permissions)
      const post = jest.spyOn(channel.port1, 'postMessage').mockImplementation(() => {})
      // The channel's own first message, the theme, is not a reply.
      post.mockClear()
      channel.messageHandler({data: message})
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(post).toHaveBeenCalledTimes(1)
      return post.mock.calls[0][0]
    }

    const open = (permissions = ['openModel']) =>
      new IFrameCommunicationChannel(makeIframeStub(), permissions, THEME_DAY, APP.appName)
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

    /**
     * @param {IFrameCommunicationChannel} channel
     * @return {Function} the spy every reply after now goes to
     */
    function replies(channel) {
      const post = jest.spyOn(channel.port1, 'postMessage').mockImplementation(() => {})
      post.mockClear()
      return post
    }

    const refusal = (reason, error = reason) => ({action: 'openModel', response: {ok: false, reason, error}})

    beforeEach(() => {
      openGeneratedModel.mockReset()
      openGeneratedModel.mockResolvedValue('storage-id')
      whenOpenedModelSettles.mockReset()
      whenOpenedModelSettles.mockResolvedValue('opened')
      useStore.setState({
        runningApps: [APP], selectedApp: APP, isAppsVisible: true, appStates: {},
        appModelIds: {[APP.appName]: ['own.obj']}, appOpenRequest: null, declinedApps: {},
        editLog: {entries: [], cursor: 0, cleanCursor: 0},
      })
      window.history.replaceState(null, '', OWN_PATH)
    })

    afterEach(() => {
      useStore.setState({runningApps: [], selectedApp: null, isAppsVisible: false, appModelIds: {}, appOpenRequest: null})
      window.history.replaceState(null, '', '/')
    })

    it('opens the app\'s OBJ as a generated model and says so', async () => {
      openGeneratedModel.mockResolvedValue('storage-id')
      expect(await replyTo(OBJ)).toEqual({action: 'openModel', response: {ok: true}})
      const [file, type] = openGeneratedModel.mock.calls[0]
      expect(file.name).toBe('piece.obj')
      expect(file.size).toBe(OBJ.text.length)
      expect(type).toBe('obj')
      expect(whenOpenedModelSettles).toHaveBeenCalledWith('storage-id')
      expect(openGeneratedModel.mock.calls[0][2].isListedInRecents).toBe(false)
      expect(useStore.getState().appModelIds[APP.appName]).toEqual(['own.obj', 'storage-id'])
      expect(useStore.getState().appOpenRequest).toBeNull()
    })

    it('asks before replacing a model the app did not make, and opens it on yes', async () => {
      window.history.replaceState(null, '', USERS_PATH)
      const channel = open()
      const post = replies(channel)
      channel.messageHandler({data: OBJ})
      await flush()
      // Waiting on the user: nothing opened, nothing answered.
      expect(useStore.getState().appOpenRequest.appName).toBe(APP.appName)
      expect(openGeneratedModel).not.toHaveBeenCalled()
      expect(post).not.toHaveBeenCalled()

      answerReplaceRequest(true)
      await flush()
      expect(openGeneratedModel).toHaveBeenCalledTimes(1)
      expect(post.mock.calls).toEqual([[{action: 'openModel', response: {ok: true}}]])

      // Now the app's own model is up: its next one goes straight in.
      window.history.replaceState(null, '', '/share/v/local-only/storage-id')
      channel.messageHandler({data: OBJ})
      await flush()
      expect(useStore.getState().appOpenRequest).toBeNull()
      expect(openGeneratedModel).toHaveBeenCalledTimes(2)
    })

    it('leaves the model alone when the user declines', async () => {
      window.history.replaceState(null, '', USERS_PATH)
      const channel = open()
      const post = replies(channel)
      channel.messageHandler({data: OBJ})
      await flush()
      answerReplaceRequest(false)
      await flush()
      expect(post.mock.calls).toEqual([[refusal('declined', 'you declined')]])
      expect(openGeneratedModel).not.toHaveBeenCalled()
    })

    it('asks again over the app\'s own model once it has edits', async () => {
      useStore.setState({editLog: {entries: [{}], cursor: 1, cleanCursor: 1}})
      const channel = open()
      channel.messageHandler({data: OBJ})
      await flush()
      expect(useStore.getState().appOpenRequest.appName).toBe(APP.appName)
      channel.dispose()
    })

    it('answers busy to a second open while the first is being asked about', async () => {
      window.history.replaceState(null, '', USERS_PATH)
      const channel = open()
      const post = replies(channel)
      channel.messageHandler({data: OBJ})
      channel.messageHandler({data: OBJ})
      await flush()
      expect(post.mock.calls).toEqual([[refusal('busy', 'another model is being opened')]])
      channel.dispose()
    })

    it('takes the question down, opens nothing and says nothing once the channel closes', async () => {
      window.history.replaceState(null, '', USERS_PATH)
      const channel = open()
      const post = replies(channel)
      channel.messageHandler({data: OBJ})
      await flush()
      channel.dispose()
      await flush()
      expect(useStore.getState().appOpenRequest).toBeNull()
      expect(openGeneratedModel).not.toHaveBeenCalled()
      expect(post).not.toHaveBeenCalled()
    })

    it('tells the store write not to open once the channel closes', async () => {
      const channel = open()
      channel.messageHandler({data: OBJ})
      await flush()
      const {shouldCommit} = openGeneratedModel.mock.calls[0][2]
      expect(shouldCommit()).toBe(true)
      channel.dispose()
      expect(shouldCommit()).toBe(false)
    })

    it.each([
      ['Apps is closed', {isAppsVisible: false}],
      ['another app is up', {selectedApp: {appName: 'Other'}}],
    ])('does not open a one-off model stored after the app was hidden: %s', async (_, state) => {
      let finishStore
      let isCommitted = null
      openGeneratedModel.mockImplementation(async (file, type, {shouldCommit}) => {
        await new Promise((resolve) => {
          finishStore = resolve
        })
        // As the real one does: open only on a yes, else null.
        isCommitted = shouldCommit()
        return isCommitted ? 'storage-id' : null
      })
      const channel = open()
      const post = replies(channel)
      channel.messageHandler({data: {...OBJ, requestId: 'h'}})
      await flush()
      useStore.setState(state)
      finishStore()
      await flush()
      expect(isCommitted).toBe(false)
      expect(post.mock.calls).toEqual([[{...refusal('hidden', 'the app is not showing'), requestId: 'h'}]])
      expect(useStore.getState().appModelIds[APP.appName]).toEqual(['own.obj'])
      channel.dispose()
    })

    it.each([
      ['Apps is closed', {isAppsVisible: false}],
      ['the listing is up', {selectedApp: null}],
      ['another app is up', {selectedApp: {appName: 'Other'}}],
    ])('ignores an app that is not showing: %s', async (_, state) => {
      useStore.setState(state)
      expect(await replyTo(OBJ)).toEqual(refusal('hidden', 'the app is not showing'))
      expect(openGeneratedModel).not.toHaveBeenCalled()
      expect(useStore.getState().appOpenRequest).toBeNull()
    })

    // aec-tools#7: the kit matches replies to requests by id.
    it.each([
      ['an open', {}, undefined],
      ['a refusal for permission', {}, []],
      ['a refusal of the input', {type: 'ifc'}, undefined],
    ])('echoes a request\'s id on %s, and adds none to a request without', async (_, change, permissions) => {
      const without = await replyTo({...OBJ, ...change}, permissions)
      expect(Object.keys(without)).toEqual(['action', 'response'])
      expect(await replyTo({...OBJ, ...change, requestId: '7'}, permissions)).toEqual({...without, requestId: '7'})
    })

    it('echoes the id on a declined and a hidden reply', async () => {
      window.history.replaceState(null, '', USERS_PATH)
      const channel = open()
      const post = replies(channel)
      channel.messageHandler({data: {...OBJ, requestId: 'a'}})
      await flush()
      answerReplaceRequest(false)
      await flush()
      useStore.setState({isAppsVisible: false})
      channel.messageHandler({data: {...OBJ, requestId: 'b'}})
      await flush()
      expect(post.mock.calls.map(([message]) => [message.requestId, message.response.reason]))
        .toEqual([['a', 'declined'], ['b', 'hidden']])
      channel.dispose()
    })

    it('echoes a setState request\'s id', () => {
      const channel = open()
      const post = replies(channel)
      channel.messageHandler({data: {action: 'setState', state: 'x', requestId: 3}})
      channel.messageHandler({data: {action: 'setState', state: 'x'}})
      expect(post.mock.calls.map(([message]) => message)).toEqual([
        {action: 'setState', response: {ok: true}, requestId: 3},
        {action: 'setState', response: {ok: true}},
      ])
      channel.dispose()
    })

    it('refuses text over the size limit without opening anything', async () => {
      // eslint-disable-next-line no-magic-numbers
      const oversized = 'v'.repeat((32 * 1024 * 1024) + 1)
      expect(await replyTo({...OBJ, text: oversized})).toEqual(refusal('unsupported model'))
      expect(openGeneratedModel).not.toHaveBeenCalled()
    })

    // Stored and routed to is not opened (codex on #2656): the reply is the
    // load's outcome, not the navigation's.
    it.each([
      ['failed', 'the viewer could not open it'],
      ['timeout', 'the open did not finish'],
    ])('says the model did not open when its load ends as %s', async (outcome, error) => {
      whenOpenedModelSettles.mockResolvedValue(outcome)
      expect(await replyTo(OBJ)).toEqual(refusal(outcome, error))
    })

    describe('live', () => {
      const EXAMPLE = {appName: 'ExampleApp', id: 'events'}
      const LIVE = {...OBJ, live: true}
      const APP_PATH = '/share/v/app/events/piece.obj'
      const OK = {action: 'openModel', response: {ok: true}}

      /**
       * @param {string} [appName] the app the channel is for
       * @return {IFrameCommunicationChannel}
       */
      const openLive = (appName = EXAMPLE.appName) =>
        new IFrameCommunicationChannel(makeIframeStub(), ['openModel'], THEME_DAY, appName)

      /** @param {object} app The app that is showing */
      const show = (app) => {
        useStore.setState({runningApps: [app], selectedApp: app, isAppsVisible: true})
      }

      beforeEach(() => {
        showAppModel.mockReset()
        // As the real one does: the page is on the app's address at once.
        showAppModel.mockImplementation(() => {
          window.history.replaceState(null, '', APP_PATH)
          return '/v/app/events/piece.obj'
        })
        onAppModelWanted.mockReset()
        show(EXAMPLE)
        // The open model is this app's, so nothing is asked unless a test
        // puts the user's own up.
        useStore.setState({appModelIds: {ExampleApp: ['own.obj']}})
      })

      it('shows the model as the app\'s live model, stores nothing, and answers with its load', async () => {
        const channel = openLive()
        const post = replies(channel)
        channel.messageHandler({data: {...LIVE, requestId: 'l1'}})
        await flush()
        expect(post.mock.calls).toEqual([[{...OK, requestId: 'l1'}]])
        const [app, file] = showAppModel.mock.calls[0]
        expect(app.id).toBe('events')
        expect(file.name).toBe('piece.obj')
        expect(openGeneratedModel).not.toHaveBeenCalled()
        expect(whenOpenedModelSettles).toHaveBeenCalledWith('/v/app/events/piece.obj')
        channel.messageHandler({data: LIVE})
        await flush()
        // Recorded once, however many edits.
        expect(useStore.getState().appModelIds.ExampleApp).toEqual(['own.obj', '/v/app/events/piece.obj'])
        channel.dispose()
      })

      // The name is part of the page's address (codex on #2667): `#`, `?`
      // or a space would cut or re-encode it, and an update would then read
      // as a first showing.
      it.each(['part#1.obj', 'part?1.obj', 'my piece.obj', 'pièce.obj'])('refuses a live name a URL would change: %s', async (name) => {
        const channel = openLive()
        const post = replies(channel)
        channel.messageHandler({data: {...LIVE, name}})
        await flush()
        expect(post.mock.calls).toEqual([[refusal('unsupported model')]])
        expect(showAppModel).not.toHaveBeenCalled()
        channel.dispose()
      })

      it('refuses a live model from an app that is not listed: it has no address', async () => {
        show({appName: 'Unlisted'})
        const channel = openLive('Unlisted')
        const post = replies(channel)
        channel.messageHandler({data: {...LIVE, requestId: 1}})
        await flush()
        expect(post.mock.calls).toEqual([[{...refusal('not permitted'), requestId: 1}]])
        expect(showAppModel).not.toHaveBeenCalled()
        expect(openGeneratedModel).not.toHaveBeenCalled()
        channel.dispose()
      })

      it('asks before the first live model over the user\'s own, never for the updates', async () => {
        window.history.replaceState(null, '', USERS_PATH)
        const channel = openLive()
        const post = replies(channel)
        channel.messageHandler({data: LIVE})
        await flush()
        expect(useStore.getState().appOpenRequest.appName).toBe(EXAMPLE.appName)
        expect(showAppModel).not.toHaveBeenCalled()
        answerReplaceRequest(true)
        await flush()
        // Edited since, and still no question over its own address.
        useStore.setState({editLog: {entries: [{}], cursor: 1, cleanCursor: 1}})
        channel.messageHandler({data: LIVE})
        await flush()
        expect(useStore.getState().appOpenRequest).toBeNull()
        expect(post.mock.calls).toEqual([[OK], [OK]])
        channel.dispose()
      })

      describe('after a no', () => {
        let channel
        let post

        beforeEach(async () => {
          window.history.replaceState(null, '', USERS_PATH)
          channel = openLive()
          post = replies(channel)
          channel.messageHandler({data: LIVE})
          await flush()
          answerReplaceRequest(false)
          await flush()
          post.mockClear()
        })

        afterEach(() => channel.dispose())

        it('declines later live updates without asking again, from a new frame too', async () => {
          channel.messageHandler({data: {...LIVE, requestId: 'd2'}})
          await flush()
          expect(useStore.getState().appOpenRequest).toBeNull()
          expect(post.mock.calls).toEqual([[{...refusal('declined', 'you declined'), requestId: 'd2'}]])
          // The old shell remounts a frame as the user switches apps.
          const remounted = openLive()
          const again = replies(remounted)
          remounted.messageHandler({data: LIVE})
          await flush()
          expect(useStore.getState().appOpenRequest).toBeNull()
          expect(again.mock.calls).toEqual([[refusal('declined', 'you declined')]])
          remounted.dispose()
        })

        it.each([
          ['Reload', () => useStore.getState().reloadApp(EXAMPLE.appName)],
          ['Stop and open again', () => {
            useStore.getState().closeRunningApp(EXAMPLE.appName)
            show(EXAMPLE)
          }],
        ])('asks again after %s', async (_, act) => {
          act()
          channel.messageHandler({data: LIVE})
          await flush()
          expect(useStore.getState().appOpenRequest.appName).toBe(EXAMPLE.appName)
        })

        it('still asks for a plain open, and a yes to it lifts the no', async () => {
          channel.messageHandler({data: OBJ})
          await flush()
          answerReplaceRequest(true)
          await flush()
          expect(useStore.getState().declinedApps).toEqual({})
        })

        it('takes updates without asking once the page is back on the app\'s model', async () => {
          window.history.replaceState(null, '', APP_PATH)
          channel.messageHandler({data: LIVE})
          await flush()
          expect(post.mock.calls).toEqual([[OK]])
        })
      })

      describe('from a hidden app', () => {
        const START_MS = 1000
        // What the aec-tools kit gathers edits for before it sends.
        const KIT_SETTLE_MS = 150
        const hidden = refusal('hidden', 'the app is not showing')
        const HIDES = [
          ['Apps closed', {isAppsVisible: false}],
          ['the listing up', {selectedApp: null}],
          ['another app up', {selectedApp: {appName: 'Other'}}],
        ]
        let now
        let clock

        beforeEach(() => {
          now = START_MS
          clock = jest.spyOn(Date, 'now').mockImplementation(() => now)
          window.history.replaceState(null, '', APP_PATH)
        })

        afterEach(() => clock.mockRestore())

        /**
         * @param {IFrameCommunicationChannel} channel
         * @param {object} [message]
         * @return {Promise<Array>} the replies to it
         */
        async function send(channel, message = LIVE) {
          const post = replies(channel)
          post.mockClear()
          channel.messageHandler({data: message})
          await flush()
          return post.mock.calls.map(([reply]) => reply)
        }

        it.each(HIDES)('takes an update that arrives just after hiding, not a later one: %s', async (_, state) => {
          const channel = openLive()
          useStore.setState(state)
          now += LIVE_HIDDEN_GRACE_MS - 1
          expect(await send(channel)).toEqual([OK])
          now += 1
          expect(await send(channel)).toEqual([hidden])
          channel.dispose()
        })

        it('takes the update queued behind a load that outlasted the wait, and only that one', async () => {
          let finish
          whenOpenedModelSettles.mockReturnValueOnce(new Promise((resolve) => {
            finish = resolve
          }))
          const channel = openLive()
          const post = replies(channel)
          channel.messageHandler({data: LIVE})
          await flush()
          useStore.setState({isAppsVisible: false})
          now += 10 * LIVE_HIDDEN_GRACE_MS
          finish('opened')
          await flush()
          expect(post.mock.calls).toEqual([[OK]])
          now += KIT_SETTLE_MS
          expect(await send(channel)).toEqual([OK])
          // Its load started after the hide, so it buys no more time.
          now += LIVE_HIDDEN_GRACE_MS
          expect(await send(channel)).toEqual([hidden])
          channel.dispose()
        })

        it('refuses a plain open at once', async () => {
          const channel = openLive()
          useStore.setState({isAppsVisible: false})
          expect(await send(channel, OBJ)).toEqual([hidden])
          expect(openGeneratedModel).not.toHaveBeenCalled()
          channel.dispose()
        })

        it('refuses a live model that would be a first showing, however soon', async () => {
          window.history.replaceState(null, '', USERS_PATH)
          const channel = openLive()
          useStore.setState({isAppsVisible: false})
          expect(await send(channel)).toEqual([hidden])
          expect(useStore.getState().appOpenRequest).toBeNull()
          expect(showAppModel).not.toHaveBeenCalled()
          channel.dispose()
        })

        it('refuses an app that was never shown to this channel', async () => {
          useStore.setState({isAppsVisible: false})
          const channel = openLive()
          expect(await send(channel)).toEqual([hidden])
          channel.dispose()
        })
      })

      it('asks the app for its model when a load wants it, until the channel is disposed', () => {
        const stop = jest.fn()
        onAppModelWanted.mockReturnValue(stop)
        const channel = openLive()
        const post = replies(channel)
        const [appId, ask] = onAppModelWanted.mock.calls[0]
        expect(appId).toBe('events')
        ask()
        expect(post).toHaveBeenCalledWith({action: 'modelWanted', response: {}})
        channel.dispose()
        expect(stop).toHaveBeenCalledTimes(1)
      })

      it('never asks an app that may not open a model', () => {
        const channel = new IFrameCommunicationChannel(makeIframeStub(), [], THEME_DAY, 'ExampleApp')
        expect(onAppModelWanted).not.toHaveBeenCalled()
        channel.dispose()
      })
    })

    it('refuses an app its registry entry does not grant openModel', async () => {
      expect(await replyTo(OBJ, [])).toEqual(refusal('not permitted'))
      expect(openGeneratedModel).not.toHaveBeenCalled()
    })

    it.each([
      ['a type outside the allowlist', {type: 'ifc', name: 'piece.ifc'}],
      ['a name that does not match the type', {name: 'piece.ifc'}],
      ['a name with a path in it', {name: '../piece.obj'}],
      ['no text', {text: ''}],
      ['text that is not a string', {text: {}}],
    ])('refuses %s without opening anything', async (_, change) => {
      expect(await replyTo({...OBJ, ...change})).toEqual(refusal('unsupported model'))
      expect(openGeneratedModel).not.toHaveBeenCalled()
    })

    it('reports a failed open with a fixed reason, not the error\'s text', async () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
      openGeneratedModel.mockRejectedValue(new Error('private/path/model.obj'))
      expect(await replyTo(OBJ)).toEqual(refusal('failed', 'the viewer could not open it'))
      expect(warnSpy).toHaveBeenCalledTimes(1)
      warnSpy.mockRestore()
    })
  })
})


describe('IFrameCommunicationChannel model reads', () => {
  const FILE = {source: 'github', info: {url: 'https://example.com/private.ifc'}}
  const READS = [['getLoadedFile', FILE], ['getSelectedElements', ['12', '34']]]
  const REFUSAL = {ok: false, reason: 'notGranted', error: 'not permitted to read the model'}

  beforeEach(() => useStore.setState({loadedFileInfo: FILE, selectedElements: ['12', '34']}))
  afterEach(() => useStore.setState({loadedFileInfo: null, selectedElements: []}))

  /**
   * @param {Array<string>} permissions
   * @param {*} message
   * @return {Array} what the app is sent for it
   */
  function ask(permissions, message) {
    const channel = new IFrameCommunicationChannel(makeIframeStub(), permissions)
    const post = jest.spyOn(channel.port1, 'postMessage').mockImplementation(() => {})
    post.mockClear()
    channel.messageHandler({data: message})
    channel.dispose()
    return post.mock.calls.map(([reply]) => reply)
  }

  it.each(READS)('answers %s for an app granted readModel', (action, data) => {
    expect(ask(['readModel'], action)).toEqual([{action, response: data}])
    expect(ask(['readModel'], {action, requestId: 0})).toEqual([{action, response: data, requestId: 0}])
  })

  // Answered, under the read's own name: an app waits for that reply.
  it.each(READS)('refuses %s without the grant, openModel not being one', (action) => {
    expect(ask(['openModel'], action)).toEqual([{action, response: REFUSAL}])
    expect(ask([], {action, requestId: 'r'})).toEqual([{action, response: REFUSAL, requestId: 'r'}])
  })

  it('echoes the id on getState and getTheme, which need no grant', () => {
    expect(ask([], {action: 'getTheme', requestId: 't'}))
      .toEqual([{action: 'getTheme', response: {mode: THEME_DAY}, requestId: 't'}])
    expect(ask([], {action: 'getState', requestId: 's'}))
      .toEqual([{action: 'getState', response: {state: ''}, requestId: 's'}])
  })
})


describe('IFrameCommunicationChannel origin rules', () => {
  /**
   * @param {string} src
   * @return {object} an iframe stub at `src`
   */
  function frameAt(src) {
    const contentWindow = {postMessage: jest.fn()}
    return {src, contentWindow}
  }

  it('posts the port only to the frame\'s exact origin, not its full URL', () => {
    const iframe = frameAt('https://bldrs-ai.github.io/bio-tools/xenobot/index.html')
    new IFrameCommunicationChannel(iframe)
    expect(iframe.contentWindow.postMessage.mock.calls[0][1]).toBe('https://bldrs-ai.github.io')
  })

  it('never posts the port to a frame with no usable origin', () => {
    const iframe = frameAt('data:text/html,hi')
    const channel = new IFrameCommunicationChannel(iframe)
    expect(iframe.contentWindow.postMessage).not.toHaveBeenCalled()
    expect(channel.origin).toBeNull()
  })

  it('answers a message from the frame and ignores one from another origin or window', () => {
    const iframe = frameAt('https://bldrs-ai.github.io/bio-tools/xenobot/')
    const channel = new IFrameCommunicationChannel(iframe, ['readModel'])
    const send = jest.spyOn(channel, 'reply').mockImplementation(() => {})
    channel.messageHandler({data: 'getLoadedFile', origin: '', source: null})
    expect(send).toHaveBeenCalledTimes(1)
    channel.messageHandler({data: 'getLoadedFile', origin: 'https://bldrs-ai.github.io', source: iframe.contentWindow})
    expect(send).toHaveBeenCalledTimes(2)
    channel.messageHandler({data: 'getLoadedFile', origin: 'https://evil.example', source: null})
    channel.messageHandler({data: 'getLoadedFile', origin: '', source: {}})
    expect(send).toHaveBeenCalledTimes(2)
  })
})
