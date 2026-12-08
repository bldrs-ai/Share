import React, {ReactElement, useCallback, useEffect, useRef, useState} from 'react'
import {useLocation, useNavigate} from 'react-router-dom'
import {Badge, Box, Button, ButtonBase, CircularProgress, Link, Stack, Typography} from '@mui/material'
import {alpha, useTheme} from '@mui/material/styles'
import {
  Add as AddIcon,
  GitHub as GitHubIcon,
  MailOutline as MailIcon,
  X as XIcon,
} from '@mui/icons-material'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import {attachAssistSession, submitTurn} from '../../Components/Bot/assistForward'
import {assistScope} from '../../Components/Bot/assistSessionKey'
import {useIsMobile} from '../../Components/Hooks'
import {LogoB} from '../../Components/Logo/Logo'
import {SAMPLE_MODELS, thumbnailUrl} from '../../Components/Open/sampleModelRoster'
import {handleDragLeave, handleDragOverOrEnter, handleFileDrop} from '../../app/dragAndDrop'
import {defaultModelPathname, navigateToModel} from '../../app/navigate'
import useExistInFeature from '../../hooks/useExistInFeature'
import useQuota from '../../hooks/useQuota'
import modelIdentity from '../../routes/modelIdentity'
import {LANDING_COVERING, LANDING_LEAVING, LANDING_OFF, LANDING_SHOWN} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {DIVE_MS, startLandingSweep} from './landingSweep'
import {useTypedDemo} from './landingTypedDemo'


/**
 * The new shell's landing page (`?feature=shell2`; design/new/
 * interface-shell.md §2.9), shown over the canvas when the page is opened
 * at the bare root. The home model is loaded under it as on any visit; the
 * page only veils it, sweeps the camera over it and hides the shell's
 * chrome (ShellRoot), so leaving is a fade and not a load:
 *
 * - a sample, a dropped file or anything the Open dialog opens changes the
 *   route, and the route leaving the home model is what dismisses the page.
 *   The page's viewer is the workspace's (one viewer per page, open-t200),
 *   so the swap of models happens in place: the veil closes over the canvas
 *   (`covering`), stays closed while the next model loads, and lifts once
 *   that model has put something on screen (`leaving`);
 * - a prompt sent from the box keeps the home model as the working model:
 *   the chat opens, the turn is sent as its own composer would send it, and
 *   the veil lifts at once.
 *
 * As the veil closes the prompt box moves to where the bld chip is; as it
 * lifts the shell's chrome fades in and the Sessions drawer opens (a
 * desktop only: the phone's drawer is the whole screen and would hide the
 * model that was just opened).
 *
 * @return {ReactElement|null}
 */
export default function Landing() {
  const stage = useStore((state) => state.landingStage)
  if (stage === LANDING_OFF) {
    return null
  }
  return <LandingPage stage={stage}/>
}


/** The move to the bld chip (the mocks' 0.52s). */
const TWEEN_MS = 520


/** The veil lifting off the model. */
const REVEAL_MS = 700


/** When the Sessions drawer starts to open, once the veil is lifting. */
const DRAWER_DELAY_MS = 150


/** When the page is gone: the veil has lifted. */
const LEAVE_MS = REVEAL_MS


/** How long the closed veil waits before it shows that a model is loading. */
const BUSY_DELAY_MS = 500


/**
 * The longest the veil stays closed over a load that reports nothing: the
 * workspace, with its own load report, is a better place to wait than a
 * blank page.
 */
const COVER_LIMIT_MS = 20000


const EASE = 'cubic-bezier(0.4, 0, 0.2, 1)'


/** How much of the canvas shows through the veil (the empty session's too). */
export const LANDING_MODEL_STRENGTH = 0.26
const MODEL_STRENGTH = LANDING_MODEL_STRENGTH


/** How strong the sheet grid is drawn. */
const GRID_STRENGTH = 0.4


/** The sheet grid's pitch, from the mocks. */
const GRID_PX = 48


const TOP_BAR_HEIGHT = 56
const COLUMN_WIDTH = 600
const PROMPT_HEIGHT = 148
const ADD_BUTTON_SIZE = 56
const LOGO_DESKTOP = 150
const LOGO_PHONE = 108

