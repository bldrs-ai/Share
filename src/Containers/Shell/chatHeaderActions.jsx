import React, {ReactElement, useSyncExternalStore} from 'react'
import {
  AddCommentOutlined as NewChatIcon,
  SettingsOutlined as SettingsIcon,
} from '@mui/icons-material'
import {hostedSettingsView, requestHostedNewChat} from '../../Components/Bot/assistChatView'
import {assistChat} from '../../Components/Bot/assistState'
import ShellIconButton from './ShellIconButton'


/**
 * The chat's own buttons in its one header (design/new/interface-shell.md
 * §2.6, Follow-up A, #2484): New chat and Settings, which the old panel
 * draws in BotChat's header ("AI Assistant"). The new shell draws no second
 * header, so they sit in the frame's: the desktop chat's (ChatPanel.jsx
 * #ChatHeader) and the phone sheet's (PanelHeader, through the chat's
 * `actions` in panels.jsx). They reach the hosted BotChat through
 * Components/Bot/assistChatView.js.
 *
 * - New chat: as the old button, disabled while an undo waits.
 * - Settings: a toggle between the messages and BotSettings in the chat.
 *
 * @property {number} size The header's button size
 * @return {ReactElement}
 */
export default function ChatHeaderActions({size}) {
  const undoPending = useSyncExternalStore(assistChat.subscribe, () => assistChat.get().undoPending)
  const isSettingsOpen = useSyncExternalStore(hostedSettingsView.subscribe, hostedSettingsView.get)
  return (
    <>
      <ShellIconButton
        label='New chat'
        onClick={() => {
          hostedSettingsView.set(false)
          requestHostedNewChat()
        }}
        disabled={Boolean(undoPending)}
        size={size}
        data-testid='ChatPanel-NewChat'
      >
        <NewChatIcon/>
      </ShellIconButton>
      <ShellIconButton
        label='Chat settings'
        isPressed={isSettingsOpen}
        isActive={isSettingsOpen}
        onClick={() => hostedSettingsView.set(!isSettingsOpen)}
        size={size}
        data-testid='ChatPanel-Settings'
      >
        <SettingsIcon/>
      </ShellIconButton>
    </>
  )
}
