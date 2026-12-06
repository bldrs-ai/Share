import {useEffect, useRef} from 'react'


const SKIP_INSIDE = [
  '[contenteditable]:not([contenteditable="false"])',
  '[role="dialog"]',
  '[role="menu"]',
  '[role="listbox"]',
].join(', ')


/**
 * @param {EventTarget|null} target a key event's target
 * @return {boolean} it is somewhere the user types: an input, textarea or
 *   select, anything editable (contenteditable, which jsdom's
 *   `isContentEditable` doesn't report, hence the attribute check too), or
 *   inside a dialog, a menu or a listbox, whose own keys (typeahead
 *   included) a `/` must not jump out of
 */
export function isTypingTarget(target) {
  if (!target || typeof target.closest !== 'function') {
    return false
  }
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
    return true
  }
  return target.closest(SKIP_INSIDE) !== null
}


/**
 * @param {KeyboardEvent} event
 * @return {boolean} this keydown is a `/` meant for the shell (§3.4)
 */
export function isSlashForShell(event) {
  if (event.key !== '/' || event.defaultPrevented || event.isComposing) {
    return false
  }
  // Ctrl, Meta and Alt mean another shortcut (the browser's quick find is
  // a bare `/` in Firefox, but Ctrl+/ and friends belong to the page's
  // editors and the OS). Shift is allowed: on several keyboard layouts `/`
  // is a shifted key, and `event.key` already says it is a slash.
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return false
  }
  return !isTypingTarget(event.target)
}


/**
 * `/` opens the chat from anywhere outside an input (design/new/
 * interface-shell.md §2.6, §3.4, Slice 7).
 *
 * A `keydown` listener added with `addEventListener`, never
 * `window.onkeydown`, which app/shortcutKeys.js owns for canvas targets
 * (it ignores `/`, so both run side by side). A `/` typed in a field (the
 * path dropdown's search, the chat's own input, a note) is left alone, as
 * is one another handler already took (`defaultPrevented`) or one held with
 * a modifier. The one it takes is `preventDefault`ed, so the slash isn't
 * typed into the chat's input as focus moves there.
 *
 * Mount it only where `assist` is on (ShellMounts#ChatMounts): without the
 * assistant there is no `/` handler at all.
 *
 * @param {Function} onSlash Called for each `/` taken
 */
export default function useSlashKey(onSlash) {
  // The latest callback, so the listener is added once per mount.
  const onSlashRef = useRef(onSlash)
  onSlashRef.current = onSlash
  useEffect(() => {
    const onKeyDown = (event) => {
      if (isSlashForShell(event)) {
        event.preventDefault()
        onSlashRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
