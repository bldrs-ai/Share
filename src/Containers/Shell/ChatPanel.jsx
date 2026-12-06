import React, {ReactElement, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore} from 'react'
import {createPortal} from 'react-dom'
import {Box, Paper, Slider, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  Close as CloseIcon,
  CloseFullscreen as LeaveFullSceneIcon,
  CropSquare as RestoreIcon,
  OpenInFull as FullSceneIcon,
  PushPin as PinnedIcon,
  PushPinOutlined as PinIcon,
  Remove as MinimizeIcon,
} from '@mui/icons-material'
import BotChat from '../../Components/Bot/BotChat'
import {assistChat} from '../../Components/Bot/assistState'
import {useIsMobile} from '../../Components/Hooks'
import {PANEL_COLUMN_CHAT, CHAT_WIDTH_DEFAULT, chatWidthOf} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {ResizeHandle} from './PanelHost'
import ShellIconButton from './ShellIconButton'
import ChatPanelBody from './ChatPanelBody'
import ChatHeaderActions from './chatHeaderActions'
import {useChatHost} from './chatHost'
import {CHAT_TITLE, ESCAPE_LEAVE_FULL_SCENE, chatEscapeStep} from './chatState'
import {
  BAR_INSET,
  CHAT_FLOAT_HEIGHT,
  CHAT_VEIL_SLIDER_STEP,
  CHAT_VEIL_SLIDER_WIDTH,
  PANEL_BUTTON_DESKTOP,
  PANEL_HEADER_GAP,
  PANEL_HEADER_HEIGHT_DESKTOP,
  PANEL_HEADER_PAD_END,
  barHeights,
} from './shellLayout'


/** The bld chip's button's id, where a closed chat gives focus back. */
export const BLD_CHIP_BUTTON_ID = 'bld-chip-button'


const PERCENT = 100

// BotChat's message input and its scrolling message list.
const INPUT_SELECTOR = 'input[aria-label="Message the assistant"]'
const SCROLLER_SELECTOR = '[data-testid="BotChat-Messages"]'


/**
 * Open the chat from the bld chip or `/`: restored if it was minimized,
 * and with its input focused once drawn when `focus` (ChatSession).
 *
 * @param {object} [opts]
 * @param {boolean} [opts.focus] Focus the input; a phone's chip doesn't, so
 *   the keyboard doesn't cover the sheet
 */
export function openChat({focus = true} = {}) {
  const state = useStore.getState()
  state.setIsChatMinimized(false)
  state.setIsBotVisible(true)
  if (focus) {
    state.requestChatFocus()
  }
}


/**
 * The chat's own step on the Escape ladder (§3.4; chatState.js
 * #chatEscapeStep): leave full-scene, else close and give focus back to the
 * bld chip. An Escape something inside already took (a select's menu, a
 * dialog: `defaultPrevented`) is left alone, and one this takes goes no
 * further, so the canvas's handler (app/shortcutKeys.js) doesn't also act
 * on it.
 *
 * @param {KeyboardEvent} event a native keydown
 * @param {boolean} isMobile
 * @return {boolean} whether it was the chat's
 */
export function handleChatEscape(event, isMobile) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) {
    return false
  }
  event.preventDefault()
  event.stopPropagation()
  const state = useStore.getState()
  if (chatEscapeStep({isFullScene: state.isChatFullScene, isMobile}) === ESCAPE_LEAVE_FULL_SCENE) {
    state.setIsChatFullScene(false)
  } else {
    state.setIsBotVisible(false)
    document.getElementById(BLD_CHIP_BUTTON_ID)?.focus({preventScroll: true})
  }
  return true
}


/**
 * The one owner of the chat's `BotChat` (design/new/interface-shell.md
 * §2.6, Slice 7), mounted once by ShellMounts#ChatMounts.
 *
 * `BotChat` is mounted while the chat is open (`isBotVisible`), as the old
 * shell mounts it only while its drawer shows it, and keeps its session the
 * old shell's way: the chat and a reply in flight live in assistState.js,
 * and BotChat itself attaches the session for the model route on mount
 * (assistForward.js `attachAssistSession`). Nothing here touches either.
 * Its draft outlives a close in assistDraft.js, not here: kept mounted
 * while closed, BotChat would still run its effects (a credits dialog
 * opening over the page, a paused turn sent on a key change).
 *
 * It renders into a detached element of its own, which this moves into
 * whichever frame body is mounted (chatHost.jsx): the desktop frame
 * (ChatPanel) or the phone sheet (panels.jsx). Moving the element, not
 * re-portalling, is what keeps the draft, the settings view and the rest
 * of BotChat's own state across pin, minimize, full-scene, resize and the
 * phone/desktop breakpoint: React sees one portal into one container the
 * whole time. Moving an element resets its scroll offsets, so the message
 * list's is tracked while it is on screen and put back after each move
 * and each layout change; except that a list drawn for the first time
 * since it opened, or with something new in it since it was last on
 * screen (a reply that came in while minimized), goes to its newest
 * message instead. BotChat scrolls there itself when a message lands, but
 * not while it is detached or hidden, where a scroll does nothing.
 *
 * Also here, because they must follow `BotChat` wherever it is drawn: the
 * focus asked for by `/` and the bld chip (`chatFocusRequest`), and the
 * Escape ladder for keys pressed inside it, on a native listener: the
 * element is a DOM child of the frame but not a React one, and BotChat's
 * select menus and dialogs portal to `body`, outside it, where they take
 * their own Escape first.
 *
 * @return {ReactElement|null}
 */
