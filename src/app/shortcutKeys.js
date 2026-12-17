import {
  copySelected,
  deleteSelected,
  editToolsState,
  pasteCopied,
  redoEdit,
  undoEdit,
} from '../Components/Edit/editActions'
import {removePlaneAtCursor} from '../Components/CutPlane/cutPlaneActions'
import {noteUserDisplayChange} from '../Components/Share/viewLink'
import {isFeatureEnabled} from '../FeatureFlags'
import useStore from '../store/useStore'


/**
 * Set Keyboard button Shortcuts
 *
 * @param {object} viewer
 * @param {boolean} selectItemsInScene
 */
export function setKeydownListeners(viewer, selectItemsInScene) {
  window.onkeydown = (event) => {
    // See CadView#initCanvas.  canvas DOM elt must have an attribute
    // tabIndex=0 in order to receieve key events.
    if (!event.target || event.target.tagName !== 'CANVAS') {
      return
    }
    // A viewer disposed by a model switch or a theme re-init stays bound
    // here until the next model's `onModel` binds its own, so a key pressed
    // on the new canvas while that model loads would reach the old viewer's
    // clipper and isolator, which dispose has emptied (IfcIsolator#dispose
    // drops its model, open-205 #2023).
    if (viewer._isDisposed) {
      return
    }
    // WASD and its neighbours (Q, E) are the camera's, in the orbit view and
    // in Street View mode (view-250, #2433; viewer/walk/WalkController.js):
    // Q no longer adds a cut plane (the cut plane menu does), W no longer
    // deletes one (Delete does) and A no longer deselects (Esc does). Owner,
    // 2026-12-02.
    if (isFeatureEnabled('edit') && handleEditKey(event)) {
      event.preventDefault()
      return
    }
    if (event.code === 'Delete' || event.code === 'Backspace') {
      removePlaneAtCursor(viewer)
    } else if (event.code === 'Escape') {
      selectItemsInScene([])
    } else if (event.code === 'KeyH') {
      viewer.isolator.hideSelectedElements()
      noteUserDisplayChange()
    } else if (event.code === 'KeyU') {
      viewer.isolator.unHideAllElements()
      noteUserDisplayChange()
    } else if (event.code === 'KeyI') {
      viewer.isolator.toggleIsolationMode()
      noteUserDisplayChange()
    } else if (event.code === 'KeyR') {
      viewer.isolator.toggleRevealHiddenElements()
    }
  }
}


/**
 * The edit keys (create-300 L2, #1917; `?feature=edit`), tried before the
 * view keys:
 *
 * - Delete / Backspace: delete the selection. With nothing selected the key
 *   is left to the cut plane it has always deleted.
 * - Cmd/Ctrl+C, Cmd/Ctrl+V: copy the selection; paste a copy of it.
 * - Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z (and Ctrl+Y): undo, redo.
 *
 * Nothing is handled for a model with no edit context (a format the
 * backend cannot edit), so its keys behave as they do without the flag.
 *
 * @param {KeyboardEvent} event a keydown on the canvas
 * @return {boolean} whether the key was an edit key and was handled
 */
function handleEditKey(event) {
  const tools = editToolsState(useStore.getState())
  if (!tools.isEditable) {
    return false
  }
  const isCommand = event.metaKey || event.ctrlKey
  if (!isCommand && (event.code === 'Delete' || event.code === 'Backspace')) {
    if (!tools.hasSelection) {
      return false
    }
    deleteSelected()
    return true
  }
  if (!isCommand) {
    return false
  }
  switch (event.code) {
    case 'KeyC':
      if (!tools.hasSelection) {
        return false
      }
      copySelected()
      return true
    case 'KeyV':
      pasteCopied()
      return true
    case 'KeyZ':
      if (event.shiftKey) {
        redoEdit()
      } else {
        undoEdit()
      }
      return true
    case 'KeyY':
      redoEdit()
      return true
    default:
      return false
  }
}
