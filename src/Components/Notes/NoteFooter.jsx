import React, {ReactElement, useState} from 'react'
import {Box, ButtonBase, CardActions, Stack} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import ShellIconButton from '../../Containers/Shell/ShellIconButton'
import {NOTE_CHIP_HEIGHT, PANEL_BUTTON_DESKTOP, TOUCH_TARGET} from '../../Containers/Shell/shellLayout'
import useExistInFeature from '../../hooks/useExistInFeature'
import useStore from '../../store/useStore'
import {TooltipIconButton} from '../Buttons'
import {useIsMobile} from '../Hooks'
import {PlacemarkHandlers as placemarkHandlers} from '../Markers/placemarkHandlers'
import {MARKER_COLOR_ACTIVE_CSS, MARKER_COLOR_INACTIVE_CSS} from '../Markers/component'
import {
  AddCommentOutlined as AddCommentOutlinedIcon,
  AddLocationOutlined as AddLocationIcon,
  Check as CheckIcon,
  Close as CloseIcon,
  ForumOutlined as ForumOutlinedIcon,
  GitHub as GitHubIcon,
  PhotoCameraOutlined as PhotoCameraIcon,
  Place as PlaceIcon,
  Share as ShareIcon,
} from '@mui/icons-material'


/**
 * @property {Array<number>} noteNumber Array of expressIDs
 * @property {boolean} [isHosted] Drawn in the new shell's Notes panel
 *   (NoteRow; design/new/interface-shell.md, "Follow-up B"): the mocks'
 *   chips (placemark, camera view, comment count) and, on an open issue or
 *   a comment, small icon buttons for the same actions. Add Comment and
 *   Discussion are left out: the row itself opens the thread.
 * @return {ReactElement}
 */