export function ChatSession() {
  const isBotVisible = useStore((state) => state.isBotVisible)
  const isMobile = useIsMobile()
  const {hostEl} = useChatHost()
  const chatFocusRequest = useStore((state) => state.chatFocusRequest)
  const layout = useStore((state) => `${state.isChatPinned}|${state.isChatMinimized}|${state.isChatFullScene}`)
  const isMinimized = useStore((state) => state.isChatMinimized)
  // What BotChat scrolls to the end for (BotChat.jsx), to see one land
  // while the list is out of sight.
  const messages = useSyncExternalStore(assistChat.subscribe, () => assistChat.get().messages)
  const paused = useSyncExternalStore(assistChat.subscribe, () => assistChat.get().paused)
  const width = useStore(chatWidthOf)
  const [node] = useState(createSessionElement)
  // The message list's last scroll offset while on screen; null when there
  // is none to restore (closed, or not scrolled since it opened).
  const scrollTop = useRef(null)
  // The list is to open at its newest message when next on screen, not at
  // `scrollTop`: it hasn't been drawn since the chat opened, or something
  // was added while it was out of sight.
  const toNewest = useRef(true)
  // Whether the list can be seen: attached, and not minimized (a phone's
  // sheet has no minimize). Read by the effect below after each change.
  const isOnScreen = Boolean(hostEl) && (isMobile || !isMinimized)
  const isOnScreenRef = useRef(isOnScreen)
  isOnScreenRef.current = isOnScreen
  // The last focus request served; requests made before this mounted are
  // not this chat's to serve.
  const servedFocus = useRef(chatFocusRequest)
  const isMobileRef = useRef(isMobile)
  isMobileRef.current = isMobile

  useEffect(() => {
    const onScroll = (event) => {
      const target = event.target
      // A detached or hidden list reads 0; that is not where the user left it.
      if (target?.matches?.(SCROLLER_SELECTOR) && node.isConnected && target.clientHeight > 0) {
        scrollTop.current = target.scrollTop
      }
    }
    const onKeyDown = (event) => handleChatEscape(event, isMobileRef.current)
    node.addEventListener('scroll', onScroll, true)
    node.addEventListener('keydown', onKeyDown)
    return () => {
      node.removeEventListener('scroll', onScroll, true)
      node.removeEventListener('keydown', onKeyDown)
    }
  }, [node])

  useEffect(() => {
    if (!isBotVisible) {
      // A chat opened again starts at its newest message, not where the
      // last one was left.
      scrollTop.current = null
      toNewest.current = true
    }
  }, [isBotVisible])

  useEffect(() => {
    if (!isOnScreenRef.current) {
      toNewest.current = true
    }
  }, [messages, paused])

  // Into the mounted body, or out of the page while there is none. A
  // layout effect, so no frame paints the chat in the old place, and after
  // BotChat's own (children's run first), so a restore isn't undone by it.
  useLayoutEffect(() => {
    if (hostEl) {
      if (node.parentNode !== hostEl) {
        hostEl.appendChild(node)
      }
    } else {
      node.remove()
    }
    const scroller = node.querySelector(SCROLLER_SELECTOR)
    if (!scroller || !isOnScreen) {
      return
    }
    if (toNewest.current) {
      toNewest.current = false
      scrollTop.current = null
      scroller.scrollTop = scroller.scrollHeight
    } else if (scrollTop.current !== null && scroller.scrollTop !== scrollTop.current) {
      scroller.scrollTop = scrollTop.current
    }
  }, [hostEl, node, layout, width, isMobile, isOnScreen])

  useEffect(() => {
    if (!isBotVisible || !hostEl || chatFocusRequest === servedFocus.current) {
      return
    }
    // Pending until the input is drawn (BotChat's settings view has none).
    const input = node.querySelector(INPUT_SELECTOR)
    if (input) {
      input.focus()
      servedFocus.current = chatFocusRequest
    }
  }, [chatFocusRequest, isBotVisible, hostEl, node, layout])

  return isBotVisible ? createPortal(<BotChat isHosted/>, node) : null
}