/**
 * A stand-in until the blog reports how many posts are new to this
 * visitor (owner, 2026-12-07: "a placeholder number like 7").
 */
const NEWS_PLACEHOLDER_COUNT = 7

/** The Open dialog's tabs, by position (OpenModelDialog.jsx#tabLabels). */
const TAB_LOCAL = 0
const TAB_DRIVE = 1

/** The samples offered here, by roster name, with the card's own words. */
const LANDING_SAMPLES = [
  {name: 'Momentum', label: 'Momentum', meta: 'IFC · Building'},
  {name: 'Jetengine', label: 'Jet engine', meta: 'STEP · Engine assembly'},
  {name: 'Arty', label: 'Arty Z7', meta: 'STEP · FPGA dev board'},
  {name: 'Robot_hand', label: 'Robot hand', meta: 'STEP · Robotic hand'},
]

const SOCIALS = [
  {label: '@bldrs_ai', href: 'https://x.com/bldrs_ai', Icon: XIcon},
  {label: 'Discord', href: 'https://discord.gg/9SxguBkFfQ', Icon: null},
  {label: 'bldrs-ai', href: 'https://github.com/bldrs-ai', Icon: GitHubIcon},
  {label: 'info@bldrs.ai', href: 'mailto:info@bldrs.ai', Icon: MailIcon},
]

const MONO = '"Roboto Mono", monospace'

const TITLE_SIZE_DESKTOP = 34
const TITLE_SIZE_PHONE = 26
const SUBTITLE_SIZE_DESKTOP = 16
const SUBTITLE_SIZE_PHONE = 15
const GAP_WIDE = 1.5
const GAP_HALF = 0.5

const PLACEHOLDER = 'Add a model to view and analyze it with AI'


/** For handleFileDrop's callbacks: the route change is what the page acts on. */
function noop() {
  // Nothing to do.
}


/**
 * @return {boolean} whether the user asked the system for less motion
 */
function prefersReducedMotion() {
  return typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
}


/**
 * @property {string} stage LANDING_SHOWN or LANDING_LEAVING
 * @return {ReactElement}
 */
