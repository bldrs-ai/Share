import {BAR_INSET, PANEL_HEADER_HEIGHT_DESKTOP, PANEL_SPLIT_MIN_HEIGHT, RESIZE_STEP} from './shellLayout'


/**
 * Two pinned panels stacked in one column share a horizontal border, and
 * a grab handle on it sizes them against each other (design/new/
 * interface-shell.md §2.4, Follow-up X, #2552): the tree over the chat on
 * the left, Properties over Notes (or whichever two are pinned) on the
 * right. One rule for both columns, here; the handle is SplitHandle.jsx.
 *
 * What is kept is the upper panel's height in px, per column, in
 * ShellSlice's `panelSplits` (per page, as the panels' pins and widths
 * are). Until the user moves it the column is halved. A height kept from a
 * taller window is clamped again as it is drawn, so neither panel goes
 * under PANEL_SPLIT_MIN_HEIGHT when the window shrinks.
 */


/** The chat is not in the left column (closed, or `assist` off) */
export const LEFT_CHAT_NONE = 'none'


/** The chat is pinned: a framed panel under the tree */
export const LEFT_CHAT_PINNED = 'pinned'


/** The chat floats: frameless, fitted under the tree */
export const LEFT_CHAT_FLOATING = 'floating'


/** The chat is in full scene: across the scene, right of the tree */
export const LEFT_CHAT_SCENE = 'scene'


/**
 * @param {number} vh The window's height (UISlice `vh`)
 * @param {{top: number, bottom: number}} bars shellLayout.js#barHeights'
 * @return {number} the height between the bars, where a column is drawn
 */
export function columnHeightOf(vh, bars) {
  return Math.max(0, vh - bars.top - bars.bottom)
}


/**
 * @param {number} columnHeight px
 * @param {number} [lowerCount] How many open panels share the part under
 *   the border: one on the left; on the right every open pinned panel
 *   after the first (rightSplitOf), each of which needs its least
 * @return {number} the tallest the upper panel may be, leaving every lower
 *   one its least
 */
export function splitMax(columnHeight, lowerCount = 1) {
  return Math.max(PANEL_SPLIT_MIN_HEIGHT, columnHeight - (lowerCount * PANEL_SPLIT_MIN_HEIGHT))
}


/**
 * A floating panel's margin on each side in px (PanelHost's HostedPanel),
 * named here because the split has to leave room for it (floatReserve).
 */
export const PANEL_FLOAT_MARGIN = 8


/**
 * The right-hand stack draws its floating panels under the pinned column,
 * in the same slot. Without room kept for them a border dragged to its
 * limit fills the slot with the pinned panels and pushes a floating one
 * (Versions, say) under the bottom bar, its header out of reach. So the
 * split's column is the slot less this: each floating panel's least height
 * and its two margins.
 *
 * @param {number} floatingCount The floating panels drawn in the stack
 * @return {number} px of the slot the split leaves them
 */
export function floatReserve(floatingCount) {
  return floatingCount * (PANEL_SPLIT_MIN_HEIGHT + (2 * PANEL_FLOAT_MARGIN))
}


/**
 * @param {number} px The upper panel's height asked for
 * @param {number} columnHeight px
 * @param {number} [lowerCount] The open panels under the border (splitMax)
 * @return {number} px rounded and kept where every panel gets at least
 *   PANEL_SPLIT_MIN_HEIGHT; a column too short for all of them is shared
 *   out evenly
 */
export function clampSplit(px, columnHeight, lowerCount = 1) {
  const panels = lowerCount + 1
  if (columnHeight < panels * PANEL_SPLIT_MIN_HEIGHT) {
    return Math.round(columnHeight / panels)
  }
  return Math.max(PANEL_SPLIT_MIN_HEIGHT, Math.min(splitMax(columnHeight, lowerCount), Math.round(px)))
}


/**
 * The least height of each open panel under the border. Normally
 * PANEL_SPLIT_MIN_HEIGHT; in a column too short for every panel's least
 * (a short window, clampSplit's even share) it drops to that share, or the
 * lower panels' floor alone would overflow the column under the bottom bar.
 * Never under a header, which a panel always shows.
 *
 * @param {number} columnHeight px
 * @param {number} splitTop The upper panel's height as drawn (splitTopOf)
 * @param {number} [lowerCount] The open panels under the border (splitMax)
 * @return {number} px
 */
