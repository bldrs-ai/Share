import React, {ReactElement} from 'react'
import {Box} from '@mui/material'
import {useIsMobile} from '../../Components/Hooks'
import Capsule from './Capsule'
import {BAR_INSET, barHeights} from './shellLayout'


/**
 * The new shell's bottom bar (design/new/interface-shell.md §2.3): the bld
 * chip on the left (only where `assist` is on, D10, slice 7 #2467), the
 * selection and tool chips and the Vision eye on the right (slice 4,
 * #2464). Slice 1 draws only the right-hand capsule, empty; the left slot
 * stays empty until bld lands.
 *
 * @return {ReactElement}
 */
export default function BottomBar2() {
  const isMobile = useIsMobile()
  const height = barHeights(isMobile).bottom
  const capsuleHeight = height - (2 * BAR_INSET)
  return (
    <Box
      component='footer'
      sx={{
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        height,
        boxSizing: 'border-box',
        p: `${BAR_INSET}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: `${BAR_INSET}px`,
        // The row itself lets the canvas between capsules take the pointer.
        pointerEvents: 'none',
      }}
      data-testid='BottomBar2'
    >
      <Capsule height={capsuleHeight} data-testid='BottomBar2-Vision'/>
    </Box>
  )
}
