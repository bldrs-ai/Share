import React, {ReactElement, useSyncExternalStore} from 'react'
import {Box, Typography} from '@mui/material'
import {assistChat} from '../../Components/Bot/assistState'
import {assistUsage, chatTokens} from '../../Components/Bot/assistUsage'
import {useChatHostRef} from './chatHost'


/**
 * A frame's body: the chat's session tokens, then the element BotChat is
 * moved into (chatHost.jsx). The desktop frame's and the phone sheet's
 * (panels.jsx). The host element has no React children, so React never
 * touches the moved element inside it.
 *
 * @property {boolean} [isHidden] Minimized: hidden, not unmounted, so the
 *   chat stays where it is
 * @property {boolean} [hasTokens] Draws the session tokens above the
 *   messages, as the phone sheet does; the desktop frame draws them with
 *   its header instead (ChatPanel.jsx, Follow-up D)
 * @return {ReactElement}
 */
export default function ChatPanelBody({isHidden = false, hasTokens = true}) {
  const hostRef = useChatHostRef()
  return (
    <Box
      hidden={isHidden}
      sx={{
        flex: '1 1 auto',
        height: '100%',
        minHeight: 0,
        display: isHidden ? 'none' : 'flex',
        flexDirection: 'column',
      }}
      data-testid='ChatPanel-Body'
    >
      {hasTokens && <ChatTokens/>}
      <Box ref={hostRef} sx={{flex: '1 1 auto', minHeight: 0}} data-testid='ChatPanel-Host'/>
    </Box>
  )
}


/**
 * The tokens the assistant used in the chat on screen (§4, "Session tokens
 * in the chat"; Components/Bot/assistUsage.js), as the provider reported
 * them. Drawn once there are any.
 *
 * @return {ReactElement|null}
 */
export function ChatTokens() {
  const usage = useSyncExternalStore(assistUsage.subscribe, assistUsage.get)
  const conversationId = useSyncExternalStore(assistChat.subscribe, () => assistChat.get().conversationId)
  const tokens = chatTokens(usage, conversationId)
  if (tokens === 0) {
    return null
  }
  return (
    <Typography
      variant='caption'
      color='text.secondary'
      title='The tokens the assistant used in this chat, as the model provider reported them'
      sx={{flex: '0 0 auto', px: 1.5, pt: 0.5}}
      data-testid='ChatPanel-Tokens'
    >
      {`${tokens.toLocaleString()} tokens in this chat`}
    </Typography>
  )
}
