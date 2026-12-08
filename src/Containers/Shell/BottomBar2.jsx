import React, {ReactElement, useState} from 'react'
import {Box} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import EarthCredits from '../../Components/Earth/EarthCredits'
import {useIsMobile} from '../../Components/Hooks'
import useExistInFeature from '../../hooks/useExistInFeature'
import BldChip from './BldChip'
import Capsule from './Capsule'
import SelectionChip from './SelectionChip'
import ToolChips from './ToolChips'
import ViewCard from './ViewCard'
import VisionMenu from './VisionMenu'
import {BAR_BOTTOM, BarEdgeContext, barHideProps, useIsBarHidden} from './presentModeState'
import {BAR_INSET, barHeights} from './shellLayout'


/**
 * The new shell's bottom bar (design/new/interface-shell.md §2.3): the bld
 * chip on the left (slice 7, #2467: only where `assist` is on, which
 * `?feature=shell2` implies, D10), and on the right the selection chip,
 * then the tools capsule: a chip per tool that is on and the Vision eye
 * with its menu (slice 4, #2464).
 *
 * - Desktop: `[Wand-036 | Selected N] [tool chips… eye]` (the selection
 *   chip names one element, Follow-up G), and the Cut or Display card
 *   above the bar's right end while one is open (ViewCard).
 * - Phone: `[Wand-036 | N] [eye with a count badge]`; no tool chips (no room: the
 *   badge counts them and the menu ticks them), and the cards are sheets
 *   in the panel host (panels.jsx).
 *
 * What the cards host, and the effects behind them, are mounted by
 * ShellMounts (ViewTools.jsx), not here.
 *
 * The Earth's credits (view-310, #2528; EarthCredits) sit flat in the
 * bottom right corner, 1px above the window's edge, while the Earth is
 * drawn, as in the old shell's BottomBar: the providers ask for their attribution on the map itself.
 * They slide away with the bar in Present mode.
 *
 * In Present mode (slice 9, #2469) the bar slides down out of sight and is
 * inert until peeked (presentModeState.js#barHideProps); its dropdowns know
 * they hang from the bottom bar through BarEdgeContext. The card is not
 * the bar's and stays where it is.
 *
 * @property {Function} deselectItems CadView's, through ShellRoot, for the
 *   selection chip's Clear
 * @return {ReactElement}
 */
export default function BottomBar2({deselectItems}) {
  const isMobile = useIsMobile()
  const height = barHeights(isMobile).bottom
  // The capsule's height is its controls' size, as in TopBar2: 28px on a
  // desktop, the 44px target on a phone.
  const capsuleHeight = height - (2 * BAR_INSET)
  // State, not a ref: the menu hangs from the eye, and the card gives focus
  // back to it.
  const [visionEl, setVisionEl] = useState(null)
  const isAssistOn = useExistInFeature('assist')
  const theme = useTheme()
  const hide = barHideProps(BAR_BOTTOM, useIsBarHidden(BAR_BOTTOM), theme)
  return (
    <BarEdgeContext.Provider value={BAR_BOTTOM}>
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
          ...hide.sx,
        }}
        {...hide.attrs}
        data-testid='BottomBar2'
      >
        {/* Pushed to the left end by its own auto margin. */}
        {isAssistOn && <BldChip height={capsuleHeight}/>}
        <SelectionChip height={capsuleHeight} deselectItems={deselectItems}/>
        <Capsule height={capsuleHeight} sx={{flex: '0 0 auto'}} data-testid='BottomBar2-Vision'>
          {!isMobile && <ToolChips height={capsuleHeight}/>}
          <VisionMenu anchorEl={visionEl} setAnchorEl={setVisionEl} size={capsuleHeight}/>
        </Capsule>
        <EarthCredits/>
      </Box>
      {!isMobile && <ViewCard returnFocusEl={visionEl}/>}
    </BarEdgeContext.Provider>
  )
}