function LandingPage({stage}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const navigate = useNavigate()
  const location = useLocation()
  const {record} = useQuota()
  const appPrefix = useStore((state) => state.appPrefix)
  const viewer = useStore((state) => state.viewer)
  const isModelReady = useStore((state) => state.isModelReady)
  const isFirstMeshShown = useStore((state) => state.isFirstMeshShown)
  const hasAlert = useStore((state) => state.alert !== null)
  const setLandingStage = useStore((state) => state.setLandingStage)
  const setIsSessionsDrawerOpen = useStore((state) => state.setIsSessionsDrawerOpen)
  const setIsBotVisible = useStore((state) => state.setIsBotVisible)
  const modelPath = useStore((state) => state.modelPath)
  const {isAuthenticated, isLoading: isAuthLoading, user} = useAuth0()
  const drop = useModelDrop()
  // The prompt box's move to the bld chip, measured as the page leaves.
  const [tween, setTween] = useState(null)
  const promptRef = useRef(null)
  const sweepRef = useRef(null)
  const sampleTimerRef = useRef(null)
  // Whether the model being opened has been seen with nothing on screen
  // yet: until then "ready" still describes the home model.
  const hasSeenLoadRef = useRef(false)
  const isCovering = stage === LANDING_COVERING
  const isLeaving = stage === LANDING_LEAVING
  const isGoing = isCovering || isLeaving

  // Leave the page's own stage for `next`: straight to `leaving` when the
  // model on screen stays, to `covering` when another is on its way.
  const go = useCallback((next) => {
    if (useStore.getState().landingStage !== LANDING_SHOWN) {
      return
    }
    const from = promptRef.current?.getBoundingClientRect()
    // The chip is laid out under the page all along (ShellRoot hides main
    // by opacity, not display), so its place can be read before it shows.
    const to = document.querySelector('[data-testid="BldChip"]')?.getBoundingClientRect()
    if (from && to && from.width > 0 && to.width > 0 && !prefersReducedMotion()) {
      setTween({
        dx: to.left - from.left,
        dy: to.top - from.top,
        sx: to.width / from.width,
        sy: to.height / from.height,
      })
    }
    if (next === LANDING_COVERING) {
      sweepRef.current?.dive()
    }
    setLandingStage(next)
  }, [setLandingStage])

  // Any route to another model dismisses the page, whoever navigated: a
  // sample card, a drop, the Open dialog, a Recents row. Paths short of
  // `/v/` are the root's own forwards on the way to the home model.
  const isHomeModel = location.pathname === defaultModelPathname(appPrefix)
  const isOtherModel = location.pathname.startsWith(`${appPrefix}/v/`) && !isHomeModel
  useEffect(() => {
    if (isOtherModel) {
      go(LANDING_COVERING)
    }
  }, [isOtherModel, go])

  // The veil lifts once the model being opened has something to show: its
  // first mesh for a progressive load, ready for the rest. An alert lifts
  // it too (a failed load says so in a dialog, and the workspace behind it
  // is where its Reset leads), and so does COVER_LIMIT_MS.
  useEffect(() => {
    if (!isCovering || !isOtherModel) {
      return
    }
    const isShowing = isFirstMeshShown || isModelReady
    if (!isShowing) {
      hasSeenLoadRef.current = true
    }
    if ((hasSeenLoadRef.current && isShowing) || hasAlert) {
      setLandingStage(LANDING_LEAVING)
    }
  }, [isCovering, isOtherModel, isFirstMeshShown, isModelReady, hasAlert, setLandingStage])
  useEffect(() => {
    if (!isCovering) {
      return undefined
    }
    const timer = setTimeout(() => setLandingStage(LANDING_LEAVING), COVER_LIMIT_MS)
    return () => clearTimeout(timer)
  }, [isCovering, setLandingStage])
  useEffect(() => () => clearTimeout(sampleTimerRef.current), [])

  useEffect(() => {
    if (!isLeaving) {
      return undefined
    }
    const isInstant = prefersReducedMotion()
    const openDrawer = () => {
      if (!isMobile) {
        setIsSessionsDrawerOpen(true)
      }
    }
    const drawerTimer = setTimeout(openDrawer, isInstant ? 0 : DRAWER_DELAY_MS)
    const offTimer = setTimeout(() => setLandingStage(LANDING_OFF), isInstant ? 0 : LEAVE_MS)
    return () => {
      clearTimeout(drawerTimer)
      clearTimeout(offTimer)
    }
  }, [isLeaving, isMobile, setIsSessionsDrawerOpen, setLandingStage])

  // The sweep runs over the home model only, once it is framed. It stops
  // as the veil lifts on that model, easing back so the workspace opens on
  // a still, normal view; or as the model is replaced, and then at once,
  // under the closed veil, so the next model is framed from a clean camera.
  useEffect(() => {
    if (isLeaving || !isModelReady || !isHomeModel || !viewer || prefersReducedMotion()) {
      return undefined
    }
    const sweep = startLandingSweep(viewer)
    sweepRef.current = sweep
    return () => {
      sweepRef.current = null
      sweep.stop(useStore.getState().landingStage === LANDING_COVERING)
    }
  }, [isLeaving, isModelReady, isHomeModel, viewer])

  const onSample = (sample) => {
    const model = SAMPLE_MODELS.find((entry) => entry.name === sample.name)
    // As the Samples tab does (SampleModels.jsx): the record is not awaited,
    // so the open doesn't wait on the quota round-trip.
    record(model.path.split('#')[0])
    // The veil closes first, with the camera diving at the logo, and the
    // model is replaced only once it is closed.
    go(LANDING_COVERING)
    const open = () => navigateToModel({pathname: model.path}, navigate)
    if (prefersReducedMotion()) {
      open()
    } else {
      clearTimeout(sampleTimerRef.current)
      sampleTimerRef.current = setTimeout(open, DIVE_MS)
    }
  }

  // A prompt waits here until Auth0 has settled, as the chat's own attach
  // does (BotChat.jsx): a turn sent under a first, signed-out render would
  // be logged as anonymous and dropped from the device when the sign-in
  // arrives. Settled is the usual case, so the wait is rarely seen.
  const [queuedPrompt, setQueuedPrompt] = useState(null)
  useEffect(() => {
    if (queuedPrompt === null || isAuthLoading) {
      return
    }
    setQueuedPrompt(null)
    go(LANDING_LEAVING)
    setIsBotVisible(true)
    // The chat panel has not been mounted on this page, and its mount is
    // what attaches the assistant to this model's saved chat. Attach first:
    // a turn submitted before that is written to the forwarder's unkeyed,
    // memory-only log, which the attach then replaces, so the question and
    // its reply would be gone on reload (assistForward.js
    // attachAssistSession; a no-op when already attached).
    const modelRoute = modelPath ? modelIdentity(modelPath) : null
    const scope = assistScope({isAuthenticated, userSub: user?.sub ?? null})
    void Promise.resolve(attachAssistSession({modelRoute, scope})).then(() => submitTurn(queuedPrompt))
  }, [queuedPrompt, isAuthLoading, isAuthenticated, user, modelPath, go, setIsBotVisible])

  const onPrompt = (text) => setQueuedPrompt(text)

  const fade = {
    'opacity': isGoing ? 0 : 1,
    'transform': isGoing ? 'translateY(-12px)' : 'none',
    'transition': `opacity 250ms ${EASE}, transform 250ms ${EASE}`,
    '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
  }
  return (
    <Box
      {...drop.handlers}
      sx={{
        position: 'fixed',
        inset: 0,
        // Over the shell's bars, under MUI's modals: the Open and login
        // dialogs, and a load's alerts, open over the page.
        zIndex: theme.zIndex.appBar,
        display: 'flex',
        flexDirection: 'column',
        overflowX: 'hidden',
        overflowY: 'auto',
        color: theme.palette.text.primary,
        pointerEvents: isLeaving ? 'none' : 'auto',
      }}
      data-testid='Landing'
      data-stage={stage}
    >
      <Box
        aria-hidden
        sx={{
          ...veilSx(theme, isCovering ? 1 : 1 - MODEL_STRENGTH),
          'position': 'fixed',
          'opacity': isLeaving ? 0 : 1,
          'transition': `opacity ${REVEAL_MS}ms ${EASE}, background-color ${DIVE_MS}ms ${EASE}`,
          '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
        }}
        data-testid='Landing-Veil'
      />
      {isCovering && (
        <Box
          sx={{
            'position': 'fixed',
            'inset': 0,
            'display': 'flex',
            'alignItems': 'center',
            'justifyContent': 'center',
            'color': theme.palette.primary.sceneHighlight,
            // Not for a model that is there within a moment.
            'animation': `landingBusy 300ms ${EASE} ${BUSY_DELAY_MS}ms both`,
            '@keyframes landingBusy': {from: {opacity: 0}},
          }}
          data-testid='Landing-Busy'
        >
          <CircularProgress color='inherit'/>
        </Box>
      )}
      <LandingTopBar isMobile={isMobile} sx={fade}/>
      <Stack
        alignItems='center'
        sx={{
          flex: '1 0 auto',
          width: '100%',
          maxWidth: COLUMN_WIDTH,
          mx: 'auto',
          px: 2,
          py: isMobile ? 1 : 2,
          boxSizing: isMobile ? 'border-box' : 'content-box',
        }}
      >
        <Hero isMobile={isMobile} sx={fade}/>
        <PromptBox
          boxRef={promptRef}
          isDragActive={drop.isDragActive}
          isLeaving={isGoing}
          tween={tween}
          onPrompt={onPrompt}
        />
        <LandingSamples onSample={onSample} sx={fade}/>
      </Stack>
      <LandingFooter isMobile={isMobile} sx={fade}/>
    </Box>
  )
}


