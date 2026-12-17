import {
  copySelected,
  deleteSelected,
  editToolsState,
  pasteCopied,
  redoEdit,
  undoEdit,
} from '../Components/Edit/editActions'
import {isFeatureEnabled} from '../FeatureFlags'
import useStore from '../store/useStore'
import {setKeydownListeners} from './shortcutKeys'


jest.mock('../Components/Edit/editActions', () => ({
  copySelected: jest.fn(),
  deleteSelected: jest.fn(),
  editToolsState: jest.fn(),
  pasteCopied: jest.fn(),
  redoEdit: jest.fn(),
  undoEdit: jest.fn(),
}))
jest.mock('../FeatureFlags', () => ({
  ...jest.requireActual('../FeatureFlags'),
  isFeatureEnabled: jest.fn(() => false),
}))


describe('app/shortcutKeys', () => {
  let viewer
  let selectItemsInScene
  let canvas

  beforeEach(() => {
    viewer = {
      clipper: {
        createPlane: jest.fn(),
        deletePlane: jest.fn(),
      },
      isolator: {
        hideSelectedElements: jest.fn(),
        unHideAllElements: jest.fn(),
        toggleIsolationMode: jest.fn(),
        toggleRevealHiddenElements: jest.fn(),
      },
    }
    selectItemsInScene = jest.fn()

    canvas = document.createElement('canvas')
    document.body.appendChild(canvas)

    setKeydownListeners(viewer, selectItemsInScene)
  })

  afterEach(() => {
    window.onkeydown = null
    canvas.remove()
  })


  /**
   * Dispatch a keydown event originating from the canvas.
   *
   * @param {string} code KeyboardEvent.code value, e.g. 'KeyH'
   */
  function dispatchKey(code) {
    const event = new KeyboardEvent('keydown', {code, bubbles: true})
    canvas.dispatchEvent(event)
  }


  it('does nothing once its viewer is disposed', () => {
    viewer._isDisposed = true
    for (const code of ['Delete', 'Escape', 'KeyH', 'KeyU', 'KeyI', 'KeyR']) {
      dispatchKey(code)
    }
    expect(viewer.clipper.createPlane).not.toHaveBeenCalled()
    expect(viewer.clipper.deletePlane).not.toHaveBeenCalled()
    expect(selectItemsInScene).not.toHaveBeenCalled()
    expect(viewer.isolator.hideSelectedElements).not.toHaveBeenCalled()
    expect(viewer.isolator.unHideAllElements).not.toHaveBeenCalled()
    expect(viewer.isolator.toggleIsolationMode).not.toHaveBeenCalled()
    expect(viewer.isolator.toggleRevealHiddenElements).not.toHaveBeenCalled()
  })


  it('ignores key events whose target is not a CANVAS', () => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    const event = new KeyboardEvent('keydown', {code: 'Delete', bubbles: true})
    input.dispatchEvent(event)
    input.remove()

    expect(viewer.clipper.deletePlane).not.toHaveBeenCalled()
  })

  it('ignores key events with no target', () => {
    window.onkeydown({code: 'Delete'})
    expect(viewer.clipper.deletePlane).not.toHaveBeenCalled()
  })

  // #2612: Delete went to the clipper alone, so the Section menu kept the
  // plane checked and the `#cp:` link kept its term.
  it('Delete takes the plane it removed out of the cut-plane store too', () => {
    useStore.setState({cutPlanes: [{direction: 'x', offset: 0}], isCutPlaneActive: true})
    viewer.clipper.planes = []
    viewer.clipper.setInteractionEnabled = jest.fn()
    viewer.clipper.deletePlane.mockReturnValue({direction: 'x'})
    dispatchKey('Delete')
    expect(useStore.getState().cutPlanes).toEqual([])
    expect(useStore.getState().isCutPlaneActive).toBe(false)
  })


  it('Delete and Backspace delete a clip plane', () => {
    dispatchKey('Delete')
    dispatchKey('Backspace')
    expect(viewer.clipper.deletePlane).toHaveBeenCalledTimes(2)
  })

  // The camera's keys (view-250, #2433): WalkController handles them.
  it('leaves WASD, Q and E to the camera', () => {
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']) {
      dispatchKey(code)
    }
    expect(viewer.clipper.createPlane).not.toHaveBeenCalled()
    expect(viewer.clipper.deletePlane).not.toHaveBeenCalled()
    expect(selectItemsInScene).not.toHaveBeenCalled()
  })

  it('Escape clears the selection', () => {
    dispatchKey('Escape')
    expect(selectItemsInScene).toHaveBeenCalledWith([])
  })

  it('KeyH hides the selected elements', () => {
    dispatchKey('KeyH')
    expect(viewer.isolator.hideSelectedElements).toHaveBeenCalledTimes(1)
  })

  it('KeyU unhides all elements', () => {
    dispatchKey('KeyU')
    expect(viewer.isolator.unHideAllElements).toHaveBeenCalledTimes(1)
  })

  it('KeyI toggles isolation mode', () => {
    dispatchKey('KeyI')
    expect(viewer.isolator.toggleIsolationMode).toHaveBeenCalledTimes(1)
  })

  it('KeyR toggles reveal of hidden elements', () => {
    dispatchKey('KeyR')
    expect(viewer.isolator.toggleRevealHiddenElements).toHaveBeenCalledTimes(1)
  })

  it('is a no-op for unrelated keys', () => {
    dispatchKey('KeyZ')
    expect(viewer.clipper.createPlane).not.toHaveBeenCalled()
    expect(viewer.clipper.deletePlane).not.toHaveBeenCalled()
    expect(viewer.isolator.hideSelectedElements).not.toHaveBeenCalled()
    expect(selectItemsInScene).not.toHaveBeenCalled()
  })

  describe('the edit keys (?feature=edit)', () => {
    const editable = {isEditable: true, hasSelection: true}

    /**
     * @param {string} code
     * @param {object} [modifiers] e.g. `{ctrlKey: true}`
     * @return {KeyboardEvent} the dispatched event
     */
    function dispatchChord(code, modifiers = {}) {
      const event = new KeyboardEvent('keydown', {code, bubbles: true, cancelable: true, ...modifiers})
      canvas.dispatchEvent(event)
      return event
    }

    beforeEach(() => {
      jest.clearAllMocks()
      isFeatureEnabled.mockImplementation((name) => name === 'edit')
      editToolsState.mockReturnValue(editable)
    })

    afterEach(() => {
      isFeatureEnabled.mockImplementation(() => false)
    })

    it('Delete and Backspace delete the selection, not a cut plane', () => {
      const event = dispatchChord('Delete')
      dispatchChord('Backspace')
      expect(deleteSelected).toHaveBeenCalledTimes(2)
      expect(viewer.clipper.deletePlane).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(true)
    })

    it('Delete with nothing selected still deletes the cut plane', () => {
      editToolsState.mockReturnValue({isEditable: true, hasSelection: false})
      dispatchChord('Delete')
      expect(deleteSelected).not.toHaveBeenCalled()
      expect(viewer.clipper.deletePlane).toHaveBeenCalledTimes(1)
    })

    it('Ctrl or Cmd with Z, Shift+Z, Y, C and V undo, redo, copy and paste', () => {
      dispatchChord('KeyZ', {ctrlKey: true})
      expect(undoEdit).toHaveBeenCalledTimes(1)
      dispatchChord('KeyZ', {metaKey: true, shiftKey: true})
      dispatchChord('KeyY', {ctrlKey: true})
      expect(redoEdit).toHaveBeenCalledTimes(2)
      dispatchChord('KeyC', {metaKey: true})
      expect(copySelected).toHaveBeenCalledTimes(1)
      dispatchChord('KeyV', {ctrlKey: true})
      expect(pasteCopied).toHaveBeenCalledTimes(1)
      expect(undoEdit).toHaveBeenCalledTimes(1)
    })

    it('leaves the view keys alone: a bare H hides, a Ctrl+H is nobody\'s', () => {
      dispatchChord('KeyH')
      expect(viewer.isolator.hideSelectedElements).toHaveBeenCalledTimes(1)
      const event = dispatchChord('KeyB', {ctrlKey: true})
      expect(event.defaultPrevented).toBe(false)
    })

    it('handles nothing for a model with no edit context, or with the flag off', () => {
      editToolsState.mockReturnValue({isEditable: false, hasSelection: false})
      dispatchChord('Delete')
      dispatchChord('KeyZ', {ctrlKey: true})
      expect(viewer.clipper.deletePlane).toHaveBeenCalledTimes(1)
      expect(undoEdit).not.toHaveBeenCalled()

      editToolsState.mockReturnValue(editable)
      isFeatureEnabled.mockImplementation(() => false)
      dispatchChord('Delete')
      expect(deleteSelected).not.toHaveBeenCalled()
      expect(viewer.clipper.deletePlane).toHaveBeenCalledTimes(2)
    })
  })
})
