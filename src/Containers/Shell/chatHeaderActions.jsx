import React, {ReactElement, useSyncExternalStore} from 'react'
import {SettingsOutlined as SettingsIcon} from '@mui/icons-material'
import {hostedSettingsView} from '../../Components/Bot/assistChatView'
import ShellIconButton from './ShellIconButton'


/**
 * The chat's own buttons in its one header (design/new/interface-shell.md
 * §2.6, Follow-up A, #2484): Settings, which the old panel draws in
 * BotChat's header ("AI Assistant") beside New chat. The new shell draws
 * no second header, so it sits in the frame's: the desktop chat's
 * (ChatPanel.jsx#ChatHeader) and the phone sheet's (PanelHeader, through
 * the chat's `actions` in panels.jsx). It reaches the hosted BotChat
 * through Components/Bot/assistChatView.js: a toggle between the messages
 * and BotSettings in the chat.
 *
 * No New chat (Follow-up E, #2494, the owner: "remove new chat from the
 * panel. that should be accomplished with new session instead"): a new
 * chat is New session in the Sessions drawer, which keeps the old chat as
 * a saved session instead of clearing it.
 *
 * @property {number} size The header's button size
 * @return {ReactElement}
 */
export default function ChatHeaderActions({size}) {
  const isSettingsOpen = useSyncExternalStore(hostedSettingsView.subscribe, hostedSettingsView.get)
  return (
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
  )
}