/**
 * @property {boolean} isMobile Phone layout
 * @property {object} sx The page's leave fade
 * @return {ReactElement}
 */
function LandingTopBar({isMobile, sx}) {
  const theme = useTheme()
  const {isAuthenticated} = useAuth0()
  const isLoginEnabled = useStore((state) => state.isLoginEnabled)
  const setIsLoginVisible = useStore((state) => state.setIsLoginVisible)
  // ProfileControl's login dialog (TopBar2 keeps it mounted under the
  // page): one dialog for both, since a provider sign-in creates the
  // account on its first use.
  const onLogin = () => setIsLoginVisible(true)
  return (
    <Stack
      component='header'
      direction='row'
      alignItems='center'
      justifyContent='space-between'
      sx={{flex: '0 0 auto', height: TOP_BAR_HEIGHT, px: isMobile ? 2 : 3, ...sx}}
    >
      <Stack direction='row' alignItems='center' gap={1.25}>
        {/* The mark is the colour logo with its colour taken out: the
            colour one is the hero's, a few lines below. */}
        <Box sx={{display: 'flex', filter: 'grayscale(1)'}}>
          <LogoB sx={{width: 26, height: 26}}/>
        </Box>
        {!isMobile && (
          <Typography sx={{fontSize: 14, letterSpacing: '0.24em', textTransform: 'uppercase'}} color='text.secondary'>
            Bldrs
          </Typography>
        )}
      </Stack>
      <Stack direction='row' alignItems='center' gap={isMobile ? 1 : GAP_WIDE}>
        <Badge
          badgeContent={NEWS_PLACEHOLDER_COUNT}
          sx={{
            'mr': 1.5,
            '& .MuiBadge-badge': {
              backgroundColor: theme.palette.accent.main,
              color: theme.palette.getContrastText(theme.palette.accent.main),
            },
          }}
        >
          <Link href='/blog' underline='hover' color='text.primary' sx={{fontSize: 14, pr: 0.75}} data-testid='Landing-News'>
            News
          </Link>
        </Badge>
        {isLoginEnabled && !isAuthenticated && (
          <>
            <Button variant='outlined' size='small' color='inherit' onClick={onLogin} data-testid='Landing-Login'>
              Log in
            </Button>
            <Button
              variant='contained'
              size='small'
              disableElevation
              onClick={onLogin}
              sx={{
                'backgroundColor': theme.palette.accent.main,
                'color': theme.palette.getContrastText(theme.palette.accent.main),
                '&:hover': {backgroundColor: theme.palette.accent.main},
              }}
              data-testid='Landing-Signup'
            >
              Sign up
            </Button>
          </>
        )}
      </Stack>
    </Stack>
  )
}


