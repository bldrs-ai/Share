import {setKeydownListeners} from './shortcutKeys'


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
})
