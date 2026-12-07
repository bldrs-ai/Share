import React from 'react'
import {act, fireEvent, render, waitFor, within} from '@testing-library/react'
import {mockedUseAuth0, mockedUserLoggedIn, mockedUserLoggedOut} from '../../__mocks__/authentication'
import {noteGateLogin, takeGateLoginReturn, takeGateLoginSource} from '../../Auth0/gateLogin'
import {mockLogout} from '../../Auth0/mockLogout'
import {clearOPFSCache} from '../../OPFS/utils'
import {getEngineHost} from '../../engine/EngineHost'
import {RouteThemeCtx} from '../../Share.fixture'
import {addRecentFileEntry, loadAllRecentFiles} from '../../connections/persistence'
import {_resetSubscriptionTrackingForTests, trackSubscriptionFromToken} from '../../app/subscriptionTracking'
import useStore from '../../store/useStore'
import {reloadAfterCacheClear} from '../../app/navigate'
import LoginMenu from './ProfileControl'
import {goToSubscription} from './subscriptionNav'
import {setUsageReportsPreference} from '../../app/accountUsage'


jest.mock('../../OPFS/utils', () => ({clearOPFSCache: jest.fn()}))
jest.mock('../../engine/EngineHost', () => {
  const closeAll = jest.fn(() => Promise.resolve(0))
  return {getEngineHost: () => ({closeAll})}
})
// The upgrade door itself (and its begin_checkout event) is pinned in
// subscriptionNav.test.js; here only that the menu goes through it.
jest.mock('./subscriptionNav', () => ({goToSubscription: jest.fn()}))
// The save itself is pinned in app/accountUsage.test.js; here, the toggle.
jest.mock('../../app/accountUsage', () => ({
  ...jest.requireActual('../../app/accountUsage'),
  setUsageReportsPreference: jest.fn(),
}))
let mockIsLookOn = false
jest.mock('../../model/lookMode', () => ({
  ...jest.requireActual('../../model/lookMode'),
  isLookOn: () => mockIsLookOn,
}))
jest.mock('../../app/navigate', () => ({
  ...jest.requireActual('../../app/navigate'),
  reloadAfterCacheClear: jest.fn(),
}))


