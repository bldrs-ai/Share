// Both are called from the loader (an upload's load), which also runs with no
// page at all: the headless run (design/tracks/open-t200/layering.md §6,
// "call-time DOM use behind `typeof window`"). With no window there is no
// reload to approve.


/** Add listener for page reload approval */
export function enablePageReloadApprovalCheck() {
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', handleBeforeUnload)
  }
}


/** Clear previously listener for page reload approval */
export function disablePageReloadApprovalCheck() {
  if (typeof window !== 'undefined') {
    window.removeEventListener('beforeunload', handleBeforeUnload)
  }
}


/**
 * Prevent reloading page without user approval
 *
 * @param {Event} e
 * @return {void}
 * @deprecated Use the above functions
 */
export function handleBeforeUnload(e) {
  (e || window.event).returnValue = true
}


/** Disable text select for whole document, e.g. during a drag operation. */
export function disablePageTextSelect() {
  document.body.classList.add('no-select')
}


/** Re-enable text select for whole document after a drag. */
export function reenablePageTextSelect() {
  document.body.classList.remove('no-select')
}