/**
 * @property {boolean} isMobile Phone layout
 * @property {object} sx The page's leave fade
 * @return {ReactElement}
 */
function Hero({isMobile, sx}) {
  const logo = isMobile ? LOGO_PHONE : LOGO_DESKTOP
  return (
    <Stack alignItems='center' sx={{textAlign: 'center', mb: 3, ...sx}}>
      <Typography
        sx={{fontFamily: MONO, fontSize: 12, letterSpacing: '0.16em', textTransform: 'uppercase', mb: 2}}
        color='text.secondary'
      >
        Fastest browser-based CAD
      </Typography>
      <LogoB sx={{width: logo, height: logo}}/>
      <Typography
        component='h1'
        sx={{
          fontSize: isMobile ? TITLE_SIZE_PHONE : TITLE_SIZE_DESKTOP,
          fontWeight: 400,
          letterSpacing: '0.22em',
          textTransform: 'uppercase',
          mt: 1.5,
        }}
      >
        Bldrs.ai
      </Typography>
      <Typography
        sx={{fontSize: isMobile ? SUBTITLE_SIZE_PHONE : SUBTITLE_SIZE_DESKTOP, lineHeight: 1.5, mt: 1.5, maxWidth: 520}}
        color='text.secondary'
      >
        Open CAD models in your browser, analyze with AI and share with your team. Drag & drop; no upload.
      </Typography>
    </Stack>
  )
}


/**
 * The conversation box: a model goes in by the "+", a drop or a source
 * button, and a typed prompt is sent to the assistant about the home model.
 *
 * @property {object} boxRef Ref for the box, measured for the tween
 * @property {boolean} isDragActive A file is over the page
 * @property {boolean} isLeaving The page is leaving
 * @property {object|null} tween Where the box goes as the page leaves
 * @property {Function} onPrompt Called with the trimmed text on Enter
 * @property {boolean} [isDemoOn] Whether it types its example questions
 *   while untouched: the landing page's; not the empty session's
 *   (EmptySession.jsx), whose user has already chosen to start something
 * @property {boolean} [isFocusedOnMount] Focus the input on mount (a desktop's
 *   empty session; never a phone's, whose keyboard would come up unasked)
 * @property {boolean} [clearsOnPrompt] Empty the input once sent: the
 *   empty session stays on screen after a prompt, the landing page doesn't
 * @return {ReactElement}
 */
