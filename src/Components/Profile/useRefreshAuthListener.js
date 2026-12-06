import {useEffect} from 'react'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import {AUTH_STEPS} from '../../Auth0/authFailureCodes'
import {reportAuthFailure} from '../../Auth0/reportAuthFailure'
import {trackSubscriptionFromToken} from '../../app/subscriptionTracking'
import useStore from '../../store/useStore'


/**
 * The page's only listener for a popup sign-in finishing: the popup sets
 * `refreshAuth` in localStorage (PopupCallback) and closes, and this takes
 * the token it minted from the SDK cache into the store. Every popup
 * sign-in, the anonymous-limit dialog's and the reauth modal's included,
 * ends here.
 *
 * A hook so a shell without ProfileControl keeps it: the new shell
 * (`?feature=shell2`, design/new/interface-shell.md Slice 1) mounts it
 * through ShellMounts. Moved here unchanged from ProfileControl.
 */
export default function useRefreshAuthListener() {
  const setAccessToken = useStore((state) => state.setAccessToken)
  const {getAccessTokenSilently} = useAuth0()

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
            // happens where a caller of this hook (ProfileControl, and the
            // new shell's ShellMounts) is mounted to hear the storage event;
            // elsewhere the reset waits for the next full page load.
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
}
