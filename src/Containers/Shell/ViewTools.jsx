import React, {ReactElement, useCallback, useEffect} from 'react'
import CutPlaneMenu from '../../Components/CutPlane/CutPlaneMenu'
import {useIsMobile} from '../../Components/Hooks'
import ResidencyControl from '../../Components/Residency/ResidencyControl'
import {VIEW_CARD_CUT, VIEW_CARD_DISPLAY} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import usePanelSync from './usePanelSync'
import {useViewHosts} from './viewHosts'


/**
 * The Cut and Display cards' owners and their syncs (design/new/
 * interface-shell.md §2.3, Slice 4), mounted by ShellMounts for as long as
 * the shell is.
 *
 * - CutPlaneMenu, mounted while isolation is off, exactly as ElementsControl
 *   mounts it: its effects bind the clipper to the model and write a dragged
 *   plane into the `#cp:` link, and the old shell lets them go during
 *   isolation (its cleanup unbinds the clipper), so the new shell does too.
 * - ResidencyControl, only while the Display card is open: it only renders
 *   the Display menu's rows and calls its actions (#2613). The residency
 *   controller, the motion driver and the grid are the model session's
 *   (session/display/modelDisplay.js), and a `#d:` link is applied by the
 *   one restore step (Residency/displayActions.js#applyDisplayTerms), so
 *   none of it waits for this card.
 * Both draw their rows only into the card body that is open (viewHosts.jsx).
 *
 * The card itself follows the store's `viewCard`: the desktop card
 * (ViewCard.jsx) reads it directly, and on a phone a panel of the same id
 * is kept in step with it (usePanelSync), so the sheet's Close, or another
 * sheet replacing it, closes the card too.
 *
 * @return {ReactElement}
 */
export default function ViewTools() {
  const isMobile = useIsMobile()
  const isTempIsolationModeOn = useStore((state) => state.isTempIsolationModeOn)
  const viewCard = useStore((state) => state.viewCard)
  const setViewCard = useStore((state) => state.setViewCard)
  const {cutEl, displayEl} = useViewHosts()

  // The Cut card has nothing to show during isolation (CutPlaneMenu is
  // unmounted then, as in the old shell), so isolating closes it.
  useEffect(() => {
    if (isTempIsolationModeOn && viewCard === VIEW_CARD_CUT) {
      setViewCard(null)
    }
  }, [isTempIsolationModeOn, viewCard, setViewCard])

  const closeCard = useCallback(() => setViewCard(null), [setViewCard])
  return (
    <>
      {!isTempIsolationModeOn && <CutPlaneMenu isHosted hostEl={cutEl}/>}
      {displayEl && <ResidencyControl isHosted hostEl={displayEl} onHostClose={closeCard}/>}
      {isMobile ?
        <>
          <PhoneCardSync card={VIEW_CARD_CUT}/>
          <PhoneCardSync card={VIEW_CARD_DISPLAY}/>
        </> :
        <DesktopCardSync/>}
    </>
  )
}


/**
 * A phone shows a card as the panel host's sheet of the same id, kept in
 * step both ways with `viewCard` (usePanelSync): the card opening opens the
 * sheet; the sheet's Close, or another sheet replacing it, closes the card.
 *
 * @property {string} card VIEW_CARD_CUT or VIEW_CARD_DISPLAY
 * @return {null}
 */
function PhoneCardSync({card}) {
  const isOpen = useStore((state) => state.viewCard === card)
  const setIsOpen = useCallback((isNowOpen) => {
    const {viewCard, setViewCard} = useStore.getState()
    if (isNowOpen) {
      setViewCard(card)
    } else if (viewCard === card) {
      setViewCard(null)
    }
  }, [card])
  usePanelSync(card, isOpen, setIsOpen)
  return null
}


/**
 * A desktop draws the card above the bar (ViewCard.jsx), never in the panel
 * host, so a phone's card sheet carried across the breakpoint by a resize
 * leaves the host; `viewCard` keeps it open as the desktop card.
 *
 * @return {null}
 */
function DesktopCardSync() {
  const openPanels = useStore((state) => state.openPanels)
  const closePanel = useStore((state) => state.closePanel)
  useEffect(() => {
    for (const card of [VIEW_CARD_CUT, VIEW_CARD_DISPLAY]) {
      if (openPanels.includes(card)) {
        closePanel(card)
      }
    }
  }, [openPanels, closePanel])
  return null
}