describe('ProfileControl', () => {
  it('renders the login button when not logged in, and other links', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    const {findByTestId, findByText} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    const Login = await findByTestId('menu-open-login-dialog')
    const JoinGithub = await findByText('Join GitHub')
    const BldrsWiki = await findByText('Bldrs Wiki')
    expect(Login).toBeInTheDocument()
    expect(JoinGithub).toBeInTheDocument()
    expect(BldrsWiki).toBeInTheDocument()
  })


  // Share#1964: dismissing the login dialog abandons a gate's sign-in, so
  // neither its `login` attribution nor its return-to carries over to a
  // later, unrelated sign-in.
  it('forgets a gate-started sign-in when the login dialog is dismissed', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    noteGateLogin('export', 'export')
    act(() => {
      useStore.setState({isLoginVisible: true})
    })
    const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})

    fireEvent.click(await findByTestId('button-close-dialog-sign-in-with'))

    expect(useStore.getState().isLoginVisible).toBe(false)
    expect(takeGateLoginReturn()).toBeNull()
    expect(takeGateLoginSource()).toEqual({})
  })

  // A sign-in started from the Profile menu is not a gate's (codex review on
  // Share#1968): a gate abandoned earlier must not label it or reopen Save.
  it('forgets a pending gate attempt when sign-in starts from the Profile menu', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    noteGateLogin('export', 'export')
    const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})

    fireEvent.click(await findByTestId('control-button-profile'))
    fireEvent.click(await findByTestId('menu-open-login-dialog'))

    expect(useStore.getState().isLoginVisible).toBe(true)
    expect(takeGateLoginReturn()).toBeNull()
    expect(takeGateLoginSource()).toEqual({})
  })


  describe('Clear Local Cache', () => {
    beforeEach(() => {
      clearOPFSCache.mockReset()
      getEngineHost().closeAll.mockReset()
      getEngineHost().closeAll.mockImplementation(() => Promise.resolve(0))
      reloadAfterCacheClear.mockClear()
      localStorage.clear()
      addRecentFileEntry({id: 'up.ifc', source: 'local', name: 'up.ifc', lastModifiedUtc: null})
      addRecentFileEntry({id: '/share/v/gh/o/r/main/m.ifc', source: 'github', name: 'm.ifc', lastModifiedUtc: null})
      mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    })

    // Restored here, not at the end of a test, so a failing assertion can't
    // leak the console.error spy into later tests.
    afterEach(() => jest.restoreAllMocks())

    /** Open the profile menu and click Clear Local Cache. */
    async function clickClearLocalCache() {
      const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      fireEvent.click(await findByTestId('clear-local-cache'))
      await waitFor(() => expect(reloadAfterCacheClear).toHaveBeenCalled())
    }

    // Uploads live only in OPFS; their recents would otherwise survive the
    // wipe and fail with "Folder <id> not found" when clicked.
    it('drops local recents along with OPFS, keeping other sources', async () => {
      clearOPFSCache.mockResolvedValue([])
      await clickClearLocalCache()
      expect(loadAllRecentFiles().map((f) => f.source)).toEqual(['github'])
    })

    // engine-worker.md §7 step 4: an engine worker's sync access handle locks
    // its model's OPFS entry, so the sessions are closed, and the close
    // AWAITED, before the clear.
    it('does not clear OPFS until the engine host has closed its engines', async () => {
      let closed
      getEngineHost().closeAll.mockImplementation(() => new Promise((resolve) => {
        closed = resolve
      }))
      clearOPFSCache.mockResolvedValue([])
      const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      fireEvent.click(await findByTestId('clear-local-cache'))
      await waitFor(() => expect(getEngineHost().closeAll).toHaveBeenCalled())
      await act(() => Promise.resolve())
      expect(clearOPFSCache).not.toHaveBeenCalled()
      await act(() => {
        closed(1)
      })
      await waitFor(() => expect(reloadAfterCacheClear).toHaveBeenCalled())
      expect(clearOPFSCache).toHaveBeenCalledTimes(1)
    })

    // A session still opening is terminated rather than closed politely, and
    // its lock goes just after: the entry it held is skipped the first time.
    it('clears again what the first pass skipped, and drops local recents once all is gone', async () => {
      clearOPFSCache.mockResolvedValueOnce(['BldrsLocalStorage/V1/m.ifc']).mockResolvedValueOnce([])
      await clickClearLocalCache()
      expect(clearOPFSCache).toHaveBeenCalledTimes(2)
      expect(useStore.getState().alert).toBeNull()
      expect(loadAllRecentFiles().map((f) => f.source)).toEqual(['github'])
    })

    it('says so through the app\'s alert, keeps local recents, and reloads only once it is dismissed', async () => {
      clearOPFSCache.mockResolvedValue(['BldrsLocalStorage/V1/m.ifc'])
      const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      fireEvent.click(await findByTestId('clear-local-cache'))
      await waitFor(() => expect(useStore.getState().alert).not.toBeNull())
      const alert = useStore.getState().alert
      expect(clearOPFSCache).toHaveBeenCalledTimes(2)
      expect(alert).toMatchObject({
        type: 'cacheClearSkipped',
        message: '1 file is open in another tab and wasn\'t cleared. Close that tab and clear again.',
      })
      expect(loadAllRecentFiles().map((f) => f.source)).toEqual(['github', 'local'])
      expect(reloadAfterCacheClear).not.toHaveBeenCalled()
      act(() => alert.onDismiss())
      expect(reloadAfterCacheClear).toHaveBeenCalled()
      act(() => useStore.setState({alert: null}))
    })

    it('keeps local recents when the OPFS clear failed', async () => {
      clearOPFSCache.mockRejectedValue(new Error('busy'))
      jest.spyOn(console, 'error').mockImplementation(() => {})
      await clickClearLocalCache()
      expect(loadAllRecentFiles().map((f) => f.source)).toEqual(['github', 'local'])
    })
  })


  it('renders the user avatar when logged in', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByTestId, findByText} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    const LoginWithGithub = await findByText('Log out')
    expect(LoginWithGithub).toBeInTheDocument()
  })


  // Share#1923: Log out must end the Auth0 session, not only this page's
  // token cache. The SDK does that by navigating to /v2/logout, and only when
  // the caller passes no `openUrl` and puts the destination in `logoutParams`.
  describe('Log out', () => {
    /**
     * Click Log out with `logout` run through the SDK-parity mock
     * (Auth0/mockLogout.js, pinned against the real auth0-spa-js), so the
     * assertion is on what the SDK would do with the call, not on its spelling.
     *
     * @return {Promise<object>} the call's options and the mock's spies
     */
    async function clickLogOut() {
      const sdk = {assign: jest.fn(), dispatchLogout: jest.fn(), clearSession: jest.fn()}
      const logout = jest.fn((options) => mockLogout(options, {
        domain: 'https://bldrs.us.auth0.com.jest',
        clientId: 'testaudiencejest',
        ...sdk,
      }))
      mockedUseAuth0.mockReturnValue({...mockedUserLoggedIn, logout})
      const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      fireEvent.click(await findByTestId('menu-open-logout-dialog'))
      await waitFor(() => expect(logout).toHaveBeenCalledTimes(1))
      return {options: logout.mock.calls[0][0], ...sdk}
    }

    it('calls logout with logoutParams.returnTo and no openUrl override', async () => {
      const {options} = await clickLogOut()
      expect(options).toEqual({logoutParams: {returnTo: window.location.origin}})
      expect(options).not.toHaveProperty('openUrl')
      expect(options).not.toHaveProperty('returnTo')
    })

    it('reaches /v2/logout with the origin as returnTo, rather than only reloading', async () => {
      const {assign, dispatchLogout} = await clickLogOut()
      expect(assign).toHaveBeenCalledTimes(1)
      const url = new URL(assign.mock.calls[0][0])
      expect(url.pathname).toBe('/v2/logout')
      expect(url.searchParams.get('returnTo')).toBe(window.location.origin)
      // A navigating logout leaves the in-memory state to the next page load.
      expect(dispatchLogout).not.toHaveBeenCalled()
    })
  })


  it('renders all theme selection options', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByTestId, findByText} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    const dayTheme = await findByText('Day theme')
    const nightTheme = await findByText('Night theme')
    const systemTheme = await findByText('Use system theme')

    expect(dayTheme).toBeInTheDocument()
    expect(nightTheme).toBeInTheDocument()
    expect(systemTheme).toBeInTheDocument()
  })


  // #2535: the look's Neutral / Flat moved to the Display menu
  // (Residency/LookChoice.jsx), in both shells.
  it('has no render look items, even with the look on', async () => {
    mockIsLookOn = true
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByTestId, findByText, queryByText, queryByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    fireEvent.click(await findByTestId('control-button-profile'))
    expect(await findByText('Night theme')).toBeInTheDocument()
    expect(queryByText('Neutral render')).toBeNull()
    expect(queryByText('Flat render')).toBeNull()
    expect(queryByTestId('control-button-profile-menu-item-rendermode-neutral')).toBeNull()
  })


  it('shows checkmark next to System theme by default', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByTestId, getByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    const systemThemeItem = getByTestId('control-button-profile-menu-item-theme-system')
    const checkIcon = within(systemThemeItem).getByTestId('CheckOutlinedIcon')

    expect(checkIcon).toBeInTheDocument()
  })


  it('allows selecting Day theme', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    const dayThemeButton = await findByTestId('control-button-profile-menu-item-theme-day')

    // Should be clickable
    expect(dayThemeButton).toBeInTheDocument()
    fireEvent.click(dayThemeButton)

    // Theme button was clicked successfully (we can't easily test menu closing without more complex setup)
    expect(dayThemeButton).toBeInTheDocument()
  })


  it('allows selecting Night theme', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    const nightThemeButton = await findByTestId('control-button-profile-menu-item-theme-night')

    // Should be clickable
    expect(nightThemeButton).toBeInTheDocument()
    fireEvent.click(nightThemeButton)

    expect(nightThemeButton).toBeInTheDocument()
  })


  it('allows selecting System theme', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    const systemThemeButton = await findByTestId('control-button-profile-menu-item-theme-system')

    // Should be clickable
    expect(systemThemeButton).toBeInTheDocument()
    fireEvent.click(systemThemeButton)

    expect(systemThemeButton).toBeInTheDocument()
  })


  it('shows correct icons for each theme option', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    const dayThemeItem = await findByTestId('control-button-profile-menu-item-theme-day')
    const nightThemeItem = await findByTestId('control-button-profile-menu-item-theme-night')
    const systemThemeItem = await findByTestId('control-button-profile-menu-item-theme-system')

    // Check for correct icons
    expect(within(dayThemeItem).getByTestId('WbSunnyOutlinedIcon')).toBeInTheDocument()
    expect(within(nightThemeItem).getByTestId('NightlightOutlinedIcon')).toBeInTheDocument()
    expect(within(systemThemeItem).getByTestId('SettingsBrightnessOutlinedIcon')).toBeInTheDocument()
  })


  it('theme defaults to system', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    const dayThemeItem = await findByTestId('control-button-profile-menu-item-theme-day')
    const nightThemeItem = await findByTestId('control-button-profile-menu-item-theme-night')
    const systemThemeItem = await findByTestId('control-button-profile-menu-item-theme-system')

    // Check if the checkmark is present for system and not for day or night
    expect(within(dayThemeItem).queryByTestId('CheckOutlinedIcon')).toBeNull()
    expect(within(nightThemeItem).queryByTestId('CheckOutlinedIcon')).toBeNull()
    expect(within(systemThemeItem).getByTestId('CheckOutlinedIcon')).toBeInTheDocument()
  })


  it('theme changes work', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    // Verify that the checkmark behavior suggests mutual exclusivity
    const dayThemeItem = await findByTestId('control-button-profile-menu-item-theme-day')
    const nightThemeItem = await findByTestId('control-button-profile-menu-item-theme-night')
    const systemThemeItem = await findByTestId('control-button-profile-menu-item-theme-system')

    act(() => dayThemeItem.click())
    expect(within(dayThemeItem).getByTestId('CheckOutlinedIcon')).toBeInTheDocument()
    expect(within(nightThemeItem).queryByTestId('CheckOutlinedIcon')).toBeNull()
    expect(within(systemThemeItem).queryByTestId('CheckOutlinedIcon')).toBeNull()

    act(() => nightThemeItem.click())
    expect(within(dayThemeItem).queryByTestId('CheckOutlinedIcon')).toBeNull()
    expect(within(nightThemeItem).getByTestId('CheckOutlinedIcon')).toBeInTheDocument()
    expect(within(systemThemeItem).queryByTestId('CheckOutlinedIcon')).toBeNull()

    act(() => systemThemeItem.click())
    expect(within(dayThemeItem).queryByTestId('CheckOutlinedIcon')).toBeNull()
    expect(within(nightThemeItem).queryByTestId('CheckOutlinedIcon')).toBeNull()
    expect(within(systemThemeItem).getByTestId('CheckOutlinedIcon')).toBeInTheDocument()
  })


  it('renders users avatar when logged in', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const {findByAltText} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const avatarImage = await findByAltText('Unit Testing')
    expect(avatarImage).toBeInTheDocument()
  })


  it('shows "Manage Subscription" for a paying (Pro) user', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)

    act(() => {
      useStore.getState().setAppMetadata({
        userEmail: 'pro@test.com',
        stripeCustomerId: 'cus_test_123',
        subscriptionStatus: 'sharePro',
      })
    })

    const {findByTestId, queryByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    expect(await findByTestId('manage-subscription')).toBeInTheDocument()
    expect(queryByTestId('upgrade-to-pro')).toBeNull()
  })


  it('shows "Upgrade to Pro" for an authenticated Free user', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)

    act(() => {
      useStore.getState().setAppMetadata({
        userEmail: 'free@test.com',
        stripeCustomerId: null,
        subscriptionStatus: 'free',
      })
    })

    const {findByTestId, queryByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    const usersMenu = await findByTestId('control-button-profile')
    fireEvent.click(usersMenu)

    expect(await findByTestId('upgrade-to-pro')).toBeInTheDocument()
    expect(queryByTestId('manage-subscription')).toBeNull()
  })


  // design/new/account-usage.md §"Opt-out": on by default, read from the
  // token's app_metadata, flipped through the account-usage function.
  describe('"Use my usage to improve Bldrs"', () => {
    beforeEach(() => {
      setUsageReportsPreference.mockReset()
      mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
      act(() => useStore.getState().setAppMetadata({subscriptionStatus: 'free'}))
    })

    it('is on by default, and off once the account turned it off', async () => {
      const {findByTestId, unmount} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      expect(await findByTestId('menu-usage-reports')).toHaveAttribute('aria-checked', 'true')
      unmount()
      act(() => useStore.getState().setAppMetadata({subscriptionStatus: 'free', usageReports: false}))
      const second = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await second.findByTestId('control-button-profile'))
      expect(await second.findByTestId('menu-usage-reports')).toHaveAttribute('aria-checked', 'false')
    })

    it('turns it off through the account-usage function', async () => {
      setUsageReportsPreference.mockImplementation((on) => {
        useStore.getState().setAppMetadata({...useStore.getState().appMetadata, usageReports: on})
        return Promise.resolve(true)
      })
      const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      fireEvent.click(await findByTestId('menu-usage-reports'))
      await waitFor(() => expect(setUsageReportsPreference).toHaveBeenCalledWith(false, {refreshToken: expect.any(Function)}))
      await waitFor(() => expect(useStore.getState().appMetadata.usageReports).toBe(false))
      expect(await findByTestId('menu-usage-reports')).toHaveAttribute('aria-checked', 'false')
    })

    it('says so when the save fails, and leaves it as it was', async () => {
      setUsageReportsPreference.mockResolvedValue(false)
      const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      fireEvent.click(await findByTestId('menu-usage-reports'))
      await waitFor(() => expect(useStore.getState().alert).toMatch(/Couldn't save your usage setting/))
      expect(await findByTestId('menu-usage-reports')).toHaveAttribute('aria-checked', 'true')
      act(() => useStore.getState().setAlert(null))
    })

    it('is not offered signed out', async () => {
      mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
      const {findByTestId, queryByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      await findByTestId('menu-open-login-dialog')
      expect(queryByTestId('menu-usage-reports')).toBeNull()
    })
  })


  // design/new/analytics-consent.md §"The visitor id": the opt-out from the
  // first-party visitor id, offered signed in or out.
  describe('"Count my visits"', () => {
    const savedGpc = Object.getOwnPropertyDescriptor(navigator, 'globalPrivacyControl')
    beforeEach(() => {
      localStorage.removeItem('bldrs.visitor')
      mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    })
    afterEach(() => {
      localStorage.removeItem('bldrs.visitor')
      if (savedGpc) {
        Object.defineProperty(navigator, 'globalPrivacyControl', savedGpc)
      } else {
        delete navigator.globalPrivacyControl
      }
    })

    it('is offered signed out, on by default; off deletes the id and remembers the choice', async () => {
      const msPerSecond = 1000
      localStorage.setItem('bldrs.visitor', `12345.${Math.floor(Date.now() / msPerSecond)}`)
      const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      const item = await findByTestId('menu-visit-counting')
      expect(item).toHaveTextContent('Count my visits')
      expect(item).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(item)
      expect(await findByTestId('menu-visit-counting')).toHaveAttribute('aria-checked', 'false')
      expect(localStorage.getItem('bldrs.visitor')).toBe('off')
      fireEvent.click(await findByTestId('menu-visit-counting'))
      expect(await findByTestId('menu-visit-counting')).toHaveAttribute('aria-checked', 'true')
      expect(localStorage.getItem('bldrs.visitor')).toBeNull()
    })

    it('follows a change made in another tab', async () => {
      const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      expect(await findByTestId('menu-visit-counting')).toHaveAttribute('aria-checked', 'true')
      // Another tab turns it off: localStorage changes, and this tab hears it.
      localStorage.setItem('bldrs.visitor', 'off')
      act(() => {
        window.dispatchEvent(new StorageEvent('storage', {key: 'bldrs.visitor', newValue: 'off'}))
      })
      expect(await findByTestId('menu-visit-counting')).toHaveAttribute('aria-checked', 'false')
    })

    it('is offered signed in too', async () => {
      mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
      const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      expect(await findByTestId('menu-visit-counting')).toHaveAttribute('aria-checked', 'true')
    })

    it('reads off, and can\'t be turned on, while the browser sends Global Privacy Control', async () => {
      Object.defineProperty(navigator, 'globalPrivacyControl', {value: true, configurable: true})
      const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      fireEvent.click(await findByTestId('control-button-profile'))
      const item = await findByTestId('menu-visit-counting')
      expect(item).toHaveAttribute('aria-checked', 'false')
      expect(item).toHaveAttribute('aria-disabled', 'true')
    })
  })


  it('sends "Upgrade to Pro" through goToSubscription as the profile entry point', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    act(() => {
      useStore.getState().setAppMetadata({userEmail: 'free@test.com', stripeCustomerId: null, subscriptionStatus: 'free'})
    })
    const {findByTestId} = render(<LoginMenu/>, {wrapper: RouteThemeCtx})
    fireEvent.click(await findByTestId('control-button-profile'))
    fireEvent.click(await findByTestId('upgrade-to-pro'))
    await waitFor(() => expect(goToSubscription).toHaveBeenCalledWith(
      expect.objectContaining({from: 'profile', userEmail: 'free@test.com', stripeCustomerId: null})))
  })


  // codex finding on #1912: BaseRoutes' fresh-claims pass runs once, at
  // boot, and sees the pending status that opens the reauth modal. The reauth
  // then completes through the popup → `refreshAuth` → this component's
  // storage handler, and that token is the only fresh look at the now-settled
  // status this page gets. Without reporting it, the marker survives and a
  // later lapse + resubscribe (unseen here) is suppressed.
  describe('refreshAuth after a popup sign-in reports the token as fresh', () => {
    const MARKER_KEY = 'bldrs.ga.reportedSubscriptionStatus:github|1'

    /**
     * An unsigned JWT the way Auth0 shapes it; jwtDecode reads, never verifies.
     *
     * @param {string} subscriptionStatus
     * @return {string}
     */
    function tokenWith(subscriptionStatus) {
      const base64url = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url')
      const payload = {'sub': 'github|1', 'https://bldrs.ai/app_metadata': {subscriptionStatus}}
      return `${base64url({alg: 'RS256', typ: 'JWT'})}.${base64url(payload)}.signature`
    }

    beforeEach(() => {
      localStorage.clear()
      _resetSubscriptionTrackingForTests()
      window.gtag = jest.fn()
      useStore.setState({accessToken: ''})
    })

    afterEach(() => {
      delete window.gtag
    })

    /** @return {number} subscription_started_client events sent so far */
    function startedCount() {
      return window.gtag.mock.calls.filter(([kind, name]) => kind === 'event' && name === 'subscription_started_client').length
    }

    /**
     * Boot (BaseRoutes' fresh pass reports the pending status), then complete
     * the popup sign-in: ProfileControl hears `refreshAuth` and reads
     * `tokenAfterPopup` from the SDK cache.
     *
     * @param {string} tokenAfterPopup
     */
    async function bootPendingThenPopup(tokenAfterPopup) {
      await trackSubscriptionFromToken(tokenWith('shareProPendingReauth'), {isFresh: true})
      expect(startedCount()).toBe(1)
      const getToken = jest.fn(() => Promise.resolve(tokenAfterPopup))
      mockedUseAuth0.mockReturnValue({...mockedUserLoggedIn, getAccessTokenSilently: getToken})
      render(<LoginMenu/>, {wrapper: RouteThemeCtx})
      act(() => {
        window.dispatchEvent(new StorageEvent('storage', {key: 'refreshAuth', newValue: 'true'}))
      })
      await waitFor(() => expect(useStore.getState().accessToken).toBe(tokenAfterPopup))
      // The existing call is untouched: still served from the SDK cache.
      expect(getToken).toHaveBeenCalledWith(expect.objectContaining({cacheMode: 'on'}))
    }

    it('a settled token clears the marker, so a later resubscribe counts again', async () => {
      await bootPendingThenPopup(tokenWith('sharePro'))
      await waitFor(() => expect(localStorage.getItem(MARKER_KEY)).toBeNull())
      // Lapse + resubscribe happen elsewhere; a later page load's fresh pass
      // sees shareProPendingReauth again.
      _resetSubscriptionTrackingForTests()
      expect(await trackSubscriptionFromToken(tokenWith('shareProPendingReauth'), {isFresh: true})).toBe(true)
      expect(startedCount()).toBe(2)
    })

    it('a still-pending token doesn\'t report the transition twice', async () => {
      await bootPendingThenPopup(tokenWith('shareProPendingReauth'))
      expect(localStorage.getItem(MARKER_KEY)).toBe('shareProPendingReauth')
      expect(startedCount()).toBe(1)
    })
  })
})
