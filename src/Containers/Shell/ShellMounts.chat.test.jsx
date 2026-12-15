import React from 'react'
import {act, cleanup, render, screen, waitFor} from '@testing-library/react'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import ShareMock from '../../ShareMock'
import PanelHashes from '../../app/PanelHashes'
import useStore from '../../store/useStore'
import ShellMounts from './ShellMounts'


// The chat's mounts in ShellMounts (slice 7, #2467) and their gate: they
// read `assist`, not `shell2`. `?feature=shell2` implies `assist` (D10), so
// this gate can only be seen off with the feature mocked off.
const mockFeatures = {assist: false}
jest.mock('../../hooks/useExistInFeature', () => ({
  __esModule: true,
  default: (name) => Boolean(mockFeatures[name]),
}))
jest.mock('../../Auth0/Auth0Proxy', () => ({useAuth0: jest.fn()}))
// The chat's BotChat owner has its own tests (ChatPanel.test.jsx).
jest.mock('./ChatPanel', () => ({
  ...jest.requireActual('./ChatPanel'),
  ChatSession: () => <div data-testid='MockChatSession'/>,
}))
// The rest of ShellMounts as ShellMounts.test.jsx stubs it.
jest.mock('../../Components/DebugDock/DebugDock', () => ({__esModule: true, default: () => null}))
jest.mock('../../Components/Walk/WalkSession', () => ({__esModule: true, default: () => null}))
jest.mock('../AlertDialogAndSnackbar', () => ({__esModule: true, default: () => null}))
jest.mock('../../Components/LoadingBackdrop', () => ({__esModule: true, default: () => null}))
jest.mock('../../Components/Camera/CameraControl', () => ({__esModule: true, default: () => null}))
jest.mock('../../Components/Markers/MarkerControl', () => ({__esModule: true, default: () => null}))
jest.mock('../../Components/Notes/useNotesSync', () => ({
  __esModule: true, default: () => ({isNotesVisible: false, setIsNotesVisible: () => {}}),
}))
jest.mock('./ViewTools', () => ({__esModule: true, default: () => null}))
jest.mock('../../Components/About/AboutDialog', () => ({__esModule: true, default: () => null}))


/** @return {KeyboardEvent} a `/` pressed on the page, dispatched */
function pressSlash() {
  const event = new KeyboardEvent('keydown', {key: '/', bubbles: true, cancelable: true})
  act(() => {
    document.body.dispatchEvent(event)
  })
  return event
}


describe('ShellMounts, the chat', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    window.history.replaceState(null, '', '/')
    // PanelHashes writes tokens only once the page has a viewer.
    useStore.setState({viewer: {}, isNotesEnabled: false, isAboutVisible: false, isBotVisible: false})
    useAuth0.mockReturnValue({getAccessTokenSilently: jest.fn()})
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  it('without assist: no / handler, no bot hash, no chat', () => {
    mockFeatures.assist = false
    render(<ShareMock><PanelHashes/><ShellMounts/></ShareMock>)
    const event = pressSlash()
    expect(event.defaultPrevented).toBe(false)
    expect(useStore.getState().isBotVisible).toBe(false)
    act(() => useStore.getState().setIsBotVisible(true))
    expect(window.location.hash).not.toContain('bot:')
    expect(screen.queryByTestId('MockChatSession')).not.toBeInTheDocument()
  })

  it('with assist: / opens the chat and asks for its input, and the bot hash follows', async () => {
    mockFeatures.assist = true
    render(<ShareMock><PanelHashes/><ShellMounts/></ShareMock>)
    expect(screen.getByTestId('MockChatSession')).toBeInTheDocument()
    const before = useStore.getState().chatFocusRequest
    const event = pressSlash()
    expect(event.defaultPrevented).toBe(true)
    expect(useStore.getState().isBotVisible).toBe(true)
    expect(useStore.getState().chatFocusRequest).toBe(before + 1)
    await waitFor(() => expect(window.location.hash).toContain('bot:'))
    act(() => useStore.getState().setIsBotVisible(false))
    await waitFor(() => expect(window.location.hash).not.toContain('bot:'))
  })

  it('with assist: a chat that closes leaves full scene', () => {
    mockFeatures.assist = true
    render(<ShareMock><PanelHashes/><ShellMounts/></ShareMock>)
    act(() => useStore.setState({isBotVisible: true, isChatFullScene: true}))
    expect(useStore.getState().isChatFullScene).toBe(true)
    act(() => useStore.getState().setIsBotVisible(false))
    expect(useStore.getState().isChatFullScene).toBe(false)
  })
})
