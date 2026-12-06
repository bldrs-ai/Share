import React, {ReactElement, createContext, useContext, useMemo, useState} from 'react'


const ViewHostsContext = createContext(null)


/**
 * Where the Cut and Display cards' content goes (design/new/
 * interface-shell.md §2.3, Slice 4), shared between the components that
 * own that content and the card bodies that show it.
 *
 * The content's owners, CutPlaneMenu and ResidencyControl, have effects
 * that must run whether or not a card is open (the clipper's binding, the
 * `#cp:` drag writes, the residency controller, a `#d:` link applied on
 * load, the grid overlay), so they stay mounted in ShellMounts
 * (ViewTools.jsx) and portal their rows into whichever body is mounted: the
 * desktop card's (ViewCard.jsx) or the phone sheet's (panels.jsx). The
 * bodies report their element here through a callback ref; null while no
 * body is mounted. Their state lives in the always-mounted owner, so a card
 * that opens, closes or moves from card to sheet never resets it.
 *
 * Also carries whether the Display menu has anything to offer for this
 * model (ResidencyControl's `onOfferChange`), which decides the Vision
 * menu's Display row.
 *
 * @property {ReactElement} children The shell
 * @return {ReactElement}
 */
export function ViewHostsProvider({children}) {
  const [cutEl, setCutEl] = useState(null)
  const [displayEl, setDisplayEl] = useState(null)
  const [isDisplayOffered, setIsDisplayOffered] = useState(false)
  const value = useMemo(
    () => ({cutEl, setCutEl, displayEl, setDisplayEl, isDisplayOffered, setIsDisplayOffered}),
    [cutEl, displayEl, isDisplayOffered])
  return <ViewHostsContext.Provider value={value}>{children}</ViewHostsContext.Provider>
}


/**
 * @return {object} the shell's view hosts (ViewHostsProvider): `cutEl`,
 *   `displayEl` (each an HTMLElement or null), `isDisplayOffered`, and a
 *   setter for each
 */
export function useViewHosts() {
  return useContext(ViewHostsContext)
}
