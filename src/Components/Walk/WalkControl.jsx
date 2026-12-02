import React, {ReactElement} from 'react'
import useStore from '../../store/useStore'
import {TooltipIconButton} from '../Buttons'
import {DirectionsWalk as DirectionsWalkIcon} from '@mui/icons-material'


/**
 * The person button in the view controls (view-250, #2429): click to put a
 * person on the cursor and drop it into the model; while placing, click
 * again to cancel; while walking, it shows as active and a click goes back
 * to the orbit camera you left. The walk itself is WalkSession.jsx's.
 *
 * @return {ReactElement|null}
 */
export default function WalkControl() {
  const walkMode = useStore((state) => state.walkMode)
  const walkController = useStore((state) => state.walkController)
  const isModelReady = useStore((state) => state.isModelReady)
  if (!walkController) {
    return null
  }
  let title = 'Walk through the model'
  if (walkMode === 'placing') {
    title = 'Cancel'
  } else if (walkMode === 'walking') {
    title = 'Stop walking'
  }
  return (
    <TooltipIconButton
      title={title}
      onClick={() => {
        const walk = useStore.getState().walkController
        if (!walk) {
          return
        }
        if (walk.mode === 'off') {
          walk.startPlacing()
        } else {
          walk.exit()
        }
      }}
      icon={<DirectionsWalkIcon className='icon-share'/>}
      placement='top'
      variant='control'
      selected={walkMode !== 'off'}
      enabled={isModelReady || walkMode !== 'off'}
      dataTestId='control-button-walk'
    />
  )
}
