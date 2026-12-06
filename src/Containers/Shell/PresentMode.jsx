import React, {ReactElement, useEffect} from 'react'
import {Box, ButtonBase} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {useIsMobile} from '../../Components/Hooks'
import useStore from '../../store/useStore'
import {BAR_BOTTOM, BAR_TOP, handlePresentEscape} from './presentModeState'
import useBarPeek from './useBarPeek'
import {PRESENT_HANDLE_HEIGHT, PRESENT_HANDLE_WIDTH, TOUCH_TARGET} from './shellLayout'


/**
 * Present mode's page-level parts (design/new/interface-shell.md §2.8,
 * Slice 9, #2469), drawn by ShellRoot in main. The bars hide themselves
 * (presentModeState.js#barHideProps); this adds what belongs to neither bar:
 *
 * - Escape, the last step of the shell's Escape ladder before the canvas's
 *   own (presentModeState.js#handlePresentEscape has why on `document`). Only
 *   listened for while Present mode is on.
 * - A desktop's edge peek (useBarPeek).
 * - A phone's handles: while a bar is hidden and not peeked, a grip at
 *   its edge (top centre, bottom centre) that peeks it on a tap, and a tap
 *   on the scene (#viewer-container) that sends both peeks away. Open bar
 *   menus close on that same tap by themselves (BarDropdown's click-away).
 *
 * @property {HTMLElement|null} mainEl ShellRoot-Main, whose edges peek
 * @return {ReactElement|null}
 */
export default function PresentMode({mainEl}) {
  const isMobile = useIsMobile()
  const isPresentMode = useStore((state) => state.isPresentMode)
  useBarPeek(mainEl, !isMobile)

  useEffect(() => {
    if (!isPresentMode) {
      return undefined
    }
    const onKeyDown = (event) => handlePresentEscape(event, isMobile)
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isPresentMode, isMobile])

  useEffect(() => {
    if (!isPresentMode || !isMobile) {
      return undefined
    }
    const onPointerDown = (event) => {
      if (event.target?.closest?.('#viewer-container')) {
        useStore.getState().clearPeekBars()
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [isPresentMode, isMobile])

  if (!isPresentMode || !isMobile) {
    return null
  }
  return (
    <>
      <PeekHandle edge={BAR_TOP}/>
      <PeekHandle edge={BAR_BOTTOM}/>
    </>
  )
}


/**
 * One phone handle: a TOUCH_TARGET hit area at the bar's edge, drawn while
 * that bar is out of sight. The grip is the phone sheet's (PanelSheet.jsx).
 *
 * @property {string} edge BAR_TOP or BAR_BOTTOM
 * @return {ReactElement|null}
 */
function PeekHandle({edge}) {
  const theme = useTheme()
  const isPeeked = useStore((state) => state.peekBars[edge])
  const setPeekBar = useStore((state) => state.setPeekBar)
  if (isPeeked) {
    return null
  }
  const isTop = edge === BAR_TOP
  return (
    <ButtonBase
      aria-label={isTop ? 'Show the top bar' : 'Show the bottom bar'}
      onClick={() => setPeekBar(edge, true)}
      sx={{
        'position': 'absolute',
        'left': '50%',
        'transform': 'translateX(-50%)',
        ...(isTop ? {top: 0} : {bottom: 0}),
        'width': TOUCH_TARGET,
        'height': TOUCH_TARGET,
        'display': 'flex',
        'justifyContent': 'center',
        'alignItems': isTop ? 'flex-start' : 'flex-end',
        'pointerEvents': 'auto',
        'borderRadius': `${theme.shape.borderRadius}px`,
        '&.Mui-focusVisible': {
          outline: `2px solid ${theme.palette.accent.main}`,
          outlineOffset: '-2px',
        },
      }}
      data-testid={`PresentMode-Handle-${edge}`}
    >
      <Box
        sx={{
          width: PRESENT_HANDLE_WIDTH,
          height: PRESENT_HANDLE_HEIGHT,
          my: `${PRESENT_HANDLE_HEIGHT}px`,
          borderRadius: `${theme.shape.borderRadius}px`,
          backgroundColor: theme.palette.action.disabled,
        }}
      />
    </ButtonBase>
  )
}
