import React, {ReactElement, useEffect, useState} from 'react'
import {
  Avatar,
  Menu,
  MenuItem,
  Typography,
  Divider,
} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {captureException} from '@sentry/react'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import {AUTH_STEPS} from '../../Auth0/authFailureCodes'
import {openAuthPopup} from '../../Auth0/authPopup'
import {abandonGateLogin, startLogin} from '../../Auth0/gateLogin'
import {endSessionLogoutOptions} from '../../Auth0/logoutOptions'
import {reportAuthFailure} from '../../Auth0/reportAuthFailure'
import {getRenderMode, setRenderMode as saveRenderMode} from '../../privacy/preferences'
import {trackSubscriptionFromToken} from '../../app/subscriptionTracking'
import {setUsageReportsPreference, usageReportsEnabled} from '../../app/accountUsage'
import {VISITOR_KEY, hasGlobalPrivacyControl, isVisitorCountingOn, setVisitorCounting} from '../../privacy/visitorId'
import useStore from '../../store/useStore'
import {Themes} from '../../theme/Theme'
import {assertDefinedBoolean} from '../../utils/assert'
import {isLookOn} from '../../model/lookMode'
import {LOOKS, DEFAULT_LOOK} from '../../model/looks'
import {TooltipIconButton} from '../Buttons'
import LoginDialog from './LoginDialog'
import ManageProfile from './ManageProfile'
import {goToSubscription} from './subscriptionNav'
import {
  AccountBoxOutlined as AccountBoxOutlinedIcon,
  AccountCircleOutlined,
  GitHub as GitHubIcon,
  InfoOutlined as InfoOutlinedIcon,
  LoginOutlined as LoginOutlinedIcon,
  LogoutOutlined as LogoutOutlinedIcon,
  NightlightOutlined as NightlightOutlinedIcon,
  WbSunnyOutlined as WbSunnyOutlinedIcon,
  SettingsBrightnessOutlined as SettingsBrightnessOutlinedIcon,
  CheckOutlined as CheckOutlinedIcon,
  GradientOutlined as GradientOutlinedIcon,
  FlareOutlined as FlareOutlinedIcon,
  PaymentOutlined,
  CleaningServicesOutlined as CleaningServicesOutlinedIcon,
  InsightsOutlined as InsightsOutlinedIcon,
  QueryStatsOutlined as QueryStatsOutlinedIcon,
} from '@mui/icons-material'
import {cacheClearSkippedAlert} from '../../OPFS/messages'
import {clearOPFSCache} from '../../OPFS/utils'
import {getEngineHost} from '../../engine/EngineHost'
import {clearRecentFilesBySource} from '../../connections/persistence'
import {reloadAfterCacheClear} from '../../app/navigate'


/**
 * ProfileControl contains the option to log in/log out and theme control
 *
 * @return {ReactElement}
 */