export default function NoteFooter({
  editMode,
  embeddedCameras,
  id,
  isNote = true,
  noteNumber,
  numberOfComments,
  onClickCamera,
  onClickShare,
  selectCard,
  selected,
  showCreateComment,
  submitNoteUpdate,
  submitCommentUpdate,
  synched,
  username,
  isHosted = false,
}) {
  const isScreenshotEnabled = useExistInFeature('screenshot')

  const editOriginalBodies = useStore((state) => state.editOriginalBodies)
  const repository = useStore((state) => state.repository)
  const setEditModeGlobal = useStore((state) => state.setEditMode)
  const setEditBodyGlobal = useStore((state) => state.setEditBody)
  const viewer = useStore((state) => state.viewer)

  // Markers
  const placeMarkId = useStore((state) => state.placeMarkId)
  const placeMarkActivated = useStore((state) => state.placeMarkActivated)
  const markers = useStore((state) => state.markers)
  const {togglePlaceMarkActive} = placemarkHandlers()
  const selectedPlaceMarkId = useStore((state) => state.selectedPlaceMarkId)

  const [shareIssue, setShareIssue] = useState(false)
  const [screenshotUri, setScreenshotUri] = useState(null)

  const {user} = useAuth0()
  const theme = useTheme()
  const isMobile = useIsMobile()

  const hasCameras = embeddedCameras.length > 0
  const selectedNoteId = useStore((state) => state.selectedNoteId)

  /** Navigate to github issue */
  function openGithubIssue() {
    window.open(
      `https://github.com/${repository.orgName}/${repository.name}/issues/${noteNumber}`,
      '_blank')
  }

  /** Navigate to github comment */
  function openGithubComment() {
    window.open(
      `https://github.com/${repository.orgName}/${repository.name}/issues/${noteNumber}#issuecomment-${id}`,
      '_blank')
  }

  let marker = null
  marker = markers.find((m) => m.id === id)

  if (!marker) {
    // check comment IDs
    marker = markers.find((m) => m.commentId === id)
  }

  let hasActiveMarker = false

  if (marker) {
    if (marker.commentId !== null) {
      hasActiveMarker = marker ? marker.commentId === selectedPlaceMarkId : false
    } else {
      hasActiveMarker = marker ? marker.id === selectedPlaceMarkId : false
    }
  }


  if (isHosted) {
    const buttonSize = isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP
    const iconSx = {fontSize: theme.typography.body1.fontSize}
    const isOwn = synched && user && user.nickname === username
    // Editing counts as open: the ⋮ menu offers Edit on a closed row too,
    // and Save, Cancel and Add placemark live in this row (review of #2491).
    // Editing doesn't open the issue, which would also move the camera.
    const isOpen = (isNote && selected) || !isNote || editMode
    // Share copies the page's URL (NoteCard#shareIssue), which names an
    // issue only while it is open, so an issue edited on a closed row gets
    // no Share (review of #2491). Open in GitHub uses this row's own number
    // and stays.
    const isShareable = (isNote && selected) || !isNote
    // The mocks' placemark chip: a small pill on the pressed fill. A phone's
    // fill is the same small pill; where the chip is a button (the camera
    // view), the touch target is the ButtonBase around it and the fill is
    // drawn inside (chipSx), so the hit area is 44px and the look is not.
    const chipSx = {
      height: NOTE_CHIP_HEIGHT,
      padding: '0 8px 0 4px',
      display: 'flex',
      alignItems: 'center',
      gap: '4px',
      borderRadius: `${theme.shape.borderRadius}px`,
      backgroundColor: theme.palette.action.selected,
      boxShadow: `inset 0 0 0 1px ${theme.palette.secondary.workspaceEdge}`,
      font: 'inherit',
    }
    const chipButtonSx = {
      'height': isMobile ? TOUCH_TARGET : NOTE_CHIP_HEIGHT,
      'display': 'flex',
      'alignItems': 'center',
      'borderRadius': `${theme.shape.borderRadius}px`,
      'font': 'inherit',
      '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`},
    }
    const hasCount = isNote && !selected && numberOfComments > 0
    if (!marker && !hasCameras && !hasCount && !isOpen) {
      return null
    }
    return (
      <Stack direction='row' alignItems='center' flexWrap='wrap' sx={{gap: '4px'}} data-testid='note-footer'>
        {marker &&
         <Box component='span' title='This note has a placemark on the model' sx={chipSx} data-testid='note-placemark-chip'>
           <PlaceIcon
             aria-hidden='true'
             sx={{...iconSx, color: hasActiveMarker ? MARKER_COLOR_ACTIVE_CSS : MARKER_COLOR_INACTIVE_CSS}}
           />
           Placemark
         </Box>}
        {hasCameras &&
         <ButtonBase
           onClick={onClickCamera}
           aria-label='Show the camera view'
           title='Show the camera view'
           sx={chipButtonSx}
           data-testid='Show the camera view'
         >
           <Box component='span' sx={chipSx} data-testid='note-camera-chip-fill'>
             <PhotoCameraIcon aria-hidden='true' sx={{...iconSx, color: 'action.active'}}/>
             View
           </Box>
         </ButtonBase>}
        {hasCount &&
         <Box component='span' sx={{color: 'text.secondary'}} data-testid='note-comment-count'>
           {numberOfComments === 1 ? '1 comment' : `${numberOfComments} comments`}
         </Box>}
        {isOpen &&
         <>
           {isOwn && editMode &&
            <ShellIconButton
              label='Add placemark'
              isPressed={placeMarkId === id && placeMarkActivated}
              onClick={() => togglePlaceMarkActive(id)}
              size={buttonSize}
            >
              <AddLocationIcon sx={iconSx}/>
            </ShellIconButton>}
           {isScreenshotEnabled && screenshotUri &&
            <img src={screenshotUri} width={buttonSize} height={buttonSize} alt='screenshot'/>}
           {isScreenshotEnabled &&
            <ShellIconButton label='Take screenshot' onClick={() => setScreenshotUri(viewer.takeScreenshot())} size={buttonSize}>
              <PhotoCameraIcon sx={iconSx}/>
            </ShellIconButton>}
           {editMode &&
            <>
              <ShellIconButton
                label='Save'
                onClick={() => isNote ? submitNoteUpdate(id) : submitCommentUpdate(id)}
                size={buttonSize}
                data-testid='note-edit-save'
              >
                <CheckIcon sx={iconSx}/>
              </ShellIconButton>
              <ShellIconButton
                label='Cancel'
                onClick={() => {
                  setEditBodyGlobal(id, editOriginalBodies[id])
                  setEditModeGlobal(id, false)
                }}
                size={buttonSize}
              >
                <CloseIcon sx={iconSx}/>
              </ShellIconButton>
            </>}
           <Box sx={{flex: '1 1 auto'}}/>
           {isShareable &&
           <ShellIconButton
             label={isNote ? 'Share this issue' : 'Share this comment'}
             onClick={() => {
               if (isNote) {
                 onClickShare()
               } else {
                 onClickShare(selectedNoteId, id)
               }
               setShareIssue(!shareIssue)
             }}
             size={buttonSize}
             data-testid='note-share'
           >
             <ShareIcon sx={iconSx}/>
           </ShellIconButton>}
           <ShellIconButton
             label='Open in GitHub'
             onClick={isNote ? openGithubIssue : openGithubComment}
             size={buttonSize}
           >
             <GitHubIcon sx={iconSx}/>
           </ShellIconButton>
         </>}
      </Stack>
    )
  }


  return (
    <CardActions>
      <Stack direction='row' justifyContent='space-between' sx={{width: '100%'}}>
        <Stack direction='row'>
          {marker &&
           <Box
             sx={{
               'display': 'flex',
               'alignItems': 'center',
               'justifyContent': 'center',
               'height': '48px',
               'width': '48px',
               'margin': '5px',
               '& .Mui-disabled': {
                 opacity: '1.0',
                 border: 'none !important',
               },
               '& svg': {
                 fill: hasActiveMarker ? MARKER_COLOR_ACTIVE_CSS : MARKER_COLOR_INACTIVE_CSS,
               },
             }}
           >
             <PlaceIcon className='icon-share'/>
           </Box>
          }

          {((isNote && selected) || !isNote) && synched &&
           user && user.nickname === username &&
           <Box
             sx={{
               '& .Mui-disabled': {
                 border: 'none !important',
               },
               '& svg': {
                 fill: (placeMarkId === id && placeMarkActivated) ?
                   'red' :
                   theme.palette.mode === 'light' ? 'black' : 'white',
               },
             }}
           >
             <TooltipIconButton
               title='Add Placemark'
               enabled={editMode}
               size='small'
               placement='bottom'
               onClick={() => togglePlaceMarkActive(id)}
               icon={<AddLocationIcon className='icon-share'/>}
             />
           </Box>
          }

          {hasCameras &&
           <TooltipIconButton
             title='Show the camera view'
             size='small'
             placement='bottom'
             onClick={onClickCamera}
             icon={<PhotoCameraIcon className='icon-share'/>}
           />}
          {isScreenshotEnabled && screenshotUri &&
           <img src={screenshotUri} width="40" height="40" alt="screenshot"/>
          }

          {isScreenshotEnabled &&
           <TooltipIconButton
             title='Take Screenshot'
             size='small'
             placement='bottom'
             onClick={() => {
               setScreenshotUri(viewer.takeScreenshot())
             }}
             icon={<PhotoCameraIcon className='icon-share'/>}
           />
          }

          {editMode && (
            <>
              <TooltipIconButton
                title='Save'
                placement='left'
                icon={<CheckIcon className='icon-share'/>}
                onClick={() => isNote ? submitNoteUpdate(id) : submitCommentUpdate(id)}
              />
              <TooltipIconButton
                title='Cancel'
                placement='left'
                icon={<CloseIcon className='icon-share'/>}
                onClick={() => {
                  setEditBodyGlobal(id, editOriginalBodies[id])
                  setEditModeGlobal(id, false) // Update global edit mode state
                }}
              />
            </>
          )}

          {isNote && !selected &&
           <TooltipIconButton
             title='Add Comment'
             size='small'
             placement='bottom'
             selected={showCreateComment}
             onClick={selectCard}
             icon={<AddCommentOutlinedIcon className='icon-share'/>}
           />
          }

          {numberOfComments > 0 && !editMode &&
           <Box sx={{marginLeft: 'auto', padding: '0 0.5em'}}>
             {!selected &&
              <TooltipIconButton
                title='Discussion'
                size='small'
                placement='bottom'
                onClick={selectCard}
                icon={<ForumOutlinedIcon className='icon-share'/>}
              />
             }
             {!selected && numberOfComments}
           </Box>
          }
        </Stack>
        <Stack direction='row'>
          <TooltipIconButton
            title='Open in Github'
            size='small'
            placement='bottom'
            onClick={isNote ? openGithubIssue : openGithubComment}
            icon={<GitHubIcon className='icon-share'/>}
          />

          {selected &&
           <TooltipIconButton
             title='Share'
             size='small'
             placement='bottom'
             onClick={() => {
               onClickShare()
               setShareIssue(!shareIssue)
             }}
             icon={<ShareIcon className='icon-share'/>}
           />
          }

          {!isNote &&
           <TooltipIconButton
             title='Share'
             size='small'
             placement='bottom'
             onClick={() => {
               onClickShare(selectedNoteId, id)
               setShareIssue(!shareIssue)
             }}
             icon={<ShareIcon className='icon-share'/>}
           />
          }
        </Stack>
      </Stack>
    </CardActions>
  )
}
