import React, {ReactElement, createContext, useCallback, useContext, useMemo, useRef, useState} from 'react'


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
  const [hostEls, setHostEls] = useState({cut: [], display: []})
  const [isDisplayOffered, setIsDisplayOffered] = useState(false)
  const addHost = useCallback((slot, el) => {
    setHostEls((cur) => ({...cur, [slot]: [...cur[slot], el]}))
  }, [])
  const removeHost = useCallback((slot, el) => {
    setHostEls((cur) => ({...cur, [slot]: cur[slot].filter((e) => e !== el)}))
  }, [])
  // The newest registered body is the one drawn into.
  const cutEl = hostEls.cut.at(-1) ?? null
  const displayEl = hostEls.display.at(-1) ?? null
  const value = useMemo(
    () => ({cutEl, displayEl, addHost, removeHost, isDisplayOffered, setIsDisplayOffered}),
    [cutEl, displayEl, addHost, removeHost, isDisplayOffered])
  return <ViewHostsContext.Provider value={value}>{children}</ViewHostsContext.Provider>
}


/**
 * @return {object} the shell's view hosts (ViewHostsProvider): `cutEl`,
 *   `displayEl` (each an HTMLElement or null), `isDisplayOffered`, and
 *   `addHost` / `removeHost` (use useHostRef instead of calling them)
 */
export function useViewHosts() {
  return useContext(ViewHostsContext)
}


/**
 * A callback ref for a card body that registers its element in a view host
 * slot and removes exactly that element on unmount. Two bodies can be
 * mounted at once for a moment (a phone's sheet carried to a desktop mounts
 * a panel host body while the desktop card mounts its own), so the slot
 * keeps every registered element and a body leaving never clears one that
 * is still mounted, whatever order they mount and unmount in.
 *
 * @param {string} slot 'cut' or 'display'
 * @return {Function} a callback ref
 */
export function useHostRef(slot) {
  const {addHost, removeHost} = useViewHosts()
  const ownEl = useRef(null)
  return useCallback((el) => {
    if (el) {
      ownEl.current = el
      addHost(slot, el)
    } else {
      removeHost(slot, ownEl.current)
      ownEl.current = null
    }
  }, [slot, addHost, removeHost])
}
