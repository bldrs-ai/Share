import React from 'react'
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {OPENROUTER_KEY_ID} from '../../assist'
import {ASSIST_MODEL_CHOICE_KEY, assistModelChoice, resetAssistModelChoice} from '../../Components/Bot/assistModelChoice'
import {assistChat, assistCredits, assistKeyStore, resetAssistChat} from '../../Components/Bot/assistState'
import ShareMock from '../../ShareMock'
import {gtagFunnelEvent} from '../../privacy/analytics'
import useStore from '../../store/useStore'
import {DEFAULT_MODEL_LABEL} from '../../tools/assistModels'
import {createTheme} from '@mui/material/styles'
import BldChip, {BLD_USAGE_TITLE, meterFill} from './BldChip'
import BottomBar2 from './BottomBar2'
import {ViewHostsProvider} from './viewHosts'


const mockAuth = {isAuthenticated: false, isLoading: false, user: null, getAccessTokenSilently: () => Promise.resolve('t')}
jest.mock('../../Auth0/Auth0Proxy', () => ({
  ...jest.requireActual('../../Auth0/Auth0Proxy'),
  useAuth0: () => mockAuth,
}))
const mockIsMobile = jest.fn(() => false)
jest.mock('../../Components/Hooks', () => ({
  ...jest.requireActual('../../Components/Hooks'),
  useIsMobile: () => mockIsMobile(),
}))
// The bar's gate reads `assist` (not `shell2`), mocked per test.
const mockFeatures = {assist: false}
jest.mock('../../hooks/useExistInFeature', () => ({
  __esModule: true,
  default: (name) => Boolean(mockFeatures[name]),
}))
jest.mock('../../privacy/analytics', () => ({
  ...jest.requireActual('../../privacy/analytics'),
  gtagFunnelEvent: jest.fn(),
}))


/** @return {object} the render */
function renderChip() {
  return render(<ShareMock><BldChip height={28}/></ShareMock>)
}


/** @param {string} text an assistant reply to put in the chat */
function reply(text) {
  act(() => assistChat.update((chat) => ({
    ...chat,
    messages: [...chat.messages, {id: `r${chat.messages.length}`, kind: 'assistant', text}],
  })))
}


