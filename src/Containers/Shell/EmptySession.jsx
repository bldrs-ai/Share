import React, {ReactElement, useEffect, useRef, useSyncExternalStore} from 'react'
import {useNavigate} from 'react-router-dom'
import {Box, Stack, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {assistCurrentSession, joinEmptyAssistSession, submitTurn} from '../../Components/Bot/assistForward'
import {assistEmptySessionList} from '../../Components/Bot/assistEmptySessions'
import {isEmptyAssistSessionKey} from '../../Components/Bot/assistSessionKey'
import {useIsMobile} from '../../Components/Hooks'
import {navigateToModel} from '../../app/navigate'
import useQuota from '../../hooks/useQuota'
import modelIdentity from '../../routes/modelIdentity'
import modelKeyOfPath from '../../routes/modelKeyOfPath'
import {LANDING_OFF} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {openChat} from './ChatPanel'
import {LANDING_MODEL_STRENGTH, LandingSamples, PromptBox, landingSamplePath, useModelDrop, veilSx} from './Landing'
import {barHeights} from './shellLayout'


/**
 * A session with no model, on screen (design/new/interface-shell.md
 * "Follow-up Z", #2551; the owner, 2026-12-08): the Sessions drawer's New,
 * a project's New session, or a model's New session while that model is
 * still opening. Drawn in main between the bars, over the canvas, with the
 * landing page's own prompt box and ways to open a model (Landing.jsx's
 * PromptBox, LandingSamples and useModelDrop, not copies): the "+", GitHub
 * and Drive open the Open dialog on their tabs, a sample card opens its
 * model, and a file dropped on it opens. The first model opened joins the
 * session (assistForward.js), and the view goes as soon as one is on its
 * way (`joinRoute`), so the workspace's own load report shows the load.
 *
 * Whatever model was on screen stays loaded behind the veil, as the landing
 * page keeps the home model under its own. It is a backdrop only: it is not
 * the session's, never joins it on its own, and is not recorded again.
 *
 * A prompt sent from the box goes to submitTurn, the seam the landing
 * page's prompt and the chat's composer go through; with no model it is
 * held there, kept in the chat as the first bubble with a line asking for
 * a model (the bld chip opens it), and sent once the first model is ready.
 * The chat isn't opened while it is held: on a desktop it floats over the
 * left of this view and on a phone it is a sheet, either way over the ways
 * to open a model, so the view says the message is held instead. Once the
 * model has joined and the message goes, the chat opens to show it
 * (`heldSends`), as the landing page's prompt opens it.
 *
 * Not drawn while the landing page is: that page is the bare root's.
 *
 * @return {ReactElement|null}
 */
export default function EmptySession() {
  const current = useSyncExternalStore(assistCurrentSession.subscribe, assistCurrentSession.get)
  const heldSendsRef = useRef(current.heldSends)
  useEffect(() => {
    if (current.heldSends !== heldSendsRef.current) {
      heldSendsRef.current = current.heldSends
      openChat({focus: false})
    }
  }, [current.heldSends])
  const empties = useSyncExternalStore(assistEmptySessionList.subscribe, assistEmptySessionList.get)
  const isLandingOff = useStore((state) => state.landingStage === LANDING_OFF)
  const entry = isEmptyAssistSessionKey(current.key) ? empties.find((e) => e.key === current.key) : null
  if (!entry || entry.joinRoute !== null || !isLandingOff) {
    return null
  }
  return <EmptySessionView entry={entry}/>
}


/** The column's width: the landing page's. */
const COLUMN_WIDTH = 600
const TITLE_SIZE_DESKTOP = 24
const TITLE_SIZE_PHONE = 20


/**
 * @property {object} entry Its assistEmptySessions.js entry
 * @return {ReactElement}
 */
function EmptySessionView({entry}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const navigate = useNavigate()
  const {record} = useQuota()
  const drop = useModelDrop()
  const bars = barHeights(isMobile)
  const onPrompt = (text) => {
    void submitTurn(text)
  }
  // As the landing page's cards, but at once (no veil to close first). A
  // sample that is the model already behind the view changes no route, so
  // nothing would see it opened: it joins here instead.
  const onSample = (sample) => {
    const path = landingSamplePath(sample)
    record(path.split('#')[0])
    const {modelPath} = useStore.getState()
    let isOnScreen = false
    try {
      isOnScreen = modelPath !== null && modelKeyOfPath(path.split('#')[0]) === modelIdentity(modelPath)
    } catch {
      isOnScreen = false
    }
    if (isOnScreen) {
      joinEmptyAssistSession()
    } else {
      navigateToModel({pathname: path}, navigate)
    }
  }
  return (
    <Box
      {...drop.handlers}
      sx={{
        position: 'absolute',
        top: bars.top,
        bottom: bars.bottom,
        left: 0,
        right: 0,
        // Main lets the pointer through to the canvas; this takes it.
        pointerEvents: 'auto',
        isolation: 'isolate',
        overflowX: 'hidden',
        overflowY: 'auto',
        color: theme.palette.text.primary,
      }}
      role='region'
      aria-label='New session'
      data-testid='EmptySession'
    >
      <Box aria-hidden sx={{position: 'absolute', ...veilSx(theme, 1 - LANDING_MODEL_STRENGTH)}}/>
      <Stack
        alignItems='center'
        sx={{
          width: '100%',
          maxWidth: COLUMN_WIDTH,
          mx: 'auto',
          px: 2,
          py: isMobile ? 2 : 4,
          boxSizing: 'border-box',
        }}
      >
        <Typography component='h2' sx={{fontSize: isMobile ? TITLE_SIZE_PHONE : TITLE_SIZE_DESKTOP, fontWeight: 400, mb: 0.5}}>
          New session
        </Typography>
        <Typography sx={{fontSize: 14, mb: 2, textAlign: 'center'}} color='text.secondary'>
          Open a model to start. What you ask is sent once it is open.
        </Typography>
        <PromptBox
          isDragActive={drop.isDragActive}
          onPrompt={onPrompt}
          isDemoOn={false}
          isFocusedOnMount={!isMobile}
          clearsOnPrompt
        />
        {entry.heldPrompt !== null && (
          <Typography sx={{fontSize: 13, mt: 1, alignSelf: 'flex-start'}} color='text.secondary' data-testid='EmptySession-Held'>
            Your message is held until you open a model.
          </Typography>
        )}
        <LandingSamples onSample={onSample}/>
      </Stack>
    </Box>
  )
}
