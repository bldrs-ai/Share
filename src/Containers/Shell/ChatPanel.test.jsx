import React from 'react'
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import BotChat from '../../Components/Bot/BotChat'
import {assistChat, assistCredits, resetAssistChat} from '../../Components/Bot/assistState'
import {noteAssistUsage, resetAssistUsage} from '../../Components/Bot/assistUsage'
import {ASSIST_MODEL_CHOICE_KEY, resetAssistModelChoice} from '../../Components/Bot/assistModelChoice'
import ShareMock from '../../ShareMock'
import {CHAT_WIDTH_DEFAULT, chatWidthOf} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import ChatPanel, {BLD_CHIP_BUTTON_ID, openChat} from './ChatPanel'
import PanelSheet from './PanelSheet'
import {ChatMounts} from './ShellMounts'
import {ChatHostProvider} from './chatHost'
import {RESIZE_STEP} from './shellLayout'


// Signed out unless a test says otherwise; settled, so BotChat attaches its
// session on mount as it does in the app.
const mockAuth = {isAuthenticated: false, isLoading: false, user: null, getAccessTokenSilently: () => Promise.resolve('t')}
jest.mock('../../Auth0/Auth0Proxy', () => ({
  ...jest.requireActual('../../Auth0/Auth0Proxy'),
  useAuth0: () => mockAuth,
}))
// Nothing here sends a turn, so the lazy runtime must never be asked for.
const mockLoadRuntime = jest.fn(() => Promise.reject(new Error('not in these tests')))
jest.mock('../../tools/assistRuntime', () => ({loadAssistRuntime: () => mockLoadRuntime()}))


const DESKTOP_WIDTH = 1280
const PHONE_WIDTH = 390
const DRAFT = 'a draft, not sent'
const INPUT = 'input[aria-label="Message the assistant"]'


/**
 * Resize the window, as a real one does: useIsMobile follows `resize`.
 *
 * @param {number} width
 */
function resizeTo(width) {
  act(() => {
    window.innerWidth = width
    window.dispatchEvent(new Event('resize'))
  })
}


/**
 * The shell's chat as ShellRoot and ShellMounts compose it, with the real
 * BotChat: the desktop frame, the phone sheet, and the always-mounted
 * owner and syncs. The chip's button stands in for the bld chip, where a
 * closed chat gives focus back.
 *
 * @return {object} the render
 */
function renderChat() {
  return render(
    <ShareMock>
      <ChatHostProvider>
        <button id={BLD_CHIP_BUTTON_ID}>chip</button>
        <ChatPanel/>
        <PanelSheet/>
        <ChatMounts/>
      </ChatHostProvider>
    </ShareMock>)
}


/** @return {HTMLInputElement|null} the chat's input, drawn or hidden */
function chatInput() {
  return document.querySelector(INPUT)
}


/** Put a reply mid-stream in the chat, as a send in flight leaves it. */
function streamPartOfAReply() {
  act(() => assistChat.update((chat) => ({
    ...chat,
    streamingTurn: 't1',
    messages: [...chat.messages,
      {id: 'u1', kind: 'user', text: 'tell me a story'},
      {id: 'a1', kind: 'assistant', text: 'Once upon', live: true, turn: 't1'}],
  })))
}


