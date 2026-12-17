import React from 'react'
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import BotChat from '../../Components/Bot/BotChat'
import {assistCurrentSession, resetAssistForward, startNewAssistSession} from '../../Components/Bot/assistForward'
import {assistChat, assistCredits, resetAssistChat} from '../../Components/Bot/assistState'
import {noteAssistUsage, resetAssistUsage} from '../../Components/Bot/assistUsage'
import {ASSIST_MODEL_CHOICE_KEY, resetAssistModelChoice} from '../../Components/Bot/assistModelChoice'
import {useIsMobile} from '../../Components/Hooks'
import ShareMock from '../../ShareMock'
import PanelHashes from '../../app/PanelHashes'
import {
  CHAT_VEIL_OPACITY_DEFAULT,
  CHAT_WIDTH_DEFAULT,
  CHAT_WIDTH_MIN,
  PANEL_COLUMN_CHAT,
  PANEL_COLUMN_RIGHT,
  PANEL_WIDTH_DEFAULT,
  chatWidthOf,
} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import BldChip from './BldChip'
import ChatPanel, {BLD_CHIP_BUTTON_ID, openChat} from './ChatPanel'
import PanelHost from './PanelHost'
import PanelSheet from './PanelSheet'
import {ChatMounts} from './ShellMounts'
import {ChatHostProvider} from './chatHost'
import {PANEL_NOTES, PANEL_PROPERTIES} from './panels'
import {
  BAR_INSET,
  CHAT_SLIDER_MIN_CHAT_WIDTH,
  CHAT_VEIL_SLIDER_STEP,
  RESIZE_STEP,
  barHeights,
  chatFloatHeight,
} from './shellLayout'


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
// Hosted, the input is a contenteditable (Bot/MentionInput.jsx), not an <input>.
const INPUT = '[aria-label="Message the assistant"]'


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
 * @param {object} [opts]
 * @param {boolean} [opts.withChip] The real bld chip instead of the stand-in
 * @param {boolean} [opts.withHost] ShellRoot's panel slot: the desktop
 *   panel host, or the phone sheet
 * @return {object} the render
 */
function renderChat({withChip = false, withHost = false} = {}) {
  return render(
    <ShareMock initialEntries={['/?feature=assist']}>
      <PanelHashes/>
      <ChatHostProvider>
        {withChip ? <BldChip height={28}/> : <button id={BLD_CHIP_BUTTON_ID}>chip</button>}
        <ChatPanel/>
        {withHost ? <PanelSlot/> : <PanelSheet/>}
        <ChatMounts/>
      </ChatHostProvider>
    </ShareMock>)
}


/**
 * ShellRoot's panel slot: the host on a desktop, the sheet on a phone.
 *
 * @return {object}
 */
function PanelSlot() {
  return useIsMobile() ? <PanelSheet/> : <PanelHost/>
}


/**
 * Give the message list a height to scroll in, which jsdom has none of:
 * every `BotChat-Messages` element scrolls through `SCROLL_HEIGHT` px and
 * keeps the offset it is given. Undone by the returned function.
 *
 * @return {Function} restores the prototype
 */
function fakeScrollingList() {
  const offsets = new WeakMap()
  const isList = (el) => el.getAttribute?.('data-testid') === 'BotChat-Messages'
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get() {
      return isList(this) ? SCROLL_HEIGHT : 0
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get() {
      return offsets.get(this) ?? 0
    },
    set(value) {
      if (isList(this)) {
        offsets.set(this, value)
      }
    },
  })
  return () => {
    delete HTMLElement.prototype.scrollHeight
    delete HTMLElement.prototype.scrollTop
  }
}
const SCROLL_HEIGHT = 2000
// Where the user leaves the list: neither its top nor its end.
const PART_WAY = 300
// A floating panel's margin on both sides (PanelHost: theme spacing 1 each).
const FLOATING_PANEL_MARGINS = 16
// Opacities past the veil's range.
const ABOVE_ONE = 1.5
const BELOW_ZERO = -0.5


/** @return {HTMLElement} the chat's message list */
function messageList() {
  return screen.getByTestId('BotChat-Messages')
}


