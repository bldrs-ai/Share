import {parseMentions} from '../../Components/Bot/chatMentions'
import useStore from '../../store/useStore'
import {DEFAULT_MODEL_LABEL} from '../../tools/assistModels'
import {BAR_INSET, BLD_SUMMARY_MAX_CHARS} from './shellLayout'


/**
 * The bld chip's and the chat's small decisions (design/new/
 * interface-shell.md §2.3, §2.6, Slice 7), kept out of the components so
 * each is tested on its own.
 */


/** The chat's title: the desktop header's, the phone sheet's, and its region's name. */
export const CHAT_TITLE = 'bld'


// Any other inline Markdown link or image on one line, `[text](url)` or
// `![alt](url)`; the target may hold one level of parentheses, as a
// Wikipedia URL does. Element ref links are read by chatMentions.js first.
const MARKDOWN_LINK = /!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g


/**
 * A line as a reader of the chat sees its links (#2501): an element chip
 * (`[Wand-036](ref:g…)`, the assistant's ref links and the user's mentions,
 * parsed by chatMentions.js#parseMentions, the parser the user's bubble
 * draws its chips from) as its label, any other Markdown link as its text,
 * an image as its alt text. Everything else is left as written.
 *
 * @param {string} text
 * @return {string}
 */
export function linksAsText(text) {
  return parseMentions(text)
    .map((segment) => (segment.type === 'mention' ? segment.label : segment.text))
    .join('')
    .replace(MARKDOWN_LINK, (whole, label) => label)
}


// A label stored before #2501 could end in a link the ellipsis cut: in its
// target, `[Together](ref:e…`, or in its text, `[Toget…`.
const CUT_LINK_TARGET = /!?\[([^\]\n]*)\]\([^)\n]*…$/
const CUT_LINK_TEXT = /!?\[([^\]\n]*…)$/


/**
 * A saved chat's label as stored in its index row (assistSessions.js
 * `summary`), read as text. A row written since #2501 already is
 * ({@link sessionSummary}); one written before it can hold a link's markup,
 * whole or cut by the ellipsis, and is not rewritten until its chat
 * changes, so the drawer reads every stored label through this.
 *
 * @param {string} label
 * @return {string}
 */
export function storedSessionLabel(label) {
  if (typeof label !== 'string') {
    return label
  }
  return linksAsText(label)
    .replace(CUT_LINK_TARGET, (whole, text) => `${text}…`)
    .replace(CUT_LINK_TEXT, (whole, text) => text)
}


/**
 * What the bld chip says about the last reply: the first line of the
 * newest assistant bubble that has text, with its links read as their text
 * ({@link linksAsText}), its Markdown line marks (heading `#`, quote `>`,
 * list `-`/`*`/`+`/`1.`) and inline emphasis and code ticks taken off,
 * whitespace collapsed, cut at `maxChars` with an ellipsis. Markup goes
 * first and the cut after, so a label is never cut inside a link. While a
 * reply streams it is the reply so far.
 *
 * Not a summary the model wrote: nothing asks for one (no extra request, no
 * spend); the chat holds only the bubbles, so the chip shows the reply's
 * own opening line. Errors, notices, the user's own words and task chips
 * are not replies.
 *
 * @param {Array<object>} messages the chat's (assistState.js `assistChat`)
 * @param {number} [maxChars]
 * @return {string|null} the line, or null when no reply has text yet
 */
