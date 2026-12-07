import React, {ReactElement} from 'react'
import {Box, Typography, useTheme} from '@mui/material'
import AssistantMarkdown from './AssistantMarkdown'
import MentionText from './MentionText'


/** The assistant's name in the new shell: its chat's title and a reply's author line. */
export const ASSISTANT_NAME = 'bld'


/** A bubble's widest, as a share of the message list, from the mocks. */
const BUBBLE_MAX_WIDTH = '86%'

// A bubble with its reply's feedback note open (FeedbackNote.jsx).
const WITH_NOTE = '&:has([data-testid="Feedback-Note"])'


/**
 * One message in the new shell's chat (design/new/interface-shell.md §2.6,
 * Follow-up A, #2484), as the mocks draw it: a bubble on the right for the
 * user's own words and on the left for the assistant's, each opening with a
 * small author line ("You", or the assistant's name), on the theme's paper
 * with the workspace hairline, at most BUBBLE_MAX_WIDTH of the list wide.
 * The old shell keeps its own bubbles (ChatMessage.jsx); BotChat picks this
 * one only when hosted.
 *
 * The body keeps the test id BotChat gives each kind (`testId`), so a reply,
 * an error and a notice are found the same way in either shell.
 *
 * A rated reply's thumbs (ReplyFeedback.jsx) come as `footer` and are drawn
 * inside the bubble, in a row under the text, always shown (the owner,
 * #2501; interface-shell.md "Follow-up H"). The note a thumb opens is the
 * footer's too, so it opens in the bubble, which then takes its widest so
 * the note's field and buttons have the room they had under it.
 *
 * @property {object} message the chat's `{kind, text}`
 * @property {string} [testId] the body's test id
 * @property {ReactElement} [footer] drawn in the bubble under the text
 * @return {ReactElement}
 */
export default function HostedMessage({message, testId, footer = null}) {
  const theme = useTheme()
  const isUser = message.kind === 'user'
  // The model's replies are Markdown; the user's own words, the panel's
  // notices and its errors are plain text, the user's with element mentions.
  const isMarkdown = message.kind === 'assistant'
  return (
    <Box
      sx={{display: 'flex', justifyContent: isUser ? 'flex-end' : 'flex-start'}}
      data-testid='HostedMessage'
      data-author={isUser ? 'user' : 'assistant'}
    >
      <Box
        sx={{
          maxWidth: BUBBLE_MAX_WIDTH,
          minWidth: 0,
          boxSizing: 'border-box',
          px: 1.25,
          py: 0.75,
          borderRadius: `${theme.shape.borderRadius}px`,
          boxShadow: `inset 0 0 0 1px ${theme.palette.secondary.workspaceEdge}`,
          // The user's on the page's own paper, the assistant's on the
          // workspace paper the chat is drawn on, set off by the hairline.
          backgroundColor: isUser ? theme.palette.background.paper : theme.palette.secondary.workspacePaper,
          color: theme.palette.text.primary,
          overflowWrap: 'anywhere',
          // The open feedback note (FeedbackNote.jsx) widens the bubble.
          [WITH_NOTE]: {width: BUBBLE_MAX_WIDTH},
        }}
        data-testid='HostedMessage-Bubble'
      >
        <Typography
          variant='caption'
          component='div'
          sx={{color: theme.palette.text.secondary}}
          data-testid='HostedMessage-Author'
        >
          {isUser ? 'You' : ASSISTANT_NAME}
        </Typography>
        {isMarkdown ? (
          <Box sx={{...theme.typography.body2}} data-testid={testId}>
            <AssistantMarkdown text={message.text} modelRoute={message.modelRoute}/>
          </Box>
        ) : (
          <Typography variant='body2' component='div' sx={{whiteSpace: 'pre-wrap'}} data-testid={testId}>
            {/* The user's element mentions as chips (#2498); notices and
                errors are the panel's own text and hold none. */}
            {isUser ? <MentionText text={message.text} modelRoute={message.modelRoute}/> : message.text}
          </Typography>
        )}
        {footer && (
          // The small icon buttons' own padding would push their glyphs in
          // from the text's edge; the negative margin lines them up with it.
          <Box sx={{mt: 0.25, ml: -0.75, mb: -0.5}} data-testid='HostedMessage-Footer'>
            {footer}
          </Box>
        )}
      </Box>
    </Box>
  )
}
