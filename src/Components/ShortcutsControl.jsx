import React, {useState} from 'react'
import {Box, Typography} from '@mui/material'
import Dialog from './Dialog'
import {useIsMobile} from './Hooks'
import {ControlButton} from './Buttons'
import KnowledgeIcon from '../assets/icons/Knowledge.svg'


/**
 * Displays keyboard shortcuts like how to add a cut plane.
 *
 * @return {object} React component
 */
export default function ShortcutsControl() {
  const [isDialogDisplayed, setIsDialogDisplayed] = useState(false)


  return (
    <ControlButton
      title='Guides'
      isDialogDisplayed={isDialogDisplayed}
      setIsDialogDisplayed={setIsDialogDisplayed}
      icon={<KnowledgeIcon className='icon-share'/>}
    >
      <ShortcutsDialog
        isDialogDisplayed={isDialogDisplayed}
        setIsDialogDisplayed={setIsDialogDisplayed}
      />
    </ControlButton>
  )
}


/**
 * Exported for the new shell's Bldrs menu (`?feature=shell2`,
 * design/new/interface-shell.md D7), which opens it as Shortcuts.
 *
 * @param {boolean} isDialogDisplayed
 * @param {Function} setIsDialogDisplayed
 * @return {object} React component
 */
export function ShortcutsDialog({isDialogDisplayed, setIsDialogDisplayed}) {
  const isMobile = useIsMobile()


  return (
    <Dialog
      headerIcon={<KnowledgeIcon/>}
      headerText='Guides'
      isDialogDisplayed={isDialogDisplayed}
      setIsDialogDisplayed={setIsDialogDisplayed}
    >
      {isMobile ? (
        <>
          <Typography variant='body1'>Guide</Typography>
          <Box component='p'>To select an element:</Box>
          <Box component='ul'>
            <Box component='li'>Double tap an element</Box>
            <Box component='li'>X is used to clear the selection</Box>
          </Box>
          <Box component='p'>To attach a cut plane:</Box>
          <Box component='ul'>
            <Box component='li'>Tap a model element</Box>
            <Box component='li'>Tap a section plane button</Box>
            <Box component='li'>Attach multiple planes</Box>
            <Box component='li'>X is used to clear the planes</Box>
          </Box>
          <Box component='p'>To walk through the model:</Box>
          <Box component='ul'>
            <Box component='li'>Tap the person button, then tap where to stand</Box>
            <Box component='li'>Drag to look, use the stick to walk</Box>
            <Box component='li'>Tap the person button again to stop</Box>
          </Box>
        </>
      ) : (
        <>
          <Box sx={{textAlign: 'left'}}>
            <Box component='p'>To move the camera:</Box>
            <Box component='li'>Press <strong>W, A, S, D</strong> to move, <strong>Q and E</strong> down and up</Box>
            <Box component='li'>Hold <strong>Shift</strong> to move faster</Box>
            <Box component='p'>To walk through the model:</Box>
            <Box component='li'>Click the person button, then click where to stand</Box>
            <Box component='li'><strong>W, A, S, D</strong> to walk, the mouse to look, <strong>Space</strong> to jump</Box>
            <Box component='li'>Press <strong>E</strong> at a door to open it</Box>
            <Box component='li'><strong>Esc</strong> releases the mouse; the person button stops walking</Box>
            <Box component='p'>To attach a section plane:</Box>
            <Box component='li'>Use the section plane button</Box>
            <Box component='li'>Hover over a plane and press <strong>Delete to delete the plane</strong></Box>
            <Box component='li'>Multiple planes can be attached to a model</Box>
            <Box component='p'>To clear selection:</Box>
            <Box component='li'>Press <strong>Esc</strong></Box>
          </Box>
        </>
      )}
    </Dialog>
  )
}
