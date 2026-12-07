import React from 'react'
import {act, fireEvent, render, waitFor} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {LANDING_LEAVING, LANDING_OFF, LANDING_SHOWN} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {attachAssistSession, submitTurn} from '../../Components/Bot/assistForward'
import Landing from './Landing'


// ShareMock's Auth0 never settles; the page holds a prompt until it has.
const mockAuth = {isAuthenticated: false, isLoading: false, user: null}
jest.mock('../../Auth0/Auth0Proxy', () => ({
  ...jest.requireActual('../../Auth0/Auth0Proxy'),
  useAuth0: () => mockAuth,
}))
jest.mock('../../Components/Bot/assistForward', () => ({
  attachAssistSession: jest.fn(() => Promise.resolve()),
  submitTurn: jest.fn(),
}))


describe('Landing', () => {
  afterEach(() => {
    act(() => {
      useStore.setState({landingStage: LANDING_OFF, isBotVisible: false, isOpenModelVisible: false, modelPath: null})
    })
    submitTurn.mockClear()
    attachAssistSession.mockClear()
    mockAuth.isLoading = false
  })


  it('renders nothing unless the page was opened at the root', () => {
    const {queryByTestId} = render(<ShareMock><Landing/></ShareMock>)
    expect(queryByTestId('Landing')).toBeNull()
  })

  it('shows the prompt box, the four samples and the socials', () => {
    act(() => useStore.setState({landingStage: LANDING_SHOWN}))
    const {getByTestId, getByText, queryByText} = render(<ShareMock><Landing/></ShareMock>)
    expect(getByTestId('Landing-Prompt')).toBeInTheDocument()
    for (const name of ['Momentum', 'Jetengine', 'Arty', 'Robot_hand']) {
      expect(getByTestId(`Landing-Sample-${name}`)).toBeInTheDocument()
    }
    expect(getByText('@bldrs_ai').closest('a')).toHaveAttribute('href', 'https://x.com/bldrs_ai')
    expect(queryByText(/No data upload/)).toBeNull()
  })

  it('sends a typed prompt to the assistant and leaves', async () => {
    act(() => useStore.setState({landingStage: LANDING_SHOWN, modelPath: {filepath: '/index.ifc'}}))
    const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
    const input = getByTestId('Landing-PromptInput')
    fireEvent.change(input, {target: {value: '  How many parts?  '}})
    fireEvent.keyDown(input, {key: 'Enter'})
    await waitFor(() => expect(submitTurn).toHaveBeenCalledWith('How many parts?'))
    expect(useStore.getState().isBotVisible).toBe(true)
    expect(useStore.getState().landingStage).toBe(LANDING_LEAVING)
  })

  it('attaches the chat to the model before the turn is submitted', async () => {
    // The chat panel has never been mounted on a landing visit, so nothing
    // else has attached: a turn submitted first would not be saved.
    let release
    attachAssistSession.mockImplementationOnce(() => new Promise((resolve) => {
      release = resolve
    }))
    act(() => useStore.setState({landingStage: LANDING_SHOWN, modelPath: {filepath: '/index.ifc'}}))
    const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
    const input = getByTestId('Landing-PromptInput')
    fireEvent.change(input, {target: {value: 'How many parts?'}})
    fireEvent.keyDown(input, {key: 'Enter'})
    await waitFor(() => expect(attachAssistSession).toHaveBeenCalledTimes(1))
    const [{modelRoute, scope}] = attachAssistSession.mock.calls[0]
    expect(typeof modelRoute).toBe('string')
    expect(scope).toBeTruthy()
    expect(submitTurn).not.toHaveBeenCalled()
    act(() => release())
    await waitFor(() => expect(submitTurn).toHaveBeenCalledWith('How many parts?'))
  })

  it('holds a prompt until Auth0 has settled', async () => {
    // Sent under the first, signed-out render it would be logged as an
    // anonymous turn and dropped when the sign-in arrives.
    mockAuth.isLoading = true
    act(() => useStore.setState({landingStage: LANDING_SHOWN, modelPath: {filepath: '/index.ifc'}}))
    const {getByTestId, rerender} = render(<ShareMock><Landing/></ShareMock>)
    const input = getByTestId('Landing-PromptInput')
    fireEvent.change(input, {target: {value: 'How many parts?'}})
    fireEvent.keyDown(input, {key: 'Enter'})
    expect(attachAssistSession).not.toHaveBeenCalled()
    expect(useStore.getState().landingStage).toBe(LANDING_SHOWN)
    mockAuth.isLoading = false
    rerender(<ShareMock><Landing/></ShareMock>)
    await waitFor(() => expect(submitTurn).toHaveBeenCalledWith('How many parts?'))
    expect(useStore.getState().landingStage).toBe(LANDING_LEAVING)
  })

  it('does not send an empty prompt, and Shift+Enter is a new line', () => {
    act(() => useStore.setState({landingStage: LANDING_SHOWN}))
    const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
    const input = getByTestId('Landing-PromptInput')
    fireEvent.keyDown(input, {key: 'Enter'})
    fireEvent.change(input, {target: {value: 'text'}})
    fireEvent.keyDown(input, {key: 'Enter', shiftKey: true})
    expect(submitTurn).not.toHaveBeenCalled()
    expect(useStore.getState().landingStage).toBe(LANDING_SHOWN)
  })

  it('opens the Open dialog on its local tab from the +', () => {
    act(() => useStore.setState({landingStage: LANDING_SHOWN}))
    const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
    fireEvent.click(getByTestId('Landing-Add'))
    expect(useStore.getState().isOpenModelVisible).toBe(true)
    expect(useStore.getState().currentTab).toBe(0)
  })
})
