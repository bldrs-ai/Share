import React from 'react'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import {setKeydownListeners} from '../../app/shortcutKeys'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import ShellRoot from './ShellRoot'
import ShellSwitch from './ShellSwitch'
import {PRESENT_CUE_DESKTOP, PRESENT_CUE_PHONE, VISION_BUTTON_ID} from './presentModeState'


// Present mode (slice 9, #2469) with the real ShellRoot: the bars, their
// menus, the chat frame and the Escape ladder down to the canvas's own
// handler (app/shortcutKeys.js), which is installed as CadView installs it.
const mockFeatures = {assist: true}
jest.mock('../../hooks/useExistInFeature', () => ({
  __esModule: true,
  default: (name) => Boolean(mockFeatures[name]),
}))
// The must-mount pieces need a live viewer (ShellMounts.test.jsx).
jest.mock('./ShellMounts', () => ({
  __esModule: true,
  default: () => <div data-testid='MockShellMounts'/>,
}))
jest.mock('../RootLandscape', () => ({
  __esModule: true,
  default: () => <div data-testid='MockRootLandscape'/>,
}))


const DESKTOP_WIDTH = 1280
const PHONE_WIDTH = 390


const props = {
  pathPrefix: '/share/v/p',
  branch: 'main',
  selectWithShiftClickEvents: jest.fn(),
  deselectItems: jest.fn(),
}


/** @param {number} width */
function resizeTo(width) {
  act(() => {
    window.innerWidth = width
    window.dispatchEvent(new Event('resize'))
  })
}


/** @return {object} the render, with CadView's canvas beside the shell */
function renderShell() {
  return render(
    <ShareMock>
      <div id='viewer-container'><canvas data-testid='canvas' tabIndex={0}/></div>
      <ShellRoot {...props}/>
    </ShareMock>)
}


/** @return {HTMLElement} the Vision menu, opened from the eye */
function openVision() {
  fireEvent.click(screen.getByTestId('BottomBar2-VisionButton'))
  return screen.getByRole('menu', {name: 'Vision'})
}


/** @param {Element} el */
function escapeOn(el) {
  fireEvent.keyDown(el, {key: 'Escape', code: 'Escape'})
}


