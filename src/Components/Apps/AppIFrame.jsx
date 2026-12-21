import React, {ReactElement, useCallback, useEffect, useRef} from 'react'
import {Box} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {IFrameCommunicationChannel, THEME_DAY, THEME_NIGHT} from './AppsMessagesHandler'
import {appTitle} from './appInfo'


/**
 * An app's frame and its bridge to the viewer (AppsMessagesHandler.js).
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
  const channelRef = useRef(null)
  const themeMode = useTheme().palette.mode === 'dark' ? THEME_NIGHT : THEME_DAY
  // Read by the frame's load listener, which outlives the render that
  // attached it.
  const themeModeRef = useRef(themeMode)
  themeModeRef.current = themeMode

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
      channelRef.current = new IFrameCommunicationChannel(
        elt, itemJson.permissions, themeModeRef.current, itemJson.appName)
    })
  }, [itemJson.permissions, itemJson.appName])

  useEffect(() => {
    channelRef.current?.setTheme(themeMode)
  }, [themeMode])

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
        title={appTitle(itemJson)}
        src={itemJson.action}
        width='100%'
        height='100%'
        style={{border: 0, display: 'block'}}
      />
    </Box>
  )
}
