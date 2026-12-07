import React from 'react'
import Cookies from 'js-cookie'
import {act, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import {resetAntialiasingForTest} from '../../viewer/display/antialiasMode'
import ResidencyControl from './ResidencyControl'


// As ResidencyControl.test.jsx: undo ShareMock's hoisted three automock. The
// kill switch is the only flag these tests turn.
jest.mock('three', () => jest.requireActual('three'))
const mockFlags = {kill: false}
jest.mock('../../FeatureFlags', () => ({
  isFeatureEnabled: (name) => name === 'disableAntialiasing' && mockFlags.kill,
}))


/**
 * @param {object} [opts]
 * @return {object} a viewer stand-in with the antialiasing surface the menu reads
 */
function fakeViewer({unavailable = null} = {}) {
  return {
    antialiasing: {multisampleUnavailable: () => unavailable},
    setAntialiasing: jest.fn(),
    context: {},
  }
}


/**
 * Open the old shell's Display menu over a model with nothing else to offer.
 *
 * @param {object} viewer
 * @return {HTMLElement} the popover
 */
function openMenu(viewer) {
  act(() => useStore.setState({model: {userData: {}}, viewer, isModelReady: true}))
  render(<ResidencyControl/>, {wrapper: ShareMock})
  fireEvent.click(screen.getByTestId('control-button-residency'))
  return screen.getByRole('presentation')
}


describe('ResidencyControl Antialiasing section (#2525)', () => {
  afterEach(() => {
    mockFlags.kill = false
    resetAntialiasingForTest()
    Cookies.remove('preferences.antialiasing')
    act(() => useStore.setState({model: null, viewer: null}))
  })

  it('offers the menu for any model a viewer shows, with both rows at their defaults', () => {
    const menu = openMenu(fakeViewer())
    const post = within(menu).getByRole('group', {name: 'Edge smoothing'})
    const multisample = within(menu).getByRole('group', {name: 'Multisampling'})
    expect(within(post).getByRole('button', {name: 'At rest'})).toHaveAttribute('aria-pressed', 'true')
    expect(within(multisample).getByRole('button', {name: 'Off'})).toHaveAttribute('aria-pressed', 'true')
  })

  it('applies a choice to the viewer at once and keeps it for the device, not the link', () => {
    const viewer = fakeViewer()
    const menu = openMenu(viewer)
    const always = within(within(menu).getByRole('group', {name: 'Multisampling'})).getByRole('button', {name: 'Always'})
    fireEvent.click(always)
    expect(viewer.setAntialiasing).toHaveBeenLastCalledWith({multisample: 'always', post: 'rest'})
    expect(always).toHaveAttribute('aria-pressed', 'true')
    expect(Cookies.get('preferences.antialiasing')).toBe('m=always;p=rest')
    expect(window.location.hash).not.toMatch(/d:/)
    // Pressing the chosen one again keeps it: there is always a choice.
    fireEvent.click(always)
    expect(viewer.setAntialiasing).toHaveBeenCalledTimes(1)
  })

  it('disables Multisampling, and says why, where the device can\'t', () => {
    const menu = openMenu(fakeViewer({unavailable: 'noSamples'}))
    const multisample = within(menu).getByRole('group', {name: 'Multisampling'})
    expect(within(multisample).getByRole('button', {name: 'Always'})).toBeDisabled()
    expect(within(menu).getByTestId('antialiasing-multisample-unavailable')).toBeInTheDocument()
    expect(within(within(menu).getByRole('group', {name: 'Edge smoothing'}))
      .getByRole('button', {name: 'Always'})).toBeEnabled()
  })

  it('disables both under the kill switch, naming it', () => {
    mockFlags.kill = true
    const menu = openMenu(fakeViewer())
    for (const name of ['Multisampling', 'Edge smoothing']) {
      const group = within(menu).getByRole('group', {name})
      expect(within(group).getByRole('button', {name: 'Off'})).toHaveAttribute('aria-pressed', 'true')
      expect(within(group).getByRole('button', {name: 'Always'})).toBeDisabled()
    }
    expect(within(menu).getByTestId('antialiasing-off-reason')).toHaveTextContent('disableAntialiasing')
  })

  it('is not offered without a viewer\'s antialiasing', () => {
    act(() => useStore.setState({model: {userData: {}}, viewer: null}))
    render(<ResidencyControl/>, {wrapper: ShareMock})
    expect(screen.queryByTestId('control-button-residency')).toBeNull()
  })
})