/** @return {HTMLElement} the element BotChat is drawn into, moved between frames */
function createSessionElement() {
  const el = document.createElement('div')
  el.style.height = '100%'
  el.setAttribute('data-testid', 'ChatSession')
  return el
}


/**
 * The desktop chat (§2.6): bottom-left above the bar, 440px wide and
 * resizable from its right edge. Drawn while the chat is open; a phone
 * shows the chat as a panel sheet instead (panels.jsx).
 *
 * @return {ReactElement|null}
 */
export default function ChatPanel() {
  const isMobile = useIsMobile()
  const isBotVisible = useStore((state) => state.isBotVisible)
  return (isBotVisible && !isMobile) ? <DesktopChat/> : null
}


/**
 * One element in every state, so pinning, minimizing, full-scene and
 * resizing only restyle it and never remount the body BotChat sits in:
 * - Floating: above the bottom bar's left end, CHAT_FLOAT_HEIGHT tall.
 * - Pinned: a column on the left between the bars, drawn over the canvas
 *   as a pinned panel is on the right (§2.4: the viewer follows window
 *   resizes only, so the model area is not narrowed).
 * - Minimized: its header only, where it was.
 * - Full-scene: a veil over the scene between the bars, opacity from the
 *   header's slider, with the chat at its width in the middle. The veil
 *   takes the pointer, so the canvas under it is out of reach until the
 *   user leaves full-scene.
 *
 * Painted before the panel slot and the bottom bar (ShellRoot), so the
 * right-hand panels, the Cut/Display card, the bars and every portalled
 * menu and dialog are over it, the veil included.
 *
 * @return {ReactElement}
 */
function DesktopChat() {
  const theme = useTheme()
  const isPinned = useStore((state) => state.isChatPinned)
  const isMinimized = useStore((state) => state.isChatMinimized)
  const isFullScene = useStore((state) => state.isChatFullScene)
  const veilOpacity = useStore((state) => state.chatVeilOpacity)
  const width = useStore(chatWidthOf)
  const [paper, setPaper] = useState(null)

  // The header's keys (its buttons, the slider) reach the Escape ladder
  // here; keys inside the chat are taken by ChatSession's listener first.
  useEffect(() => {
    if (!paper) {
      return undefined
    }
    const onKeyDown = (event) => handleChatEscape(event, false)
    paper.addEventListener('keydown', onKeyDown)
    return () => paper.removeEventListener('keydown', onKeyDown)
  }, [paper])

  // Full scene answers Escape wherever focus is. A click on the veil or
  // the empty space beside the chat leaves focus on `body`, outside the
  // listeners above, and the canvas's handler (app/shortcutKeys.js) takes
  // only keys aimed at the canvas. An Escape one of the chat's own steps
  // took is prevented and stopped before it gets here, and one a menu took
  // is prevented, so this never acts on it a second time.
  useEffect(() => {
    if (!isFullScene) {
      return undefined
    }
    const onKeyDown = (event) => handleChatEscape(event, false)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isFullScene])

  const bars = barHeights(false)
  const edge = `1px solid ${theme.palette.secondary.workspaceBorder}`
  const radius = `${theme.shape.borderRadius}px`
  let placement
  if (isFullScene) {
    placement = {top: bars.top, bottom: bars.bottom, left: 0, right: 0, background: 'transparent'}
  } else if (isPinned) {
    placement = {
      top: bars.top, left: 0, width,
      ...(isMinimized ? {} : {bottom: bars.bottom}),
      borderRight: edge, borderBottom: edge, borderRadius: `0 0 ${radius} 0`,
    }
  } else {
    placement = {
      left: BAR_INSET, bottom: bars.bottom + BAR_INSET, width,
      height: isMinimized ? 'auto' : CHAT_FLOAT_HEIGHT,
      maxHeight: `calc(100% - ${bars.top + bars.bottom + (2 * BAR_INSET)}px)`,
      border: edge, borderRadius: radius,
    }
  }
  return (
    <Paper
      ref={setPaper}
      component='section'
      role='region'
      aria-label={CHAT_TITLE}
      elevation={(isPinned || isFullScene) ? 0 : 3}
      sx={{
        position: 'absolute',
        pointerEvents: 'auto',
        boxSizing: 'border-box',
        maxWidth: (theme_) => `calc(100% - ${theme_.spacing(1)})`,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        backgroundColor: theme.palette.secondary.workspacePaper,
        ...placement,
      }}
      data-testid='ChatPanel'
      data-pinned={isPinned}
      data-minimized={isMinimized}
      data-full-scene={isFullScene}
    >
      {isFullScene && (
        <Box
          aria-hidden='true'
          sx={{
            position: 'absolute',
            inset: 0,
            backgroundColor: theme.palette.secondary.workspacePaper,
            opacity: veilOpacity,
          }}
          data-testid='ChatPanel-Veil'
        />
      )}
      <Box
        sx={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          flex: '1 1 auto',
          ...(isFullScene ? {
            width, maxWidth: '100%', mx: 'auto',
            backgroundColor: theme.palette.secondary.workspacePaper,
            borderLeft: edge, borderRight: edge,
          } : {}),
        }}
      >
        <ChatHeader isPinned={isPinned} isMinimized={isMinimized} isFullScene={isFullScene}/>
        <ChatPanelBody isHidden={isMinimized}/>
      </Box>
      {(!isFullScene && !isMinimized) && (
        <ResizeHandle title={CHAT_TITLE} column={PANEL_COLUMN_CHAT} edge='right' defaultWidth={CHAT_WIDTH_DEFAULT}/>
      )}
    </Paper>
  )
}


