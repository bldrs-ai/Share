import React, {useEffect, useRef, useState} from 'react'
import {useAuth0} from '@auth0/auth0-react'
import {Avatar, Box, Card, CardActions, CardContent, CardHeader, InputBase, Stack} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import useStore from '../../store/useStore'
import {createIssue, getIssueComments, getIssues} from '../../net/github/Issues'
import {createComment} from '../../net/github/Comments'
import {GitHubRateLimitError, rateLimitMessage} from '../../net/github/rateLimit'
import {assertStringNotEmpty} from '../../utils/assert'
import {TooltipIconButton} from '../Buttons'
import {PlacemarkHandlers as placemarkHandlers} from '../Markers/placemarkHandlers'
import {useIsMobile} from '../Hooks'
import ShellIconButton from '../../Containers/Shell/ShellIconButton'
import {NOTE_COMPOSER_PAD, PANEL_BUTTON_DESKTOP, TOUCH_TARGET} from '../../Containers/Shell/shellLayout'
import NoteAccentButton from './NoteAccentButton'
import {issuesToNotes} from './useNotesSync'
import {
  insertMentionText,
  mentionDropHandlers,
  subscribeNoteMentionRequests,
  takeNoteMentionRequests,
} from './noteMentions'
import {
  Add as AddIcon,
  AddLocationOutlined as AddLocationIcon,
  Check as CheckIcon,
  Close as CloseIcon,
  Send as SendIcon,
} from '@mui/icons-material'


/**
 * Note card create
 *
 * @param {string} username
 * @param {string} avatarUrl
 * @param {boolean} [isHosted] Drawn in the new shell's Notes panel
 *   (HostedNotes; design/new/interface-shell.md, "Follow-up B"). Same
 *   createIssue / createComment calls, laid out as the mocks' composer: a
 *   new issue is a title and a description with the blue + to create it
 *   (the owner's change: the mocks' list had a send there), and a comment
 *   is one field with Place mark and the blue send.
 * @return {React.Component} React component
 */