export function replySummary(messages, maxChars = BLD_SUMMARY_MAX_CHARS) {
  const reply = [...(messages ?? [])].reverse()
    .find((message) => message.kind === 'assistant' && typeof message.text === 'string' && message.text.trim() !== '')
  if (!reply) {
    return null
  }
  const firstLine = reply.text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  // Links before emphasis: a URL or a ref can hold `_` and `~`.
  const plain = linksAsText(firstLine)
    .replace(/^(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)+/, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (plain === '') {
    return null
  }
  return clip(plain, maxChars)
}


/** What a saved chat's label starts with while it has the user's words and no reply yet (the mocks' "You: "). */
export const SESSION_SUMMARY_YOU = 'You: '


/**
 * A saved chat's label in the Sessions drawer (interface-shell.md §2.5,
 * "Follow-up E"): the bld chip's summary of it ({@link replySummary}), the
 * same function, so a row and the chip never say different things about a
 * chat with a reply. Before any reply, the chip says "Ask bld", which is a
 * prompt, not a label; the row says the user's own newest message instead,
 * as the mocks' rows do: "You: " and its first line, its element mentions
 * and links read as their text ({@link linksAsText}), whitespace
 * collapsed, cut at `maxChars`. A chat with neither has no label, and
 * isn't listed.
 *
 * @param {Array<object>} messages the chat's bubbles (assistChat's, or a saved log's)
 * @param {number} [maxChars]
 * @return {string|null}
 */
export function sessionSummary(messages, maxChars = BLD_SUMMARY_MAX_CHARS) {
  const reply = replySummary(messages, maxChars)
  if (reply !== null) {
    return reply
  }
  const mine = [...(messages ?? [])].reverse()
    .find((message) => message.kind === 'user' && typeof message.text === 'string' && message.text.trim() !== '')
  if (!mine) {
    return null
  }
  const firstLine = mine.text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  return clip(`${SESSION_SUMMARY_YOU}${linksAsText(firstLine).replace(/\s+/g, ' ').trim()}`, maxChars)
}


/**
 * @param {string} text
 * @param {number} maxChars
 * @return {string} it, or cut to `maxChars` with an ellipsis
 */
function clip(text, maxChars) {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1).trimEnd()}…` : text
}


/**
 * The chip's model button's label: what BotSettings would say answers next.
 *
 * @param {object} choice assistModelChoice.js's `{freeModels, model}`
 * @param {boolean} hasKey a key of the user's own is set (that transport
 *   always uses the default model, BotSettings.tsx)
 * @return {string}
 */
export function modelChoiceLabel(choice, hasKey) {
  if (hasKey) {
    return DEFAULT_MODEL_LABEL
  }
  if (choice?.freeModels) {
    return 'Free models'
  }
  return choice?.model ?? DEFAULT_MODEL_LABEL
}


/** Escape leaves full-scene first (§2.6). */
export const ESCAPE_LEAVE_FULL_SCENE = 'leaveFullScene'


/** Then it closes the chat. */
export const ESCAPE_CLOSE = 'close'


/**
 * The chat's step on the Escape ladder (§3.4): what one Escape that reached
 * the chat does. Steps above it (a menu or select open inside the chat or
 * hanging from the chip) take their own Escape and mark it handled before
 * it gets here, so a `defaultPrevented` Escape is not the chat's; below it,
 * an Escape the chat didn't take goes on to the canvas's handler as before.
 *
 * @param {object} args
 * @param {boolean} args.isFullScene
 * @param {boolean} args.isMobile a phone draws no full-scene
 * @return {string} ESCAPE_LEAVE_FULL_SCENE or ESCAPE_CLOSE
 */
export function chatEscapeStep({isFullScene, isMobile}) {
  return (isFullScene && !isMobile) ? ESCAPE_LEAVE_FULL_SCENE : ESCAPE_CLOSE
}


/** No backing behind the chat: frameless, the model shows between the bubbles. */
export const CHAT_BACKING_NONE = 'none'


/** The windowed chat's backing: paper at the slider's opacity inside the frame's bounds. */
export const CHAT_BACKING_FRAME = 'frame'


/** The full-scene veil: paper at the slider's opacity over the whole scene. */
export const CHAT_BACKING_VEIL = 'veil'


/**
 * How the desktop chat's frame is drawn (design/new/interface-shell.md
 * §2.6, Follow-up D, #2493), from its layout and what the user is doing.
 *
 * - Pinned: a framed panel, as the panel host's pinned ones: an opaque
 *   column, its header always drawn, no glass and no opacity control.
 * - Floating in a window: frameless. The bubbles and the composer sit over
 *   the model on their own fills; the glass frame and its header are drawn
 *   only while the pointer is over the chat, focus is inside it, a resize
 *   drag is under way or BotChat's settings view is open (its menus portal
 *   out of the chat, so focus alone would drop the header under them).
 *   Minimized, the header is all there is, and a screen with no hover
 *   (`@media (hover: none)`) can't reveal it, so both keep it drawn. The
 *   backing behind the messages is the user's switch, off by default.
 * - Full scene: the header is always drawn, as before; the veil is the
 *   switch, on by default.
 *
 * @param {object} args
 * @param {boolean} args.isPinned
 * @param {boolean} args.isMinimized
 * @param {boolean} args.isFullScene wins over pinned, as the frame's placement does
 * @param {boolean} args.isBackingOn the windowed switch (ShellSlice `isChatBackingOn`)
 * @param {boolean} args.isVeilOn the full-scene switch (ShellSlice `isChatVeilOn`)
 * @param {boolean} [args.isHovered]
 * @param {boolean} [args.hasFocus]
 * @param {boolean} [args.isDragging]
 * @param {boolean} [args.isSettingsOpen]
 * @param {boolean} [args.canHover] false where `(hover: none)` matches
 * @return {{isFramed: boolean, isHeaderShown: boolean, isGlassShown: boolean,
 *   hasOpacityControl: boolean, backing: string}}
 */
export function chatFrameView({
  isPinned, isMinimized, isFullScene, isBackingOn, isVeilOn,
  isHovered = false, hasFocus = false, isDragging = false, isSettingsOpen = false, canHover = true,
}) {
  if (isFullScene) {
    return {
      isFramed: false, isHeaderShown: true, isGlassShown: false, hasOpacityControl: true,
      backing: isVeilOn ? CHAT_BACKING_VEIL : CHAT_BACKING_NONE,
    }
  }
  if (isPinned) {
    return {isFramed: true, isHeaderShown: true, isGlassShown: false, hasOpacityControl: false, backing: CHAT_BACKING_NONE}
  }
  const isHeaderShown = isMinimized || !canHover || isHovered || hasFocus || isDragging || isSettingsOpen
  return {
    isFramed: false, isHeaderShown, isGlassShown: isHeaderShown, hasOpacityControl: true,
    backing: isBackingOn ? CHAT_BACKING_FRAME : CHAT_BACKING_NONE,
  }
}


/**
 * How far from the scene's right edge the full-scene chat ends (Follow-up
 * D): left of whatever else is open on the right, so the chat and a panel
 * sit side by side. The right-hand stack's width comes from the store
 * (ShellSlice `panelWidths`), a floating panel's margins included; a
 * floating Apps drawer's from appsState.js; the Cut/Display card, which is
 * as wide as its content, is measured by the caller (`cardReserve`). A
 * pinned Apps column already ends the scene, so it needs nothing here.
 *
 * @param {object} args
 * @param {Array<string>} args.shown the open right-hand panels the desktop host draws
 * @param {Array<string>} args.pinned ShellSlice `pinnedPanels`
 * @param {number} args.panelWidth the stack's one width
 * @param {number} args.panelMargin a floating panel's margin on each side
 * @param {number} args.appsWidth appsState.js#appsOverlayWidth
 * @param {number} [args.cardReserve] the card's left edge from the scene's right, plus a gap
 * @return {number} px
 */
export function chatFullSceneRight({shown, pinned, panelWidth, panelMargin, appsWidth, cardReserve = 0}) {
  const hasFloating = shown.some((id) => !pinned.includes(id))
  const hasPinned = shown.some((id) => pinned.includes(id))
  let stack = 0
  if (hasFloating) {
    stack = panelWidth + (2 * panelMargin)
  } else if (hasPinned) {
    stack = panelWidth
  }
  return Math.max(appsWidth + stack, cardReserve)
}


/**
 * How far in from the window's left edge a left-anchored ViewCube moves to
 * clear the desktop chat (Components/ViewCube/ViewCube.jsx; Follow-up AI,
 * #2597): the chat's right edge, so the cube's own margin is then measured
 * from the chat as it is from the window's edge. The chat is in main, which
 * starts right of an open Sessions drawer, so the drawer's width is part of
 * that edge. Pinned, the chat is a column at main's left; floating, it is
 * inset by BAR_INSET, and covers the full height between the bars, or its
 * header there while minimized, either way over a bottom-left cube, so it
 * is cleared as the floating Apps drawer is cleared on the right
 * (appsState.js#appsViewCubeInset). In full scene the chat is the whole
 * scene: there is no side to move to, and the cube stays where it is. A
 * phone's chat is a sheet the cube already keeps clear of, or not, by the
 * view menu's rule; nothing here.
 *
 * @param {object} args
 * @param {boolean} args.isOpen The chat is shown (`isBotVisible`, under `assist`)
 * @param {boolean} args.isMobile
 * @param {boolean} args.isPinned
 * @param {boolean} args.isFullScene
 * @param {number} args.chatWidth ShellSlice#chatWidthOf
 * @param {number} args.sessionsWidth The open Sessions drawer's width, 0 when closed
 * @return {number} px from the window's left edge to the chat's right edge;
 *   0 with no chat to clear
 */
export function chatViewCubeInset({isOpen, isMobile, isPinned, isFullScene, chatWidth, sessionsWidth}) {
  if (!isOpen || isMobile || isFullScene) {
    return 0
  }
  return sessionsWidth + (isPinned ? 0 : BAR_INSET) + chatWidth
}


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
