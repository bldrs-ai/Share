import {transferableAbortController} from 'node:util'
import React from 'react'
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {http} from 'msw'
import {HOSTED_TRANSPORT_LABEL, OPENROUTER_KEY_ID, assistErrorMessage} from '../../assist'
import {DEFAULT_MAX_STEPS} from '../../assist/loop'
import {SCRIPT, SSE_HEADERS, sseText, textReply, toolCalls} from '../../assist/openrouterSse.fixture'
import {AI_RELAY_PATH, MOCK_ANON_TOKEN_PREFIX, MOCK_CATALOGUE_MODEL} from '../../__mocks__/api-handlers-openrouter'
import {getServer} from '../../__mocks__/server'
import {HelmetStoreRouteThemeCtx} from '../../Share.fixture'
import useStore from '../../store/useStore'
import BotChat, {
  RUNTIME_LOAD_FAILED_MESSAGE,
  START_FAILED_MESSAGE,
  TURN_FAILED_MESSAGE,
  applyEvent,
  stepLimitMessage,
  waitingText,
} from './BotChat'
import {ASSIST_FREE_MODELS} from '../../tools/assistModels'
import {
  ASSIST_MODEL_CHOICE_KEY,
  PICKED_MODEL_UNAVAILABLE_MESSAGE,
  assistModelChoice,
  resetAssistModelChoice,
} from './assistModelChoice'
import {ANON_TOKEN_KEY, assistChat, assistKeyStore, markCreditsExhausted, overflowNotice, resetAssistChat} from './assistState'
import {resetAssistDrafts} from './assistDraft'
import {armAssistSessionJoin, assistCurrentSession, resetAssistForward} from './assistForward'
import {openAssistLog} from './assistLog'
import {assistSessionKey} from './assistSessionKey'
import {noteAssistSession} from './assistSessions'
import {assistUsage, chatTokens, resetAssistUsage} from './assistUsage'
import {BOT_TITLE} from './component'
import {reportAssistCondition, reportAssistTimeout} from './reportAssistCondition'


// The test DOM's AbortController must be Node's. The loop's AbortSignal
// reaches fetch, and MSW's fetch interceptor builds a `Request` from it with
// the global Request, which jest-fixed-jsdom takes from Node. Node 24's (undici
// 7) brand-checks the signal against Node's own AbortSignal and refuses
// jsdom's, so every request failed before MSW answered, on Node 24 (CI) only:
// Node 22's undici 6 duck-types the signal. A browser has one realm, so the
// app itself never meets this. `util.transferableAbortController()` is the
// sandbox's way to reach Node's class.
const NodeAbortController = transferableAbortController().constructor as typeof AbortController
globalThis.AbortController = NodeAbortController
globalThis.AbortSignal = new NodeAbortController().signal.constructor as typeof AbortSignal


jest.mock('./reportAssistCondition', () => ({reportAssistCondition: jest.fn(), reportAssistTimeout: jest.fn()}))
// The panel reads the sign-in for the hosted transport (assistState.js
// assistAuth); signed out unless a test says otherwise.
const mockAuth = {isAuthenticated: false, isLoading: false, getAccessTokenSilently: () => Promise.resolve('auth0-access-token')}
jest.mock('../../Auth0/Auth0Proxy', () => ({
  ...jest.requireActual('../../Auth0/Auth0Proxy'),
  useAuth0: () => mockAuth,
}))
const mockControl: {runtimeFails: boolean, runtimeDelayMs: number, startThrows: boolean, labelThrows: boolean,
  clockLimits: object | undefined} =
  {runtimeFails: false, runtimeDelayMs: 0, startThrows: false, labelThrows: false, clockLimits: undefined}


// The lazy runtime is a URL import in the app (assistRuntime.js); Jest loads
// the module directly. Everything under it is real: the AI SDK, the
// OpenRouter provider, and MSW's scripted SSE (api-handlers-openrouter.ts).
jest.mock('../../tools/assistRuntime', () => ({
  loadAssistRuntime: () => {
    if (mockControl.runtimeFails) {
      return Promise.reject(new Error('404 assist/runtime.js'))
    }
    const runtime = import('../../assist/runtime')
    return mockControl.runtimeDelayMs === 0 ? runtime :
      new Promise((resolve) => setTimeout(() => resolve(runtime), mockControl.runtimeDelayMs))
  },
}))

// Share's registry needs a loaded model, which jsdom has none of. These
// tests swap in a small registry with the same tool names, over a fake view,
// and keep everything else of createShareAssist.
const mockView: {selected: string[], undos: number, holdUndo: Promise<void> | null, holdQuery: Promise<void> | null} =
  {selected: ['e9'], undos: 0, holdUndo: null, holdQuery: null}
jest.mock('../../tools/assistHost', () => {
  const actual = jest.requireActual('../../tools/assistHost')
  return {
    ...actual,
    createShareAssist: (runtime: {
      createAssist: (o: object) => object,
      openRouterTransport: (o: object) => {label: string},
      hostedTransport: (o: object) => {label: string},
      selectTransport: (choose: () => object) => {label: string},
    }, deps: {keyStore: {get: (id: string) => string | null}, conversationStore: object, hosted: object}) => {
      if (mockControl.startThrows) {
        throw new Error('builder broke')
      }
      // A factory may not close over imports (jest hoists it above them).
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const {createRegistry: make} = require('../../assist')
      const registry = make([mockModelTools(), mockViewTools()])
      // The same choice as the real createShareAssist: the user's key, else the relay.
      const byok = runtime.openRouterTransport({
        getKey: () => deps.keyStore.get('openrouter'), model: 'mock/model',
        baseURL: `${process.env.OPENROUTER_BASE_URL}/api/v1`,
      })
      const hosted = runtime.hostedTransport({relayUrl: '/.netlify/functions/ai-chat', model: 'mock/model',
        ...deps.hosted})
      const transport = runtime.selectTransport(() => (deps.keyStore.get('openrouter') ? byok : hosted))
      // A transport whose label throws makes the panel's event handling throw.
      const shown = mockControl.labelThrows ? Object.defineProperty({...transport}, 'label', {get: () => {
        throw new Error('label broke')
      }}) : transport
      const assist = runtime.createAssist({transport, registry, store: deps.conversationStore,
        instructions: 'Use the tools.', maxRetries: 0,
        ...(mockControl.clockLimits ? {clockLimits: mockControl.clockLimits} : {})})
      return {assist, transport: shown, dispose: () => registry.dispose()}
    },
  }
})


/** @return a `model` provider whose query lists two proxies */
function mockModelTools() {
  return {
    id: 'model',
    tools: () => [{
      name: 'model.query', description: 'Find.', annotations: {readOnly: true},
      inputSchema: {type: 'object', properties: {ifcType: {type: 'string'}}, additionalProperties: false},
      run: () => (mockView.holdQuery ?? Promise.resolve()).then(() =>
        ({content: {total: 2, items: [{ref: 'e1'}, {ref: 'e2'}]}, echo: 'Found 2 elements'})),
    }],
  }
}


/** @return a `view` provider whose select changes {@link mockView} and can undo */
function mockViewTools() {
  return {
    id: 'view',
    tools: () => [{
      name: 'view.select', description: 'Select.', annotations: {viewState: true},
      inputSchema: {type: 'object', properties: {refs: {type: 'array', items: {type: 'string'}}},
        required: ['refs'], additionalProperties: false},
      run: ({refs}: {refs: string[]}) => {
        const before = mockView.selected
        mockView.selected = refs
        return Promise.resolve({
          content: {selected: refs.length, refs}, echo: `Selected ${refs.length} elements`, refs,
          undo: () => (mockView.holdUndo ?? Promise.resolve()).then(() => {
            mockView.undos++
            mockView.selected = before
          }),
        })
      },
    }],
  }
}


const ONE_DAY_MS = 86_400_000


