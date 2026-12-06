import React, {ReactElement} from 'react'
import {Box, Stack, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {Add as AddIcon, Close as CloseIcon} from '@mui/icons-material'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import ShellIconButton from '../../Containers/Shell/ShellIconButton'
import {
  NOTES_BODY_PAD,
  NOTES_ROW_GAP,
  NOTE_COMPOSER_PAD,
  NOTE_THREAD_RULE,
  PANEL_BUTTON_DESKTOP,
  TOUCH_TARGET,
} from '../../Containers/Shell/shellLayout'
import useStore from '../../store/useStore'
import ApplicationError from '../ApplicationError'
import {useIsMobile} from '../Hooks'
import Loader from '../Loader'
import NoteAccentButton from './NoteAccentButton'
import NoteCard from './NoteCard'
import NoteCardCreate from './NoteCardCreate'
import useNoteComments from './useNoteComments'


/** The new-issue button's label and the composer row's text */
export const LABEL_NEW_ISSUE = 'New issue'


/**
 * The new shell's Notes panel body (design/new/interface-shell.md §2.4 and
 * "Follow-up B", #2485), hosted by `Shell/panels.jsx` in the desktop panel
 * and the phone sheet. The mocks' Notes panel, with the owner's change:
 *
 * - The list's items are GitHub issues. Where the mocks end the list with a
 *   message composer and a send, this ends it with a blue + that starts a
 *   new issue: the old shell's create-note flow (`isCreateNoteVisible`,
 *   NoteCardCreate's createIssue), drawn in place of the + row. Signed out,
 *   the + says to sign in, as the old form does.
 * - Opening an issue (its row's head) opens it in place, as the mocks do:
 *   its body and actions, then its thread, which is comments, with the
 *   comment composer and send at the end (NoteCardCreate's createComment).
 *
 * The data flow is the old shell's: the same store fields, the same
 * `#i:`/`#ic:` hash terms written by NoteCard, the same comments fetch
 * (useNoteComments, shared with Notes.jsx). Only the layout differs.
 *
 * @return {ReactElement}
 */
export default function HostedNotes() {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const comments = useStore((state) => state.comments)
  const isCreateNoteVisible = useStore((state) => state.isCreateNoteVisible)
  const isLoadingNotes = useStore((state) => state.isLoadingNotes)
  const notes = useStore((state) => state.notes)
  const toggleIsCreateNoteVisible = useStore((state) => state.toggleIsCreateNoteVisible)
  const {hasError, selectedNote} = useNoteComments()
  const {user} = useAuth0()

  if (hasError) {
    return <ApplicationError/>
  }

  const buttonSize = isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP
  const iconSx = {fontSize: theme.typography.body1.fontSize}
  const composerSx = {
    flex: '0 0 auto',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    padding: NOTE_COMPOSER_PAD,
    borderRadius: `${theme.shape.borderRadius}px`,
    backgroundColor: theme.palette.background.paper,
    boxShadow: `inset 0 0 0 1px ${theme.palette.action.disabled}`,
  }
  const messageSx = {color: 'text.secondary', flex: '1 1 auto', px: '6px'}
  const isListShown = notes && !isLoadingNotes

  let newIssue
  if (!isCreateNoteVisible) {
    newIssue = (
      <Box sx={composerSx} data-testid='notes-new-issue-row'>
        <Typography variant='body2' sx={messageSx}>{LABEL_NEW_ISSUE}</Typography>
        <NoteAccentButton
          label={LABEL_NEW_ISSUE}
          onClick={toggleIsCreateNoteVisible}
          size={buttonSize}
          data-testid='notes-new-issue'
        >
          <AddIcon sx={iconSx}/>
        </NoteAccentButton>
      </Box>
    )
  } else if (user) {
    newIssue = <NoteCardCreate isHosted/>
  } else {
    newIssue = (
      <Box sx={composerSx} data-testid='notes-new-issue-signin'>
        <Typography variant='body2' sx={messageSx}>Please login to create notes.</Typography>
        <ShellIconButton label='Cancel' onClick={toggleIsCreateNoteVisible} size={buttonSize}>
          <CloseIcon sx={iconSx}/>
        </ShellIconButton>
      </Box>
    )
  }

  return (
    <Stack sx={{gap: NOTES_ROW_GAP, padding: NOTES_BODY_PAD}} data-testid='NotesPanel'>
      {isLoadingNotes && <Loader type={'linear'}/>}
      {isListShown && notes.length === 0 &&
       <Typography variant='body2' sx={{color: 'text.secondary'}} data-testid='notes-empty'>
         No issues yet.
       </Typography>}
      {isListShown && notes.map((note) => {
        const isOpen = selectedNote?.id === note.id
        return (
          <NoteCard
            key={note.id}
            isHosted
            index={note.index}
            id={note.id}
            noteNumber={note.number}
            title={note.title}
            date={note.date}
            body={note.body}
            username={note.username}
            numberOfComments={note.numberOfComments}
            avatarUrl={note.avatarUrl}
            synched={note.synched}
          >
            {isOpen &&
             <Stack
               data-testid='note-thread'
               sx={{
                 gap: '4px',
                 paddingLeft: '8px',
                 borderLeft: `${NOTE_THREAD_RULE} solid ${theme.palette.action.disabled}`,
               }}
             >
               {comments && comments.map((comment) => (
                 <NoteCard
                   key={comment.id}
                   isHosted
                   isNote={false}
                   id={comment.id}
                   index=''
                   body={comment.body}
                   date={comment.date}
                   username={comment.username}
                   avatarUrl={comment.avatarUrl}
                   synched={comment.synched}
                   noteNumber={note.number}
                 />
               ))}
               {user && !note.locked && <NoteCardCreate isHosted isNote={false} noteNumber={note.number}/>}
               {!user &&
                <Typography variant='body2' sx={{color: 'text.secondary'}}>Please login to leave comments.</Typography>}
               {user && note.locked &&
                <Typography variant='body2' sx={{color: 'text.secondary'}}>The note is locked.</Typography>}
             </Stack>}
          </NoteCard>
        )
      })}
      {newIssue}
    </Stack>
  )
}
