/**
 * @param {EventTarget|null} target a key event's target
 * @return {boolean} it is a field the user types in: an input, textarea or
 *   select, or anything contenteditable. A page-wide key (the debug dock's
 *   backtick, viewer/debugPanels.js; the shell's `/`, Shell/useSlashKey.js)
 *   leaves a key typed there alone.
 */
export function isEditableTarget(target) {
  if (!target || typeof target !== 'object') {
    return false
  }
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable === true
}
