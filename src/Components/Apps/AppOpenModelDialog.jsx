import React, {ReactElement, useRef} from 'react'
import {Typography} from '@mui/material'
import useStore from '../../store/useStore'
import Dialog from '../Dialog'
import {appTitle} from './appInfo'
import {answerReplaceRequest} from './openModelGate'


/**
 * Asks before an app's model replaces the open one (openModelGate.js).
 * Mounted once for the page (Share.jsx), over either shell. Closing it, by
 * the X, Escape or the backdrop, is a no.
 *
 * @return {ReactElement}
 */
export default function AppOpenModelDialog() {
  const appName = useStore((state) => state.appOpenRequest?.appName ?? null)
  const app = useStore((state) => state.runningApps.find((a) => a.appName === appName))
  // Kept for the closing transition, after the question is gone.
  const titleRef = useRef('')
  if (appName) {
    titleRef.current = app ? appTitle(app) : appName
  }
  return (
    <Dialog
      headerText='Replace the open model?'
      isDialogDisplayed={appName !== null}
      setIsDialogDisplayed={() => answerReplaceRequest(false)}
      actionTitle='Replace'
      actionCb={() => answerReplaceRequest(true)}
    >
      <Typography>{titleRef.current} wants to open its model in the viewer.</Typography>
    </Dialog>
  )
}
