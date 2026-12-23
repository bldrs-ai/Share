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
        iframe.src,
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

    /**
     * @param {object} message what the app posts
     * @param {Array<string>} [permissions] the app's grants
     * @return {Promise<object>} the one reply the app gets
     */
    async function replyTo(message, permissions = ['openModel']) {
      const channel = new IFrameCommunicationChannel(makeIframeStub(), permissions)
      const post = jest.spyOn(channel.port1, 'postMessage').mockImplementation(() => {})
      // The channel's own first message, the theme, is not a reply.
      post.mockClear()
      channel.messageHandler({data: message})
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(post).toHaveBeenCalledTimes(1)
      return post.mock.calls[0][0]
    }

    beforeEach(() => {
      openGeneratedModel.mockReset()
      whenOpenedModelSettles.mockReset()
      whenOpenedModelSettles.mockResolvedValue('opened')
    })

    it('opens the app\'s OBJ as a generated model and says so', async () => {
      openGeneratedModel.mockResolvedValue('storage-id')
      expect(await replyTo(OBJ)).toEqual({action: 'openModel', response: {ok: true}})
      const [file, type] = openGeneratedModel.mock.calls[0]
      expect(file.name).toBe('piece.obj')
      expect(file.size).toBe(OBJ.text.length)
      expect(type).toBe('obj')
      expect(whenOpenedModelSettles).toHaveBeenCalledWith('storage-id')
    })

    // Stored and routed to is not opened (codex on #2656): the reply is the
    // load's outcome, not the navigation's.
    it.each([
      ['failed', 'the viewer could not open it'],
      ['timeout', 'the open did not finish'],
    ])('says the model did not open when its load ends as %s', async (outcome, error) => {
      openGeneratedModel.mockResolvedValue('storage-id')
      whenOpenedModelSettles.mockResolvedValue(outcome)
      expect(await replyTo(OBJ)).toEqual({action: 'openModel', response: {ok: false, error}})
    })

    describe('live', () => {
      /**
       * @param {object} message what the app posts
       * @param {string} appName the app the channel is for
       * @return {Promise<object>} the one reply the app gets
       */
      async function liveReplyTo(message, appName) {
        const channel = new IFrameCommunicationChannel(makeIframeStub(), ['openModel'], THEME_DAY, appName)
        const post = jest.spyOn(channel.port1, 'postMessage').mockImplementation(() => {})
        post.mockClear()
        channel.messageHandler({data: message})
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(post).toHaveBeenCalledTimes(1)
        return post.mock.calls[0][0]
      }

      beforeEach(() => {
        showAppModel.mockReset()
        onAppModelWanted.mockReset()
      })

      it('shows the model as the app\'s live model, stores nothing, and answers with its load', async () => {
        showAppModel.mockReturnValue('/v/app/events/piece.obj')
        expect(await liveReplyTo({...OBJ, live: true}, 'ExampleApp')).toEqual({action: 'openModel', response: {ok: true}})
        const [app, file] = showAppModel.mock.calls[0]
        expect(app.id).toBe('events')
        expect(file.name).toBe('piece.obj')
        expect(openGeneratedModel).not.toHaveBeenCalled()
        expect(whenOpenedModelSettles).toHaveBeenCalledWith('/v/app/events/piece.obj')
      })

      // The name is part of the page's address (codex on #2667): `#`, `?`
      // or a space would cut or re-encode it, and an update would then read
      // as a first showing.
      it.each(['part#1.obj', 'part?1.obj', 'my piece.obj', 'pièce.obj'])('refuses a live name a URL would change: %s', async (name) => {
        expect(await liveReplyTo({...OBJ, name, live: true}, 'ExampleApp')).toEqual(
          {action: 'openModel', response: {ok: false, error: 'unsupported model'}})
        expect(showAppModel).not.toHaveBeenCalled()
      })

      it('refuses a live model from an app that is not listed: it has no address', async () => {
        expect(await liveReplyTo({...OBJ, live: true}, 'Unlisted')).toEqual(
          {action: 'openModel', response: {ok: false, error: 'not permitted'}})
        expect(showAppModel).not.toHaveBeenCalled()
        expect(openGeneratedModel).not.toHaveBeenCalled()
      })

      it('asks the app for its model when a load wants it, until the channel is disposed', () => {
        const stop = jest.fn()
        onAppModelWanted.mockReturnValue(stop)
        const channel = new IFrameCommunicationChannel(makeIframeStub(), ['openModel'], THEME_DAY, 'ExampleApp')
        const post = jest.spyOn(channel.port1, 'postMessage').mockImplementation(() => {})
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
      expect(await replyTo(OBJ, [])).toEqual({
        action: 'openModel', response: {ok: false, error: 'not permitted'},
      })
      expect(openGeneratedModel).not.toHaveBeenCalled()
    })

    it.each([
      ['a type outside the allowlist', {type: 'ifc', name: 'piece.ifc'}],
      ['a name that does not match the type', {name: 'piece.ifc'}],
      ['a name with a path in it', {name: '../piece.obj'}],
      ['no text', {text: ''}],
      ['text that is not a string', {text: {}}],
    ])('refuses %s without opening anything', async (_, change) => {
      expect(await replyTo({...OBJ, ...change})).toEqual({
        action: 'openModel', response: {ok: false, error: 'unsupported model'},
      })
      expect(openGeneratedModel).not.toHaveBeenCalled()
    })

    it('reports a failed open with a fixed reason, not the error\'s text', async () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
      openGeneratedModel.mockRejectedValue(new Error('private/path/model.obj'))
      expect(await replyTo(OBJ)).toEqual({
        action: 'openModel', response: {ok: false, error: 'the viewer could not open it'},
      })
      expect(warnSpy).toHaveBeenCalledTimes(1)
      warnSpy.mockRestore()
    })
  })
})
