import React, {ReactElement} from 'react'
import {Box, List, ListItem} from '@mui/material'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import useStore from '../../store/useStore'
import ApplicationError from '../ApplicationError'
import Loader from '../Loader'
import NoContent from '../NoContent'
import NoteCard from './NoteCard'
import NoteCardCreate from './NoteCardCreate'
import useNoteComments from './useNoteComments'

/**
 * List of Notes
 *
 * @return {ReactElement}
 */
export default function Notes() {
  const comments = useStore((state) => state.comments)
  const isCreateNoteVisible = useStore((state) => state.isCreateNoteVisible)
  const isLoadingNotes = useStore((state) => state.isLoadingNotes)
  const notes = useStore((state) => state.notes)
  const selectedNoteId = useStore((state) => state.selectedNoteId)
  const {hasError, selectedNote} = useNoteComments()
  const {user} = useAuth0()

  const liSx = {paddingTop: '0px', paddingLeft: '0px', paddingRight: '0px'}
  return (hasError ? <ApplicationError/> :
    <List
      spacing={3}
      sx={{height: '100%', padding: '0px', overflow: 'scroll'}}
      data-testid='list-notes'
    >
      {isLoadingNotes && !isCreateNoteVisible && <Loader type={'linear'}/>}
      {notes && notes.length === 0 && !isCreateNoteVisible && !isLoadingNotes && <NoContent/>}
      {!user && isCreateNoteVisible && <NoContent message={'Please login to create notes.'}/>}
      {user && isCreateNoteVisible && <NoteCardCreate/>}
      {!selectedNoteId && !isCreateNoteVisible && notes && !isLoadingNotes &&
       notes.map((note, index) => {
         return (
           <ListItem key={index} sx={liSx} data-note-id={note.id}>
             <NoteCard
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
             />
           </ListItem>
         )
       })
      }
      {selectedNote && (
        <ListItem sx={liSx} data-note-id={selectedNote.id}>
          <NoteCard
            avatarUrl={selectedNote.avatarUrl}
            body={selectedNote.body}
            date={selectedNote.date}
            id={selectedNote.id}
            index={selectedNote.index}
            noteNumber={selectedNote.number}
            numberOfComments={selectedNote.numberOfComments}
            synched={selectedNote.synched}
            title={selectedNote.title}
            username={selectedNote.username}
          />
        </ListItem>
      )}
      <ListItem sx={liSx} key={'commentCreate'}>
        {user && selectedNote && !selectedNote.locked && <NoteCardCreate isNote={false} noteNumber={selectedNote.number}/>}
      </ListItem>
      {selectedNote && !user &&
       <Box sx={{paddingBottom: '1em'}}>
         <NoContent message={'Please login to leave comments.'}/>
       </Box>
      }
      {selectedNote && user && selectedNote.locked &&
       <Box sx={{paddingBottom: '1em'}}><NoContent message={'The note is locked.'}/></Box>
      }
      {comments && selectedNote &&
       comments.map((comment, index) => {
         return (
           <ListItem sx={liSx} key={index} data-comment-id={comment.id}>
             <NoteCard
               isNote={false}
               id={comment.id}
               index=''
               body={comment.body}
               date={comment.date}
               username={comment.username}
               avatarUrl={comment.avatarUrl}
               synched={comment.synched}
               noteNumber={selectedNote.number}
             />
           </ListItem>
         )
       })
      }
    </List>
  )
}