export function PromptBox({
  boxRef, isDragActive, isLeaving = false, tween = null, onPrompt, isDemoOn = true, isFocusedOnMount = false,
  clearsOnPrompt = false,
}) {
  const theme = useTheme()
  const shell = theme.palette.secondary
  const isDriveEnabled = useExistInFeature('googleDrive')
  const setIsOpenModelVisible = useStore((state) => state.setIsOpenModelVisible)
  const setCurrentTab = useStore((state) => state.setCurrentTab)
  const [value, setValue] = useState('')
  const inputRef = useRef(null)
  useEffect(() => {
    if (isFocusedOnMount) {
      inputRef.current?.focus()
    }
  }, [isFocusedOnMount])
  // Once the user has been in the box the demo is over for the page.
  const [hasFocused, setHasFocused] = useState(false)
  const demo = useTypedDemo(isDemoOn && !hasFocused && !isLeaving && !prefersReducedMotion())
  const isDemoShown = demo !== null && value === ''
  const openDialog = (tab) => {
    setCurrentTab(tab)
    setIsOpenModelVisible(true)
  }
  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      const text = value.trim()
      if (text) {
        onPrompt(text)
        if (clearsOnPrompt) {
          setValue('')
        }
      }
    }
  }
  const textSx = {
    font: 'inherit',
    fontSize: 16,
    lineHeight: 1.5,
    padding: 0,
    margin: 0,
  }
  return (
    <Box
      ref={boxRef}
      sx={{
        'position': 'relative',
        'width': '100%',
        'minHeight': PROMPT_HEIGHT,
        'boxSizing': 'border-box',
        'display': 'flex',
        'flexDirection': 'column',
        'gap': 1.5,
        'p': 2,
        'backgroundColor': shell.workspacePaper,
        // The selection wash over the paper, as a layer: `selected` is
        // translucent and would show the canvas through on its own.
        'backgroundImage': isDragActive ? `linear-gradient(${shell.selected}, ${shell.selected})` : 'none',
        'border': `1px solid ${isDragActive ? theme.palette.primary.sceneHighlight : shell.workspaceEdge}`,
        'borderRadius': `${theme.shape.borderRadius}px`,
        'boxShadow': theme.shadows[6],
        'transformOrigin': 'top left',
        'transition': `transform ${TWEEN_MS}ms ${EASE}, opacity ${TWEEN_MS}ms ${EASE}`,
        '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
        ...(isLeaving ? {
          opacity: 0,
          transform: tween ?
            `translate(${tween.dx}px, ${tween.dy}px) scale(${tween.sx}, ${tween.sy})` :
            'translateY(-12px)',
        } : {}),
      }}
      data-testid='Landing-Prompt'
    >
      <Stack direction='row' alignItems='flex-start' gap={2} sx={{flex: '1 1 auto'}}>
        <ButtonBase
          aria-label='Add a model'
          onClick={() => openDialog(TAB_LOCAL)}
          sx={{
            flex: '0 0 auto',
            width: ADD_BUTTON_SIZE,
            height: ADD_BUTTON_SIZE,
            borderRadius: `${theme.shape.borderRadius}px`,
            backgroundColor: theme.palette.accent.main,
            color: theme.palette.getContrastText(theme.palette.accent.main),
          }}
          data-testid='Landing-Add'
        >
          <AddIcon sx={{fontSize: 34}}/>
        </ButtonBase>
        <Box sx={{position: 'relative', flex: '1 1 auto', minWidth: 0, pt: 0.5}}>
          <Box
            component='textarea'
            rows={2}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onFocus={() => setHasFocused(true)}
            onKeyDown={onKeyDown}
            ref={inputRef}
            // The demo draws its own text over an empty box.
            placeholder={isDemoShown ? '' : (isDragActive ? 'Release to open' : PLACEHOLDER)}
            aria-label={PLACEHOLDER}
            sx={{
              ...textSx,
              'display': 'block',
              'width': '100%',
              'resize': 'none',
              'border': 0,
              'outline': 0,
              'background': 'transparent',
              'color': theme.palette.text.primary,
              '&::placeholder': {color: theme.palette.text.secondary, opacity: 1},
            }}
            data-testid='Landing-PromptInput'
          />
          {isDemoShown && (
            <Box
              aria-hidden
              sx={{
                ...textSx,
                position: 'absolute',
                top: theme.spacing(GAP_HALF),
                left: 0,
                right: 0,
                pointerEvents: 'none',
                color: theme.palette.text.secondary,
              }}
              data-testid='Landing-Demo'
            >
              {demo}
              <Box
                component='span'
                sx={{
                  'display': 'inline-block',
                  'width': '2px',
                  'height': '1.1em',
                  'ml': '1px',
                  'verticalAlign': 'text-bottom',
                  'backgroundColor': theme.palette.accent.main,
                  'animation': 'landingCaret 1s steps(1) infinite',
                  '@keyframes landingCaret': {'50%': {opacity: 0}},
                }}
              />
            </Box>
          )}
        </Box>
      </Stack>
      <Stack direction='row' alignItems='center' gap={1} flexWrap='wrap'>
        <Button
          variant='outlined'
          size='small'
          color='inherit'
          // GitHub follows Drive in the dialog's tabs when Drive is on.
          onClick={() => openDialog(isDriveEnabled ? TAB_DRIVE + 1 : TAB_DRIVE)}
          data-testid='Landing-GitHub'
        >
          GitHub
        </Button>
        {isDriveEnabled && (
          <Button
            variant='outlined'
            size='small'
            color='inherit'
            onClick={() => openDialog(TAB_DRIVE)}
            data-testid='Landing-Drive'
          >
            Drive
          </Button>
        )}
        <Typography sx={{fontSize: 12, ml: 0.5}} color='text.secondary'>
          Or drop a file here. Describing a new model is coming soon.
        </Typography>
      </Stack>
    </Box>
  )
}


