import React from 'react'
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import BldrsMenu from './BldrsMenu'
import {TOUCH_TARGET} from './shellLayout'
import PkgJson from '../../../package.json'


/** Wait out ClickAwayListener's arming (BarDropdown.test.jsx says why). */
async function armClickAway() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}


/**
 * @param {boolean} isMobile
 * @return {HTMLElement} the menu, opened
 */
async function openMenu(isMobile = false) {
  render(<ShareMock><BldrsMenu isMobile={isMobile}/></ShareMock>)
  fireEvent.click(screen.getByRole('button', {name: 'Bldrs menu'}))
  await armClickAway()
  return screen.getByRole('menu', {name: 'Bldrs'})
}


describe('BldrsMenu', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    useStore.setState({isAboutVisible: false, isHelpVisible: false, isShortcutsVisible: false})
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  it('is the Bldrs mark, with the version in its tooltip', () => {
    render(<ShareMock><BldrsMenu isMobile={false}/></ShareMock>)
    expect(screen.getByRole('button', {name: 'Bldrs menu'})).toHaveAttribute('title', `Bldrs ${PkgJson.version}`)
  })

  it('lists About, Help, Shortcuts, Pricing and News, and no Sign up', async () => {
    const menu = await openMenu()
    const names = [...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)
    expect(names).toEqual(['About', 'Help', 'Shortcuts', 'Pricing', 'News'])
  })

  it.each([
    ['About', 'isAboutVisible'],
    ['Help', 'isHelpVisible'],
    ['Shortcuts', 'isShortcutsVisible'],
  ])('%s sets %s, which ShellMounts\' dialog follows, and closes the menu', async (name, flag) => {
    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', {name}))
    expect(useStore.getState()[flag]).toBe(true)
    expect(screen.queryByRole('menu', {name: 'Bldrs'})).toBeNull()
  })

  it('links Pricing and News to the marketing pages LogoMenu links, in a new tab', async () => {
    await openMenu()
    for (const [name, href] of [['Pricing', '/pricing/'], ['News', '/blog/']]) {
      const link = screen.getByRole('menuitem', {name})
      expect(link).toHaveAttribute('href', href)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }
  })

  it('Escape closes it and focus goes back to the mark', async () => {
    await openMenu()
    fireEvent.keyDown(screen.getByRole('menuitem', {name: 'About'}), {key: 'Escape'})
    expect(screen.queryByRole('menu', {name: 'Bldrs'})).toBeNull()
    expect(screen.getByRole('button', {name: 'Bldrs menu'})).toHaveFocus()
    expect(useStore.getState().isAboutVisible).toBe(false)
  })

  it('has 44px targets on a phone', async () => {
    await openMenu(true)
    expect(getComputedStyle(screen.getByRole('button', {name: 'Bldrs menu'})).width).toBe(`${TOUCH_TARGET}px`)
    expect(getComputedStyle(screen.getByRole('menuitem', {name: 'About'})).minHeight).toBe(`${TOUCH_TARGET}px`)
  })
})