export default function NoteCardCreate({
  username = '',
  avatarUrl = '',
  isNote = true,
  noteNumber = '',
  isHosted = false,
}) {
  const {user, isAuthenticated} = useAuth0()
  const accessToken = useStore((state) => state.accessToken)
  const repository = useStore((state) => state.repository)
  const comments = useStore((state) => state.comments)
  const setComments = useStore((state) => state.setComments)
  const notes = useStore((state) => state.notes)
  const setNotes = useStore((state) => state.setNotes)
  const setSnackMessage = useStore((state) => state.setSnackMessage)
  const selectedNoteId = useStore((state) => state.selectedNoteId)
  const toggleIsCreateNoteVisible = useStore((state) => state.toggleIsCreateNoteVisible)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const body = useStore((state) => state.body)
  const setBody = useStore((state) => state.setBody)
  const {togglePlaceMarkActive} = placemarkHandlers()
  const isPlaceMarkActivated = useStore((state) => state.isPlaceMarkActivated)
  const theme = useTheme()
  const tempId = -1
  const placeMarkId = useStore((state) => state.placeMarkId)
  const editModes = useStore((state) => state.editModes)
  const markers = useStore((state) => state.markers)
  const [placeMarkEnabled, setPlaceMarkEnabled] = useState()
  const isMobile = useIsMobile()
  const titleRef = useRef(null)

  // The hosted issue form opens from the blue +; focus moves into it, as
  // the shell's other surfaces take focus when opened (interface-shell.md §3.4).
  useEffect(() => {
    if (isHosted && isNote) {
      titleRef.current?.focus()
    }
  }, [isHosted, isNote])

  // A selection chip's "Mention in a new issue" (#2488, noteMentions.js):
  // the hosted issue form takes the mentions waiting when it mounts, and
  // any asked for while it is open, into its description. The title keeps
  // the focus it was given above, so the user names the issue next.
  useEffect(() => {
    if (!isHosted || !isNote) {
      return undefined
    }
    const take = () => {
      const mentions = takeNoteMentionRequests()
      if (mentions.length > 0) {
        setDescription((now) => mentions.reduce((text, mention) => insertMentionText(text, null, null, mention).text, now))
      }
    }
    take()
    return subscribeNoteMentionRequests(take)
  }, [isHosted, isNote])


  useEffect(() => {
    const hasAnyEditModeActive = Object.values(editModes).some((mode) => mode === true)
    if (hasAnyEditModeActive) {
      setPlaceMarkEnabled(!hasAnyEditModeActive)
    } else {
      setPlaceMarkEnabled(true)
    }
  }, [editModes])

  /**
   * create issue takes in the title and body of the note from the state
   *
   * @return {void}
   */
  async function createNote() {
    await createNoteWithBody(body)
  }


  /**
   * createNote with the body given. The old shell's form keeps the body in
   * the store's `body`, the one draft its comment box shares; the hosted
   * form keeps its own (`description`), so a new issue's description never
   * turns up in an open issue's comment composer.
   *
   * @param {string} issueBody
   * @return {void}
   */
  async function createNoteWithBody(issueBody) {
    assertStringNotEmpty(title)
    const issuePayload = {
      title,
      body: issueBody || '',
    }
    await createIssue(repository, issuePayload, accessToken)
    toggleIsCreateNoteVisible()
  }

  /**
   * The hosted form's Create: createNoteWithBody, then the list read again
   * when useNotesSync won't. That hook refetches on the form closing, except
   * while an issue's thread is open with markers down (its guard keeps a
   * thread's comment markers from being replaced by the list's). The old
   * shell only offers the form with no issue open, so it never meets the
   * guard; the hosted list keeps an open thread beside the form, and so a
   * new issue never appeared (review of #2491). Only the list is refreshed:
   * the open thread and its markers stay as they were, and the new issue's
   * own placemarks are read with the rest once the thread closes and the
   * hook refetches. Mirrors the guard's condition so the two never both
   * write.
   *
   * @return {Promise<void>}
   */
  async function createHostedIssue() {
    const isListRefetchSkipped = selectedNoteId !== null && markers.length > 0
    await createNoteWithBody(description)
    if (!isListRefetchSkipped) {
      return
    }
    try {
      setNotes(issuesToNotes(await getIssues(repository, accessToken)))
    } catch (e) {
      setSnackMessage({
        text: e instanceof GitHubRateLimitError ? `Notes: ${rateLimitMessage(e)}` : 'Notes: Cannot fetch from GitHub',
        autoDismiss: true,
      })
    }
  }


  const fetchComments = async () => {
    const newComments = []
    const commentArr = await getIssueComments(repository, noteNumber, accessToken)

    if (commentArr) {
      commentArr.map((comment) => {
        newComments.push({
          id: comment.id,
          body: comment.body,
          date: comment.created_at,
          username: comment.user.login,
          avatarUrl: comment.user.avatar_url,
          synched: true,
        })
      })
    }
    setComments(newComments)
  }

  /**
   * Create new comment based on the selected note Id.
   *
   * @return {Promise<any>}
   */
  async function createNewComment() {
    assertStringNotEmpty(body)
    const commentPayload = {
      body: body || '',
    }
    const res = await createComment(repository, noteNumber, commentPayload, accessToken)
    setBody('')
    incrementCommentNumber()
    fetchComments().catch((e) => {
      // The comment is posted; only the list's refresh failed. GitHub's
      // hourly limit says what it is (net/github/rateLimit.js) rather than
      // becoming an unhandled rejection in Sentry. Anything else still does.
      if (!(e instanceof GitHubRateLimitError)) {
        throw e
      }
      setSnackMessage({text: `Notes: ${rateLimitMessage(e)}`, autoDismiss: true})
    })
    const createdComment = res.data
    const processedComment =
    {
      id: createdComment.id,
      body: createdComment.body,
      date: createdComment.created_at,
      username: createdComment.user.login,
      avatarUrl: createdComment.user.avatar_url,
      synched: true,
    }
    const newCommentList = [...comments, processedComment]
    setComments(newCommentList)
    return res
  }

  /** change comment number in store */
  const incrementCommentNumber = () => {
    const updatedNotes = notes.map((note) => {
      if (note.id === selectedNoteId) {
        return {...note, numberOfComments: note.numberOfComments + 1}
      }
      return note
    })
    setNotes(updatedNotes)
  }

  const submitEnabled = (title !== null && title !== '') || (!isNote && body !== null && body !== '')
  if (isHosted) {
    const buttonSize = isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP
    const iconSx = {fontSize: theme.typography.body1.fontSize}
    const fieldSx = {px: '6px', font: 'inherit', minHeight: PANEL_BUTTON_DESKTOP}
    const composerSx = {
      flex: '0 0 auto',
      display: 'flex',
      gap: '4px',
      padding: NOTE_COMPOSER_PAD,
      borderRadius: `${theme.shape.borderRadius}px`,
      backgroundColor: theme.palette.background.paper,
      boxShadow: `inset 0 0 0 1px ${theme.palette.action.disabled}`,
    }
    if (isNote) {
      return (
        <Box sx={{...composerSx, flexDirection: 'column'}} data-testid='note-create-issue'>
          <InputBase
            value={title || ''}
            onChange={(event) => setTitle(event.target.value)}
            fullWidth
            inputRef={titleRef}
            placeholder='Title'
            inputProps={{'maxLength': 256, 'aria-label': 'Issue title'}}
            sx={fieldSx}
          />
          <InputBase
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            fullWidth
            multiline
            placeholder='Description (optional)'
            inputProps={{
              'aria-label': 'Issue description',
              // A selection chip dropped here is its element's mention (#2488).
              ...mentionDropHandlers(() => description, setDescription),
            }}
            sx={fieldSx}
            data-testid='CreateNote'
          />
          <Stack direction='row' justifyContent='flex-end' sx={{gap: '4px'}}>
            <ShellIconButton label='Cancel' onClick={toggleIsCreateNoteVisible} size={buttonSize}>
              <CloseIcon sx={iconSx}/>
            </ShellIconButton>
            <NoteAccentButton
              label='Create issue'
              onClick={createHostedIssue}
              size={buttonSize}
              isDisabled={!submitEnabled}
            >
              <AddIcon sx={iconSx}/>
            </NoteAccentButton>
          </Stack>
        </Box>
      )
    }
    return (
      <Box sx={{...composerSx, alignItems: 'flex-end'}} data-testid='note-create-comment'>
        <InputBase
          value={body || ''}
          onChange={(event) => setBody(event.target.value)}
          fullWidth
          multiline
          placeholder='Add a comment'
          inputProps={{
            'aria-label': 'Add a comment',
            // A selection chip dropped here is its element's mention (#2488).
            ...mentionDropHandlers(() => useStore.getState().body || '', setBody),
          }}
          sx={{...fieldSx, flex: '1 1 auto', alignSelf: 'center'}}
          data-testid='CreateComment'
        />
        <ShellIconButton
          label='Place mark'
          isPressed={placeMarkId === tempId && isPlaceMarkActivated}
          disabled={!placeMarkEnabled}
          onClick={() => togglePlaceMarkActive(tempId)}
          size={buttonSize}
        >
          <AddLocationIcon sx={iconSx}/>
        </ShellIconButton>
        <NoteAccentButton label='Post comment' onClick={createNewComment} size={buttonSize} isDisabled={!submitEnabled}>
          <SendIcon sx={iconSx}/>
        </NoteAccentButton>
      </Box>
    )
  }


  return (
    <Card
      elevation={1}
    >
      {isNote &&
        <CardHeader
          title={
            <InputBase
              value={title || ''}
              onChange={(event) => setTitle(event.target.value)}
              fullWidth
              multiline
              placeholder={'Note Title'}
              inputProps={{maxLength: 256}}
            />}
          avatar={
            isAuthenticated ?
              <Avatar
                alt={user.name}
                src={user.picture}
              /> :
              <Avatar alt={username} src={avatarUrl}/>
          }
        />
      }
      <CardContent>
        <Box
          sx={{
            margin: '1em 0px 0px 0px',
          }}
        >
          <InputBase
            value={body || ''}
            onChange={(event) => setBody(event.target.value)}
            fullWidth
            multiline
            placeholder={isNote ? 'Note Body' : 'Leave a comment ...' }
            data-testid={isNote ? 'CreateNote' : 'CreateComment' }
          />
        </Box>
      </CardContent>
      <CardActions>
        <Stack
          justifyContent='flex-end'
          alignContent='flex-end'
          direction='row'
          sx={{width: '100%'}}
        >
          {isNote ? (
            <TooltipIconButton
              title='Submit'
              onClick={createNote}
              icon={<CheckIcon/>}
              enabled={submitEnabled}
              size='small'
              placement='bottom'
            />
          ) : (
            <>
              {!isNote &&
               <Box
                 sx={{
                   '& svg': {
                     fill: (placeMarkId === tempId && isPlaceMarkActivated) ?
                       'red' :
                       theme.palette.mode === 'light' ? 'black' : 'white',
                   },
                 }}
               >
                 <TooltipIconButton
                   title='Place Mark'
                   enabled={placeMarkEnabled}
                   size='small'
                   placement='bottom'
                   onClick={() => {
                     togglePlaceMarkActive(tempId)
                   }}
                   icon={<AddLocationIcon className='icon-share'/>}
                 />
               </Box>
              }
              <TooltipIconButton
                title='Submit Comment'
                onClick={createNewComment}
                icon={<CheckIcon/>}
                enabled={submitEnabled}
                size='small'
                placement='bottom'
              />
            </>
          )}
        </Stack>
      </CardActions>
    </Card>
  )
}
