import React from 'react'
import {act, render, waitFor} from '@testing-library/react'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import {AUTH_STEPS} from '../../Auth0/authFailureCodes'
import {reportAuthFailure} from '../../Auth0/reportAuthFailure'
import {trackSubscriptionFromToken} from '../../app/subscriptionTracking'
import useStore from '../../store/useStore'
import useRefreshAuthListener from './useRefreshAuthListener'


jest.mock('../../Auth0/Auth0Proxy', () => ({useAuth0: jest.fn()}))
jest.mock('../../Auth0/reportAuthFailure', () => ({reportAuthFailure: jest.fn()}))
jest.mock('../../app/subscriptionTracking', () => ({trackSubscriptionFromToken: jest.fn()}))


/**
 * Renders nothing; only the hook under test.
 *
 * @return {null}
 */
function Host() {
  useRefreshAuthListener()
  return null
}


/** @param {string} key */
function dispatchStorage(key) {
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', {key, newValue: 'true'}))
  })
}


describe('useRefreshAuthListener', () => {
  let getAccessTokenSilently

  beforeEach(() => {
    jest.clearAllMocks()
    localStorage.clear()
    useStore.setState({accessToken: ''})
    getAccessTokenSilently = jest.fn(() => Promise.resolve('popup-token'))
    useAuth0.mockReturnValue({getAccessTokenSilently})
  })

  it('takes the popup\'s token into the store and clears the key', async () => {
    localStorage.setItem('refreshAuth', 'true')
    render(<Host/>)
    dispatchStorage('refreshAuth')
    await waitFor(() => expect(useStore.getState().accessToken).toBe('popup-token'))
    expect(getAccessTokenSilently).toHaveBeenCalledWith(expect.objectContaining({cacheMode: 'on'}))
    expect(localStorage.getItem('refreshAuth')).toBeNull()
    expect(trackSubscriptionFromToken).toHaveBeenCalledWith('popup-token', {isFresh: true})
  })

  it('ignores another key, and the key set to anything but true', () => {
    render(<Host/>)
    dispatchStorage('somethingElse')
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {key: 'refreshAuth', newValue: 'false'}))
    })
    expect(getAccessTokenSilently).not.toHaveBeenCalled()
    expect(useStore.getState().accessToken).toBe('')
  })

  it('stops listening when unmounted', () => {
    const {unmount} = render(<Host/>)
    unmount()
    dispatchStorage('refreshAuth')
    expect(getAccessTokenSilently).not.toHaveBeenCalled()
  })

  it('reports a failed token fetch as a popup-complete failure', async () => {
    const error = new Error('login_required')
    getAccessTokenSilently.mockReturnValue(Promise.reject(error))
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      render(<Host/>)
      dispatchStorage('refreshAuth')
      await waitFor(() => expect(reportAuthFailure).toHaveBeenCalledWith(AUTH_STEPS.POPUP_COMPLETE, error))
      expect(useStore.getState().accessToken).toBe('')
    } finally {
      consoleError.mockRestore()
    }
  })
})