/**
 * Scroll the list as the user does: the offset, then the scroll event.
 *
 * @param {number} top
 */
function userScrollsTo(top) {
  const list = messageList()
  list.scrollTop = top
  fireEvent.scroll(list)
}


/** @param {string} id a reply to add to the chat */
function addReply(id) {
  act(() => assistChat.update((chat) => ({
    ...chat,
    messages: [...chat.messages, {id, kind: 'assistant', text: `reply ${id}`}],
  })))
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
    // PanelHashes writes tokens only once the page has a viewer.
    useStore.setState({viewer: {}})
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
    fireEvent.click(await screen.findByTestId('ChatPanel-Settings'))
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
    it('leaves full scene, then closes and gives focus to the chip', async () => {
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
    })

    it('closed from full scene, leaves the next Escape to whatever is under it', async () => {
      renderChat()
      act(() => openChat())
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Full scene'}))
      // Closed while in full scene: its window listener must go with it.
      fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Close bld'}))
      expect(screen.queryByTestId('ChatPanel')).not.toBeInTheDocument()
      const after = fireEvent.keyDown(document.body, {key: 'Escape'})
      expect(after).toBe(true) // untaken, for the canvas's handler
    })

    it('leaves full scene for an Escape from anywhere, the veil\'s focus on body included', async () => {
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Full scene'}))
      // A click on the veil takes focus off every control: it lands on body.
      fireEvent.mouseDown(screen.getByTestId('ChatPanel-Veil'))
      act(() => document.activeElement?.blur())
      expect(document.activeElement).toBe(document.body)
      const taken = fireEvent.keyDown(document.body, {key: 'Escape'})
      expect(taken).toBe(false)
      expect(useStore.getState().isChatFullScene).toBe(false)
      expect(useStore.getState().isBotVisible).toBe(true)
      // Out of full scene, an Escape on body is not the chat's.
      expect(fireEvent.keyDown(document.body, {key: 'Escape'})).toBe(true)
      expect(useStore.getState().isBotVisible).toBe(true)
    })

    it('takes one Escape from the input in full scene once: it leaves full scene and doesn\'t also close', async () => {
      renderChat()
      act(() => openChat())
      const input = await screen.findByRole('textbox', {name: 'Message the assistant'})
      act(() => useStore.getState().setIsChatFullScene(true))
      fireEvent.keyDown(input, {key: 'Escape'})
      expect(useStore.getState().isChatFullScene).toBe(false)
      expect(useStore.getState().isBotVisible).toBe(true)
    })

    it('leaves an Escape on body that a menu already took', async () => {
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      act(() => useStore.getState().setIsChatFullScene(true))
      const takeIt = (event) => event.preventDefault()
      document.body.addEventListener('keydown', takeIt)
      try {
        fireEvent.keyDown(document.body, {key: 'Escape'})
      } finally {
        document.body.removeEventListener('keydown', takeIt)
      }
      expect(useStore.getState().isChatFullScene).toBe(true)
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
      fireEvent.click(await screen.findByTestId('ChatPanel-Settings'))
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
    it('draws Send on a desktop only while there is text (Enter sends), and no meter, which the chip shows', async () => {
      assistCredits.update(() => ({tier: 'free', used: 1, limit: 4, exhausted: false}))
      renderChat()
      act(() => openChat({focus: false}))
      const input = await screen.findByRole('textbox', {name: 'Message the assistant'})
      expect(input).toHaveAttribute('placeholder', 'Ask about this model')
      expect(screen.queryByTestId('BotChat-SendButton')).not.toBeInTheDocument()
      fireEvent.change(input, {target: {value: 'hello'}})
      expect(screen.getByTestId('BotChat-SendButton')).toBeEnabled()
      fireEvent.change(input, {target: {value: ''}})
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


  describe('one header, as the mocks draw it (Follow-up A)', () => {
    it('has Settings, Full scene, Pin, Minimize and Close in the frame\'s header, no New chat, and no second one', async () => {
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      const header = screen.getByTestId('ChatPanel-Header')
      const names = within(header).getAllByRole('button').map((b) => b.getAttribute('aria-label'))
      // No New chat (Follow-up E): a new chat is New session in the Sessions drawer.
      expect(names).toEqual(['Chat settings', 'Full scene', 'Pin bld', 'Minimize bld', 'Close bld'])
      expect(screen.queryByText('AI Assistant')).not.toBeInTheDocument()
      expect(within(screen.getByTestId('ChatPanel')).getAllByRole('heading')).toHaveLength(1)
    })

    it('toggles the settings view from the header, and shows the messages again on reopening', async () => {
      renderChat()
      act(() => openChat({focus: false}))
      const settings = await screen.findByTestId('ChatPanel-Settings')
      fireEvent.click(settings)
      expect(screen.getByTestId('BotSettings')).toBeInTheDocument()
      expect(settings).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(settings)
      expect(screen.queryByTestId('BotSettings')).not.toBeInTheDocument()
      fireEvent.click(settings)
      act(() => useStore.getState().setIsBotVisible(false))
      act(() => openChat({focus: false}))
      expect(await screen.findByRole('textbox', {name: 'Message the assistant'})).toBeInTheDocument()
      expect(screen.queryByTestId('BotSettings')).not.toBeInTheDocument()
    })

    it('has Settings and no New chat in a phone sheet\'s header too', async () => {
      resizeTo(PHONE_WIDTH)
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      const header = screen.getByTestId('PanelHeader-chat')
      expect(within(header).queryByRole('button', {name: 'New chat'})).not.toBeInTheDocument()
      expect(within(header).getByRole('button', {name: 'Chat settings'})).toBeInTheDocument()
    })

    it('draws the mocks\' bubbles: an author line, the user\'s on the right, bld\'s on the left; a line while empty', async () => {
      renderChat()
      act(() => openChat({focus: false}))
      expect(await screen.findByTestId('BotChat-Empty')).toHaveTextContent('Ask about this model.')
      act(() => assistChat.update((chat) => ({
        ...chat,
        messages: [
          {id: 'u1', kind: 'user', text: 'Where is the roof?'},
          {id: 'a1', kind: 'assistant', text: 'On top.', live: false, turn: 't1'},
        ],
      })))
      expect(screen.queryByTestId('BotChat-Empty')).not.toBeInTheDocument()
      const rows = screen.getAllByTestId('HostedMessage')
      expect(rows.map((row) => within(row).getByTestId('HostedMessage-Author').textContent)).toEqual(['You', 'bld'])
      expect(rows.map((row) => getComputedStyle(row).justifyContent)).toEqual(['flex-end', 'flex-start'])
      expect(within(rows[1]).getByTestId('BotChat-Reply')).toHaveTextContent('On top.')
    })

    // Follow-up H (#2501): a rated reply's thumbs are in its bubble, always
    // shown, with no group under it; the old shell keeps its hover group.
    it('draws a rated reply\'s thumbs inside its bubble, always shown, and leaves the old shell\'s group', async () => {
      const messages = [
        {id: 'u1', kind: 'user', text: 'Where is the roof?'},
        {id: 'a1', kind: 'assistant', text: 'On top.', live: false, turn: 't1'},
        {id: 'e1', kind: 'error', text: 'Something went wrong.'},
      ]
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      act(() => assistChat.update((chat) => ({...chat, messages})))
      const bubbles = screen.getAllByTestId('HostedMessage-Bubble')
      expect(bubbles).toHaveLength(3)
      const thumbs = within(bubbles[1]).getByTestId('BotChat-Feedback')
      expect(within(thumbs).getByRole('button', {name: 'Good reply'})).toBeInTheDocument()
      expect(within(thumbs).getByRole('button', {name: 'Bad reply'})).toBeInTheDocument()
      expect(thumbs).toHaveAttribute('data-always-shown', 'true')
      expect(getComputedStyle(thumbs).opacity).not.toBe('0')
      // Only the reply: not the user's bubble, not an error.
      expect(screen.getAllByTestId('BotChat-Feedback')).toHaveLength(1)
      expect(screen.queryByTestId('BotChat-ReplyGroup')).not.toBeInTheDocument()

      cleanup()
      act(() => assistChat.update((chat) => ({...chat, messages})))
      render(<ShareMock><BotChat/></ShareMock>)
      const group = screen.getByTestId('BotChat-ReplyGroup')
      expect(within(group).getByTestId('BotChat-Reply')).toHaveTextContent('On top.')
      expect(within(group).getByTestId('BotChat-Feedback')).toHaveAttribute('data-always-shown', 'false')
      expect(getComputedStyle(within(group).getByTestId('BotChat-Feedback')).opacity).toBe('0')
      expect(screen.queryByTestId('HostedMessage-Bubble')).not.toBeInTheDocument()
    })
  })


  /**
   * Start a New session on the model on screen, as the Sessions drawer's
   * button does, once the chat has attached to it.
   */
  async function newSessionOnA() {
    await waitFor(() => expect(assistCurrentSession.get().modelRoute).toBe('/a.ifc'))
    act(() => {
      startNewAssistSession({modelRoute: '/a.ifc', scope: 'anonymous'})
    })
  }

  it('shows the chat\'s session tokens, and none for a new session', async () => {
    resetAssistForward()
    act(() => useStore.setState({modelPath: {filepath: '/a.ifc'}}))
    renderChat()
    act(() => openChat({focus: false}))
    await screen.findByRole('textbox', {name: 'Message the assistant'})
    expect(screen.queryByTestId('ChatPanel-Tokens')).not.toBeInTheDocument()
    act(() => noteAssistUsage(assistChat.get().conversationId,
      {type: 'usage', inputTokens: 1200, outputTokens: 34, totalTokens: 1234}))
    expect(screen.getByTestId('ChatPanel-Tokens')).toHaveTextContent('1,234 tokens in this chat')
    await newSessionOnA()
    expect(screen.queryByTestId('ChatPanel-Tokens')).not.toBeInTheDocument()
  })

  describe('a draft', () => {
    /**
     * Type a draft, close the chat by `close`, open it again: the draft is
     * in the input.
     *
     * @param {Function} close
     * @param {object} [opts]
     * @param {boolean} [opts.isPhone]
     */
    async function draftSurvives(close, {isPhone = false} = {}) {
      if (isPhone) {
        resizeTo(PHONE_WIDTH)
      }
      renderChat({withChip: true})
      act(() => openChat({focus: false}))
      fireEvent.change(await screen.findByRole('textbox', {name: 'Message the assistant'}), {target: {value: DRAFT}})
      close()
      expect(useStore.getState().isBotVisible).toBe(false)
      expect(chatInput()).toBeNull()
      act(() => openChat({focus: false}))
      expect(await screen.findByRole('textbox', {name: 'Message the assistant'})).toHaveValue(DRAFT)
    }

    it('survives Escape in the input', async () => {
      await draftSurvives(() => fireEvent.keyDown(chatInput(), {key: 'Escape'}))
    })

    it('survives the header\'s Close', async () => {
      await draftSurvives(() => fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Close bld'})))
    })

    it('survives the bld chip closing the chat', async () => {
      await draftSurvives(() => fireEvent.click(screen.getByTestId('BldChip-Button')))
    })

    it('survives a phone\'s chat sheet replaced by another sheet', async () => {
      await draftSurvives(() => act(() => useStore.getState().openPanel(PANEL_NOTES, true)), {isPhone: true})
    })

    it('is not in a New session, whose input starts empty', async () => {
      resetAssistForward()
      act(() => useStore.setState({modelPath: {filepath: '/a.ifc'}}))
      renderChat()
      act(() => openChat({focus: false}))
      const input = await screen.findByRole('textbox', {name: 'Message the assistant'})
      await waitFor(() => expect(assistCurrentSession.get().modelRoute).toBe('/a.ifc'))
      fireEvent.change(input, {target: {value: DRAFT}})
      await newSessionOnA()
      expect(screen.getByRole('textbox', {name: 'Message the assistant'})).toHaveValue('')
      act(() => useStore.getState().setIsBotVisible(false))
      act(() => openChat({focus: false}))
      expect(await screen.findByRole('textbox', {name: 'Message the assistant'})).toHaveValue('')
    })

    it('is not offered on another model', async () => {
      act(() => useStore.setState({modelPath: {filepath: '/a.ifc'}}))
      renderChat()
      act(() => openChat({focus: false}))
      fireEvent.change(await screen.findByRole('textbox', {name: 'Message the assistant'}), {target: {value: DRAFT}})
      act(() => useStore.getState().setIsBotVisible(false))
      act(() => useStore.setState({modelPath: {filepath: '/b.ifc'}}))
      act(() => openChat({focus: false}))
      expect(await screen.findByRole('textbox', {name: 'Message the assistant'})).toHaveValue('')
      // And still there on the model it was typed about.
      act(() => useStore.getState().setIsBotVisible(false))
      act(() => useStore.setState({modelPath: {filepath: '/a.ifc'}}))
      act(() => openChat({focus: false}))
      expect(await screen.findByRole('textbox', {name: 'Message the assistant'})).toHaveValue(DRAFT)
    })
  })


  describe('the message list\'s scroll', () => {
    let restoreScroll

    beforeEach(() => {
      restoreScroll = fakeScrollingList()
      // A conversation long enough to scroll.
      act(() => assistChat.update((chat) => ({
        ...chat,
        messages: Array.from({length: 12}, (_, i) => ({id: `m${i}`, kind: i % 2 ? 'assistant' : 'user', text: `line ${i}`})),
      })))
    })

    afterEach(() => {
      restoreScroll()
    })

    it('opens at the newest message, and again after a close', async () => {
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      expect(messageList().scrollTop).toBe(SCROLL_HEIGHT)
      userScrollsTo(PART_WAY)
      act(() => useStore.getState().setIsBotVisible(false))
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      expect(messageList().scrollTop).toBe(SCROLL_HEIGHT)
    })

    it('keeps the user\'s offset across a layout move with nothing new', async () => {
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      userScrollsTo(PART_WAY)
      fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Pin bld'}))
      expect(messageList().scrollTop).toBe(PART_WAY)
      fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Minimize bld'}))
      fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Restore bld'}))
      expect(messageList().scrollTop).toBe(PART_WAY)
    })

    it('goes to the newest message on restore when a reply came in while minimized', async () => {
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      userScrollsTo(PART_WAY)
      fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Minimize bld'}))
      addReply('late')
      fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Restore bld'}))
      expect(messageList().scrollTop).toBe(SCROLL_HEIGHT)
    })
  })


  it('never draws the chat in the desktop panel host, as when a phone\'s chat sheet crosses to a desktop', async () => {
    resizeTo(PHONE_WIDTH)
    renderChat({withHost: true})
    act(() => openChat({focus: false}))
    await screen.findByRole('textbox', {name: 'Message the assistant'})
    expect(useStore.getState().openPanels).toContain('chat')
    const session = screen.getByTestId('ChatSession')
    // Every element the session is put into, and every chat body the panel
    // host draws (one would register as the newest chat host, chatHost.jsx),
    // as it happens, frames that never paint included.
    const parents = []
    const hostedBodies = []
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const added of record.addedNodes) {
          if (added === session) {
            parents.push(record.target)
          }
          if (added.nodeType === Node.ELEMENT_NODE && record.target.closest('[data-testid="PanelHost"]') !== null &&
            (added.matches('[data-testid="ChatPanel-Host"]') || added.querySelector('[data-testid="ChatPanel-Host"]'))) {
            hostedBodies.push(added)
          }
        }
      }
    })
    observer.observe(document.body, {childList: true, subtree: true})
    try {
      resizeTo(DESKTOP_WIDTH)
      expect(screen.getByTestId('ChatPanel').contains(session)).toBe(true)
      // The state a crossing can leave for a frame, whichever order the
      // components see the new width in: a desktop, with `chat` still open
      // as a panel until DesktopChatSync closes it.
      act(() => useStore.getState().openPanel('chat'))
      expect(screen.getByTestId('ChatPanel').contains(session)).toBe(true)
      await act(() => Promise.resolve())
    } finally {
      observer.disconnect()
    }
    expect(parents.length).toBeGreaterThan(0)
    for (const parent of parents) {
      expect(parent.closest('[data-testid="PanelHost"]'), 'a parent inside the panel host').toBeNull()
    }
    expect(hostedBodies, 'a chat body drawn in the panel host').toEqual([])
    expect(useStore.getState().openPanels).not.toContain('chat')
  })


  describe('the veil\'s opacity', () => {
    /** @return {number} the veil's opacity as drawn */
    function veilOpacity() {
      return Number(getComputedStyle(screen.getByTestId('ChatPanel-Veil')).opacity)
    }

    it('follows its slider, within 0 to 1', async () => {
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      fireEvent.click(within(screen.getByTestId('ChatPanel')).getByRole('button', {name: 'Full scene'}))
      const slider = screen.getByRole('slider', {name: 'Opacity'})
      expect(veilOpacity()).toBeCloseTo(CHAT_VEIL_OPACITY_DEFAULT)
      // The slider's thumb is a native range input: a key or a drag reaches
      // it as a change.
      fireEvent.change(slider, {target: {value: 0}})
      expect(veilOpacity()).toBe(0)
      fireEvent.change(slider, {target: {value: CHAT_VEIL_SLIDER_STEP}})
      expect(veilOpacity()).toBeCloseTo(CHAT_VEIL_SLIDER_STEP)
      fireEvent.change(slider, {target: {value: 1}})
      expect(veilOpacity()).toBe(1)
      // Past its ends, from anywhere that sets it: clamped.
      act(() => useStore.getState().setChatVeilOpacity(ABOVE_ONE))
      expect(veilOpacity()).toBe(1)
      act(() => useStore.getState().setChatVeilOpacity(BELOW_ZERO))
      expect(veilOpacity()).toBe(0)
    })
  })


  // Follow-up D (#2493): frameless floating, framed when pinned, the
  // opacity control in the floating frame.
  describe('the frame', () => {
    /** @return {HTMLElement} */
    const panel = () => screen.getByTestId('ChatPanel')
    /** @return {boolean} whether the header (and with it the glass) is drawn */
    const isHeaderShown = () => getComputedStyle(screen.getByTestId('ChatPanel-HeaderGroup')).opacity === '1'
    /** @return {boolean} */
    const isGlassShown = () => getComputedStyle(screen.getByTestId('ChatPanel-Glass')).opacity === '1'
    /** @return {HTMLElement} the header's opacity switch */
    const opacitySwitch = () => within(panel()).getByRole('switch', {name: 'Opacity on'})

    /** Open the chat with a reply in it, its input not focused. */
    async function openWithAReply() {
      renderChat()
      act(() => openChat({focus: false}))
      await screen.findByRole('textbox', {name: 'Message the assistant'})
      act(() => assistChat.update((chat) => ({...chat, messages: [{id: 'a1', kind: 'assistant', text: 'On top.'}]})))
    }

    it('floating, has no panel behind it, and draws its glass and header only on hover or focus', async () => {
      await openWithAReply()
      expect(panel()).toHaveAttribute('data-framed', 'false')
      expect(getComputedStyle(panel()).backgroundColor).toBe('transparent')
      expect(screen.queryByTestId('ChatPanel-Backing')).not.toBeInTheDocument()
      expect(isHeaderShown()).toBe(false)
      expect(isGlassShown()).toBe(false)
      // The empty space is the model's; the bubbles and composer take the pointer.
      expect(getComputedStyle(panel()).pointerEvents).toBe('none')
      expect(getComputedStyle(screen.getByTestId('HostedMessage-Bubble')).pointerEvents).toBe('auto')
      expect(getComputedStyle(screen.getByTestId('BotChat-Composer')).pointerEvents).toBe('auto')
      // The list itself takes none back (jsdom doesn't compute inheritance,
      // so this reads the list's own rule; the browser spec checks a click).
      expect(getComputedStyle(screen.getByTestId('BotChat-Messages')).pointerEvents).not.toBe('auto')

      fireEvent.pointerEnter(panel())
      expect(isHeaderShown()).toBe(true)
      expect(isGlassShown()).toBe(true)
      fireEvent.pointerLeave(panel())
      expect(isHeaderShown()).toBe(false)

      // Focus inside, in BotChat's input (a DOM child, not a React one) or
      // on a header button reached by Tab.
      const input = screen.getByRole('textbox', {name: 'Message the assistant'})
      act(() => input.focus())
      expect(isHeaderShown()).toBe(true)
      act(() => within(panel()).getByRole('button', {name: 'Pin bld'}).focus())
      expect(isHeaderShown()).toBe(true)
      act(() => document.activeElement.blur())
      expect(isHeaderShown()).toBe(false)
    })

    // Follow-up H (#2501): the whole space between the bars, not a fixed
    // 560px; minimized, its header. The browser spec checks the boxes.
    it('floating, is as tall as the space between the bars by default, and its header minimized', async () => {
      const bars = barHeights(false)
      expect(chatFloatHeight(bars)).toBe(`calc(100% - ${bars.top + bars.bottom + (2 * BAR_INSET)}px)`)
      await openWithAReply()
      expect(panel()).toHaveStyle({height: chatFloatHeight(bars), bottom: `${bars.bottom + BAR_INSET}px`})
      fireEvent.click(within(panel()).getByRole('button', {name: 'Minimize bld'}))
      expect(panel()).toHaveStyle({height: 'auto'})
    })

    it('keeps the header while the settings view is open, whose menus portal out of it', async () => {
      await openWithAReply()
      fireEvent.click(screen.getByTestId('ChatPanel-Settings'))
      act(() => document.activeElement.blur())
      fireEvent.pointerLeave(panel())
      expect(isHeaderShown()).toBe(true)
    })

    it('keeps the header for a resize drag', async () => {
      await openWithAReply()
      fireEvent.pointerDown(screen.getByTestId('ResizeHandle-bld'), {button: 0})
      fireEvent.pointerLeave(panel())
      expect(isHeaderShown()).toBe(true)
      fireEvent.pointerUp(window)
      expect(isHeaderShown()).toBe(false)
    })

    it('keeps the header minimized, and on a screen that can\'t hover', async () => {
      await openWithAReply()
      fireEvent.click(within(panel()).getByRole('button', {name: 'Minimize bld'}))
      expect(isHeaderShown()).toBe(true)
      cleanup()
      useStore.setState(initial, true)
      const original = window.matchMedia
      window.matchMedia = (query) => ({
        matches: query === '(hover: none)', media: query, onchange: null,
        addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
        dispatchEvent: () => false,
      })
      try {
        await openWithAReply()
        expect(isHeaderShown()).toBe(true)
      } finally {
        window.matchMedia = original
      }
    })

    it('pinned, is a framed panel: opaque, its header always drawn, no glass and no opacity control', async () => {
      await openWithAReply()
      fireEvent.click(within(panel()).getByRole('button', {name: 'Pin bld'}))
      expect(panel()).toHaveAttribute('data-framed', 'true')
      expect(getComputedStyle(panel()).backgroundColor).not.toBe('transparent')
      expect(getComputedStyle(panel()).pointerEvents).toBe('auto')
      expect(isHeaderShown()).toBe(true)
      expect(screen.queryByTestId('ChatPanel-Glass')).not.toBeInTheDocument()
      expect(within(panel()).queryByRole('slider')).not.toBeInTheDocument()
      expect(within(panel()).queryByRole('switch')).not.toBeInTheDocument()
      const names = within(screen.getByTestId('ChatPanel-Header')).getAllByRole('button').map((b) => b.getAttribute('aria-label'))
      expect(names).toEqual(['Chat settings', 'Minimize bld', 'Unpin bld', 'Close bld'])
    })

    it('puts a backing behind a windowed chat by its switch, off by default, at the slider\'s opacity', async () => {
      await openWithAReply()
      expect(opacitySwitch()).toHaveAttribute('aria-checked', 'false')
      expect(screen.queryByTestId('ChatPanel-Backing')).not.toBeInTheDocument()
      fireEvent.click(opacitySwitch())
      expect(opacitySwitch()).toHaveAttribute('aria-checked', 'true')
      const backing = () => screen.getByTestId('ChatPanel-Backing')
      expect(Number(getComputedStyle(backing()).opacity)).toBeCloseTo(CHAT_VEIL_OPACITY_DEFAULT)
      fireEvent.change(screen.getByRole('slider', {name: 'Opacity'}), {target: {value: CHAT_VEIL_SLIDER_STEP}})
      expect(Number(getComputedStyle(backing()).opacity)).toBeCloseTo(CHAT_VEIL_SLIDER_STEP)
      // Drawn whether or not the header is.
      expect(isHeaderShown()).toBe(false)
      expect(backing()).toBeInTheDocument()
      fireEvent.click(opacitySwitch())
      expect(screen.queryByTestId('ChatPanel-Backing')).not.toBeInTheDocument()
    })

    it('keeps a switch per floating state: the windowed backing off, the full-scene veil on', async () => {
      await openWithAReply()
      fireEvent.click(within(panel()).getByRole('button', {name: 'Full scene'}))
      expect(opacitySwitch()).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByTestId('ChatPanel-Veil')).toBeInTheDocument()
      fireEvent.click(opacitySwitch())
      expect(screen.queryByTestId('ChatPanel-Veil')).not.toBeInTheDocument()
      // With the veil off, the empty space is the model's here too.
      expect(getComputedStyle(panel()).pointerEvents).toBe('none')
      fireEvent.click(within(panel()).getByRole('button', {name: 'Leave full scene'}))
      expect(opacitySwitch()).toHaveAttribute('aria-checked', 'false')
      expect(screen.queryByTestId('ChatPanel-Backing')).not.toBeInTheDocument()
    })

    it('drops the slider below its width and keeps the switch, down to the chat\'s floor', async () => {
      await openWithAReply()
      const slider = () => within(panel()).queryByRole('slider', {name: 'Opacity'})
      expect(slider()).toBeInTheDocument()
      act(() => useStore.getState().setPanelWidth(PANEL_COLUMN_CHAT, CHAT_SLIDER_MIN_CHAT_WIDTH))
      expect(slider()).toBeInTheDocument()
      act(() => useStore.getState().setPanelWidth(PANEL_COLUMN_CHAT, CHAT_SLIDER_MIN_CHAT_WIDTH - 1))
      expect(slider()).not.toBeInTheDocument()
      expect(opacitySwitch()).toBeInTheDocument()
      // No narrower than the floor, whatever is asked.
      act(() => useStore.getState().setPanelWidth(PANEL_COLUMN_CHAT, 0))
      expect(panel()).toHaveStyle({width: `${CHAT_WIDTH_MIN}px`})
      expect(screen.getByTestId('ResizeHandle-bld')).toHaveAttribute('aria-valuemin', `${CHAT_WIDTH_MIN}`)
      // Full scene is never that narrow: the slider is back.
      fireEvent.click(within(panel()).getByRole('button', {name: 'Full scene'}))
      expect(slider()).toBeInTheDocument()
    })

    it('in full scene, ends left of the right-hand panels: a floating one with its margins, a pinned one flush', async () => {
      await openWithAReply()
      fireEvent.click(within(panel()).getByRole('button', {name: 'Full scene'}))
      const column = () => screen.getByTestId('ChatPanel-Column')
      expect(column()).toHaveStyle({marginRight: '0px'})
      act(() => useStore.getState().openPanel(PANEL_PROPERTIES))
      expect(column()).toHaveStyle({marginRight: `${PANEL_WIDTH_DEFAULT + FLOATING_PANEL_MARGINS}px`})
      act(() => useStore.getState().pinPanel(PANEL_PROPERTIES))
      expect(column()).toHaveStyle({marginRight: `${PANEL_WIDTH_DEFAULT}px`})
      act(() => useStore.getState().setPanelWidth(PANEL_COLUMN_RIGHT, PANEL_WIDTH_DEFAULT + RESIZE_STEP))
      expect(column()).toHaveStyle({marginRight: `${PANEL_WIDTH_DEFAULT + RESIZE_STEP}px`})
    })
  })
})