describe('ChatPanel', () => {
  let initial
  let initialWidth


  beforeAll(() => {
    initial = useStore.getState()
    initialWidth = window.innerWidth
  })

  beforeEach(() => {
    mockAuth.isAuthenticated = false
    mockLoadRuntime.mockClear()
    window.history.replaceState(null, '', '/')
    resizeTo(DESKTOP_WIDTH)
    resetAssistChat()
    resetAssistUsage()
    localStorage.removeItem(ASSIST_MODEL_CHOICE_KEY)
    resetAssistModelChoice()
    assistCredits.update(() => null)
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
    resizeTo(initialWidth)
  })


  it('keeps BotChat itself across pin, minimize, full scene, a resize and the phone breakpoint', async () => {
    renderChat()
    act(() => openChat({focus: false}))
    const input = await screen.findByRole('textbox', {name: 'Message the assistant'})
    fireEvent.change(input, {target: {value: DRAFT}})
    streamPartOfAReply()
    expect(screen.getByTestId('BotChat-StopButton')).toBeInTheDocument()

    const panel = () => screen.getByTestId('ChatPanel')
    const steps = [
      ['pin', () => fireEvent.click(within(panel()).getByRole('button', {name: 'Pin bld'}))],
      ['unpin', () => fireEvent.click(within(panel()).getByRole('button', {name: 'Unpin bld'}))],
      ['minimize', () => fireEvent.click(within(panel()).getByRole('button', {name: 'Minimize bld'}))],
      ['restore', () => fireEvent.click(within(panel()).getByRole('button', {name: 'Restore bld'}))],
      ['full scene', () => fireEvent.click(within(panel()).getByRole('button', {name: 'Full scene'}))],
      ['leave full scene', () => fireEvent.click(within(panel()).getByRole('button', {name: 'Leave full scene'}))],
      ['resize', () => fireEvent.keyDown(screen.getByTestId('ResizeHandle-bld'), {key: 'ArrowRight'})],
      ['to a phone', () => resizeTo(PHONE_WIDTH)],
      ['back to a desktop', () => resizeTo(DESKTOP_WIDTH)],
    ]
    for (const [index, [name, step]] of steps.entries()) {
      step()
      // The reply goes on streaming into the same chat meanwhile.
      const words = `Once upon${' more'.repeat(index + 1)}`
      act(() => assistChat.update((chat) => ({
        ...chat,
        messages: chat.messages.map((m) => (m.id === 'a1' ? {...m, text: words} : m)),
      })))
      expect(chatInput(), `the input after ${name}`).toBe(input)
      expect(input.value, `the draft after ${name}`).toBe(DRAFT)
      expect(screen.getByTestId('BotChat-StopButton'), `the Stop after ${name}`).toBeInTheDocument()
      expect(screen.getByText(words), `the reply after ${name}`).toBeInTheDocument()
    }
    // It was the phone sheet in between, then the desktop frame again.
    expect(screen.getByTestId('ChatPanel')).toBeInTheDocument()
    expect(mockLoadRuntime).not.toHaveBeenCalled()
  })

  it('keeps BotChat\'s own settings view open across the phone breakpoint', async () => {
    renderChat()
    act(() => openChat({focus: false}))
    fireEvent.click(await screen.findByTestId('BotSettings-OpenButton'))
    expect(screen.getByTestId('BotSettings')).toBeInTheDocument()
    resizeTo(PHONE_WIDTH)
    expect(screen.getByTestId('PanelSheet')).toHaveAttribute('data-panel', 'chat')
    expect(screen.getByTestId('BotSettings')).toBeInTheDocument()
    resizeTo(DESKTOP_WIDTH)
    expect(screen.getByTestId('ChatPanel')).toBeInTheDocument()
    expect(screen.getByTestId('BotSettings')).toBeInTheDocument()
  })

  it('opens from the bot hash state, and writes it, closes with it', async () => {
    renderChat()
    act(() => useStore.getState().setIsBotVisible(true))
    expect(await screen.findByTestId('ChatPanel')).toBeInTheDocument()
    await waitFor(() => expect(window.location.hash).toContain('bot:'))
    fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Close bld'}))
    expect(screen.queryByTestId('ChatPanel')).not.toBeInTheDocument()
    await waitFor(() => expect(window.location.hash).not.toContain('bot:'))
  })

  // The handle is on the chat's right edge, so Right widens, the mirror of
  // the right-hand stack's (PanelHost.test.jsx), and the frame follows.
  it('widens with Right and narrows with Left on its right-edge handle, from 440px', async () => {
    renderChat()
    act(() => useStore.getState().setIsBotVisible(true))
    const handle = await screen.findByTestId('ResizeHandle-bld')
    expect(screen.getByTestId('ChatPanel')).toHaveStyle({width: `${CHAT_WIDTH_DEFAULT}px`})
    fireEvent.keyDown(handle, {key: 'ArrowRight'})
    expect(chatWidthOf(useStore.getState())).toBe(CHAT_WIDTH_DEFAULT + RESIZE_STEP)
    expect(screen.getByTestId('ChatPanel')).toHaveStyle({width: `${CHAT_WIDTH_DEFAULT + RESIZE_STEP}px`})
    fireEvent.keyDown(handle, {key: 'ArrowLeft'})
    fireEvent.keyDown(handle, {key: 'ArrowLeft'})
    expect(chatWidthOf(useStore.getState())).toBe(CHAT_WIDTH_DEFAULT - RESIZE_STEP)
  })

  it('focuses the input when asked to, and not otherwise', async () => {
    renderChat()
    act(() => openChat({focus: false}))
    const input = await screen.findByRole('textbox', {name: 'Message the assistant'})
    expect(input).not.toHaveFocus()
    act(() => openChat())
    await waitFor(() => expect(input).toHaveFocus())
  })


  describe('the Escape ladder', () => {
    it('leaves full scene, then closes and gives focus to the chip; then it is not the chat\'s', async () => {
      renderChat()
      act(() => openChat())
      const input = await screen.findByRole('textbox', {name: 'Message the assistant'})
      fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Full scene'}))
      expect(screen.getByTestId('ChatPanel-Veil')).toBeInTheDocument()

      // From the input (BotChat's, moved into the frame, not a React child of it).
      const first = fireEvent.keyDown(input, {key: 'Escape'})
      expect(first).toBe(false) // taken: preventDefault
      expect(useStore.getState().isChatFullScene).toBe(false)
      expect(screen.getByTestId('ChatPanel')).toHaveAttribute('data-full-scene', 'false')
      expect(useStore.getState().isBotVisible).toBe(true)

      // From the header's own buttons too.
      fireEvent.keyDown(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Pin bld'}), {key: 'Escape'})
      expect(useStore.getState().isBotVisible).toBe(false)
      expect(screen.queryByTestId('ChatPanel')).not.toBeInTheDocument()
      expect(document.getElementById(BLD_CHIP_BUTTON_ID)).toHaveFocus()

      // Closed, an Escape goes on to whatever is under it (the canvas's
      // handler), untaken.
      const after = fireEvent.keyDown(document.getElementById(BLD_CHIP_BUTTON_ID), {key: 'Escape'})
      expect(after).toBe(true)
    })

    it('leaves an Escape something inside already took', async () => {
      renderChat()
      act(() => openChat())
      const input = await screen.findByRole('textbox', {name: 'Message the assistant'})
      act(() => useStore.getState().setIsChatFullScene(true))
      input.addEventListener('keydown', (event) => event.preventDefault())
      fireEvent.keyDown(input, {key: 'Escape'})
      expect(useStore.getState().isChatFullScene).toBe(true)
      expect(useStore.getState().isBotVisible).toBe(true)
    })

    it('closes a select\'s menu inside the chat first: the menu portals to body and takes its own Escape', async () => {
      // Pro, so BotChat's settings view has the model menu, a portalled select.
      mockAuth.isAuthenticated = true
      act(() => useStore.setState({appMetadata: {subscriptionStatus: 'sharePro'}}))
      renderChat()
      act(() => openChat())
      act(() => useStore.getState().setIsChatFullScene(true))
      fireEvent.click(await screen.findByTestId('BotSettings-OpenButton'))
      const select = within(screen.getByTestId('BotSettings')).getByRole('combobox')
      fireEvent.mouseDown(select)
      const listbox = await screen.findByRole('listbox')
      expect(screen.getByTestId('ChatPanel').contains(listbox)).toBe(false)

      fireEvent.keyDown(within(listbox).getAllByRole('option')[0], {key: 'Escape'})
      // The menu's Modal keeps it (and aria-hides the page) until its exit
      // transition ends.
      await waitFor(() => expect(document.querySelector('[role="listbox"]')).toBeNull())
      expect(useStore.getState().isChatFullScene).toBe(true)
      expect(useStore.getState().isBotVisible).toBe(true)

      // The next one is the chat's: out of full scene, then closed.
      fireEvent.keyDown(screen.getByTestId('BotSettings-OkButton'), {key: 'Escape'})
      expect(useStore.getState().isChatFullScene).toBe(false)
      fireEvent.keyDown(screen.getByTestId('BotSettings-OkButton'), {key: 'Escape'})
      expect(useStore.getState().isBotVisible).toBe(false)
    })

    it('closes a phone\'s sheet', async () => {
      resizeTo(PHONE_WIDTH)
      renderChat()
      act(() => openChat({focus: false}))
      const input = await screen.findByRole('textbox', {name: 'Message the assistant'})
      fireEvent.keyDown(input, {key: 'Escape'})
      expect(useStore.getState().isBotVisible).toBe(false)
      expect(screen.queryByTestId('PanelSheet')).not.toBeInTheDocument()
    })
  })


  describe('sending', () => {
    it('has no Send button on a desktop (Enter sends) and no meter, which the chip shows', async () => {
      assistCredits.update(() => ({tier: 'free', used: 1, limit: 4, exhausted: false}))
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      expect(screen.queryByTestId('BotChat-SendButton')).not.toBeInTheDocument()
      expect(screen.queryByTestId('BotChat-CreditsMeter')).not.toBeInTheDocument()
      // Stop stays, to end a reply.
      streamPartOfAReply()
      expect(screen.getByTestId('BotChat-StopButton')).toBeInTheDocument()
    })

    it('has a Send button on a phone, disabled while the input is empty, and the meter', async () => {
      assistCredits.update(() => ({tier: 'free', used: 1, limit: 4, exhausted: false}))
      resizeTo(PHONE_WIDTH)
      renderChat()
      act(() => openChat({focus: false}))
      const input = await screen.findByRole('textbox', {name: 'Message the assistant'})
      const sendButton = screen.getByTestId('BotChat-SendButton')
      expect(sendButton).toBeDisabled()
      fireEvent.change(input, {target: {value: '   '}})
      expect(sendButton).toBeDisabled()
      fireEvent.change(input, {target: {value: 'hello'}})
      expect(sendButton).toBeEnabled()
      expect(screen.getByTestId('BotChat-CreditsMeter')).toBeInTheDocument()
    })

    it('leaves the old shell\'s BotChat as it was: Send offered while empty, the meter in the panel', () => {
      assistCredits.update(() => ({tier: 'free', used: 1, limit: 4, exhausted: false}))
      render(<ShareMock><BotChat/></ShareMock>)
      expect(screen.getByTestId('BotChat-SendButton')).toBeEnabled()
      expect(screen.getByTestId('BotChat-CreditsMeter')).toBeInTheDocument()
    })
  })


  it('shows the chat\'s session tokens, and none for a new chat', async () => {
    renderChat()
    act(() => openChat({focus: false}))
    await screen.findByRole('textbox', {name: 'Message the assistant'})
    expect(screen.queryByTestId('ChatPanel-Tokens')).not.toBeInTheDocument()
    act(() => noteAssistUsage(assistChat.get().conversationId,
      {type: 'usage', inputTokens: 1200, outputTokens: 34, totalTokens: 1234}))
    expect(screen.getByTestId('ChatPanel-Tokens')).toHaveTextContent('1,234 tokens in this chat')
    fireEvent.click(screen.getByTestId('BotChat-NewChatButton'))
    expect(screen.queryByTestId('ChatPanel-Tokens')).not.toBeInTheDocument()
  })
})