describe('BldChip', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockIsMobile.mockReturnValue(false)
    mockAuth.isAuthenticated = false
    mockFeatures.assist = false
    resetAssistChat()
    localStorage.removeItem(ASSIST_MODEL_CHOICE_KEY)
    resetAssistModelChoice()
    assistCredits.update(() => null)
    assistKeyStore.set(OPENROUTER_KEY_ID, '')
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
    assistKeyStore.set(OPENROUTER_KEY_ID, '')
  })


  it('is the / key cap alone before any reply on a desktop, as the mocks draw it', () => {
    renderChip()
    const button = screen.getByTestId('BldChip-Button')
    expect(button).toHaveAccessibleName('Chat with bld')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('BldChip-Summary')).not.toBeInTheDocument()
    expect(button).toHaveTextContent(/^\/$/)
    expect(screen.getByTestId('BldChip-KeyCap')).toHaveTextContent('/')
  })

  it('shows the last reply\'s opening line, following the chat', () => {
    renderChip()
    reply('**Selected** 7 proxies.\nUnder Build.')
    expect(screen.getByTestId('BldChip-Summary')).toHaveTextContent('Selected 7 proxies.')
    reply('Now isolated.')
    expect(screen.getByTestId('BldChip-Summary')).toHaveTextContent('Now isolated.')
  })

  it('opens the chat with its input asked for focus, and closes it', () => {
    renderChip()
    const before = useStore.getState().chatFocusRequest
    act(() => useStore.setState({isChatMinimized: true}))
    fireEvent.click(screen.getByTestId('BldChip-Button'))
    expect(useStore.getState().isBotVisible).toBe(true)
    expect(useStore.getState().isChatMinimized).toBe(false)
    expect(useStore.getState().chatFocusRequest).toBe(before + 1)
    expect(screen.getByTestId('BldChip-Button')).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByTestId('BldChip-Button'))
    expect(useStore.getState().isBotVisible).toBe(false)
  })

  it('with the chat open on a desktop, shows the meter and the model in place of the summary', () => {
    renderChip()
    reply('A reply.')
    act(() => useStore.getState().setIsBotVisible(true))
    expect(screen.queryByTestId('BldChip-Summary')).not.toBeInTheDocument()
    // No meter until the relay has reported credits.
    expect(screen.queryByTestId('BldChip-Meter')).not.toBeInTheDocument()
    expect(screen.getByTestId('BldChip-Model')).toHaveTextContent(DEFAULT_MODEL_LABEL)
    act(() => assistCredits.update(() => ({tier: 'free', used: 1, limit: 4, exhausted: false})))
    // A bare track: its sentence is its name, and no text is drawn in the chip.
    const meter = within(screen.getByTestId('BldChip')).getByTestId('BldChip-Meter')
    expect(meter).toHaveAccessibleName('25% of your free AI credits used')
    expect(meter).toHaveTextContent('')
    expect(getComputedStyle(within(meter).getByTestId('BldChip-MeterFill')).width).toBe('25%')
    expect(screen.queryByTestId('BotChat-CreditsMeter')).not.toBeInTheDocument()
    // With a key of the user's own, Bldrs' credits aren't what's spent.
    act(() => assistKeyStore.set(OPENROUTER_KEY_ID, 'sk-or-test'))
    expect(screen.queryByTestId('BldChip-Meter')).not.toBeInTheDocument()
  })

  it('keeps the used-up state inside the chip: a full track, the words in its name and the usage card', async () => {
    renderChip()
    act(() => useStore.getState().setIsBotVisible(true))
    act(() => assistCredits.update(() => ({tier: 'pro', used: 9, limit: 9, exhausted: true})))
    const chip = screen.getByTestId('BldChip')
    const meter = within(chip).getByTestId('BldChip-Meter')
    expect(meter).toHaveAttribute('data-state', 'exhausted')
    expect(meter).toHaveAccessibleName('All of your Pro AI credits used')
    // No words drawn in or around the chip until the card is opened.
    expect(screen.queryByText('All of your Pro AI credits used')).not.toBeInTheDocument()
    fireEvent.click(meter)
    const card = await screen.findByRole('dialog', {name: BLD_USAGE_TITLE})
    expect(chip.contains(card)).toBe(false)
    expect(within(card).getByTestId('BldChip-UsageText')).toHaveTextContent('All of your Pro AI credits used')
  })

  it('fills the track in the icon ink, then the theme\'s warning and error colours', () => {
    const theme = createTheme()
    expect(meterFill(theme, 'normal')).toBe(theme.palette.action.active)
    expect(meterFill(theme, 'low')).toBe(theme.palette.warning.main)
    expect(meterFill(theme, 'exhausted')).toBe(theme.palette.error.main)
  })

  it('reopens the out-of-credits dialog from the meter without counting a wall', async () => {
    renderChip()
    act(() => useStore.getState().setIsBotVisible(true))
    act(() => assistCredits.update(() => ({tier: 'anonymous', used: 4, limit: 4, exhausted: true})))
    fireEvent.click(screen.getByTestId('BldChip-Meter'))
    fireEvent.click(await screen.findByTestId('BldChip-UsageMore'))
    expect(await screen.findByTestId('dialog-ai-credits')).toBeInTheDocument()
    expect(gtagFunnelEvent).not.toHaveBeenCalled()
  })

  it('opens BotSettings from the model, applied on its OK', async () => {
    renderChip()
    act(() => useStore.getState().setIsBotVisible(true))
    fireEvent.click(screen.getByTestId('BldChip-Model'))
    const settings = await screen.findByTestId('BldChip-Settings')
    fireEvent.click(within(settings).getByTestId('BotSettings-FreeModelsSwitch'))
    // Nothing applied until OK.
    expect(assistModelChoice.get().freeModels).toBe(false)
    fireEvent.click(within(settings).getByTestId('BotSettings-OkButton'))
    expect(assistModelChoice.get().freeModels).toBe(true)
    await waitFor(() => expect(screen.queryByTestId('BldChip-Settings')).not.toBeInTheDocument())
    expect(screen.getByTestId('BldChip-Model')).toHaveTextContent('Free models')
  })

  it('closes the settings\' select menu, then the dropdown, on Escape, leaving the chat open', async () => {
    mockAuth.isAuthenticated = true
    act(() => useStore.setState({appMetadata: {subscriptionStatus: 'sharePro'}}))
    renderChip()
    act(() => useStore.getState().setIsBotVisible(true))
    fireEvent.click(screen.getByTestId('BldChip-Model'))
    const settings = await screen.findByTestId('BldChip-Settings')
    fireEvent.mouseDown(within(settings).getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    // Both portalled to body; the menu is a React descendant of the dropdown.
    expect(settings.contains(listbox)).toBe(false)
    fireEvent.keyDown(within(listbox).getAllByRole('option')[0], {key: 'Escape'})
    await waitFor(() => expect(document.querySelector('[role="listbox"]')).toBeNull())
    expect(screen.getByTestId('BldChip-Settings')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByTestId('BotSettings-OkButton'), {key: 'Escape'})
    await waitFor(() => expect(screen.queryByTestId('BldChip-Settings')).not.toBeInTheDocument())
    expect(useStore.getState().isBotVisible).toBe(true)
    expect(screen.getByTestId('BldChip-Model')).toHaveFocus()
  })


  describe('on a phone', () => {
    beforeEach(() => mockIsMobile.mockReturnValue(true))

    it('is the button alone, the bld mark and name: no key cap or summary; opens the chat without the keyboard, no meter or model', () => {
      renderChip()
      act(() => assistCredits.update(() => ({tier: 'free', used: 1, limit: 4, exhausted: false})))
      expect(screen.queryByTestId('BldChip-KeyCap')).not.toBeInTheDocument()
      const before = useStore.getState().chatFocusRequest
      fireEvent.click(screen.getByTestId('BldChip-Button'))
      expect(useStore.getState().isBotVisible).toBe(true)
      expect(useStore.getState().chatFocusRequest).toBe(before)
      expect(screen.queryByTestId('BldChip-Meter')).not.toBeInTheDocument()
      expect(screen.queryByTestId('BldChip-Model')).not.toBeInTheDocument()
      reply('A reply.')
      expect(screen.queryByTestId('BldChip-Summary')).not.toBeInTheDocument()
      expect(screen.getByTestId('BldChip-Button')).toHaveTextContent(/^bld$/)
    })
  })


  describe('in the bottom bar', () => {
    /** @return {object} the render */
    function renderBar() {
      return render(<ShareMock><ViewHostsProvider><BottomBar2 deselectItems={jest.fn()}/></ViewHostsProvider></ShareMock>)
    }

    it('is there only where assist is on', () => {
      renderBar()
      expect(screen.queryByTestId('BldChip')).not.toBeInTheDocument()
      cleanup()
      mockFeatures.assist = true
      renderBar()
      expect(screen.getByTestId('BldChip')).toBeInTheDocument()
    })
  })
})
