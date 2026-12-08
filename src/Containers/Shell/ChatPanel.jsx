import React, {ReactElement, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore} from 'react'
import {createPortal} from 'react-dom'
import {Box, Paper, Slider, Typography, useMediaQuery} from '@mui/material'
import {alpha, useTheme} from '@mui/material/styles'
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
import {hostedSettingsView} from '../../Components/Bot/assistChatView'
import {useIsMobile} from '../../Components/Hooks'
import {PANEL_COLUMN_CHAT, PANEL_COLUMN_RIGHT, CHAT_WIDTH_DEFAULT, CHAT_WIDTH_MIN, chatWidthOf} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {ResizeHandle} from './PanelHost'
import ShellIconButton from './ShellIconButton'
import ChatPanelBody, {ChatTokens} from './ChatPanelBody'
import ChatHeaderActions from './chatHeaderActions'
import {useChatHost} from './chatHost'
import {useLeftColumn} from './LeftPanelHost'
import {appsMode, appsOverlayWidth} from './appsState'
import {
  CHAT_BACKING_FRAME,
  CHAT_BACKING_VEIL,
  CHAT_TITLE,
  ESCAPE_LEAVE_FULL_SCENE,
  chatEscapeStep,
  chatFrameView,
  chatFullSceneRight,
} from './chatState'
import {isRightStackPanelOn} from './panels'
import {
  BAR_INSET,
  CHAT_FULL_SCENE_MIN_WIDTH,
  CHAT_GLASS_ALPHA,
  CHAT_GLASS_BLUR,
  CHAT_SLIDER_MIN_CHAT_WIDTH,
  CHAT_SWITCH_DOT,
  CHAT_SWITCH_RING,
  CHAT_SWITCH_STROKE,
  CHAT_VEIL_SLIDER_MIN_WIDTH,
  CHAT_VEIL_SLIDER_STEP,
  CHAT_VEIL_SLIDER_WIDTH,
  PANEL_BUTTON_DESKTOP,
  PANEL_HEADER_GAP,
  PANEL_HEADER_HEIGHT_DESKTOP,
  PANEL_HEADER_PAD_END,
  appsDrawerWidthOf,
  barHeights,
  chatFloatHeight,
} from './shellLayout'


/** The bld chip's button's id, where a closed chat gives focus back. */
export const BLD_CHIP_BUTTON_ID = 'bld-chip-button'


const PERCENT = 100

// The floating chat's glass and its composer lift off the model as a
// floating panel does (PanelHost's floating Paper, elevation 3).
const FLOAT_ELEVATION = 3

// What takes the pointer in a frameless chat (DesktopChat): BotChat's
// surfaces, found by the test ids BotChat gives them in either shell (a
// bubble, a reply's rating row, a task chip, the paused notice, the
// composer, the settings view), and the resize handle. The header group
// turns them on for itself.
export const CHAT_SURFACES_SELECTOR = [
  'HostedMessage-Bubble', 'BotChat-Feedback', 'BotChat-Action', 'BotChat-Paused', 'BotChat-Composer', 'BotSettings',
].map((id) => `[data-testid="${id}"]`).concat('[role="separator"]').join(', ')

