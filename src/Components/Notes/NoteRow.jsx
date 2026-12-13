import React, {ReactElement, useEffect, useRef} from 'react'
import {Avatar, Box, ButtonBase, Stack} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  NOTE_AVATAR_DESKTOP,
  NOTE_AVATAR_PHONE,
  NOTE_ROW_INNER_GAP,
  NOTE_ROW_PAD,
} from '../../Containers/Shell/shellLayout'
import {useIsMobile} from '../Hooks'
import noteWhen from './noteWhen'


/**
 * A note in the new shell's Notes panel (design/new/interface-shell.md,
 * "Follow-up B", #2485): the mocks' note row, drawn by NoteCard when it is
 * `isHosted`. NoteCard keeps every handler and passes in what to draw, so
 * selecting, the camera, edit and delete and sharing behave as in the old
 * shell; only the layout is this one.
 *
 * - An issue (`isNote`): a bordered row. Its head (avatar, author, when)
 *   and title are one button that opens the issue, or closes it if open;
 *   the open row takes the selected wash and shows the body, the actions
 *   and, as `children`, its thread of comments. The mocks open a note in
 *   place, with no separate thread view, and so does this.
 * - A comment (`!isNote`): a line in that thread, author and when over its
 *   text, with its own actions.
 *
 * @property {boolean} isNote An issue, or else a comment
 * @property {string} title The issue's title (issues only)
 * @property {string} username The author's GitHub login
 * @property {string} avatarUrl The author's GitHub avatar
 * @property {string} date GitHub's `created_at`
 * @property {boolean} selected The issue is open (issues only)
 * @property {Function} onToggle Opens or closes the issue (issues only)
 * @property {ReactElement|null} menu Edit/delete, for the author only
 * @property {ReactElement|null} content The body, or its editor
 * @property {ReactElement} footer Chips and actions (NoteFooter, hosted)
 * @property {ReactElement} [children] An open issue's thread
 * @return {ReactElement}
 */
export default function NoteRow({
  isNote,
  id,
  title,
  username,
  avatarUrl,
  date,
  selected,
  onToggle,
  menu,
  content,
  footer,
  children,
}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const rowRef = useRef(null)
  const avatarSize = isMobile ? NOTE_AVATAR_PHONE : NOTE_AVATAR_DESKTOP

  // An issue opened from elsewhere (a `#i:` link, a placemark) may be
  // below the panel's fold; bring it into view. jsdom has no scrollIntoView.
  useEffect(() => {
    if (isNote && selected) {
      rowRef.current?.scrollIntoView?.({block: 'nearest'})
    }
  }, [isNote, selected])

  const byline = (
    <Stack direction='row' alignItems='center' sx={{gap: '6px', minWidth: 0}}>
      <Avatar alt={username} src={avatarUrl} sx={{width: avatarSize, height: avatarSize, flex: '0 0 auto'}}/>
      {/* The author takes what the row has and is cut only when it does not
          fit; the time keeps its width, so the author shrinks first. Its full
          name is the tooltip. */}
      <Box
        component='span'
        title={username}
        sx={{
          fontWeight: 'fontWeightMedium',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          minWidth: 0,
          flex: '0 1 auto',
        }}
      >
        {username}
      </Box>
      <Box component='span' sx={{flex: '0 0 auto', whiteSpace: 'nowrap', color: 'text.secondary'}}>
        {noteWhen(date)}
      </Box>
    </Stack>
  )

  if (!isNote) {
    return (
      <Box
        data-testid='note-comment'
        data-comment-id={id}
        sx={{display: 'flex', flexDirection: 'column', gap: NOTE_ROW_INNER_GAP, ...theme.typography.body2}}
      >
        <Stack direction='row' alignItems='center' sx={{gap: '2px'}}>
          <Box sx={{flex: '1 1 auto', minWidth: 0}}>{byline}</Box>
          {menu}
        </Stack>
        {content}
        {footer}
      </Box>
    )
  }

  return (
    <Box
      ref={rowRef}
      data-testid='note-row'
      data-note-id={id}
      data-selected={selected ? 'true' : 'false'}
      sx={{
        flex: '0 0 auto',
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: NOTE_ROW_INNER_GAP,
        padding: NOTE_ROW_PAD,
        borderRadius: `${theme.shape.borderRadius}px`,
        backgroundColor: selected ? theme.palette.secondary.selected : 'transparent',
        boxShadow: `inset 0 0 0 1px ${theme.palette.secondary.workspaceEdge}`,
        ...theme.typography.body2,
      }}
    >
      <Stack direction='row' alignItems='flex-start' sx={{gap: '2px'}}>
        <ButtonBase
          onClick={onToggle}
          aria-pressed={selected}
          data-testid='note-row-button'
          sx={{
            'flex': '1 1 auto',
            'minWidth': 0,
            'display': 'flex',
            'flexDirection': 'column',
            'alignItems': 'stretch',
            'gap': '3px',
            'textAlign': 'left',
            'font': 'inherit',
            'borderRadius': `${theme.shape.borderRadius}px`,
            '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`},
          }}
        >
          {byline}
          <Box component='span' sx={{overflowWrap: 'anywhere'}}>{title}</Box>
        </ButtonBase>
        {menu}
      </Stack>
      {content}
      {footer}
      {children}
    </Box>
  )
}
