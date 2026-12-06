import React, {ReactElement, createContext, useCallback, useContext, useMemo, useRef, useState} from 'react'


const ChatHostContext = createContext(null)


/**
 * Where the chat's one `BotChat` is drawn (design/new/interface-shell.md
 * §2.6, Slice 7), shared between its owner and the frames that show it.
 *
 * A desktop shows the chat in its own frame (ChatPanel), a phone in the
 * panel sheet (panels.jsx, PanelSheet). Crossing the breakpoint swaps one
 * frame for the other, and a `BotChat` rendered inside a frame would
 * remount with it and lose its draft, its scroll position and its settings
 * view. So `BotChat` has one owner, ChatPanel.jsx#ChatSession in
 * ShellMounts, which renders it into a detached element of its own and
 * moves that element into whichever frame's body is mounted. The bodies
 * report their element here (useChatHostRef); null while none is.
 *
 * The same shape as viewHosts.jsx (slice 4), which hosts the Cut and
 * Display rows; there the content is portalled straight into the body,
 * which is fine for rows whose state lives in their owner but would
 * remount `BotChat` (a portal into another container is a new subtree).
 *
 * @property {ReactElement} children The shell
 * @return {ReactElement}
 */
export function ChatHostProvider({children}) {
  const [hostEls, setHostEls] = useState([])
  const addHost = useCallback((el) => setHostEls((cur) => [...cur, el]), [])
  const removeHost = useCallback((el) => setHostEls((cur) => cur.filter((e) => e !== el)), [])
  // The newest registered body is the one drawn into.
  const hostEl = hostEls.at(-1) ?? null
  const value = useMemo(() => ({hostEl, addHost, removeHost}), [hostEl, addHost, removeHost])
  return <ChatHostContext.Provider value={value}>{children}</ChatHostContext.Provider>
}


/**
 * @return {object} `{hostEl, addHost, removeHost}`; `hostEl` is the body
 *   the chat is drawn into, or null
 */
export function useChatHost() {
  return useContext(ChatHostContext)
}


/**
 * A callback ref for a frame's body: registers its element as a chat host
 * and removes exactly that element on unmount. Two bodies can be mounted
 * for a moment as the breakpoint is crossed (the sheet's mounts while the
 * desktop frame's unmounts, in either order), so the list keeps both and a
 * body leaving never clears one still mounted.
 *
 * @return {Function} a callback ref
 */
export function useChatHostRef() {
  const {addHost, removeHost} = useChatHost()
  const ownEl = useRef(null)
  return useCallback((el) => {
    if (el) {
      ownEl.current = el
      addHost(el)
    } else {
      removeHost(ownEl.current)
      ownEl.current = null
    }
  }, [addHost, removeHost])
}