// BotChat's message input (hosted, a contenteditable that holds element
// mentions, Bot/MentionInput.jsx) and its scrolling message list.
const INPUT_SELECTOR = '[aria-label="Message the assistant"]'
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
 * resizing only restyle it and never remount the body BotChat sits in
 * (design/new/interface-shell.md §2.6; Follow-up D, #2493, for the frame):
 * - Floating: above the bottom bar's left end, the full height between
 *   the bars (shellLayout.js#chatFloatHeight; Follow-up H, #2501), and
 *   frameless: no panel behind it, the bubbles and the composer over the
 *   model on their own fills. The glass frame and its header are drawn
 *   while the pointer is over the chat or focus is inside it
 *   (chatState.js#chatFrameView). The header's switch puts a paper backing
 *   behind the messages at the slider's opacity; off by default.
 * - Pinned: a framed column on the left between the bars, as a pinned
 *   panel is on the right, drawn over the canvas (§2.4: the viewer follows
 *   window resizes only, so the model area is not narrowed).
 * - Minimized: its header only, where it was.
 * - Full-scene: the scene between the bars, the chat across its width left
 *   of whatever is open on the right (chatState.js#chatFullSceneRight),
 *   over a veil the switch turns on and off (on by default) at the
 *   slider's opacity. The veil takes the pointer, so the canvas under it is
 *   out of reach until the user leaves full-scene or turns the veil off.
 *
 * Where nothing is drawn behind it (floating, or full scene with the veil
 * off), the frame is `pointer-events: none` and only its surfaces take
 * them back (CHAT_SURFACES_SELECTOR, the header and the resize handle), as
 * the mocks do: a click or drag in the space between and beside the
 * bubbles reaches the model, while a bubble still selects its text, and a
 * wheel or touch over one scrolls the list it is in (the browser scrolls
 * the nearest scrolling ancestor of what is under the pointer, whatever
 * its `pointer-events`).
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
  const isBackingOn = useStore((state) => state.isChatBackingOn)
  const isVeilOn = useStore((state) => state.isChatVeilOn)
  const width = useStore(chatWidthOf)
  const isSettingsOpen = useSyncExternalStore(hostedSettingsView.subscribe, hostedSettingsView.get)
  const canHover = !useMediaQuery('(hover: none)', {noSsr: true})
  const [paper, setPaper] = useState(null)
  const {isHovered, hasFocus, isDragging} = useFrameAttention(paper)
  const panelMargin = Number.parseFloat(theme.spacing(1))
  const stackRight = useStore((state) => chatFullSceneRight({
    shown: state.openPanels.filter((id) => isRightStackPanelOn(state, id)),
    pinned: state.pinnedPanels,
    panelWidth: state.panelWidths[PANEL_COLUMN_RIGHT],
    panelMargin,
    appsWidth: appsOverlayWidth(appsMode(state, false), appsDrawerWidthOf(state)),
  }))
  const cardReserve = useViewCardReserve(paper, isFullScene, stackRight)
  // A pinned tree above (Follow-up X, #2552; LeftPanelHost.jsx): pinned or
  // floating, the chat starts under it; in full scene, right of it.
  const leftColumn = useLeftColumn()
  // Framed (chatFrameView) is pinned and not in full scene.
  const isOverScrollbar = useScrollbarReach(paper, isFullScene || !isPinned)
  const view = chatFrameView({
    isPinned, isMinimized, isFullScene, isBackingOn, isVeilOn,
    isHovered, hasFocus, isDragging, isSettingsOpen, canHover,
  })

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
  const paperFill = theme.palette.secondary.workspacePaper
  const fade = theme.transitions.create('opacity', {duration: theme.transitions.duration.shortest})
  let placement
  if (isFullScene) {
    placement = {top: bars.top, bottom: bars.bottom, left: 0, right: 0}
  } else if (isPinned) {
    placement = {
      top: bars.top + leftColumn.chatTop, left: 0, width,
      ...(isMinimized ? {} : {bottom: bars.bottom}),
      borderRight: edge, borderBottom: edge, borderRadius: `0 0 ${radius} 0`,
      overflow: 'hidden',
    }
  } else {
    placement = {
      left: BAR_INSET, bottom: bars.bottom + BAR_INSET, width,
      // Full height between the bars by default (#2501); minimized, its header.
      height: isMinimized ? 'auto' : chatFloatHeight(bars, leftColumn.chatTop),
      maxHeight: chatFloatHeight(bars, leftColumn.chatTop),
      borderRadius: radius,
      // At full height a short chat sits by the composer, as a chat does,
      // and the space above it is the model's: a spacer before the list's
      // first item takes the free space, and none once the list overflows
      // (not `justify-content: flex-end`, which would put an overflowing
      // list's top out of scroll reach).
      [`& ${SCROLLER_SELECTOR}::before`]: {content: '""', flex: '1 1 auto'},
    }
  }
  const surfaceShadow = `inset 0 0 0 1px ${theme.palette.secondary.workspaceEdge}, ${theme.shadows[FLOAT_ELEVATION]}`
  return (
    <Paper
      ref={setPaper}
      component='section'
      role='region'
      aria-label={CHAT_TITLE}
      elevation={0}
      sx={{
        position: 'absolute',
        boxSizing: 'border-box',
        maxWidth: (theme_) => `calc(100% - ${theme_.spacing(1)})`,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: view.isFramed ? paperFill : 'transparent',
        backgroundImage: 'none',
        ...(view.isFramed ? {pointerEvents: 'auto'} : {
          // Frameless: only what is drawn takes the pointer (above).
          'pointerEvents': 'none',
          [`& ${CHAT_SURFACES_SELECTOR}`]: {pointerEvents: 'auto'},
          // The list's own scrollbar, while the pointer is over its gutter
          // (useScrollbarReach): the rest of the list stays the model's.
          [`&[data-scrollbar-reach="true"] ${SCROLLER_SELECTOR}`]: {pointerEvents: 'auto'},
          // The composer and the settings view lift off the model, as the
          // mocks' composer does; the bubbles keep their fill and hairline.
          '& [data-testid="BotChat-Composer"]': {boxShadow: surfaceShadow},
          '& [data-testid="BotSettings"]': {
            backgroundColor: paperFill,
            borderRadius: radius,
            boxShadow: surfaceShadow,
            p: 1,
          },
        }),
        ...placement,
      }}
      data-testid='ChatPanel'
      data-pinned={isPinned}
      data-minimized={isMinimized}
      data-full-scene={isFullScene}
      data-framed={view.isFramed}
      data-scrollbar-reach={isOverScrollbar}
    >
      {view.backing === CHAT_BACKING_VEIL && (
        <Box
          aria-hidden='true'
          sx={{position: 'absolute', inset: 0, pointerEvents: 'auto', backgroundColor: paperFill, opacity: veilOpacity}}
          data-testid='ChatPanel-Veil'
        />
      )}
      {(!view.isFramed && !isFullScene) && (
        <Box
          aria-hidden='true'
          sx={{
            'position': 'absolute',
            'inset': 0,
            'pointerEvents': 'none',
            'borderRadius': radius,
            'backgroundColor': alpha(paperFill, CHAT_GLASS_ALPHA),
            'backdropFilter': `blur(${CHAT_GLASS_BLUR}px)`,
            'boxShadow': `inset 0 0 0 1px ${theme.palette.secondary.workspaceBorder}, ${theme.shadows[FLOAT_ELEVATION]}`,
            'opacity': view.isGlassShown ? 1 : 0,
            'transition': fade,
            '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
          }}
          data-testid='ChatPanel-Glass'
          data-shown={view.isGlassShown}
        />
      )}
      {(view.backing === CHAT_BACKING_FRAME && !isMinimized) && (
        // Below the header row, behind the messages and the composer. A
        // backing that is drawn takes the pointer: a click on paper is not
        // meant for the model hidden behind it.
        <Box
          aria-hidden='true'
          sx={{
            position: 'absolute',
            top: PANEL_HEADER_HEIGHT_DESKTOP,
            left: 0,
            right: 0,
            bottom: 0,
            pointerEvents: 'auto',
            borderRadius: radius,
            backgroundColor: paperFill,
            opacity: veilOpacity,
          }}
          data-testid='ChatPanel-Backing'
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
            // Across the scene, left of what is open on the right; past
            // the floor a panel overlaps it instead (CHAT_FULL_SCENE_MIN_WIDTH).
            mr: `${Math.max(stackRight, cardReserve)}px`,
            ml: leftColumn.hasTree ? `${width}px` : 0,
            minWidth: CHAT_FULL_SCENE_MIN_WIDTH,
            px: `${BAR_INSET}px`,
          } : {}),
        }}
        data-testid='ChatPanel-Column'
      >
        <Box
          sx={{
            'flex': '0 0 auto',
            'pointerEvents': 'auto',
            'opacity': view.isHeaderShown ? 1 : 0,
            'transition': fade,
            '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
          }}
          data-testid='ChatPanel-HeaderGroup'
          data-shown={view.isHeaderShown}
        >
          <ChatHeader
            isPinned={isPinned}
            isMinimized={isMinimized}
            isFullScene={isFullScene}
            hasOpacityControl={view.hasOpacityControl}
            hasSlider={isFullScene || width >= CHAT_SLIDER_MIN_CHAT_WIDTH}
          />
          {/* The session tokens ride with the header: with no panel behind
              the messages, the frame is where a line of small text reads. */}
          {!isMinimized && <ChatTokens/>}
        </Box>
        <ChatPanelBody isHidden={isMinimized} hasTokens={false}/>
      </Box>
      {(!isFullScene && !isMinimized) && (
        <ResizeHandle
          title={CHAT_TITLE}
          column={PANEL_COLUMN_CHAT}
          edge='right'
          defaultWidth={CHAT_WIDTH_DEFAULT}
          minWidth={CHAT_WIDTH_MIN}
        />
      )}
    </Paper>
  )
}


/**
 * What reveals the floating chat's frame (chatState.js#chatFrameView): the
 * pointer over it, focus inside it, a resize drag on its handle. Native
 * listeners on the frame's element, not React's: BotChat is a DOM child of
 * the frame but a React child of ChatSession, so React's focus and pointer
 * events from inside it bubble to ChatSession, never here.
 *
 * `pointerenter` and `pointerleave` fire on every ancestor of what the
 * pointer enters, `pointer-events: none` ones too, so the frame hears the
 * pointer arrive on a bubble or the composer and not on the empty space
 * between them, which is the model's.
 *
 * @param {HTMLElement|null} el the frame
 * @return {{isHovered: boolean, hasFocus: boolean, isDragging: boolean}}
 */
function useFrameAttention(el) {
  const [isHovered, setIsHovered] = useState(false)
  const [hasFocus, setHasFocus] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  useEffect(() => {
    if (!el) {
      return undefined
    }
    setHasFocus(el.contains(document.activeElement))
    const onEnter = () => setIsHovered(true)
    const onLeave = () => setIsHovered(false)
    const onFocusIn = () => setHasFocus(true)
    // Focus moving to another element inside keeps it.
    const onFocusOut = (event) => setHasFocus(el.contains(event.relatedTarget))
    const onEnd = () => setIsDragging(false)
    const onDown = (event) => {
      if (event.target?.closest?.('[role="separator"]')) {
        setIsDragging(true)
        window.addEventListener('pointerup', onEnd, {once: true})
        window.addEventListener('pointercancel', onEnd, {once: true})
      }
    }
    el.addEventListener('pointerenter', onEnter)
    el.addEventListener('pointerleave', onLeave)
    el.addEventListener('focusin', onFocusIn)
    el.addEventListener('focusout', onFocusOut)
    el.addEventListener('pointerdown', onDown)
    return () => {
      el.removeEventListener('pointerenter', onEnter)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('focusin', onFocusIn)
      el.removeEventListener('focusout', onFocusOut)
      el.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }
  }, [el])
  return {isHovered, hasFocus, isDragging}
}


/**
 * Whether the pointer is over the message list's scrollbar, in a frameless
 * chat (Follow-up D review, #2493). The list takes no pointer there, so
 * that the space between and beside the bubbles is the model's, which
 * would send a press on its scrollbar to the model too. So the frame hands
 * the list the pointer while the pointer is over its gutter, the strip
 * between its content box (`clientWidth`) and its border box, and keeps
 * it for a drag begun there (a button held), so the native scrollbar is
 * pressed and dragged as anywhere else.
 *
 * The list takes no pointer events while it doesn't have the pointer, so
 * this listens on `window` (capture, passive) and tests the gutter's box,
 * only while the chat is frameless. Where scrollbars overlay the content
 * and take no width (macOS by default, touch screens, a headless browser)
 * there is no gutter: nothing changes there, and the list scrolls by the
 * wheel, a trackpad or touch over a bubble, as before.
 *
 * @param {HTMLElement|null} el the frame
 * @param {boolean} isOn the chat is frameless
 * @return {boolean}
 */
function useScrollbarReach(el, isOn) {
  const [isOver, setIsOver] = useState(false)
  useEffect(() => {
    if (!el || !isOn) {
      setIsOver(false)
      return undefined
    }
    let over = false
    const onMove = (event) => {
      if (over && event.buttons !== 0) {
        return
      }
      const list = el.querySelector(SCROLLER_SELECTOR)
      const gutter = list ? list.offsetWidth - list.clientWidth - list.clientLeft : 0
      let next = false
      if (list && gutter > 0) {
        const box = list.getBoundingClientRect()
        next = event.clientX >= box.right - gutter && event.clientX <= box.right &&
          event.clientY >= box.top && event.clientY <= box.bottom
      }
      if (next !== over) {
        over = next
        setIsOver(next)
      }
    }
    window.addEventListener('pointermove', onMove, {capture: true, passive: true})
    window.addEventListener('pointerup', onMove, {capture: true, passive: true})
    return () => {
      window.removeEventListener('pointermove', onMove, {capture: true})
      window.removeEventListener('pointerup', onMove, {capture: true})
    }
  }, [el, isOn])
  return isOver
}


/**
 * In full scene, how far from the scene's right edge the Cut/Display card
 * reaches, plus a gap, so the chat ends left of it (chatState.js
 * #chatFullSceneRight). The card is as wide as its content and keeps no
 * width in the store, so this one is measured: its left edge against the
 * frame's right, again when it resizes, when the store moves it (the
 * right-hand stack's width, `stackRight`) and when the window resizes.
 *
 * @param {HTMLElement|null} frame the chat's frame, spanning the scene in full scene
 * @param {boolean} isFullScene
 * @param {number} stackRight what the store's panels need, which moves the card
 * @return {number} px, 0 with no card or out of full scene
 */
function useViewCardReserve(frame, isFullScene, stackRight) {
  const viewCard = useStore((state) => state.viewCard)
  const [reserve, setReserve] = useState(0)
  useLayoutEffect(() => {
    const card = (isFullScene && viewCard && frame) ?
      document.querySelector(`[data-testid="ViewCard-${viewCard}"]`) : null
    if (!card) {
      setReserve(0)
      return undefined
    }
    const measure = () => {
      setReserve(Math.max(0, frame.getBoundingClientRect().right - card.getBoundingClientRect().left + BAR_INSET))
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(card)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [frame, isFullScene, viewCard, stackRight])
  return reserve
}


/**
 * The desktop chat's one header (Follow-up A, #2484: the mocks draw no
 * second one inside the chat): the title, then, floating, the opacity
 * slider and its switch (Follow-up D, #2493), Settings
 * (chatHeaderActions.jsx), Full scene, Pin or Unpin and Minimize or Restore
 * in the mocks' order, and Close, which the mocks leave to the chip and
 * Escape but the build keeps in reach.
 *
 * - Floating in a window: on the glass frame, drawn on hover or focus.
 * - Full scene: always drawn, on the glass fill so it reads with the veil
 *   off; no Pin or Minimize, which wait for a window.
 * - Pinned: the pinned panels' header (PanelHeader.jsx): the workspace
 *   paper and a hairline under it, with Minimize or Restore and Unpin, and
 *   no Full scene or opacity control, as the mocks' pinned chat.
 *
 * @property {boolean} isPinned A column on the left
 * @property {boolean} isMinimized Collapsed to this header
 * @property {boolean} isFullScene Over the scene
 * @property {boolean} hasOpacityControl The slider and switch are drawn
 * @property {boolean} hasSlider The chat is wide enough for the slider
 *   (CHAT_SLIDER_MIN_CHAT_WIDTH); below it only the switch is drawn, and
 *   only then may the title truncate, so every button stays inside the
 *   frame down to CHAT_WIDTH_MIN
 * @return {ReactElement}
 */
function ChatHeader({isPinned, isMinimized, isFullScene, hasOpacityControl, hasSlider}) {
  const theme = useTheme()
  const setIsBotVisible = useStore((state) => state.setIsBotVisible)
  const setIsChatPinned = useStore((state) => state.setIsChatPinned)
  const setIsChatMinimized = useStore((state) => state.setIsChatMinimized)
  const setIsChatFullScene = useStore((state) => state.setIsChatFullScene)
  // The icons take the header's glyph from ShellIconButton.
  const size = PANEL_BUTTON_DESKTOP
  const isPinnedHeader = isPinned && !isFullScene
  let fill = {}
  if (isPinnedHeader) {
    fill = {
      backgroundColor: theme.palette.secondary.workspacePaper,
      borderBottom: `1px solid ${theme.palette.secondary.workspaceEdge}`,
    }
  } else if (isFullScene) {
    fill = {
      backgroundColor: alpha(theme.palette.secondary.workspacePaper, CHAT_GLASS_ALPHA),
      backdropFilter: `blur(${CHAT_GLASS_BLUR}px)`,
      borderRadius: `${theme.shape.borderRadius}px`,
    }
  }
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: `${PANEL_HEADER_GAP}px`,
        boxSizing: 'border-box',
        minHeight: PANEL_HEADER_HEIGHT_DESKTOP,
        pl: 2,
        pr: PANEL_HEADER_PAD_END,
        ...fill,
      }}
      data-testid='ChatPanel-Header'
    >
      <Typography
        variant='body1'
        component='h2'
        noWrap
        sx={{flex: `0 ${(hasOpacityControl && hasSlider) ? 0 : 1} auto`, minWidth: 0, mr: 'auto', fontWeight: 'fontWeightMedium'}}
      >
        {CHAT_TITLE}
      </Typography>
      {hasOpacityControl && <OpacityControl isFullScene={isFullScene} hasSlider={hasSlider}/>}
      <ChatHeaderActions size={size}/>
      {!isPinnedHeader && (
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
      )}
      {!isFullScene && (
        <>
          {/* The pinned panels' order (PanelHeader.jsx): Minimize, then Unpin. */}
          {isPinnedHeader && <MinimizeButton isMinimized={isMinimized} onClick={() => setIsChatMinimized(!isMinimized)} size={size}/>}
          <ShellIconButton
            label={`${isPinned ? 'Unpin' : 'Pin'} ${CHAT_TITLE}`}
            isPressed={isPinned}
            onClick={() => setIsChatPinned(!isPinned)}
            size={size}
          >
            {isPinned ? <PinnedIcon/> : <PinIcon/>}
          </ShellIconButton>
          {!isPinnedHeader && <MinimizeButton isMinimized={isMinimized} onClick={() => setIsChatMinimized(!isMinimized)} size={size}/>}
        </>
      )}
      <ShellIconButton label={`Close ${CHAT_TITLE}`} onClick={() => setIsBotVisible(false)} size={size}>
        <CloseIcon/>
      </ShellIconButton>
    </Box>
  )
}


