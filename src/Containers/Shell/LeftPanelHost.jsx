import React, {ReactElement} from 'react'
import {Box} from '@mui/material'
import {useIsMobile} from '../../Components/Hooks'
import useExistInFeature from '../../hooks/useExistInFeature'
import {PANEL_COLUMN_LEFT, chatWidthOf} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {HostedPanel} from './PanelHost'
import SplitHandle from './SplitHandle'
import {CHAT_TITLE} from './chatState'
import {PANELS} from './panels'
import {
  LEFT_CHAT_FLOATING,
  LEFT_CHAT_NONE,
  LEFT_CHAT_PINNED,
  LEFT_CHAT_SCENE,
  columnHeightOf,
  leftColumnLayout,
} from './panelSplit'
import {PANEL_TREE, isTreePinned} from './pathDropdownState'
import {barHeights} from './shellLayout'


/**
 * The desktop's left column (design/new/interface-shell.md §2.4, §2.6,
 * Follow-up X, #2552): the pinned tree, against main's left edge, which is
 * the Sessions drawer's right edge while it is open and the window's left
 * edge while it is closed (ShellRoot's row). The chat is the column's other
 * tenant, drawn by its own frame (ChatPanel.jsx), which reads the same
 * layout (useLeftColumn) to start under the tree.
 *
 * The tree is one of the panel host's panels: it is pinned, minimized and
 * unpinned through ShellSlice's lists and drawn by PanelHost's HostedPanel
 * with the shared header, so Minimize and Unpin are the other pinned
 * panels'. Its width is the chat's (PANEL_COLUMN_CHAT), so the column keeps
 * one edge, as the right-hand stack does. With the chat open under it the
 * two split the column at a grab handle on the tree's foot (SplitHandle;
 * panelSplit.js#leftColumnLayout).
 *
 * Painted after the chat and before the panel slot (ShellRoot), so it is
 * over a full-scene chat's veil, whose messages start right of it.
 *
 * @property {string} pathPrefix App path prefix, for the tree
 * @property {Function} selectWithShiftClickEvents CadView's tree selection
 * @return {ReactElement|null}
 */
export default function LeftPanelHost({pathPrefix, selectWithShiftClickEvents}) {
  const layout = useLeftColumn()
  const width = useStore(chatWidthOf)
  const isChatPinnedBelow = layout.chat === LEFT_CHAT_PINNED
  if (!layout.hasTree) {
    return null
  }
  const bars = barHeights(false)
  return (
    <Box
      sx={{
        position: 'absolute',
        top: bars.top,
        left: 0,
        display: 'flex',
        flexDirection: 'column',
        pointerEvents: 'none',
      }}
      data-testid='LeftPanelHost'
    >
      <HostedPanel
        id={PANEL_TREE}
        width={width}
        isPinned
        isMinimized={layout.isTreeMinimized}
        // The column's foot takes the rounded corner, unless the pinned
        // chat's frame continues it below.
        isLastPinned={!isChatPinnedBelow}
        side='left'
        height={layout.isTreeMinimized ? undefined : layout.treeHeight}
        splitHandle={layout.splitTop === null ? null : (
          <SplitHandle
            column={PANEL_COLUMN_LEFT}
            value={layout.splitTop}
            columnHeight={layout.columnHeight}
            label={`Resize ${PANELS[PANEL_TREE].title} and ${CHAT_TITLE}`}
          />
        )}
        bodyProps={{pathPrefix, selectWithShiftClickEvents}}
      />
    </Box>
  )
}


/**
 * The left column's layout from the store (panelSplit.js
 * #leftColumnLayout), for the tree's host and the chat's frame, so the two
 * agree on where the border is. Primitives are selected one by one: the
 * store is zustand 4.0, and a selector returning a new object re-renders
 * on every change.
 *
 * @return {object} leftColumnLayout's `{treeHeight, chatTop, splitTop}`
 *   and its inputs `{hasTree, isTreeMinimized, chat, columnHeight}`
 */
export function useLeftColumn() {
  const isMobile = useIsMobile()
  const isAssistOn = useExistInFeature('assist')
  const isPinned = useStore(isTreePinned)
  const isNavTreeEnabled = useStore((state) => state.isNavTreeEnabled)
  const isTreeMinimized = useStore((state) => state.minimizedPanels.includes(PANEL_TREE))
  const isBotVisible = useStore((state) => state.isBotVisible)
  const isChatPinned = useStore((state) => state.isChatPinned)
  const isChatMinimized = useStore((state) => state.isChatMinimized)
  const isChatFullScene = useStore((state) => state.isChatFullScene)
  const split = useStore((state) => state.panelSplits[PANEL_COLUMN_LEFT])
  const vh = useStore((state) => state.vh)
  // A phone pins nothing: its tree is the dropdown's, its chat a sheet.
  const hasTree = !isMobile && isPinned && isNavTreeEnabled
  let chat = LEFT_CHAT_NONE
  if (isAssistOn && isBotVisible) {
    if (isChatFullScene) {
      chat = LEFT_CHAT_SCENE
    } else {
      chat = isChatPinned ? LEFT_CHAT_PINNED : LEFT_CHAT_FLOATING
    }
  }
  const columnHeight = columnHeightOf(vh, barHeights(false))
  const layout = leftColumnLayout({hasTree, isTreeMinimized, chat, isChatMinimized, columnHeight, split})
  return {...layout, hasTree, isTreeMinimized, chat, columnHeight}
}