/**
 * "Or start from a sample" and the four sample cards: the landing page's,
 * and the empty session's (EmptySession.jsx).
 *
 * @property {Function} onSample Called with the LANDING_SAMPLES entry clicked
 * @property {object} [sx] Its box's styles (the landing page's leave fade)
 * @return {ReactElement}
 */
export function LandingSamples({onSample, sx = {}}) {
  return (
    <Box sx={{width: '100%', mt: 3, ...sx}}>
      <Typography
        sx={{fontFamily: MONO, fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase', mb: 1}}
        color='text.secondary'
      >
        Or start from a sample
      </Typography>
      <Box sx={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1}}>
        {LANDING_SAMPLES.map((sample) => (
          <SampleCard key={sample.name} sample={sample} onClick={() => onSample(sample)}/>
        ))}
      </Box>
    </Box>
  )
}


/**
 * @param {object} sample a LANDING_SAMPLES entry
 * @return {string} the roster's route for it (sampleModelRoster.js), with its permalink camera
 */
export function landingSamplePath(sample) {
  return SAMPLE_MODELS.find((entry) => entry.name === sample.name).path
}


/**
 * A file dropped anywhere on the element opens through `handleFileDrop`
 * with the dropzone's quota wiring (ViewerContainer's; OnboardingOverlay has
 * the reasons). A refusal's dialog and alert are modals, which paint over
 * the page, so it stays for another try. The landing page's and the empty
 * session's.
 *
 * @return {{isDragActive: boolean, handlers: object}} whether a file is
 *   over the element, and the handlers to spread on it
 */
export function useModelDrop() {
  const navigate = useNavigate()
  const {record} = useQuota()
  const appPrefix = useStore((state) => state.appPrefix)
  const isOpfsAvailable = useStore((state) => state.isOpfsAvailable)
  const setAlert = useStore((state) => state.setAlert)
  const setIsDropQuotaDialogVisible = useStore((state) => state.setIsDropQuotaDialogVisible)
  const [isDragActive, setIsDragActive] = useState(false)
  const onDrop = async (event) => {
    event.preventDefault()
    event.stopPropagation()
    setIsDragActive(false)
    await handleFileDrop(
      event, navigate, appPrefix, isOpfsAvailable, setAlert, noop, noop,
      {record, onExceeded: () => setIsDropQuotaDialogVisible(true)},
    )
  }
  const onDragOver = (event) => {
    event.preventDefault()
    event.stopPropagation()
    handleDragOverOrEnter(event, setIsDragActive)
  }
  const onDragLeave = (event) => {
    event.preventDefault()
    event.stopPropagation()
    handleDragLeave(event, setIsDragActive)
  }
  return {isDragActive, handlers: {onDragOver, onDragEnter: onDragOver, onDragLeave, onDrop}}
}


/**
 * The veil over the canvas and its faint sheet grid: the landing page's
 * backdrop, and the empty session's.
 *
 * @param {object} theme
 * @param {number} strength How opaque the page background is over the canvas
 * @return {object} sx for an absolutely or fixed positioned layer
 */
export function veilSx(theme, strength) {
  const gridLine = theme.palette.secondary.workspaceEdge
  return {
    'inset': 0,
    'zIndex': -1,
    'backgroundColor': alpha(theme.palette.background.default, strength),
    // The sheet grid, on its own layer so it can be fainter than the edge
    // token it is drawn in.
    '&::before': {
      content: '""',
      position: 'absolute',
      inset: 0,
      opacity: GRID_STRENGTH,
      backgroundImage:
        `linear-gradient(${gridLine} 1px, transparent 1px), ` +
        `linear-gradient(90deg, ${gridLine} 1px, transparent 1px)`,
      backgroundSize: `${GRID_PX}px ${GRID_PX}px`,
    },
  }
}


/**
 * @property {object} sample A LANDING_SAMPLES entry
 * @property {Function} onClick Opens the sample
 * @return {ReactElement}
 */
function SampleCard({sample, onClick}) {
  const theme = useTheme()
  const shell = theme.palette.secondary
  return (
    <ButtonBase
      onClick={onClick}
      sx={{
        'justifyContent': 'flex-start',
        'gap': 1.5,
        'p': 1,
        'minWidth': 0,
        'textAlign': 'left',
        'backgroundColor': shell.workspacePaper,
        'border': `1px solid ${shell.workspaceEdge}`,
        'borderRadius': `${theme.shape.borderRadius}px`,
        '&:hover, &:focus-visible': {borderColor: theme.palette.accent.main},
      }}
      data-testid={`Landing-Sample-${sample.name}`}
    >
      <Box
        component='img'
        src={thumbnailUrl(sample.name)}
        alt=''
        sx={{flex: '0 0 auto', width: 56, height: 56, objectFit: 'cover', borderRadius: '6px'}}
      />
      <Box sx={{minWidth: 0}}>
        <Typography noWrap sx={{fontSize: 14, fontWeight: 500}}>{sample.label}</Typography>
        <Typography noWrap sx={{fontFamily: MONO, fontSize: 11}} color='text.secondary'>{sample.meta}</Typography>
      </Box>
    </ButtonBase>
  )
}


/**
 * @property {boolean} isMobile Phone layout
 * @property {object} sx The page's leave fade
 * @return {ReactElement}
 */
function LandingFooter({isMobile, sx}) {
  return (
    <Stack
      component='footer'
      alignItems='center'
      sx={{flex: '0 0 auto', px: isMobile ? 2 : 3, py: 1.5, ...sx}}
      data-testid='Landing-Footer'
    >
      <Stack direction='row' alignItems='center' gap={2} flexWrap='wrap' justifyContent='center'>
        {SOCIALS.map(({label, href, Icon}) => (
          <Link
            key={label}
            href={href}
            target={href.startsWith('mailto:') ? undefined : '_blank'}
            rel='noopener noreferrer'
            underline='hover'
            color='text.secondary'
            sx={{display: 'inline-flex', alignItems: 'center', gap: 0.5, fontSize: 12}}
          >
            {Icon && <Icon sx={{fontSize: 14}}/>}
            {label}
          </Link>
        ))}
      </Stack>
    </Stack>
  )
}
