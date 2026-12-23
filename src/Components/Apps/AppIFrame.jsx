import React, {ReactElement, useCallback, useEffect, useRef} from 'react'
import {Box} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {IFrameCommunicationChannel, THEME_DAY, THEME_NIGHT} from './AppsMessagesHandler'
import {bridgeAppFrame} from './appFrameBridge'
import {appTitle} from './appInfo'
import {revokeApp} from './openModelGate'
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
 * An app's frame and its bridge to the viewer (AppsMessagesHandler.js). An
 * app on another origin, built into the registry or from a toolbench, runs
 * sandboxed (APP_SANDBOX); a built-in app served by Share itself is
 * unchanged, since a sandbox with allow-same-origin would add nothing there
 * and one without would break it. The bridge lasts only while the frame
 * shows the page Share put there (appFrameBridge.js).
 *
 * The app is told Share's theme, day or night, when its channel opens and
 * again whenever the theme changes, so its page can match the drawer it is
 * shown in (design/new/app-packaging.md §"Theme"). Following it is the
 * app's choice: the message is information, not a style applied from here.
 *
 * The app is also handed the state it last reported, and what it reports
 * rides the `apps` link (§"An app's link"), so a copied link reopens the
 * app where it was.
 *
 * The frame has no border of its own: what holds it (AppPanel, the new
 * shell's AppFrames) draws the edge.
 *
 * @property {object} itemJson App description json
 * @return {ReactElement}
 */
export default function AppIFrame({itemJson}) {
  const bridgeRef = useRef(null)
  const themeMode = useTheme().palette.mode === 'dark' ? THEME_NIGHT : THEME_DAY
  // Read when the frame loads, after the render that attached the listener.
  const openRef = useRef(null)
  openRef.current = (elt) => new IFrameCommunicationChannel(
    elt, itemJson.permissions, themeMode, itemJson.appName)
  const appNameRef = useRef(itemJson.appName)
  appNameRef.current = itemJson.appName

  // One identity for the element's life: a new ref callback would attach a
  // second load listener, which would read the first load as a navigation.
  const appFrameRef = useCallback((elt) => {
    bridgeRef.current?.dispose()
    bridgeRef.current = elt && bridgeAppFrame(elt, {
      open: () => openRef.current(elt),
      onNavigated: () => revokeApp(appNameRef.current),
    })
  }, [])

  useEffect(() => {
    bridgeRef.current?.channel()?.setTheme(themeMode)
  }, [themeMode])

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
        title={appTitle(itemJson)}
        src={itemJson.action}
        sandbox={isCrossOriginApp(itemJson.action) ? APP_SANDBOX : undefined}
        width='100%'
        height='100%'
        style={{border: 0, display: 'block'}}
      />
    </Box>
  )
}
