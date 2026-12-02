import React, {ReactElement, useEffect, useRef, useState} from 'react'
import {Box, Stack} from '@mui/material'
import {TooltipIconButton} from '../Buttons'
import {useIsTouchLayout} from './useIsTouchLayout'
import {
  DoorFrontOutlined as DoorIcon,
  KeyboardDoubleArrowUp as JumpIcon,
} from '@mui/icons-material'


/**
 * On-screen walking for a touch screen (view-250, #2430, #2432): a stick at
 * the bottom left to walk, and buttons at the bottom right to jump and,
 * facing a door, to open or close it. Looking is a drag on the canvas
 * (WalkController#onPointerMove). Renders nothing on a keyboard layout.
 *
 * @property {object} controller the viewer's WalkController
 * @property {string|null} doorHint 'open', 'close' or null
 * @return {ReactElement|null}
 */
export default function WalkTouchControls({controller, doorHint}) {
  const isTouch = useIsTouchLayout()
  if (!isTouch || !controller) {
    return null
  }
  return (
    <>
      <Box
        sx={{
          position: 'fixed',
          left: EDGE_PX,
          bottom: BOTTOM_PX,
          zIndex: 1,
        }}
      >
        <WalkStick controller={controller}/>
      </Box>
      <Stack
        spacing={1}
        sx={{
          position: 'fixed',
          right: EDGE_PX,
          bottom: BOTTOM_PX,
          zIndex: 1,
        }}
      >
        {doorHint &&
         <TooltipIconButton
           title={doorHint === 'open' ? 'Open door' : 'Close door'}
           onClick={() => controller.toggleDoor()}
           icon={<DoorIcon className='icon-share'/>}
           placement='left'
           variant='solid'
           dataTestId='walk-door'
         />}
        <TooltipIconButton
          title='Jump'
          onClick={() => controller.jump()}
          icon={<JumpIcon className='icon-share'/>}
          placement='left'
          variant='solid'
          dataTestId='walk-jump'
        />
      </Stack>
    </>
  )
}


/**
 * A round stick: drag the knob from the centre to walk that way, as far as
 * it's dragged. Letting go stops.
 *
 * @property {object} controller the viewer's WalkController
 * @return {ReactElement}
 */
function WalkStick({controller}) {
  const baseRef = useRef(null)
  const [knob, setKnob] = useState({x: 0, y: 0})
  const pointerRef = useRef(null)

  // A layout flip mid-drag unmounts the stick with no pointerup: stop.
  useEffect(() => () => controller.setStick(0, 0), [controller])

  const move = (event) => {
    const base = baseRef.current
    if (!base) {
      return
    }
    const rect = base.getBoundingClientRect()
    const radius = rect.width / 2
    let dx = event.clientX - (rect.left + radius)
    let dy = event.clientY - (rect.top + radius)
    const length = Math.hypot(dx, dy)
    if (length > radius) {
      dx = (dx / length) * radius
      dy = (dy / length) * radius
    }
    setKnob({x: dx, y: dy})
    // Up the screen is forward.
    controller.setStick(-dy / radius, dx / radius)
  }
  const stop = () => {
    pointerRef.current = null
    setKnob({x: 0, y: 0})
    controller.setStick(0, 0)
  }

  return (
    <Box
      ref={baseRef}
      data-testid='walk-stick'
      onPointerDown={(event) => {
        pointerRef.current = event.pointerId
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId)
        } catch {
          // A pointer the browser no longer tracks: the moves still arrive
          // while it stays over the stick.
        }
        move(event)
      }}
      onPointerMove={(event) => {
        if (pointerRef.current === event.pointerId) {
          move(event)
        }
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      sx={{
        width: STICK_PX,
        height: STICK_PX,
        borderRadius: '50%',
        backgroundColor: 'background.paper',
        opacity: STICK_OPACITY,
        position: 'relative',
        touchAction: 'none',
      }}
    >
      <Box
        sx={{
          position: 'absolute',
          width: KNOB_PX,
          height: KNOB_PX,
          borderRadius: '50%',
          left: (STICK_PX - KNOB_PX) / 2,
          top: (STICK_PX - KNOB_PX) / 2,
          transform: `translate(${knob.x}px, ${knob.y}px)`,
          backgroundColor: 'primary.main',
          pointerEvents: 'none',
        }}
      />
    </Box>
  )
}


const EDGE_PX = 24
// Above the bottom bar's controls.
const BOTTOM_PX = 96
const STICK_PX = 112
const KNOB_PX = 48
const STICK_OPACITY = 0.8