describe('ShellRoot, Present mode', () => {
  let initial
  let selectItemsInScene


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    resizeTo(DESKTOP_WIDTH)
    mockFeatures.assist = true
    selectItemsInScene = jest.fn()
    setKeydownListeners({_isDisposed: false}, selectItemsInScene)
  })

  afterEach(() => {
    cleanup()
    window.onkeydown = null
    useStore.setState(initial, true)
    resizeTo(DESKTOP_WIDTH)
  })


  it('enters from the Vision menu: both bars hidden and inert, the menu closed, the cue said', () => {
    renderShell()
    const row = within(openVision()).getByRole('menuitemcheckbox', {name: 'Present mode'})
    expect(row).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(row)
    expect(useStore.getState().isPresentMode).toBe(true)
    expect(screen.queryByRole('menu', {name: 'Vision'})).toBeNull()
    for (const id of ['TopBar2', 'BottomBar2']) {
      const bar = screen.getByTestId(id)
      expect(bar).toHaveAttribute('inert', '')
      expect(bar).toHaveAttribute('data-hidden', 'true')
    }
    expect(getComputedStyle(screen.getByTestId('TopBar2')).transform).toBe('translateY(-100%)')
    expect(getComputedStyle(screen.getByTestId('BottomBar2')).transform).toBe('translateY(100%)')
    expect(useStore.getState().snackMessage).toEqual({text: PRESENT_CUE_DESKTOP, autoDismiss: true})
    expect(document.activeElement).toBe(document.body)
  })

  // inert is what takes a hidden bar's controls out of the tab order and
  // the accessibility tree; a peeked bar is back in both.
  it('takes only a hidden, unpeeked bar out of the tab order', () => {
    renderShell()
    expect(screen.getByTestId('TopBar2')).not.toHaveAttribute('inert')
    expect(screen.getByTestId('BottomBar2')).not.toHaveAttribute('inert')
    expect(getComputedStyle(screen.getByTestId('BottomBar2')).transform).toBe('none')
    act(() => useStore.getState().setIsPresentMode(true))
    act(() => useStore.getState().setPeekBar('bottom', true))
    expect(screen.getByTestId('TopBar2')).toHaveAttribute('inert', '')
    expect(screen.getByTestId('BottomBar2')).not.toHaveAttribute('inert')
    expect(getComputedStyle(screen.getByTestId('BottomBar2')).transform).toBe('none')
  })

  it('closes a dropdown hanging from a bar on entering, but not one opened on a peeked bar', () => {
    renderShell()
    openVision()
    act(() => useStore.getState().setIsPresentMode(true))
    expect(screen.queryByRole('menu', {name: 'Vision'})).toBeNull()
    act(() => useStore.getState().setPeekBar('bottom', true))
    const menu = openVision()
    expect(menu.closest('[data-shell-bar-menu="bottom"]')).not.toBeNull()
    act(() => useStore.getState().setPeekBar('top', true))
    expect(screen.getByRole('menu', {name: 'Vision'})).toBeInTheDocument()
  })

  it('takes Escape on the canvas to leave, without the canvas also deselecting, and focuses the eye', () => {
    renderShell()
    // Outside Present mode the canvas's handler has it, as today.
    escapeOn(screen.getByTestId('canvas'))
    expect(selectItemsInScene).toHaveBeenCalledWith([])
    selectItemsInScene.mockClear()
    act(() => useStore.getState().setIsPresentMode(true))
    escapeOn(screen.getByTestId('canvas'))
    expect(useStore.getState().isPresentMode).toBe(false)
    expect(selectItemsInScene).not.toHaveBeenCalled()
    expect(screen.getByTestId('BottomBar2')).not.toHaveAttribute('inert')
    expect(document.activeElement).toBe(document.getElementById(VISION_BUTTON_ID))
    // Left: the next Escape is the canvas's again.
    escapeOn(screen.getByTestId('canvas'))
    expect(selectItemsInScene).toHaveBeenCalledWith([])
  })

  // A step that used the Escape without stopping it (preventDefault only)
  // still had it: Present mode leaves it alone.
  it('skips an Escape something else already took', () => {
    renderShell()
    act(() => useStore.getState().setIsPresentMode(true))
    const taker = document.createElement('div')
    taker.addEventListener('keydown', (event) => event.preventDefault())
    document.body.appendChild(taker)
    try {
      escapeOn(taker)
      expect(useStore.getState().isPresentMode).toBe(true)
    } finally {
      taker.remove()
    }
  })

  // The eye is still translated below the root when it gets focus; a
  // focus that scrolls would jump the whole shell (HideBars.spec.ts
  // samples the scroll in a browser, where jsdom has none).
  it('focuses the eye without scrolling it into view', () => {
    renderShell()
    const eye = document.getElementById(VISION_BUTTON_ID)
    const focus = jest.spyOn(eye, 'focus')
    act(() => useStore.getState().setIsPresentMode(true))
    escapeOn(screen.getByTestId('canvas'))
    expect(focus).toHaveBeenCalledWith({preventScroll: true})
  })

  // An Escape that ends an IME composition belongs to the composition.
  it('leaves an Escape that belongs to an IME composition alone', () => {
    renderShell()
    act(() => useStore.getState().setIsPresentMode(true))
    const canvas = screen.getByTestId('canvas')
    fireEvent.keyDown(canvas, {key: 'Escape', code: 'Escape', isComposing: true})
    expect(useStore.getState().isPresentMode).toBe(true)
    fireEvent.keyDown(canvas, {key: 'Escape', code: 'Escape', keyCode: 229})
    expect(useStore.getState().isPresentMode).toBe(true)
    escapeOn(canvas)
    expect(useStore.getState().isPresentMode).toBe(false)
  })

  // The cue promises "Press Esc"; a field nothing else takes Escape in
  // doesn't keep the user in (interface-shell.md, slice 9 decisions).
  it('leaves on an Escape typed in a text field that nothing else takes', () => {
    renderShell()
    act(() => useStore.getState().setIsPresentMode(true))
    const field = document.createElement('input')
    document.body.appendChild(field)
    try {
      escapeOn(field)
      expect(useStore.getState().isPresentMode).toBe(false)
    } finally {
      field.remove()
    }
  })

  it('lets the chat take its Escape first: one closes the chat, the next leaves; the selection stays', () => {
    useStore.setState({isBotVisible: true})
    renderShell()
    act(() => useStore.getState().setIsPresentMode(true))
    const chat = screen.getByTestId('ChatPanel')
    escapeOn(within(chat).getAllByRole('button')[0])
    expect(useStore.getState().isBotVisible).toBe(false)
    expect(useStore.getState().isPresentMode).toBe(true)
    escapeOn(document.activeElement)
    expect(useStore.getState().isPresentMode).toBe(false)
    expect(selectItemsInScene).not.toHaveBeenCalled()
  })

  // Full scene's step listens on window (ChatPanel.jsx#DesktopChat), after
  // document, and comes first on the ladder: with focus on the body, the
  // first Escape leaves full scene, the second Present mode.
  it('leaves full scene before Present mode, with focus on the body', () => {
    useStore.setState({isBotVisible: true, isChatFullScene: true})
    renderShell()
    act(() => useStore.getState().setIsPresentMode(true))
    escapeOn(document.body)
    expect(useStore.getState().isChatFullScene).toBe(false)
    expect(useStore.getState().isPresentMode).toBe(true)
    escapeOn(document.body)
    expect(useStore.getState().isPresentMode).toBe(false)
    expect(useStore.getState().isBotVisible).toBe(true)
  })

  it('lets a menu on a peeked bar take its Escape first, and closes only the menu', () => {
    renderShell()
    act(() => useStore.getState().setIsPresentMode(true))
    act(() => useStore.getState().setPeekBar('bottom', true))
    const menu = openVision()
    escapeOn(within(menu).getAllByRole(/menuitem/)[0])
    expect(screen.queryByRole('menu', {name: 'Vision'})).toBeNull()
    expect(useStore.getState().isPresentMode).toBe(true)
    expect(selectItemsInScene).not.toHaveBeenCalled()
  })

  it('leaves by unticking the row on a peeked bar', () => {
    renderShell()
    act(() => useStore.getState().setIsPresentMode(true))
    act(() => useStore.getState().setPeekBar('bottom', true))
    const row = within(openVision()).getByRole('menuitemcheckbox', {name: 'Present mode'})
    expect(row).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(row)
    expect(useStore.getState().isPresentMode).toBe(false)
    expect(screen.getByTestId('TopBar2')).not.toHaveAttribute('inert')
  })

  describe('on a phone', () => {
    beforeEach(() => resizeTo(PHONE_WIDTH))


    it('draws a handle per hidden bar that peeks it, and a tap on the scene sends peeks away', () => {
      renderShell()
      expect(screen.queryByTestId('PresentMode-Handle-bottom')).toBeNull()
      fireEvent.click(within(openVision()).getByRole('menuitemcheckbox', {name: 'Present mode'}))
      expect(useStore.getState().snackMessage).toEqual({text: PRESENT_CUE_PHONE, autoDismiss: true})
      fireEvent.click(screen.getByRole('button', {name: 'Show the bottom bar'}))
      expect(useStore.getState().peekBars).toEqual({top: false, bottom: true})
      expect(screen.getByTestId('BottomBar2')).not.toHaveAttribute('inert')
      expect(screen.queryByTestId('PresentMode-Handle-bottom')).toBeNull()
      expect(screen.getByTestId('PresentMode-Handle-top')).toBeInTheDocument()
      fireEvent.pointerDown(screen.getByTestId('canvas'))
      expect(useStore.getState().peekBars).toEqual({top: false, bottom: false})
      expect(screen.getByTestId('BottomBar2')).toHaveAttribute('inert', '')
    })

    it('offers Present mode in More, and unticking it on a peeked top bar brings both back', () => {
      renderShell()
      act(() => useStore.getState().setIsPresentMode(true))
      fireEvent.click(screen.getByRole('button', {name: 'Show the top bar'}))
      fireEvent.click(screen.getByRole('button', {name: 'More'}))
      const row = within(screen.getByRole('menu', {name: 'More'})).getByRole('menuitemcheckbox', {name: 'Present mode'})
      expect(row).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(row)
      expect(useStore.getState().isPresentMode).toBe(false)
      expect(screen.queryByTestId('PresentMode-Handle-top')).toBeNull()
    })
  })

  // Nothing of Present mode exists without shell2: the old shell has no
  // reader of the state, no handles and no Escape listener, even with the
  // state forced on.
  it('adds nothing with shell2 off', () => {
    useStore.setState({isPresentMode: true})
    render(
      <ShareMock>
        <div id='viewer-container'><canvas data-testid='canvas' tabIndex={0}/></div>
        <ShellSwitch {...props}/>
      </ShareMock>)
    expect(screen.getByTestId('MockRootLandscape')).toBeInTheDocument()
    expect(screen.queryByTestId('PresentMode-Handle-top')).toBeNull()
    escapeOn(screen.getByTestId('canvas'))
    expect(selectItemsInScene).toHaveBeenCalledWith([])
    expect(useStore.getState().isPresentMode).toBe(true)
  })
})