/**
 * The header's Minimize or Restore.
 *
 * @property {boolean} isMinimized Collapsed to its header now
 * @property {Function} onClick Toggles it
 * @property {number} size The header's button size
 * @return {ReactElement}
 */
function MinimizeButton({isMinimized, onClick, size}) {
  return (
    <ShellIconButton label={`${isMinimized ? 'Restore' : 'Minimize'} ${CHAT_TITLE}`} onClick={onClick} size={size}>
      {isMinimized ? <RestoreIcon/> : <MinimizeIcon/>}
    </ShellIconButton>
  )
}


/**
 * The floating chat's opacity control (Follow-up D, #2493; the mocks'
 * "Opacity" slider and "Opacity on" switch): one slider value
 * (`chatVeilOpacity`) for what the switch draws, which is the paper
 * backing behind a windowed chat (off by default) or the veil over the
 * scene in full scene (on by default), each switch kept on its own. The
 * slider shrinks before the title does, down to CHAT_VEIL_SLIDER_MIN_WIDTH,
 * so the header fits the narrowest chat; it is dimmed, not disabled, while
 * its switch is off, as the mocks draw it.
 *
 * @property {boolean} isFullScene The veil's switch, else the backing's
 * @property {boolean} hasSlider Draw the slider; a narrow chat keeps the switch only
 * @return {ReactElement}
 */