/**
 * The desktop chat's one header (Follow-up A, #2484: the mocks draw no
 * second one inside the chat): the title, then (with the veil's opacity
 * slider while in full-scene) New chat and Settings (chatHeaderActions.jsx),
 * Full scene, Pin or Unpin and Minimize or Restore in the mocks' order (both
 * hidden in full-scene, which fills the scene anyway), and Close, which the
 * mocks leave to the chip and Escape but the build keeps in reach.
 *
 * @property {boolean} isPinned A column on the left
 * @property {boolean} isMinimized Collapsed to this header
 * @property {boolean} isFullScene Over the veil
 * @return {ReactElement}
 */
function ChatHeader({isPinned, isMinimized, isFullScene}) {
  const theme = useTheme()
  const setIsBotVisible = useStore((state) => state.setIsBotVisible)
  const setIsChatPinned = useStore((state) => state.setIsChatPinned)
  const setIsChatMinimized = useStore((state) => state.setIsChatMinimized)
  const setIsChatFullScene = useStore((state) => state.setIsChatFullScene)
  const veilOpacity = useStore((state) => state.chatVeilOpacity)
  const setChatVeilOpacity = useStore((state) => state.setChatVeilOpacity)
  // The icons take the header's glyph from ShellIconButton.
  const size = PANEL_BUTTON_DESKTOP
  return (
    <Box
      sx={{
        flex: '0 0 auto',
        display: 'flex',
        alignItems: 'center',
        gap: `${PANEL_HEADER_GAP}px`,
        boxSizing: 'border-box',
        minHeight: PANEL_HEADER_HEIGHT_DESKTOP,
        pl: 2,
        pr: PANEL_HEADER_PAD_END,
        backgroundColor: theme.palette.secondary.selected,
      }}
      data-testid='ChatPanel-Header'
    >
      <Typography
        variant='body1'
        component='h2'
        noWrap
        sx={{flex: '1 1 auto', minWidth: 0, fontWeight: 'fontWeightMedium'}}
      >
        {CHAT_TITLE}
      </Typography>
      {isFullScene && (
        <Slider
          size='small'
          min={0}
          max={1}
          step={CHAT_VEIL_SLIDER_STEP}
          value={veilOpacity}
          onChange={(event, value) => setChatVeilOpacity(value)}
          aria-label='Veil opacity'
          valueLabelDisplay='auto'
          valueLabelFormat={(value) => `${Math.round(value * PERCENT)}%`}
          sx={{width: CHAT_VEIL_SLIDER_WIDTH, mx: 1}}
          data-testid='ChatPanel-VeilOpacity'
        />
      )}
      <ChatHeaderActions size={size}/>
      <ShellIconButton
        label={isFullScene ? 'Leave full scene' : 'Full scene'}
        isPressed={isFullScene}
        onClick={() => {
          setIsChatMinimized(false)
          setIsChatFullScene(!isFullScene)
        }}
        size={size}
      >
        {isFullScene ? <LeaveFullSceneIcon/> : <FullSceneIcon/>}
      </ShellIconButton>
      {!isFullScene && (
        <>
          <ShellIconButton
            label={`${isPinned ? 'Unpin' : 'Pin'} ${CHAT_TITLE}`}
            isPressed={isPinned}
            onClick={() => setIsChatPinned(!isPinned)}
            size={size}
          >
            {isPinned ? <PinnedIcon/> : <PinIcon/>}
          </ShellIconButton>
          <ShellIconButton
            label={`${isMinimized ? 'Restore' : 'Minimize'} ${CHAT_TITLE}`}
            onClick={() => setIsChatMinimized(!isMinimized)}
            size={size}
          >
            {isMinimized ? <RestoreIcon/> : <MinimizeIcon/>}
          </ShellIconButton>
        </>
      )}
      <ShellIconButton label={`Close ${CHAT_TITLE}`} onClick={() => setIsBotVisible(false)} size={size}>
        <CloseIcon/>
      </ShellIconButton>
    </Box>
  )
}