export default function ProfileControl() {
  const isGoogleEnabled = useStore((state) => state.isGoogleEnabled)
  const appMetadata = useStore((state) => state.appMetadata)
  const setAccessToken = useStore((state) => state.setAccessToken)
  const viewer = useStore((state) => state.viewer)
  const appPrefix = useStore((state) => state.appPrefix)
  const setAlert = useStore((state) => state.setAlert)
  // The §6e Neutral/Flat render toggle only appears when the look system is
  // on (`isLookOn()`, the default); with `?feature=disableLook` there's no
  // look to switch.
  const isLookEnabled = isLookOn()

  const {
    getAccessTokenSilently,
    isAuthenticated,
    loginWithRedirect,
    logout,
    user,
  } = useAuth0()
  const theme = useTheme()

  const isLoginVisible = useStore((state) => state.isLoginVisible)
  const setIsLoginVisible = useStore((state) => state.setIsLoginVisible)
  const [isDay, setIsDay] = useState(theme.palette.mode === 'light')
  const [renderMode, setRenderModeState] = useState(getRenderMode() ?? DEFAULT_LOOK)
  const [isManageProfileOpen, setIsManageProfileOpen] = useState(false)
  const [anchorEl, setAnchorEl] = useState(null)
  const isMenuVisible = Boolean(anchorEl)
  const userEmail = appMetadata?.userEmail || ''
  const stripeCustomerId = appMetadata?.stripeCustomerId || null

  const onManageProfileClick = () => setIsManageProfileOpen(true)

  // "Use my usage to improve Bldrs" (design/new/account-usage.md §"Opt-out"):
  // on unless turned off, stored on the Auth0 user. While the save is in
  // flight the item is disabled, so a double click can't race two writes.
  const isUsageReportsOn = usageReportsEnabled(appMetadata)
  const [isSavingUsageReports, setIsSavingUsageReports] = useState(false)
  const onUsageReportsClick = async () => {
    setIsSavingUsageReports(true)
    const saved = await setUsageReportsPreference(!isUsageReportsOn, {
      refreshToken: () => getAccessTokenSilently({
        authorizationParams: {audience: 'https://api.github.com/', scope: 'openid profile email offline_access'},
        cacheMode: 'off',
        useRefreshTokens: true,
      }),
    })
    setIsSavingUsageReports(false)
    if (!saved) {
      setAlert('Couldn\'t save your usage setting. Please try again.')
    }
  }


  // "Count my visits" (design/new/analytics-consent.md §"The visitor id"):
  // the opt-out from the first-party visitor id, for everyone, signed in or
  // not. Off deletes the id; Global Privacy Control reads as off and can't be
  // turned on here, since the browser is asking for it.
  const [isVisitCountingOn, setIsVisitCountingOn] = useState(() => isVisitorCountingOn())
  const isGpc = hasGlobalPrivacyControl()
  const onVisitCountingClick = () => {
    if (!setVisitorCounting(!isVisitCountingOn)) {
      setAlert('Couldn\'t save this setting: this browser isn\'t keeping site data.')
    }
    setIsVisitCountingOn(isVisitorCountingOn())
  }
  // Another tab of ours can change the setting; follow it, so the checkbox
  // shows what the reports here will do (codex on #2414). `key` is null when
  // that tab cleared all of localStorage.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key === VISITOR_KEY || event.key === null) {
        setIsVisitCountingOn(isVisitorCountingOn())
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])


  useEffect(() => {
    /**
     * @param {Event} event - The storage event
     */
    function handleStorageEvent(event) {
      if (event.key === 'refreshAuth' && event.newValue === 'true') {
        getAccessTokenSilently({
          authorizationParams: {
            audience: 'https://api.github.com/',
            scope: 'openid profile email offline_access',
          },
          cacheMode: 'on',
          useRefreshTokens: true,
        })
          .then((token) => {
            localStorage.removeItem('refreshAuth')
            setAccessToken(token)
            // Every popup sign-in ends here — the reauth modal's included
            // (BaseRoutes opens /popup-auth; PopupCallback sets refreshAuth).
            // This token counts as FRESH for the subscription tracker even
            // though it's read with cacheMode:'on': the popup shares the
            // SDK's localstorage cache and, with the provider's default
            // audience + this same scope, has just written its newly minted
            // token under this exact cache key, so the claims are
            // app_metadata as of the sign-in. That matters after a reauth:
            // the now-settled status clears the tracker's marker, so a later
            // lapse + resubscribe this browser never saw still counts.
            // BaseRoutes' own fresh pass ran once at boot, before the reauth,
            // and won't run again until a full page load.
            // Like the popup `login` edge (useLoginTracking.js), this only
            // happens where ProfileControl is mounted to hear the storage
            // event; elsewhere the reset waits for the next full page load.
            trackSubscriptionFromToken(token, {isFresh: true})
          })
          .catch((error) => {
            console.error('Error refreshing token:', error)
            reportAuthFailure(AUTH_STEPS.POPUP_COMPLETE, error)
          })
      }
    }
    window.addEventListener('storage', handleStorageEvent)
    return () => window.removeEventListener('storage', handleStorageEvent)
  }, [getAccessTokenSilently, setAccessToken])

  const onCloseMenu = () => setAnchorEl(null)


  /**
   * Switch the §6e render look: update the checkmark, persist the choice
   * (cookie), and apply it live to the current viewer. No reload needed.
   *
   * @param {string} mode a LOOKS key ('neutral' | 'flat')
   */
  const onSelectRenderMode = (mode) => {
    setRenderModeState(mode)
    saveRenderMode(mode)
    viewer?.applyLook?.(mode)
    onCloseMenu()
  }

  const handleLogin = (connection) => {
    if (useMock) {
      loginWithRedirect(connection)
    } else {
      openAuthPopup(`/popup-auth?connection=${connection}`, {connection})
    }
  }

  const onLoginClick = (connection) => {
    handleLogin(connection)
    setIsLoginVisible(false)
    onCloseMenu()
  }

  // A real sign-out: the SDK clears its cache, then navigates to Auth0's
  // /v2/logout, which ends the server session and comes back to the origin
  // (Auth0/logoutOptions.js). No `openUrl` override: one that only reloaded
  // the origin used to swallow that visit and leave the session alive, so the
  // next sign-in skipped the credentials prompt (Share#1923). The page lands
  // signed out, which is where useLoginTracking and useSignedOutDriveCleanup
  // do their sign-out work.
  const onLogoutClick = () => {
    logout(endSessionLogoutOptions())
    onCloseMenu()
  }


  const onSubscriptionClick = async () => {
    onCloseMenu()
    await goToSubscription({stripeCustomerId, userEmail, isDay, getAccessTokenSilently, useMock, from: 'profile'})
  }


  useEffect(() => {
    setIsDay(theme.palette.mode === 'light')
  }, [theme.palette.mode])

  assertDefinedBoolean(isLoginVisible)

  return (
    <>
      <TooltipIconButton
        title='Profile'
        onClick={(event) => setAnchorEl(event.currentTarget)}
        icon={
          isAuthenticated ?
            <Avatar alt={user?.name} src={user?.picture} data-testid='control-button-profile-icon-authenticated'/> :
            <AccountBoxOutlinedIcon/>
        }
        variant='control'
        placement='bottom'
        dataTestId='control-button-profile'
      />

      <Menu
        elevation={1}
        anchorEl={anchorEl}
        open={isMenuVisible}
        onClose={onCloseMenu}
        anchorOrigin={{vertical: 'top', horizontal: 'left'}}
        transformOrigin={{vertical: 'top', horizontal: 'right'}}
        sx={{transform: 'translateX(-1em)'}}
      >
        {!isAuthenticated && (
          <MenuItem
            onClick={() => {
              // A sign-in started here is not a gate's (Auth0/gateLogin.js).
              startLogin()
              setIsLoginVisible(true)
              onCloseMenu()
            }}
            data-testid='menu-open-login-dialog'
          >
            <LoginOutlinedIcon className='icon-share'/>
            <Typography>Log in</Typography>
          </MenuItem>
        )}

        {isAuthenticated && (
          <MenuItem onClick={onLogoutClick} data-testid='menu-open-logout-dialog'>
            <LogoutOutlinedIcon className='icon-share'/>
            <Typography>Log out</Typography>
          </MenuItem>
        )}

        {isAuthenticated && (
          <MenuItem onClick={onManageProfileClick} data-testid='manage-profile'>
            <AccountCircleOutlined/>
            <Typography>Manage Profile</Typography>
          </MenuItem>
        )}

        {isAuthenticated && (
          <MenuItem onClick={onSubscriptionClick} data-testid={stripeCustomerId ? 'manage-subscription' : 'upgrade-to-pro'}>
            <PaymentOutlined/>
            <Typography>
              {stripeCustomerId ? 'Manage Subscription' : 'Upgrade to Pro'}
            </Typography>
          </MenuItem>
        )}

        {isAuthenticated && (
          <MenuItem
            onClick={onUsageReportsClick}
            disabled={isSavingUsageReports}
            role='menuitemcheckbox'
            aria-checked={isUsageReportsOn}
            data-testid='menu-usage-reports'
          >
            <InsightsOutlinedIcon/>
            <Typography>Use my usage to improve Bldrs</Typography>
            {isUsageReportsOn && <CheckOutlinedIcon sx={{marginLeft: 'auto'}}/>}
          </MenuItem>
        )}

        <MenuItem
          onClick={onVisitCountingClick}
          disabled={isGpc}
          role='menuitemcheckbox'
          aria-checked={isVisitCountingOn}
          data-testid='menu-visit-counting'
        >
          <QueryStatsOutlinedIcon/>
          <Typography>Count my visits</Typography>
          {isVisitCountingOn && <CheckOutlinedIcon sx={{marginLeft: 'auto'}}/>}
        </MenuItem>

        <ManageProfile
          isDialogDisplayed={isManageProfileOpen}
          setIsDialogDisplayed={(isDisplayed) => setIsManageProfileOpen(isDisplayed)}
        />

        <MenuItem onClick={() => window.open('https://github.com/signup', '_blank')}>
          <GitHubIcon/>
          <Typography>Join GitHub</Typography>
        </MenuItem>
        <MenuItem onClick={() => window.open('https://github.com/bldrs-ai/Share/wiki', '_blank')}>
          <InfoOutlinedIcon/>
          <Typography>Bldrs Wiki</Typography>
        </MenuItem>

        <Divider/>

        {/* Theme menu items */}
        <MenuItem
          onClick={() => {
            theme.setTheme(Themes.System)
            onCloseMenu()
          }}
          role='menuitemradio'
          aria-checked={theme.isSystemMode}
          data-testid='control-button-profile-menu-item-theme-system'
        >
          <SettingsBrightnessOutlinedIcon/>
          <Typography>Use system theme</Typography>
          {theme.isSystemMode && <CheckOutlinedIcon sx={{marginLeft: 'auto'}}/>}
        </MenuItem>
        <MenuItem
          onClick={() => {
            theme.setTheme(Themes.Day)
            onCloseMenu()
          }}
          role='menuitemradio'
          aria-checked={!theme.isSystemMode && isDay}
          data-testid='control-button-profile-menu-item-theme-day'
        >
          <WbSunnyOutlinedIcon/>
          <Typography>Day theme</Typography>
          {!theme.isSystemMode && isDay && <CheckOutlinedIcon sx={{marginLeft: 'auto'}}/>}
        </MenuItem>
        <MenuItem
          onClick={() => {
            theme.setTheme(Themes.Night)
            onCloseMenu()
          }}
          role='menuitemradio'
          aria-checked={!theme.isSystemMode && !isDay}
          data-testid='control-button-profile-menu-item-theme-night'
        >
          <NightlightOutlinedIcon/>
          <Typography>Night theme</Typography>
          {!theme.isSystemMode && !isDay && <CheckOutlinedIcon sx={{marginLeft: 'auto'}}/>}
        </MenuItem>
        {/* End of theme menu items */}

        <Divider/>

        {/* Render-mode menu items (§6e looks) — gated on ?feature=look, the
            flag the whole §6e render sits behind. Items gated individually (no
            Fragment) so MUI Menu can clone each for keyboard nav. */}
        {isLookEnabled && (
          <MenuItem
            onClick={() => onSelectRenderMode('neutral')}
            role='menuitemradio'
            aria-checked={renderMode === 'neutral'}
            data-testid='control-button-profile-menu-item-rendermode-neutral'
          >
            <GradientOutlinedIcon/>
            <Typography>{LOOKS.neutral.label} render</Typography>
            {renderMode === 'neutral' && <CheckOutlinedIcon sx={{marginLeft: 'auto'}}/>}
          </MenuItem>
        )}
        {isLookEnabled && (
          <MenuItem
            onClick={() => onSelectRenderMode('flat')}
            role='menuitemradio'
            aria-checked={renderMode === 'flat'}
            data-testid='control-button-profile-menu-item-rendermode-flat'
          >
            <FlareOutlinedIcon/>
            <Typography>{LOOKS.flat.label} render</Typography>
            {renderMode === 'flat' && <CheckOutlinedIcon sx={{marginLeft: 'auto'}}/>}
          </MenuItem>
        )}
        {isLookEnabled && <Divider/>}

        <MenuItem
          onClick={async () => {
            onCloseMenu()
            let reloadNow = true
            try {
              const skipped = await clearLocalCacheReleasingEngines()
              if (skipped.length === 0) {
                // Uploads exist only in OPFS, so their recents now point at
                // nothing. Only on a full clear: what survived (and any
                // upload in it) keeps its recent, and the startup sweep
                // (pruneLocalRecents.js) drops the recents that lost theirs.
                clearRecentFilesBySource('local')
              } else {
                // Held by an engine in another tab. Said, not reloaded over
                // as if the clear had worked: the reload waits for the user.
                reloadNow = false
                setAlert(cacheClearSkippedAlert(skipped.length, () => reloadAfterCacheClear(appPrefix)))
              }
            } catch (err) {
              console.error('Clear OPFS cache failed (reloading anyway)', err)
              captureException(err)
            } finally {
              // On a temporary (uploaded) model the just-cleared OPFS was the
              // only copy, so reloading the same URL would error; go to the
              // home model instead. Normal models just reload from source.
              if (reloadNow) {
                reloadAfterCacheClear(appPrefix)
              }
            }
          }}
          data-testid='clear-local-cache'
        >
          <CleaningServicesOutlinedIcon/>
          <Typography>Clear Local Cache</Typography>
        </MenuItem>
      </Menu>

      <LoginDialog
        isDialogDisplayed={isLoginVisible}
        setIsDialogDisplayed={(isDisplayed) => {
          // Only a dismissal comes through here (onLoginClick closes the
          // dialog itself), so a gate's pending sign-in is abandoned:
          // neither its `login` attribution nor its return-to may carry
          // over to a later, unrelated sign-in (Auth0/gateLogin.js).
          if (!isDisplayed) {
            abandonGateLogin()
          }
          setIsLoginVisible(isDisplayed)
        }}
        onLogin={onLoginClick}
        isGoogleEnabled={isGoogleEnabled}
      />
    </>
  )
}


export const useMock = process.env.OAUTH2_CLIENT_ID === 'cypresstestaudience'


/**
 * How long to wait before clearing again what the first pass skipped. An
 * engine still opening when the cache is cleared is terminated, not closed
 * politely (EngineHost#closeAll), and the browser lets its sync access
 * handle's lock go a little after terminate() returns.
 */
export const CACHE_CLEAR_RETRY_MS = 500


/**
 * Clear the local (OPFS) cache with the engines released first: an engine
 * worker reading its model through an OPFS sync access handle holds that
 * entry locked against removal (engine-worker.md §7 step 4). The engine host
 * closes them (`closeAll`), and the clear itself waits at the host's entry gate
 * for any still closing (OPFS/entryGate.js). What the first pass skips is
 * cleared again once, after CACHE_CLEAR_RETRY_MS.
 *
 * @return {Promise<Array<string>>} OPFS paths still left behind
 */
export async function clearLocalCacheReleasingEngines() {
  await getEngineHost().closeAll()
  const skipped = await clearOPFSCache()
  if (skipped.length === 0) {
    return skipped
  }
  await new Promise((resolve) => setTimeout(resolve, CACHE_CLEAR_RETRY_MS))
  return await clearOPFSCache()
}

