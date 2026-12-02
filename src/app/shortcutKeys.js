import {noteUserDisplayChange} from '../Components/Share/viewLink'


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
    if (event.code === 'Delete' || event.code === 'Backspace') {
      viewer.clipper.deletePlane()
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