function OpacityControl({isFullScene, hasSlider}) {
  const theme = useTheme()
  const opacity = useStore((state) => state.chatVeilOpacity)
  const setOpacity = useStore((state) => state.setChatVeilOpacity)
  const isOn = useStore((state) => (isFullScene ? state.isChatVeilOn : state.isChatBackingOn))
  const setIsOn = useStore((state) => (isFullScene ? state.setIsChatVeilOn : state.setIsChatBackingOn))
  const percent = `${Math.round(opacity * PERCENT)}%`
  let hint
  if (isFullScene) {
    hint = isOn ? 'Opacity on. Click to see the scene' : 'Opacity off. Click to turn it back on'
  } else {
    hint = isOn ? 'Backing on. Click to see the scene behind the chat' : 'Backing off. Click to put paper behind the chat'
  }
  return (
    <>
      {hasSlider && (
        <Box
          sx={{
            flex: `0 1 ${CHAT_VEIL_SLIDER_WIDTH}px`,
            minWidth: CHAT_VEIL_SLIDER_MIN_WIDTH,
            display: 'flex',
            alignItems: 'center',
            px: 1,
            boxSizing: 'border-box',
          }}
          title={`${isFullScene ? 'Opacity' : 'Backing opacity'} ${percent}`}
        >
          <Slider
            size='small'
            min={0}
            max={1}
            step={CHAT_VEIL_SLIDER_STEP}
            value={opacity}
            onChange={(event, value) => setOpacity(value)}
            aria-label='Opacity'
            getAriaValueText={() => percent}
            valueLabelDisplay='auto'
            valueLabelFormat={(value) => `${Math.round(value * PERCENT)}%`}
            sx={{opacity: isOn ? 1 : theme.palette.action.disabledOpacity}}
            data-testid='ChatPanel-VeilOpacity'
          />
        </Box>
      )}
      <Box
        component='button'
        type='button'
        role='switch'
        aria-checked={isOn}
        aria-label='Opacity on'
        title={hint}
        onClick={() => setIsOn(!isOn)}
        sx={{
          'flex': '0 0 auto',
          'width': PANEL_BUTTON_DESKTOP,
          'height': PANEL_BUTTON_DESKTOP,
          'p': 0,
          'border': 0,
          'background': 'none',
          'cursor': 'pointer',
          'borderRadius': `${theme.shape.borderRadius}px`,
          'display': 'flex',
          'alignItems': 'center',
          'justifyContent': 'center',
          'color': theme.palette.action.active,
          '&:hover': {backgroundColor: theme.palette.action.hover},
          '&:focus-visible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '1px'},
        }}
        data-testid='ChatPanel-OpacitySwitch'
      >
        <Box
          component='span'
          aria-hidden='true'
          sx={{
            width: CHAT_SWITCH_RING,
            height: CHAT_SWITCH_RING,
            boxSizing: 'border-box',
            borderRadius: '50%',
            border: `${CHAT_SWITCH_STROKE}px solid currentColor`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Box
            component='span'
            sx={{
              width: CHAT_SWITCH_DOT,
              height: CHAT_SWITCH_DOT,
              borderRadius: '50%',
              backgroundColor: isOn ? 'currentColor' : 'transparent',
            }}
          />
        </Box>
      </Box>
    </>
  )
}
