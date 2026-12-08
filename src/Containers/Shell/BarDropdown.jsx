import React, {ReactElement, useEffect, useRef, useState} from 'react'
import {ClickAwayListener, Paper, Popper} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import useStore from '../../store/useStore'
import {BAR_MENU_ATTR, useBarEdge} from './presentModeState'


/**
 * The one dropdown every bar menu uses (design/new/interface-shell.md §2.1,
 * §3.4, Slice 3): Properties, the phone's More menu, and later the Vision
 * menu (slice 4) and the path dropdown (slice 5). It hangs from its anchor,
 * on the workspace paper with the hairline and the theme's radius (§3.3).
 *
 * Behaviour, the same for every tenant:
 * - Click only: the caller opens it from its anchor's click. Nothing opens
 *   on hover.
 * - Escape, pressed anywhere inside, closes it and gives focus back to the
 *   anchor. The listener is on the dropdown itself, never on the window
 *   (§3.4: app/shortcutKeys.js owns `window.onkeydown`).
 * - A pointer down outside it closes it, except on the anchor, whose own
 *   click is the toggle (otherwise that click would close and reopen it).
 * - On open, focus moves inside (to the first thing that takes it on its
 *   own, e.g. a MenuList's `autoFocusItem`, else the dropdown itself), so
 *   Escape reaches it after a mouse click too. If the element holding
 *   focus inside is removed (a tenant redrew it) and nothing else has taken
 *   focus, the dropdown itself takes it, so Escape still reaches it.
 *
 * Non-modal and portalled: the bars sit in ShellRoot-Main, which is
 * `pointer-events: none`, and a dropdown inside it would inherit that. No
 * backdrop, so the canvas beside it stays live; the pointer down that
 * closes it still reaches what it landed on.
 *
 * Present mode (slice 9, #2469): a dropdown inside a bar (BarEdgeContext)
 * carries its bar's edge in BAR_MENU_ATTR, which holds that bar's peek
 * while it is open (useBarPeek.js), and closes when Present mode starts, so
 * nothing is left hanging from a bar that has gone. Outside the bars (the
 * Sessions drawer's menus) neither applies.
 *
 * @property {HTMLElement|null} anchorEl What it hangs from, and where
 *   focus returns on Escape
 * @property {boolean} open Whether it is shown
 * @property {Function} onClose Called on Escape and on a pointer down
 *   outside; the caller sets `open` false
 * @property {string} [id] The paper's id, for the anchor's `aria-controls`
 * @property {string} [label] The dropdown's accessible name, for a dialog
 * @property {string} [role] `dialog` (default), or `presentation` for a
 *   menu: put a MenuList inside, which is the `menu` (named by its own
 *   `aria-label`) and owns the arrow keys
 * @property {string} [placement] Popper placement; `bottom-start` by default
 * @property {string} [keepOpenOn] A selector: a pointer down on an element
 *   inside a match is not a click-away, as one on the anchor isn't. For
 *   controls beside the anchor that act on the open dropdown themselves
 *   (the path's other crumb switches its scope, PathCapsule.jsx).
 * @property {object} [sx] More styles for the paper
 * @property {ReactElement} children Its content
 * @return {ReactElement|null}
 */
export default function BarDropdown({
  anchorEl,
  open,
  onClose,
  id,
  label,
  role = 'dialog',
  placement = 'bottom-start',
  keepOpenOn = null,
  sx = {},
  children,
  ...props
}) {
  const theme = useTheme()
  // State, not a ref: Popper's portal mounts its children a render after
  // `open` turns true, so the focus move waits for the paper to exist.
  const [paper, setPaper] = useState(null)
  const isOpen = Boolean(open && anchorEl)
  const edge = useBarEdge()
  const isPresentMode = useStore((state) => state.isPresentMode)
  const wasPresentMode = useRef(isPresentMode)

  // On entering Present mode only: a menu opened on a peeked bar stays.
  useEffect(() => {
    if (edge && isPresentMode && !wasPresentMode.current && isOpen) {
      onClose()
    }
    wasPresentMode.current = isPresentMode
  }, [edge, isPresentMode, isOpen, onClose])

  useEffect(() => {
    if (isOpen && paper && !paper.contains(document.activeElement)) {
      paper.focus()
    }
  }, [isOpen, paper])

  // A tenant can redraw the element that holds focus: the path dropdown's
  // tree remounts a clicked row once its selection settles, some hundred
  // milliseconds after the click. A removed element drops focus to the
  // body, where no key reaches this dropdown, so its Escape did nothing
  // (#2562: caught as a spec that failed only when the redraw won the race
  // with the key). When the element that last held focus in here is gone
  // and nothing else has taken focus, the paper takes it back. Focus that
  // moved somewhere else on purpose is left there, and so is focus the
  // user took off an element that is still here: only a removal is undone.
  // Not covered: an element React moves instead of removing, or one that is
  // disabled or hidden while focused. No tenant does either today.
  useEffect(() => {
    if (!isOpen || !paper) {
      return undefined
    }
    let lastFocused = paper.contains(document.activeElement) ? document.activeElement : null
    const onFocusIn = (event) => {
      lastFocused = event.target
    }
    paper.addEventListener('focusin', onFocusIn)
    const observer = new MutationObserver(() => {
      const active = document.activeElement
      if (lastFocused && !lastFocused.isConnected && (!active || active === document.body)) {
        lastFocused = null
        paper.focus({preventScroll: true})
      }
    })
    observer.observe(paper, {childList: true, subtree: true})
    return () => {
      paper.removeEventListener('focusin', onFocusIn)
      observer.disconnect()
    }
  }, [isOpen, paper])

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      // Taken here, so an Escape meant for this dropdown doesn't go on to
      // close something under it as well.
      event.stopPropagation()
      event.preventDefault()
      onClose()
      anchorEl?.focus({preventScroll: true})
    }
  }
  const onClickAway = (event) => {
    if (anchorEl?.contains(event.target) || (keepOpenOn && event.target?.closest?.(keepOpenOn))) {
      return
    }
    onClose()
  }
  return (
    <Popper
      open={isOpen}
      anchorEl={anchorEl}
      placement={placement}
      modifiers={[{name: 'offset', options: {offset: [0, 4]}}]}
      // Under dialogs (the load report, the login dialog), over the bars.
      sx={{zIndex: theme.zIndex.drawer}}
    >
      <ClickAwayListener onClickAway={onClickAway} mouseEvent='onPointerDown' touchEvent={false}>
        <Paper
          ref={setPaper}
          id={id}
          role={role}
          aria-label={role === 'presentation' ? undefined : label}
          tabIndex={-1}
          elevation={3}
          onKeyDown={onKeyDown}
          {...(edge ? {[BAR_MENU_ATTR]: edge} : {})}
          sx={{
            'boxSizing': 'border-box',
            'display': 'flex',
            'flexDirection': 'column',
            'overflow': 'hidden',
            'maxWidth': (theme_) => `calc(100vw - ${theme_.spacing(2)})`,
            'backgroundColor': theme.palette.secondary.workspacePaper,
            'border': `1px solid ${theme.palette.secondary.workspaceBorder}`,
            'borderRadius': `${theme.shape.borderRadius}px`,
            '&:focus': {outline: 'none'},
            ...sx,
          }}
          {...props}
        >
          {children}
        </Paper>
      </ClickAwayListener>
    </Popper>
  )
}
