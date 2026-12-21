import React, {ReactElement, useCallback, useEffect, useRef} from 'react'
import {Box} from '@mui/material'
import {IFrameCommunicationChannel} from './AppsMessagesHandler'
import {isCrossOriginApp} from './toolbenchManifest'


// What an app on another origin (a toolbench app) is allowed. Anything not
// listed is denied, so each token is a decision:
// - allow-scripts: the app is a script-driven page.
// - allow-same-origin: lets the app keep its OWN origin (its storage, and
//   fetches of its own assets that need it). It is safe only because the app
//   is cross-origin to Share, so this never gives it Share's origin; without
//   it the frame's origin is opaque and the bridge could not check it.
// - allow-downloads: apps export what they make (an STL, a CSV).
// Left out on purpose: top navigation (an app must not redirect Share's
// page), popups (none needed yet; add allow-popups when one is), forms,
// modals, pointer lock, and the rest.
export const APP_SANDBOX = 'allow-scripts allow-same-origin allow-downloads'


/**
 * An app's frame. An app on another origin runs sandboxed (APP_SANDBOX); a
 * built-in app served by Share itself is unchanged, since a sandbox with
 * allow-same-origin would add nothing there and one without would break it.
 *
 * @property {object} itemJson App description json
 * @return {ReactElement}
 */
export default function AppIFrame({itemJson}) {
  const channelRef = useRef(null)

  const appFrameRef = useCallback((elt) => {
    // Dispose any prior channel before creating a new one or before
    // the iframe element detaches.
    if (channelRef.current) {
      channelRef.current.dispose()
      channelRef.current = null
    }
    if (!elt) {
      return
    }
    elt.addEventListener('load', () => {
      if (channelRef.current) {
        channelRef.current.dispose()
      }
      channelRef.current = new IFrameCommunicationChannel(elt)
    })
  }, [])

  useEffect(() => {
    return () => {
      if (channelRef.current) {
        channelRef.current.dispose()
        channelRef.current = null
      }
    }
  }, [])

  return (
    <Box sx={{
      display: 'flex',
      flexDirection: 'row',
      alignItems: 'center',
      width: '100%',
      height: '100%',
    }}
    >
      <iframe
        ref={appFrameRef}
        title={itemJson.appName}
        src={itemJson.action}
        sandbox={isCrossOriginApp(itemJson.action) ? APP_SANDBOX : undefined}
        width='100%'
        height='100%'
      />
    </Box>
  )
}
