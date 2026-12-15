import React from 'react'
import {act, fireEvent, render, waitFor} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {LANDING_LEAVING, LANDING_OFF, LANDING_SHOWN} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {attachAssistSession, submitTurn} from '../../Components/Bot/assistForward'
import {unseenStorageKey} from '../../utils/unseen'
import Landing from './Landing'
import {NEWS_LIST_PATH} from './landingNews'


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

  describe('News badge', () => {
    const POSTS = {posts: [
      {slug: 'post-c', date: '2026-03-03'},
      {slug: 'post-b', date: '2026-02-02'},
      {slug: 'post-a', date: '2026-01-01'},
    ]}
    let fetchSpy

    beforeEach(() => {
      fetchSpy = jest.spyOn(global, 'fetch')
    })

    afterEach(() => {
      fetchSpy.mockRestore()
      localStorage.removeItem(unseenStorageKey('news'))
    })

    /** @param {object} response What fetch resolves to */
    function answerList(response) {
      fetchSpy.mockImplementation((url) => (
        url === NEWS_LIST_PATH ? Promise.resolve(response) : Promise.reject(new Error(`unexpected ${url}`))
      ))
    }

    it('shows a dot when News was never visited', async () => {
      answerList({ok: true, json: () => Promise.resolve(POSTS)})
      act(() => useStore.setState({landingStage: LANDING_SHOWN}))
      const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
      await waitFor(() => expect(getByTestId('Landing-News')).toHaveAttribute('aria-label', 'News, new'))
      expect(getByTestId('Landing-NewsBadge').querySelector('.MuiBadge-dot')).not.toBeNull()
    })

    it('counts the posts since the last visit', async () => {
      answerList({ok: true, json: () => Promise.resolve(POSTS)})
      localStorage.setItem(unseenStorageKey('news'), JSON.stringify({v: 2, ids: ['post-a']}))
      act(() => useStore.setState({landingStage: LANDING_SHOWN}))
      const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
      await waitFor(() => expect(getByTestId('Landing-News')).toHaveAttribute('aria-label', 'News, 2 new'))
      expect(getByTestId('Landing-NewsBadge').querySelector('.MuiBadge-badge')).toHaveTextContent(/^2$/)
    })

    it('shows no badge when the list cannot be fetched', async () => {
      answerList({ok: false, status: 404, json: () => Promise.reject(new Error('not json'))})
      act(() => useStore.setState({landingStage: LANDING_SHOWN}))
      const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
      await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith(NEWS_LIST_PATH))
      // Let the failed answer settle before reading the link.
      await act(() => Promise.resolve())
      expect(getByTestId('Landing-NewsBadge').querySelector('.MuiBadge-badge')).toHaveClass('MuiBadge-invisible')
      expect(getByTestId('Landing-News')).toHaveAttribute('aria-label', 'News')
      expect(getByTestId('Landing-News')).not.toHaveAttribute('data-unseen')
    })

    it('shows the dot, not a crash, when reaching localStorage throws', async () => {
      answerList({ok: true, json: () => Promise.resolve(POSTS)})
      const getter = jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      })
      try {
        act(() => useStore.setState({landingStage: LANDING_SHOWN}))
        const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
        await waitFor(() => expect(getByTestId('Landing-News')).toHaveAttribute('aria-label', 'News, new'))
        expect(getByTestId('Landing-NewsBadge').querySelector('.MuiBadge-dot')).not.toBeNull()
        expect(getter).toHaveBeenCalled()
      } finally {
        getter.mockRestore()
      }
    })

    it('reads the marker again when the page is shown again', async () => {
      answerList({ok: true, json: () => Promise.resolve(POSTS)})
      act(() => useStore.setState({landingStage: LANDING_SHOWN}))
      const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
      await waitFor(() => expect(getByTestId('Landing-News')).toHaveAttribute('aria-label', 'News, new'))
      // The visit to /blog, then back (bfcache: nothing remounts).
      localStorage.setItem(unseenStorageKey('news'), JSON.stringify({v: 2, ids: ['post-c', 'post-b', 'post-a']}))
      act(() => window.dispatchEvent(new Event('pageshow')))
      expect(getByTestId('Landing-News')).toHaveAttribute('data-unseen', 'none')
      expect(getByTestId('Landing-NewsBadge').querySelector('.MuiBadge-badge')).toHaveClass('MuiBadge-invisible')
      expect(getByTestId('Landing-News')).toHaveAttribute('aria-label', 'News')
    })
  })
})
