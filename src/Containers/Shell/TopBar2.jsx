import React, {ReactElement} from 'react'
import {Box} from '@mui/material'
import {useIsMobile} from '../../Components/Hooks'
import useStore from '../../store/useStore'
import Capsule from './Capsule'
import NotesButton from './NotesButton'
import {BAR_INSET, barHeights} from './shellLayout'


/**
 * The new shell's top bar (design/new/interface-shell.md §2.1): Sessions on
 * the left, the path in the centre, the model's actions on the right. Slice
 * 2 (#2462) puts the Notes button in the actions; slice 3 (#2463) fills the
 * path and the rest of the actions, and moves a phone's Notes into its More
 * menu; slice 6 (#2466) the Sessions toggle. The capsule height is the
 * button size: 32px on a desktop, the 44px target on a phone.
 *
 * @return {ReactElement}
 */
export default function TopBar2() {
  const isMobile = useIsMobile()
  const isNotesEnabled = useStore((state) => state.isNotesEnabled)
  const height = barHeights(isMobile).top
  const capsuleHeight = height - (2 * BAR_INSET)
  return (
    <Box
      component='header'
      sx={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height,
        boxSizing: 'border-box',
        p: `${BAR_INSET}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: `${BAR_INSET}px`,
        // The row itself lets the canvas between capsules take the pointer.
        pointerEvents: 'none',
      }}
      data-testid='TopBar2'
    >
      <Capsule height={capsuleHeight} data-testid='TopBar2-Sessions'/>
      <Capsule height={capsuleHeight} data-testid='TopBar2-Path'/>
      <Capsule height={capsuleHeight} data-testid='TopBar2-Actions'>
        {isNotesEnabled && <NotesButton size={capsuleHeight}/>}
      </Capsule>
    </Box>
  )
}