type StoreState = ReturnType<typeof useStore.getState> & {isBotVisible: boolean}
const setStoreState = useStore.setState as unknown as (partial: Record<string, unknown>) => void


/** @param text the message to send */
function send(text: string) {
  fireEvent.change(screen.getByPlaceholderText('Type a message…'), {target: {value: text}})
  fireEvent.click(screen.getByTestId('BotChat-SendButton'))
}


describe('BotChat', () => {
  beforeEach(() => {
    mockView.selected = ['e9']
    mockView.undos = 0
    mockView.holdUndo = null
    mockView.holdQuery = null
    Object.assign(mockControl, {runtimeFails: false, runtimeDelayMs: 0, startThrows: false, labelThrows: false,
      clockLimits: undefined})
    jest.mocked(reportAssistCondition).mockClear()
    jest.mocked(reportAssistTimeout).mockClear()
    mockAuth.isAuthenticated = false
    mockAuth.isLoading = false
    act(() => {
      setStoreState({isBotVisible: true})
      assistKeyStore.set(OPENROUTER_KEY_ID, 'test-key')
    })
  })

  afterEach(() => {
    act(() => {
      resetAssistChat()
      assistKeyStore.forget(OPENROUTER_KEY_ID)
    })
    localStorage.clear()
    resetAssistModelChoice()
  })

  it('closes when the panel close button is clicked', () => {
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    expect(screen.getByText(BOT_TITLE)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', {name: 'Close'}))
    expect((useStore.getState() as StoreState).isBotVisible).toBe(false)
  })

  it('streams the reply into a bubble, and the Send button comes back', async () => {
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send('Hello bot')
    expect(await screen.findByText('Test received.')).toBeInTheDocument()
    expect(screen.getByText('Hello bot')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
  })

  // Share#2306: the turn's last reply offers a rating once the turn ends,
  // and a rating carries the turn's own counts, read off the real loop.
  it('offers a rating on the finished reply, and sends the turn\'s steps and tool calls with it', async () => {
    const gtag = jest.fn()
    Object.assign(window, {gtag, __mockFeedback: {}, __mockFeedbackFail: false})
    try {
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send(SCRIPT.selectPrompt)
      expect(await screen.findByText(SCRIPT.selectedAnswer(2), {exact: false})).toBeInTheDocument()
      await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
      // One rating for the turn, though its text is split around the chip.
      expect(screen.getAllByTestId('BotChat-Reply').length).toBeGreaterThan(1)
      const groups = screen.getAllByTestId('BotChat-ReplyGroup')
      expect(groups).toHaveLength(1)
      expect(within(groups[0]).getByTestId('BotChat-Reply')).toHaveTextContent(SCRIPT.selectedAnswer(2))

      fireEvent.click(within(groups[0]).getByRole('button', {name: 'Good reply'}))
      fireEvent.change(screen.getByRole('textbox', {name: 'Feedback note'}), {target: {value: 'right'}})
      fireEvent.click(screen.getByTestId('Feedback-Send'))
      const stored = () => (window as unknown as {__mockFeedback: Record<string, {
        context: {prompt: string, reply: string}}>}).__mockFeedback
      await waitFor(() => expect(Object.keys(stored())).toHaveLength(1))
      const events = gtag.mock.calls.filter(([, name]) => name === 'feedback_submitted').map(([, , params]) => params)
      expect(events).toEqual([expect.objectContaining({feedback_source: 'assist_reply', rating: 'up', has_note: 'true',
        model_choice: 'byok', steps: 3, tool_calls: 2})])
      const [record] = Object.values(stored())
      expect(record.context.prompt).toBe(SCRIPT.selectPrompt)
      expect(record.context.reply).toContain(SCRIPT.selectedAnswer(2))
    } finally {
      Object.assign(window, {gtag: undefined})
    }
  })

  it('shows a turn\'s tool steps as one chip: the latest task compact, every task expanded, Undo reverses the select once', async () => {
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send(SCRIPT.selectPrompt)
    expect(await screen.findByText(SCRIPT.selectedAnswer(2), {exact: false})).toBeInTheDocument()
    expect(mockView.selected).toEqual(['e1', 'e2'])

    // Compact: one chip, only the latest task, from the tool's own echo.
    expect(screen.getAllByTestId('BotChat-Tasks')).toHaveLength(1)
    expect(screen.getAllByTestId('BotChat-Action').map((a) => a.textContent)).toEqual(['Selected 2 elementsUndo'])

    // Expanded: both, the read-only step without an Undo.
    fireEvent.click(screen.getByRole('button', {name: 'Steps'}))
    expect(screen.getByRole('button', {name: 'Steps'})).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('BotChat-TasksCount')).toHaveTextContent('2 commands')
    const actions = screen.getAllByTestId('BotChat-Action')
    expect(actions.map((a) => a.textContent)).toEqual([expect.stringMatching(/^Found 2 elements\(\d+s\)$/),
      expect.stringMatching(/^Selected 2 elements\(\d+s\)Undo$/)])
    expect(within(actions[0]).queryByTestId('BotChat-UndoButton')).toBeNull()
    const undo = within(actions[1]).getByRole('button', {name: 'Undo: Selected 2 elements'})
    fireEvent.click(undo)
    expect(await within(actions[1]).findByTestId('BotChat-Undone')).toHaveTextContent('Undone')
    expect(mockView.selected).toEqual(['e9'])
    expect(mockView.undos).toBe(1)
    expect(within(actions[1]).queryByTestId('BotChat-UndoButton')).toBeNull()
  })

  it('shows the running task while its tool runs, then replaces it with the result and its duration', async () => {
    let release = () => undefined
    mockView.holdQuery = new Promise((resolve) => {
      release = resolve
    })
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send(SCRIPT.selectPrompt)
    // The call has been made and not answered: its label and a progress mark, no duration, no Undo.
    const running = await screen.findByText('Finding elements…')
    expect(within(screen.getByTestId('BotChat-Tasks')).getByTestId('BotChat-TaskRunning')).toBeInTheDocument()
    expect(screen.getAllByTestId('BotChat-Action')).toHaveLength(1)
    expect(screen.queryByText('Found 2 elements')).toBeNull()
    expect(screen.queryByTestId('BotChat-UndoButton')).toBeNull()
    expect(screen.queryByTestId('BotChat-TasksStart')).toBeNull()

    await act(() => Promise.resolve(release()))
    // Compact follows the latest task: the select's result replaces the read.
    expect(await screen.findByText(SCRIPT.selectedAnswer(2), {exact: false})).toBeInTheDocument()
    expect(running).not.toBeInTheDocument()
    expect(screen.queryByTestId('BotChat-TaskRunning')).toBeNull()
    fireEvent.click(screen.getByRole('button', {name: 'Steps'}))
    expect(screen.getAllByTestId('BotChat-Action').map((a) => a.textContent)).toEqual([
      expect.stringMatching(/^Found 2 elements\(\d+s\)$/), expect.stringMatching(/^Selected 2 elements\(\d+s\)Undo$/)])
  })

  it('shows the chip\'s times once the turn is done, and a click swaps a time to its full form', async () => {
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send(SCRIPT.selectPrompt)
    expect(await screen.findByText(SCRIPT.selectedAnswer(2), {exact: false})).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('BotChat-TasksStart')).toBeInTheDocument())
    const start = screen.getByTestId('BotChat-TasksStart')
    expect(start.textContent).toMatch(/^\(\d{1,2}:\d{2}.*, \d+s\)$/)
    // The hover carries the date, seconds and zone.
    expect(start.getAttribute('title')).toMatch(/\d{4}.*:\d{2}:\d{2}/)
    const full = start.getAttribute('title') ?? ''
    fireEvent.click(start)
    expect(start.textContent).toContain(full)
    fireEvent.click(start)
    expect(start.textContent).not.toContain(full)
  })

  it('keeps the conversation when the panel unmounts and comes back (a phone\'s drawer tabs)', async () => {
    const first = render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send(SCRIPT.selectPrompt)
    expect(await screen.findByText(SCRIPT.selectedAnswer(2), {exact: false})).toBeInTheDocument()
    first.unmount()
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    expect(screen.getByText(SCRIPT.selectedAnswer(2), {exact: false})).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', {name: 'Undo: Selected 2 elements'}))
    expect(await screen.findByTestId('BotChat-Undone')).toHaveTextContent('Undone')
    expect(mockView.selected).toEqual(['e9'])
  })

  // The draft is kept outside the panel (assistDraft.js), so closing it
  // loses nothing typed; sending, or a New chat, empties it.
  it('keeps an unsent draft when the panel unmounts and comes back, and not after it is sent', async () => {
    const first = render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    fireEvent.change(screen.getByPlaceholderText('Type a message…'), {target: {value: 'half a thought'}})
    first.unmount()
    const second = render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    expect(screen.getByPlaceholderText('Type a message…')).toHaveValue('half a thought')
    fireEvent.click(screen.getByTestId('BotChat-SendButton'))
    expect(await screen.findByText('Test received.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
    second.unmount()
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    expect(screen.getByPlaceholderText('Type a message…')).toHaveValue('')
  })

  // The draft is keyed by the chat the model attaches to, before and after
  // the attach (#2496 review). Two ways to mount before it: the page's first
  // render, while Auth0 settles, and a model changed with the panel closed.
  describe('a draft and its saved chat', () => {
    beforeEach(() => {
      act(() => {
        resetAssistForward()
        resetAssistDrafts()
        setStoreState({modelPath: {filepath: '/a.ifc'}})
      })
    })

    afterEach(() => {
      act(() => {
        resetAssistForward()
        resetAssistDrafts()
        setStoreState({modelPath: null})
      })
    })

    it('keeps a draft typed while Auth0 settles, once the chat has attached', async () => {
      mockAuth.isLoading = true
      const first = render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      fireEvent.change(screen.getByPlaceholderText('Type a message…'), {target: {value: 'typed early'}})
      expect(assistCurrentSession.get().modelRoute).toBeNull()
      mockAuth.isLoading = false
      first.rerender(<BotChat/>)
      await waitFor(() => expect(assistCurrentSession.get().modelRoute).toBe('/a.ifc'))
      first.unmount()
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      expect(screen.getByPlaceholderText('Type a message…')).toHaveValue('typed early')
    })

    it('keeps a draft typed on one model when the panel comes back on it after another model', async () => {
      const onA = render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      await waitFor(() => expect(assistCurrentSession.get().modelRoute).toBe('/a.ifc'))
      fireEvent.change(screen.getByPlaceholderText('Type a message…'), {target: {value: 'about a'}})
      onA.unmount()

      act(() => setStoreState({modelPath: {filepath: '/b.ifc'}}))
      const onB = render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      expect(screen.getByPlaceholderText('Type a message…')).toHaveValue('')
      onB.unmount()

      act(() => setStoreState({modelPath: {filepath: '/a.ifc'}}))
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      expect(screen.getByPlaceholderText('Type a message…')).toHaveValue('about a')
      await waitFor(() => expect(assistCurrentSession.get().modelRoute).toBe('/a.ifc'))
      expect(screen.getByPlaceholderText('Type a message…')).toHaveValue('about a')
    })
  })

  // A session of several models (interface-shell.md "Follow-up F", #2502
  // review): the page's first send waits for the lazy runtime with no
  // session to abort. If the view moves to another model of the same
  // session meanwhile, the conversation stays, so only the stopped mark
  // keeps that send from running, with its tools, against the new model.
  describe('a first send still loading the runtime when the view moves to another model of its session', () => {
    beforeEach(() => {
      act(() => {
        resetAssistForward()
        resetAssistDrafts()
        setStoreState({modelPath: {filepath: '/a.ifc'}})
      })
    })

    afterEach(() => {
      act(() => {
        resetAssistForward()
        resetAssistDrafts()
        setStoreState({modelPath: null})
      })
    })

    /** @param beforeMove what makes the session stay: Add model armed, or nothing (it holds both) */
    async function expectStopped(beforeMove: () => void) {
      mockControl.runtimeDelayMs = 50
      const bodies: Array<object> = []
      const onRequest = ({request}: {request: Request}) => {
        void request.clone().json().then((body) => bodies.push(body))
      }
      getServer().events.on('request:start', onRequest)
      try {
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        await waitFor(() => expect(assistCurrentSession.get().modelRoute).toBe('/a.ifc'))
        const key = assistCurrentSession.get().key
        send(SCRIPT.selectPrompt)
        beforeMove()
        act(() => setStoreState({modelPath: {filepath: '/b.ifc'}}))
        await waitFor(() => expect(assistCurrentSession.get()).toMatchObject({key, modelRoute: '/b.ifc'}))
        expect(await screen.findByText(assistErrorMessage('aborted', 'OpenRouter'))).toBeInTheDocument()
        await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
        await act(() => new Promise((resolve) => setTimeout(resolve, mockControl.runtimeDelayMs * 2)))
        // Nothing was sent, and no tool ran on the model now on screen.
        expect(bodies).toEqual([])
        expect(mockView.selected).toEqual(['e9'])
        // A message on the new model sends as usual.
        send('Hello again')
        expect(await screen.findByText('Test received.')).toBeInTheDocument()
        expect(bodies).toHaveLength(1)
      } finally {
        getServer().events.removeListener('request:start', onRequest)
      }
    }

    it('joining it through Add model: the send never runs, says it stopped, and the next one is sent', async () => {
      await expectStopped(() => expect(armAssistSessionJoin()).toBe(true))
    })

    it('a session that holds both models: the send never runs, says it stopped, and the next one is sent', async () => {
      const key = assistSessionKey({modelRoute: '/a.ifc', scope: 'anonymous'})
      const log = openAssistLog(key)
      log.begin('conversation-both')
      const seq = log.appendTurn({text: 'earlier'})
      log.settle(seq, 'answered')
      log.appendShown(seq, [{id: 'u', kind: 'user', text: 'earlier'}, {id: 'a', kind: 'assistant', text: 'earlier reply'}])
      const far = Date.now() + ONE_DAY_MS
      const row = {summary: 'earlier reply', updatedAt: Date.now(), expiresAt: far}
      noteAssistSession(key, {...row, modelRoute: '/a.ifc', path: '/share/v/p/a.ifc'})
      noteAssistSession(key, {...row, modelRoute: '/b.ifc', path: '/share/v/p/b.ifc'})
      await expectStopped(() => undefined)
    })
  })

  it('doesn\'t send on an Enter that commits an IME composition', async () => {
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    const input = screen.getByPlaceholderText('Type a message…')
    fireEvent.change(input, {target: {value: 'にほんご'}})
    fireEvent.keyDown(input, {key: 'Enter', isComposing: true})
    expect(input).toHaveValue('にほんご')
    expect(screen.queryByText('にほんご')).toBeNull()
    // The Enter after the composition sends.
    fireEvent.keyDown(input, {key: 'Enter'})
    expect(input).toHaveValue('')
    expect(await screen.findByText('Test received.')).toBeInTheDocument()
  })

  it('Stop ends a streaming reply and says so', async () => {
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send(SCRIPT.longPrompt)
    const reply = await screen.findByTestId('BotChat-Reply')
    fireEvent.click(screen.getByRole('button', {name: 'Stop the reply'}))
    expect(await screen.findByText(assistErrorMessage('aborted', 'OpenRouter'))).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
    const stopped = reply.textContent ?? ''
    expect(stopped.length).toBeLessThan(SCRIPT.longWord.repeat(SCRIPT.longWords).length)
    // Nothing more arrives after the stop.
    await new Promise((resolve) => setTimeout(resolve, SCRIPT.longDelayMs * 3))
    expect(reply.textContent).toBe(stopped)
  })

  describe('a slow or stuck turn (assist/turnClock.ts)', () => {
    const FAST = {tickMs: 10, noticeAfterMs: 50, slowAfterMs: 5000, turnLimitMs: 10_000, streamStallMs: 10_000}

    it('typing while a reply runs: stop-and-send joins Stop, and the new message goes', async () => {
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send(SCRIPT.longPrompt)
      await screen.findByTestId('BotChat-Reply')
      fireEvent.change(screen.getByPlaceholderText('Type a message…'), {target: {value: 'please try again'}})
      // Stop stays beside it, to end the reply and keep the draft.
      expect(screen.getByRole('button', {name: 'Stop the reply'})).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', {name: 'Stop the reply and send'}))
      expect(await screen.findByText(assistErrorMessage('aborted', 'OpenRouter'))).toBeInTheDocument()
      expect(await screen.findByText('please try again')).toBeInTheDocument()
      expect(await screen.findByText(SCRIPT.fallback)).toBeInTheDocument()
      await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
      // Saved once, with its own turn: assistForward.test.js (stop-and-send).
    })

    it('a stop-and-send whose chat changes before the reply has stopped is not sent there; the text stays', async () => {
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send(SCRIPT.longPrompt)
      await screen.findByTestId('BotChat-Reply')
      const input = screen.getByPlaceholderText('Type a message…')
      fireEvent.change(input, {target: {value: 'please try again'}})
      fireEvent.click(screen.getByRole('button', {name: 'Stop the reply and send'}))
      // Another chat on screen before the stopped turn has unwound.
      act(() => resetAssistChat())
      await new Promise((resolve) => setTimeout(resolve, SCRIPT.longDelayMs * 3))
      expect(screen.queryByText('please try again', {selector: '[data-testid="BotChat-User"], span'})).toBeNull()
      expect(assistChat.get().messages).toEqual([])
      expect(input).toHaveValue('please try again')
    })

    it('says it is still working, and on what, while a tool runs; the line goes when the turn ends', async () => {
      let release = () => undefined
      mockView.holdQuery = new Promise<void>((resolve) => {
        release = resolve
      })
      mockControl.clockLimits = FAST
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send(SCRIPT.selectPrompt)
      const line = await screen.findByTestId('BotChat-Waiting')
      expect(line).toHaveTextContent(waitingText({level: 'notice', on: {kind: 'tool', name: 'model.query'}}))
      act(() => release())
      await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
      expect(screen.queryByTestId('BotChat-Waiting')).not.toBeInTheDocument()
    })

    it('a turn past its limit is stopped and reported, and its chip keeps the call it hung on', async () => {
      mockView.holdQuery = new Promise<void>(() => undefined)
      mockControl.clockLimits = {...FAST, turnLimitMs: 300}
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send(SCRIPT.selectPrompt)
      expect(await screen.findByText(assistErrorMessage('timed_out', 'OpenRouter'))).toBeInTheDocument()
      expect(reportAssistTimeout).toHaveBeenCalledWith('timed_out',
        {on: {kind: 'tool', name: 'model.query'}, transport: OPENROUTER_KEY_ID})
      // Marked when the turn ends, just after its error bubble.
      expect(await screen.findByText(/\(timed out\)$/)).toBeInTheDocument()
      expect(reportAssistCondition).not.toHaveBeenCalled()
    })

    it('Stop keeps a running call on the chip, marked stopped', async () => {
      mockView.holdQuery = new Promise<void>(() => undefined)
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send(SCRIPT.selectPrompt)
      await screen.findByTestId('BotChat-TaskRunning')
      fireEvent.click(screen.getByRole('button', {name: 'Stop the reply'}))
      expect(await screen.findByText(/\(stopped\)$/)).toBeInTheDocument()
      expect(reportAssistTimeout).not.toHaveBeenCalled()
    })

    it('words each outcome a call can end in', () => {
      const result = (error: object) => ({type: 'tool-result', stepId: '1.0', callId: 'c', name: 'edit.delete',
        ok: false, undoable: false, error})
      const lineOf = (event: object, ask?: string) => {
        const asking = ask ? [{type: 'approval-request', stepId: '1.0', callId: 'c', name: 'edit.delete', input: {}}] : []
        let messages: Array<{kind: string, tasks?: Array<{line: string}>}> = []
        for (const e of [...asking, event]) {
          messages = applyEvent(messages, e, 't', 'OpenRouter')
        }
        return messages[0].tasks?.[0].line
      }
      expect(lineOf(result({code: 'timed_out', message: 'x'}))).toBe('edit.delete timed out and was stopped')
      expect(lineOf(result({code: 'expired', message: 'x'}), 'yes')).toMatch(/^Not run: .* \(no answer in 10 min\)$/)
      expect(waitingText({level: 'slow', on: {kind: 'model'}})).toBe('Taking longer than usual: waiting on the ' +
        'model… Stop it, or keep waiting; it stops by itself after 4 min.')
    })
  })

  describe('without a key of the user\'s own (the hosted relay)', () => {
    const HTTP_BAD_REQUEST = 400
    const HTTP_PAYMENT_REQUIRED = 402
    const HTTP_BAD_GATEWAY = 502
    const HTTP_SERVICE_UNAVAILABLE = 503

    /**
     * Record the relay requests a test makes.
     *
     * @return the requests seen, and `stop` to stop watching
     */
    function watchRelay() {
      const requests: Array<{authorization: string | null}> = []
      const onRequest = ({request}: {request: Request}) => {
        if (new URL(request.url).pathname === AI_RELAY_PATH) {
          requests.push({authorization: request.headers.get('authorization')})
        }
      }
      getServer().events.on('request:start', onRequest)
      return {requests, stop: () => getServer().events.removeListener('request:start', onRequest)}
    }

    /**
     * @param status
     * @param body the relay's JSON
     * @param headers more response headers
     */
    function relayAnswers(status: number, body: object, headers: Record<string, string> = {}) {
      getServer().use(http.post(AI_RELAY_PATH, () => new Response(JSON.stringify(body),
        {status, headers: {'Content-Type': 'application/json', ...headers}})))
    }

    /** @return quota_limit_reached gtag calls so far */
    function limitEvents() {
      return (window.gtag as jest.Mock).mock.calls.filter(([kind, name]) => kind === 'event' && name === 'quota_limit_reached')
    }

    beforeEach(() => {
      window.gtag = jest.fn()
      act(() => {
        assistKeyStore.forget(OPENROUTER_KEY_ID)
      })
    })

    afterEach(() => {
      delete window.gtag
    })

    it('answers through the relay, anonymously, and keeps the token it is given for the next turn', async () => {
      const relay = watchRelay()
      try {
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByText('Test received.')).toBeInTheDocument()
        expect(screen.queryByTestId('BotChat-Error')).toBeNull()
        expect(localStorage.getItem(ANON_TOKEN_KEY)).toMatch(new RegExp(`^${MOCK_ANON_TOKEN_PREFIX.replace(/\./g, '\\.')}`))
        await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
        send('Hello again')
        await waitFor(() => expect(screen.getAllByText('Test received.')).toHaveLength(2))
        expect(relay.requests.map((r) => r.authorization)).toEqual([null, `Bearer ${localStorage.getItem(ANON_TOKEN_KEY)}`])
      } finally {
        relay.stop()
      }
    })

    // The shell's tokens line (Containers/Shell/ChatPanelBody.jsx, #2467)
    // reads this sum; the relay's scripted stream ends with a usage chunk.
    it('counts the turn\'s tokens for the chat on screen, from the stream\'s usage', async () => {
      act(() => resetAssistUsage())
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send('Hello bot')
      expect(await screen.findByText('Test received.')).toBeInTheDocument()
      await waitFor(() => expect(chatTokens(assistUsage.get(), assistChat.get().conversationId)).toBeGreaterThan(0))
    })

    it('re-sends a step the relay refused as too large, re-sized, and counts it in GA with structured fields only', async () => {
      const PAD = 12_000
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      // Earlier turns for the re-bound to cut.
      for (let n = 1; n <= 3; n++) {
        send(`earlier ${n} ${'q'.repeat(PAD)}`)
        await waitFor(() => expect(screen.getAllByText('Test received.')).toHaveLength(n))
        await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
      }
      const sizes: number[] = []
      getServer().use(http.post(AI_RELAY_PATH, async ({request}) => {
        sizes.push((await request.text()).length)
        const meter = {'x-bldrs-ai-tier': 'free', 'x-bldrs-ai-used': '0', 'x-bldrs-ai-limit': '20000'}
        if (sizes.length === 1) {
          return new Response(JSON.stringify({error: {code: 'ai_body_too_large'}, tier: 'free'}),
            {status: HTTP_BAD_REQUEST, headers: {'Content-Type': 'application/json', ...meter,
              'x-bldrs-ai-max-body-bytes': '24000'}})
        }
        return new Response(sseText(textReply('Resized reply.')), {status: 200, headers: {...SSE_HEADERS, ...meter}})
      }))
      send('and now?')
      expect(await screen.findByText('Resized reply.')).toBeInTheDocument()
      expect(screen.queryByTestId('BotChat-Error')).toBeNull()
      expect(sizes).toHaveLength(2)
      expect(sizes[1]).toBeLessThan(sizes[0])
      const resized = (window.gtag as jest.Mock).mock.calls.filter(([kind, name]) => kind === 'event' && name === 'assist_request_resized')
      expect(resized).toHaveLength(1)
      expect(resized[0][2]).toEqual({tier: 'free', from_bytes: expect.any(Number), to_bytes: expect.any(Number)})
      expect(resized[0][2].to_bytes).toBeLessThan(resized[0][2].from_bytes)
      expect(JSON.stringify(resized)).not.toContain('earlier')
    })

    it('a signed-in user\'s turns carry their Auth0 token, not an anonymous one', async () => {
      mockAuth.isAuthenticated = true
      const relay = watchRelay()
      try {
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByText('Test received.')).toBeInTheDocument()
        expect(relay.requests.map((r) => r.authorization)).toEqual(['Bearer auth0-access-token'])
        expect(localStorage.getItem(ANON_TOKEN_KEY)).toBeNull()
      } finally {
        relay.stop()
      }
    })

    // The dialog is the one sender of the funnel event for this wall: the
    // panel sends none of its own, so the user's one wall is one event.
    it('an exhausted allowance says to sign in, opens the dialog, and is counted once, not reported', async () => {
      relayAnswers(HTTP_PAYMENT_REQUIRED, {error: {code: 'ai_credits_exhausted'}, tier: 'anonymous'})
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send('Hello bot')
      expect(await screen.findByTestId('BotChat-Error')).toHaveTextContent(
        assistErrorMessage('credits_exhausted', HOSTED_TRANSPORT_LABEL, HTTP_PAYMENT_REQUIRED, 'anonymous'))
      expect(screen.getByTestId('BotChat-Error')).toHaveTextContent('Sign in for more')
      const dialog = await screen.findByTestId('dialog-ai-credits')
      expect(dialog).toHaveTextContent('Out of assistant credits for now')
      expect(within(dialog).getByTestId('button-quota-sign-in')).toBeInTheDocument()
      expect(limitEvents().map(([, , params]) => params)).toEqual([{tier: 'anonymous', feature: 'ai_credits'}])
      expect(reportAssistCondition).not.toHaveBeenCalled()
    })

    it('a free user out of credits is told to upgrade, with the Pro offer in the dialog', async () => {
      relayAnswers(HTTP_PAYMENT_REQUIRED, {error: {code: 'ai_credits_exhausted'}, tier: 'free'})
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send('Hello bot')
      expect(await screen.findByTestId('BotChat-Error')).toHaveTextContent('Upgrade to Pro')
      const dialog = await screen.findByTestId('dialog-ai-credits')
      expect(within(dialog).getByTestId('button-quota-subscribe')).toHaveTextContent('Upgrade to Pro')
      expect(limitEvents().map(([, , params]) => params)).toEqual([{tier: 'free', feature: 'ai_credits'}])
    })

    it('a Pro user out of credits is told to wait: no purchase button', async () => {
      relayAnswers(HTTP_PAYMENT_REQUIRED, {error: {code: 'ai_credits_exhausted'}, tier: 'pro'})
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send('Hello bot')
      const dialog = await screen.findByTestId('dialog-ai-credits')
      expect(dialog).toHaveTextContent('They come back as the days, the week and your 30-day period roll on')
      expect(within(dialog).queryByRole('button', {name: /upgrade|sign in/i})).toBeNull()
      expect(limitEvents().map(([, , params]) => params)).toEqual([{tier: 'pro', feature: 'ai_credits'}])
    })

    describe('the out-of-credits dialog owed across an unmount', () => {
      const REFUSAL_DELAY_MS = 150
      const SETTLE_MS = 400

      /** Make the relay refuse after a pause, so the panel can be closed meanwhile. */
      function slowRefusal() {
        getServer().use(http.post(AI_RELAY_PATH, async () => {
          await new Promise((resolve) => setTimeout(resolve, REFUSAL_DELAY_MS))
          return new Response(JSON.stringify({error: {code: 'ai_credits_exhausted'}, tier: 'anonymous'}),
            {status: 402, headers: {'Content-Type': 'application/json'}})
        }))
      }

      it('opens on remount when the refusal landed while the panel was closed', async () => {
        slowRefusal()
        const first = render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        first.unmount()
        await act(() => new Promise((resolve) => setTimeout(resolve, SETTLE_MS)))
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        expect(await screen.findByTestId('dialog-ai-credits')).toBeInTheDocument()
        expect(screen.getByTestId('BotChat-CreditsMeter')).toHaveAttribute('data-state', 'exhausted')
        expect(limitEvents()).toHaveLength(1)
      })

      it('does not reopen once dismissed and the panel is remounted', async () => {
        slowRefusal()
        const first = render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        first.unmount()
        await act(() => new Promise((resolve) => setTimeout(resolve, SETTLE_MS)))
        const second = render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        const dialog = await screen.findByTestId('dialog-ai-credits')
        fireEvent.click(within(dialog).getByRole('button', {name: 'Not now'}))
        await waitFor(() => expect(screen.queryByTestId('dialog-ai-credits')).toBeNull())
        second.unmount()
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        await act(() => Promise.resolve())
        expect(screen.queryByTestId('dialog-ai-credits')).toBeNull()
        expect(limitEvents()).toHaveLength(1)
      })
    })

    // Codex on #2253: one quota_limit_reached per refusal, keyed by refusal id
    // (assistState.js assistCreditsWall), not per showing of the dialog.
    describe('one funnel event per refusal', () => {
      it('a refusal while the dialog is already open counts again', async () => {
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        act(() => markCreditsExhausted('anonymous'))
        await screen.findByTestId('dialog-ai-credits')
        expect(limitEvents()).toHaveLength(1)
        // An automatic resend refused again, the dialog still up.
        act(() => markCreditsExhausted('anonymous'))
        await waitFor(() => expect(limitEvents()).toHaveLength(2))
        expect(screen.getAllByTestId('dialog-ai-credits')).toHaveLength(1)
      })

      it('refusals while the panel was away are each counted when it mounts, under one showing', async () => {
        act(() => {
          markCreditsExhausted('anonymous')
          markCreditsExhausted('anonymous')
        })
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        await screen.findByTestId('dialog-ai-credits')
        await waitFor(() => expect(limitEvents()).toHaveLength(2))
        expect(limitEvents().map(([, , params]) => params)).toEqual([
          {tier: 'anonymous', feature: 'ai_credits'}, {tier: 'anonymous', feature: 'ai_credits'}])
      })

      it('a reopen from the meter is no new refusal: no event', async () => {
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        act(() => markCreditsExhausted('free'))
        const dialog = await screen.findByTestId('dialog-ai-credits')
        fireEvent.click(within(dialog).getByRole('button', {name: 'Not now'}))
        await waitFor(() => expect(screen.queryByTestId('dialog-ai-credits')).toBeNull())
        fireEvent.click(screen.getByTestId('BotChat-CreditsMeterMore'))
        await screen.findByTestId('dialog-ai-credits')
        await act(() => Promise.resolve())
        expect(limitEvents()).toHaveLength(1)
      })
    })

    describe('the credits meter', () => {
      const MICRO = 1000000
      const USED_85_PERCENT = 850000
      const USED_25_PERCENT = 250000
      const USED_30_PERCENT = 300000
      const FREE_USED = 499990
      const FREE_LIMIT = 500000
      const meterHeaders = (used: number, limit: number, tier = 'anonymous') => ({
        'x-bldrs-ai-tier': tier, 'x-bldrs-ai-used': String(used), 'x-bldrs-ai-limit': String(limit),
      })
      /** @param headers the relay's metering headers for the next reply */
      function relayReplies(headers: Record<string, string>) {
        getServer().use(http.post(AI_RELAY_PATH, () => new Response(sseText(textReply('Hosted reply.')),
          {status: 200, headers: {...SSE_HEADERS, ...headers}})))
      }

      it('is absent until a hosted response has said, then follows each response, normal to low', async () => {
        relayReplies(meterHeaders(0, MICRO))
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        expect(screen.queryByTestId('BotChat-CreditsMeter')).toBeNull()
        send('Hello bot')
        expect(await screen.findByText('Hosted reply.')).toBeInTheDocument()
        const meter = screen.getByTestId('BotChat-CreditsMeter')
        expect(meter).toHaveAttribute('data-state', 'normal')
        expect(screen.getByRole('progressbar', {name: '0% of your free AI credits used'})).toHaveAttribute('aria-valuenow', '0')

        relayReplies(meterHeaders(USED_85_PERCENT, MICRO))
        await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
        send('Hello again')
        await waitFor(() => expect(screen.getAllByText('Hosted reply.')).toHaveLength(2))
        expect(screen.getByTestId('BotChat-CreditsMeter')).toHaveAttribute('data-state', 'low')
        expect(screen.getByRole('progressbar', {name: '85% of your free AI credits used'})).toHaveAttribute('aria-valuenow', '85')
      })

      it('never shows dollars, and names no single window', async () => {
        mockAuth.isAuthenticated = true
        relayReplies(meterHeaders(USED_25_PERCENT, MICRO, 'free'))
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByText('Hosted reply.')).toBeInTheDocument()
        const meter = screen.getByTestId('BotChat-CreditsMeter')
        expect(meter).toHaveTextContent('25% of your free AI credits used')
        expect(meter).not.toHaveTextContent('$')
      })

      it('turns exhausted on the relay\'s refusal, even with used still under limit, and offers the next step again', async () => {
        relayAnswers(HTTP_PAYMENT_REQUIRED, {error: {code: 'ai_credits_exhausted'}, tier: 'free'},
          meterHeaders(FREE_USED, FREE_LIMIT, 'free'))
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        const dialog = await screen.findByTestId('dialog-ai-credits')
        expect(screen.getByTestId('BotChat-CreditsMeter')).toHaveAttribute('data-state', 'exhausted')
        // The open dialog hides the panel from the accessibility tree.
        expect(screen.getByRole('progressbar', {hidden: true})).toHaveAttribute('aria-valuenow', '100')
        fireEvent.click(within(dialog).getByRole('button', {name: 'Not now'}))
        await waitFor(() => expect(screen.queryByTestId('dialog-ai-credits')).toBeNull())
        fireEvent.click(screen.getByTestId('BotChat-CreditsMeterMore'))
        expect(await screen.findByTestId('dialog-ai-credits')).toBeInTheDocument()
        // One refusal, one event: the reopen from the meter isn't counted.
        expect(limitEvents()).toHaveLength(1)
      })

      it('a successful reply with used at or past limit is a full low meter, not exhausted, and opens no dialog', async () => {
        relayReplies(meterHeaders(MICRO, MICRO))
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByText('Hosted reply.')).toBeInTheDocument()
        expect(screen.getByTestId('BotChat-CreditsMeter')).toHaveAttribute('data-state', 'low')
        expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
        expect(screen.queryByTestId('BotChat-CreditsMeterMore')).toBeNull()
        expect(screen.queryByTestId('dialog-ai-credits')).toBeNull()
        expect(limitEvents()).toEqual([])
      })

      it('drops the reading when the user signs in while the panel is closed', async () => {
        relayReplies(meterHeaders(MICRO, MICRO))
        const first = render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByText('Hosted reply.')).toBeInTheDocument()
        expect(screen.getByTestId('BotChat-CreditsMeter')).toBeInTheDocument()
        first.unmount()

        mockAuth.isAuthenticated = true
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        expect(screen.queryByTestId('BotChat-CreditsMeter')).toBeNull()
      })

      it('is not shown with a key of the user\'s own', async () => {
        relayReplies(meterHeaders(0, MICRO))
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByText('Hosted reply.')).toBeInTheDocument()
        expect(screen.getByTestId('BotChat-CreditsMeter')).toBeInTheDocument()
        act(() => {
          assistKeyStore.set(OPENROUTER_KEY_ID, 'test-key')
        })
        expect(screen.queryByTestId('BotChat-CreditsMeter')).toBeNull()
      })

      it('leaves the last reading when a response says nothing of credits', async () => {
        relayReplies(meterHeaders(USED_30_PERCENT, MICRO))
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByText('Hosted reply.')).toBeInTheDocument()
        relayReplies({})
        await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
        send('Hello again')
        await waitFor(() => expect(screen.getAllByText('Hosted reply.')).toHaveLength(2))
        expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30')
      })
    })

    // #1934: the model the settings chose is the one each turn asks for.
    describe('the model choice', () => {
      /**
       * @return the `model` of each relay request, and `stop`
       */
      function watchRelayModels() {
        const models: Array<Promise<string>> = []
        const onRequest = ({request}: {request: Request}) => {
          if (new URL(request.url).pathname === AI_RELAY_PATH && request.method === 'POST') {
            models.push(request.clone().json().then((body: {model: string}) => body.model))
          }
        }
        getServer().events.on('request:start', onRequest)
        return {models: () => Promise.all(models), stop: () => getServer().events.removeListener('request:start', onRequest)}
      }

      // The choice is kept on the device; each test starts from none.
      beforeEach(() => {
        localStorage.removeItem(ASSIST_MODEL_CHOICE_KEY)
        resetAssistModelChoice()
      })

      afterEach(() => {
        act(() => {
          setStoreState({appMetadata: {}})
        })
      })

      it('turning on free models in settings sends the free alias, and keeps it on the device', async () => {
        const relay = watchRelayModels()
        try {
          render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
          fireEvent.click(screen.getByTestId('BotSettings-OpenButton'))
          expect(screen.getByTestId('BotSettings-ProHint')).toBeInTheDocument()
          fireEvent.click(screen.getByRole('checkbox', {name: 'Free models (experimental)'}))
          fireEvent.click(screen.getByTestId('BotSettings-OkButton'))
          send('Hello bot')
          expect(await screen.findByText('Test received.')).toBeInTheDocument()
          expect(await relay.models()).toEqual([ASSIST_FREE_MODELS])
          expect(JSON.parse(localStorage.getItem(ASSIST_MODEL_CHOICE_KEY) ?? 'null')).toEqual({freeModels: true, model: null})
        } finally {
          relay.stop()
        }
      })

      it('a Pro user\'s pick from the menu is what the next turn asks for', async () => {
        mockAuth.isAuthenticated = true
        act(() => {
          setStoreState({appMetadata: {subscriptionStatus: 'sharePro'}})
        })
        const relay = watchRelayModels()
        try {
          // The mock relay serves the catalogue model only to Pro, as the relay does.
          Object.assign(window, {__mockAiRelay: {tier: 'pro'}})
          render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
          fireEvent.click(screen.getByTestId('BotSettings-OpenButton'))
          fireEvent.mouseDown(await screen.findByRole('combobox', {name: 'Model'}))
          fireEvent.click(await screen.findByRole('option', {name: new RegExp(MOCK_CATALOGUE_MODEL.name)}))
          fireEvent.click(screen.getByTestId('BotSettings-OkButton'))
          send('Hello bot')
          expect(await screen.findByText('Test received.')).toBeInTheDocument()
          expect(await relay.models()).toEqual([MOCK_CATALOGUE_MODEL.id])
        } finally {
          relay.stop()
          delete (window as {__mockAiRelay?: object}).__mockAiRelay
        }
      })

      it('a pick the relay refuses says to pick another, and isn\'t reported', async () => {
        mockAuth.isAuthenticated = true
        act(() => {
          setStoreState({appMetadata: {subscriptionStatus: 'sharePro'}})
          assistModelChoice.set({freeModels: false, model: MOCK_CATALOGUE_MODEL.id})
        })
        relayAnswers(HTTP_BAD_REQUEST, {error: {code: 'ai_model_not_allowed'}, tier: 'free'})
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByTestId('BotChat-Error')).toHaveTextContent(PICKED_MODEL_UNAVAILABLE_MESSAGE)
        expect(reportAssistCondition).not.toHaveBeenCalled()
      })

      // Codex round 2 on #2269: a pick that resolves but can't be served (404
      // under deny, or its catalogue unreadable) is the relay's
      // `ai_model_unavailable`, not a refusal; it still says to pick another.
      it('a pick the relay can\'t serve right now also says to pick another, and isn\'t reported', async () => {
        mockAuth.isAuthenticated = true
        act(() => {
          setStoreState({appMetadata: {subscriptionStatus: 'sharePro'}})
          assistModelChoice.set({freeModels: false, model: MOCK_CATALOGUE_MODEL.id})
        })
        relayAnswers(HTTP_BAD_GATEWAY, {error: {code: 'ai_model_unavailable'}, tier: 'pro'})
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByTestId('BotChat-Error')).toHaveTextContent(PICKED_MODEL_UNAVAILABLE_MESSAGE)
        expect(reportAssistCondition).not.toHaveBeenCalled()
      })

      it('the default the relay can\'t serve is an outage, left to the relay to report', async () => {
        relayAnswers(HTTP_BAD_GATEWAY, {error: {code: 'ai_model_unavailable'}, tier: 'anonymous'})
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByTestId('BotChat-Error'))
          .toHaveTextContent(assistErrorMessage('service_unavailable', HOSTED_TRANSPORT_LABEL))
        expect(reportAssistCondition).not.toHaveBeenCalled()
      })

      it('the default refused is still ours to fix, and reported', async () => {
        relayAnswers(HTTP_BAD_REQUEST, {error: {code: 'ai_model_not_allowed'}, tier: 'anonymous'})
        render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
        send('Hello bot')
        expect(await screen.findByTestId('BotChat-Error'))
          .toHaveTextContent(assistErrorMessage('unavailable', HOSTED_TRANSPORT_LABEL))
        expect(reportAssistCondition).toHaveBeenCalledWith('model_unavailable', {status: 400, transport: 'hosted'})
      })
    })

    it('a hosted outage is shown, and left to the relay to report', async () => {
      relayAnswers(HTTP_SERVICE_UNAVAILABLE, {error: {code: 'ai_unavailable'}, tier: 'anonymous'})
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send('Hello bot')
      expect(await screen.findByTestId('BotChat-Error'))
        .toHaveTextContent(assistErrorMessage('service_unavailable', HOSTED_TRANSPORT_LABEL))
      expect(reportAssistCondition).not.toHaveBeenCalled()
      expect(limitEvents()).toEqual([])
    })

    it('past the breaker, says once that replies now come from free models', async () => {
      getServer().use(http.post(AI_RELAY_PATH, () => new Response(sseText(textReply('Free reply.')),
        {status: 200, headers: {...SSE_HEADERS, 'x-bldrs-ai-overflow': 'free_models', 'x-bldrs-ai-tier': 'anonymous'}})))
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send('Hello bot')
      expect(await screen.findByText('Free reply.')).toBeInTheDocument()
      expect(screen.getByTestId('BotChat-Notice')).toHaveTextContent(overflowNotice('anonymous'))
      await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
      send('Hello again')
      await waitFor(() => expect(screen.getAllByText('Free reply.')).toHaveLength(2))
      expect(screen.getAllByTestId('BotChat-Notice')).toHaveLength(1)
    })
  })

  it('saves the key from settings to the device key store, and nowhere else', () => {
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    fireEvent.click(screen.getByTestId('BotSettings-OpenButton'))
    const input = screen.getByTestId('BotSettings-ApiKeyInput') as HTMLInputElement
    // A saved key shows as its mask (#2549); 'test-key' is too short to show any of it.
    expect(input.value).toBe('***********')
    fireEvent.change(input, {target: {value: 'new-key'}})
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))

    expect(assistKeyStore.get(OPENROUTER_KEY_ID)).toBe('new-key')
    expect(localStorage.getItem('bldrs.assist.key.openrouter')).toBe('new-key')
    expect(JSON.stringify({...sessionStorage})).not.toContain('new-key')
    expect(screen.queryByTestId('BotSettings')).not.toBeInTheDocument()
  })

  it('while an undo runs, Undo, Send and New chat are disabled, and Undo says it is working', async () => {
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send(SCRIPT.selectPrompt)
    await screen.findByText(SCRIPT.selectedAnswer(2), {exact: false})
    await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
    let release = () => undefined
    mockView.holdUndo = new Promise((resolve) => {
      release = resolve
    })
    await act(() => Promise.resolve(fireEvent.click(screen.getByTestId('BotChat-UndoButton'))))
    const undo = screen.getByTestId('BotChat-UndoButton')
    expect(undo).toBeDisabled()
    expect(undo).toHaveAttribute('aria-busy', 'true')
    expect(undo).toHaveTextContent('Undoing…')
    expect(screen.getByTestId('BotChat-SendButton')).toBeDisabled()
    expect(screen.getByRole('button', {name: 'New chat'})).toBeDisabled()
    // Enter in the box doesn't send either.
    fireEvent.change(screen.getByPlaceholderText('Type a message…'), {target: {value: 'Hello bot'}})
    fireEvent.keyDown(screen.getByPlaceholderText('Type a message…'), {key: 'Enter'})
    expect(screen.queryByText('Hello bot')).toBeNull()

    await act(() => Promise.resolve(release()).then(() => new Promise((resolve) => setTimeout(resolve, 10))))
    expect(await screen.findByTestId('BotChat-Undone')).toHaveTextContent('Undone')
    expect(screen.getByTestId('BotChat-SendButton')).toBeEnabled()
    expect(screen.getByRole('button', {name: 'New chat'})).toBeEnabled()
    expect(mockView.selected).toEqual(['e9'])
  })

  it('offers Undo on the newest step only, across turns, and walks back one step at a time', async () => {
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send(SCRIPT.selectPrompt)
    await screen.findByText(SCRIPT.selectedAnswer(2), {exact: false})
    await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
    mockView.selected = ['e5']
    send(SCRIPT.selectPrompt)
    await waitFor(() => expect(screen.getAllByText(SCRIPT.selectedAnswer(2), {exact: false})).toHaveLength(2))
    await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
    expect(mockView.selected).toEqual(['e1', 'e2'])

    const selects = () => screen.getAllByTestId('BotChat-Action').filter((a) => a.textContent?.startsWith('Selected'))
    expect(selects().map((a) => Boolean(within(a).queryByTestId('BotChat-UndoButton')))).toEqual([false, true])
    // Undo settles after the click's handler returns, so wait for it inside act.
    await act(() => Promise.resolve(fireEvent.click(within(selects()[1]).getByTestId('BotChat-UndoButton'))))
    // The second turn's select is undone, and the first's Undo is now the one offered.
    await waitFor(() => expect(mockView.selected).toEqual(['e5']))
    await waitFor(() => expect(within(selects()[0]).queryByTestId('BotChat-UndoButton')).not.toBeNull())
    await act(() => Promise.resolve(fireEvent.click(within(selects()[0]).getByTestId('BotChat-UndoButton'))))
    await waitFor(() => expect(mockView.selected).toEqual(['e9']))
    await waitFor(() => expect(screen.queryByTestId('BotChat-UndoButton')).toBeNull())
  })

  it('New chat clears the conversation, and the next message starts a fresh one', async () => {
    const bodies: Array<{messages: unknown[]}> = []
    const onRequest = ({request}: {request: Request}) => {
      void request.clone().json().then((body) => bodies.push(body))
    }
    getServer().events.on('request:start', onRequest)
    try {
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send('Hello bot')
      expect(await screen.findByText('Test received.')).toBeInTheDocument()
      await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
      fireEvent.click(screen.getByRole('button', {name: 'New chat'}))
      expect(screen.queryByText('Test received.')).toBeNull()
      expect(screen.queryByText('Hello bot')).toBeNull()
      send('Hello again')
      expect(await screen.findByText('Test received.')).toBeInTheDocument()
      await waitFor(() => expect(bodies).toHaveLength(2))
      // The second request carries only its own user message, not the first chat's.
      const users = (body: {messages: unknown[]}) => body.messages.filter((m) => (m as {role: string}).role === 'user')
      expect(users(bodies[1])).toEqual([expect.objectContaining({content: 'Hello again'})])
    } finally {
      getServer().events.removeListener('request:start', onRequest)
    }
  })

  it('says so when a turn hits the step cap and the provider ignored tool_choice none', async () => {
    let n = 0
    getServer().use(http.post(`${process.env.OPENROUTER_BASE_URL}/api/v1/chat/completions*`, () =>
      new Response(sseText(toolCalls([{id: `q${n++}`, name: 'model_query', args: {}}])),
        {status: 200, headers: SSE_HEADERS})))
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send('loop')
    expect(await screen.findByText(stepLimitMessage(DEFAULT_MAX_STEPS))).toBeInTheDocument()
  })

  it('a 404 from the model is reported to Sentry by its fields only, and the user is told it isn\'t theirs to fix', async () => {
    getServer().use(http.post(`${process.env.OPENROUTER_BASE_URL}/api/v1/chat/completions*`, () =>
      new Response(JSON.stringify({error: {message: 'No endpoints found matching your data policy', code: 404}}),
        {status: 404, headers: {'Content-Type': 'application/json'}})))
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send('Hello bot')
    expect(await screen.findByTestId('BotChat-Error')).toHaveTextContent(assistErrorMessage('unavailable', 'OpenRouter'))
    expect(reportAssistCondition).toHaveBeenCalledWith('model_unavailable', {status: 404, transport: 'openrouter'})
  })

  it('a 401 is the user\'s to fix: shown, and not reported', async () => {
    getServer().use(http.post(`${process.env.OPENROUTER_BASE_URL}/api/v1/chat/completions*`, () =>
      new Response(JSON.stringify({error: {message: 'bad key', code: 401}}),
        {status: 401, headers: {'Content-Type': 'application/json'}})))
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send('Hello bot')
    expect(await screen.findByTestId('BotChat-Error')).toHaveTextContent(assistErrorMessage('bad_key', 'OpenRouter'))
    expect(reportAssistCondition).not.toHaveBeenCalled()
  })

  it('a runtime that won\'t load says so in its own words, and is reported', async () => {
    mockControl.runtimeFails = true
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send('Hello bot')
    expect(await screen.findByTestId('BotChat-Error')).toHaveTextContent(RUNTIME_LOAD_FAILED_MESSAGE)
    // The console line names the condition, not the error (which could name a URL).
    expect(warn).toHaveBeenCalledWith('assist: could not load the assistant runtime')
    warn.mockRestore()
    expect(reportAssistCondition).toHaveBeenCalledWith('runtime_load_failed')
    await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
  })

  it('an assistant that fails to build shows an error, not an unhandled rejection', async () => {
    mockControl.startThrows = true
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send('Hello bot')
    expect(await screen.findByTestId('BotChat-Error')).toHaveTextContent(START_FAILED_MESSAGE)
    expect(warn).toHaveBeenCalledWith('assist: the assistant failed to start')
    warn.mockRestore()
    expect(reportAssistCondition).toHaveBeenCalledWith('start_failed')
    await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
  })

  it('New chat while the first send loads the runtime: the old send never runs, and the new chat is new', async () => {
    mockControl.runtimeDelayMs = 50
    const bodies: Array<{messages: Array<{role: string, content: unknown}>}> = []
    const onRequest = ({request}: {request: Request}) => {
      void request.clone().json().then((body) => bodies.push(body))
    }
    getServer().events.on('request:start', onRequest)
    try {
      render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
      send(SCRIPT.selectPrompt)
      fireEvent.click(screen.getByRole('button', {name: 'New chat'}))
      await act(() => new Promise((resolve) => setTimeout(resolve, mockControl.runtimeDelayMs * 3)))
      // The old send ran no tool and sent nothing.
      expect(mockView.selected).toEqual(['e9'])
      expect(bodies).toEqual([])
      expect(screen.queryByText(SCRIPT.selectPrompt)).toBeNull()
      // The new chat isn't busy, and its first request holds only its own message.
      send('Hello again')
      expect(await screen.findByText('Test received.')).toBeInTheDocument()
      await waitFor(() => expect(bodies).toHaveLength(1))
      expect(bodies[0].messages.filter((m) => m.role === 'user')).toEqual([{role: 'user', content: 'Hello again'}])
      expect(mockView.selected).toEqual(['e9'])
    } finally {
      getServer().events.removeListener('request:start', onRequest)
    }
  })

  it('a throw while showing a reply is its own condition, reported, with a bubble', async () => {
    mockControl.labelThrows = true
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send('Hello bot')
    expect(await screen.findByTestId('BotChat-Error')).toHaveTextContent(TURN_FAILED_MESSAGE)
    expect(reportAssistCondition).toHaveBeenCalledWith('turn_failed', {transport: 'openrouter'})
    expect(reportAssistCondition).not.toHaveBeenCalledWith('start_failed')
    expect(warn).toHaveBeenCalledWith('assist: a reply failed while it was shown')
    warn.mockRestore()
    await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
  })

  it('Stop while the first send is still loading the runtime means the turn never starts', async () => {
    mockControl.runtimeDelayMs = 50
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    send('Hello bot')
    fireEvent.click(screen.getByRole('button', {name: 'Stop the reply'}))
    expect(await screen.findByText(assistErrorMessage('aborted', 'OpenRouter'))).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('BotChat-SendButton')).toBeInTheDocument())
    await new Promise((resolve) => setTimeout(resolve, mockControl.runtimeDelayMs * 2))
    expect(screen.queryByText('Test received.')).toBeNull()
  })

  it('scrolls to the latest message when messages update', async () => {
    render(<BotChat/>, {wrapper: HelmetStoreRouteThemeCtx})
    const endNode = await screen.findByTestId('BotChat-MessagesEnd')
    const scrollIntoView = jest.fn()
    Object.defineProperty(endNode, 'scrollIntoView', {value: scrollIntoView, writable: true})
    send('Scroll test')
    expect(await screen.findByText('Test received.')).toBeInTheDocument()
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
  })
})

