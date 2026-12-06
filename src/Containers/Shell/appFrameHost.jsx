import React, {ReactElement, createContext, useCallback, useContext, useMemo, useRef, useState} from 'react'


// Outside a provider (a unit test of ShellMounts alone) there is no slot, so
// every frame stays mounted and hidden.
const noSlot = () => undefined
const AppFrameHostContext = createContext({slotEl: null, addSlot: noSlot, removeSlot: noSlot})


/**
 * Where a running app's frame shows (design/new/interface-shell.md §2.7,
 * Slice 8), shared between the frames' owner and the views that show one.
 *
 * An app is an iframe, and an iframe reloads (losing everything the app
 * held) whenever its element is removed from the document and put back, or
 * moved to another parent, in every browser. So neither of the tricks the
 * other regions use works for it: the chat's one node moved between hosts
 * (chatHost.jsx) would reload it on every move, and a portal into each host
 * (viewHosts.jsx) would remount it. Instead each running app's frame is
 * rendered once, by AppFrames in ShellMounts, under one parent that never
 * changes, and placed over whichever view shows the app by CSS. A view
 * (the floating drawer, the pinned column, the phone sheet) draws an empty
 * slot where the app goes and registers it here (useAppFrameSlotRef);
 * AppFrames lays the selected app's frame over the newest slot registered,
 * and hides the rest without unmounting them.
 *
 * The same register-by-callback-ref shape as chatHost.jsx: two slots can be
 * mounted for a moment as the breakpoint is crossed, so the list keeps both
 * and one leaving never clears one still mounted.
 *
 * @property {ReactElement} children The shell
 * @return {ReactElement}
 */
export function AppFrameHostProvider({children}) {
  const [slots, setSlots] = useState([])
  const addSlot = useCallback((el) => setSlots((cur) => [...cur, el]), [])
  const removeSlot = useCallback((el) => setSlots((cur) => cur.filter((e) => e !== el)), [])
  const slotEl = slots.at(-1) ?? null
  const value = useMemo(() => ({slotEl, addSlot, removeSlot}), [slotEl, addSlot, removeSlot])
  return <AppFrameHostContext.Provider value={value}>{children}</AppFrameHostContext.Provider>
}


/**
 * @return {object} `{slotEl, addSlot, removeSlot}`; `slotEl` is the slot the
 *   selected app's frame is laid over, or null while no view shows one
 */
export function useAppFrameHost() {
  return useContext(AppFrameHostContext)
}


/**
 * A callback ref for a view's app slot: registers its element and removes
 * exactly that element on unmount.
 *
 * @return {Function} a callback ref
 */
export function useAppFrameSlotRef() {
  const {addSlot, removeSlot} = useAppFrameHost()
  const ownEl = useRef(null)
  return useCallback((el) => {
    if (el) {
      ownEl.current = el
      addSlot(el)
    } else {
      removeSlot(ownEl.current)
      ownEl.current = null
    }
  }, [addSlot, removeSlot])
}