export function lowerMinOf(columnHeight, splitTop, lowerCount = 1) {
  const share = Math.floor((columnHeight - splitTop) / lowerCount)
  return Math.min(PANEL_SPLIT_MIN_HEIGHT, Math.max(PANEL_HEADER_HEIGHT_DESKTOP, share))
}


/**
 * @param {number|undefined} stored ShellSlice `panelSplits[column]`, if
 *   the user has moved the border
 * @param {number} columnHeight px
 * @param {number} [lowerCount] The open panels under the border (splitMax)
 * @return {number} the upper panel's height as drawn
 */
export function splitTopOf(stored, columnHeight, lowerCount = 1) {
  return clampSplit(Number.isFinite(stored) ? stored : columnHeight / 2, columnHeight, lowerCount)
}


/**
 * The handle's keys: Up raises the border (the upper panel shrinks), Down
 * lowers it, by the width handle's step (RESIZE_STEP).
 *
 * @param {string} key KeyboardEvent#key
 * @return {number|null} the px to add to the upper panel, or null for a
 *   key the handle leaves alone
 */
export function splitKeyStep(key) {
  if (key === 'ArrowUp') {
    return -RESIZE_STEP
  }
  if (key === 'ArrowDown') {
    return RESIZE_STEP
  }
  return null
}


/**
 * Where the left column's two tenants go (Follow-up X): the pinned tree on
 * top, against the Sessions drawer's edge (or the window's when Sessions
 * is hidden; both are main's left edge, ShellRoot), and the chat under it.
 *
 * - No pinned tree: the chat as before (top 0).
 * - The tree alone, or with the chat in full scene (which then starts right
 *   of the tree): the tree is the column's height, or its header while
 *   minimized.
 * - The tree minimized, the chat open: the tree is its header, the chat
 *   starts under it.
 * - The chat minimized: its header goes to the column's foot (a floating
 *   one keeps its inset there) and the tree takes the rest.
 * - Both open: split at `splitTop` (splitTopOf), the border's handle on
 *   the tree's foot.
 *
 * @param {object} args
 * @param {boolean} args.hasTree The tree is pinned and drawn
 * @param {boolean} args.isTreeMinimized
 * @param {string} args.chat LEFT_CHAT_*
 * @param {boolean} args.isChatMinimized
 * @param {number} args.columnHeight px between the bars
 * @param {number} [args.split] ShellSlice `panelSplits` for the column
 * @return {object} `{treeHeight, chatTop, splitTop}`: the tree's height;
 *   how far below the column's top the chat starts (its frame adds its own
 *   inset when floating); the split's upper height, or null when there is
 *   no shared border to drag
 */
export function leftColumnLayout({hasTree, isTreeMinimized, chat, isChatMinimized, columnHeight, split}) {
  if (!hasTree) {
    return {treeHeight: 0, chatTop: 0, splitTop: null}
  }
  const header = PANEL_HEADER_HEIGHT_DESKTOP
  if (chat === LEFT_CHAT_NONE || chat === LEFT_CHAT_SCENE) {
    return {treeHeight: isTreeMinimized ? header : columnHeight, chatTop: 0, splitTop: null}
  }
  if (isTreeMinimized) {
    return {treeHeight: header, chatTop: header, splitTop: null}
  }
  if (isChatMinimized) {
    const footer = chat === LEFT_CHAT_FLOATING ? header + (2 * BAR_INSET) : header
    const treeHeight = Math.max(header, columnHeight - footer)
    return {treeHeight, chatTop: treeHeight, splitTop: null}
  }
  const splitTop = splitTopOf(split, columnHeight)
  return {treeHeight: splitTop, chatTop: splitTop, splitTop}
}


/**
 * The right-hand column's split (Follow-up X): the first pinned panel
 * that is open over the next one that is, Properties over Notes in the
 * order they were pinned. A minimized panel is its header and takes no
 * part; with fewer than two open there is no border to drag.
 *
 * @param {Array<string>} pinned The column's pinned panel ids, in order
 * @param {Array<string>} minimized ShellSlice `minimizedPanels`
 * @return {object|null} `{upper, lower}`: the panel over the border and
 *   the open ones under it, or null
 */
export function rightSplitOf(pinned, minimized) {
  const open = pinned.filter((id) => !minimized.includes(id))
  return open.length < 2 ? null : {upper: open[0], lower: open.slice(1)}
}
