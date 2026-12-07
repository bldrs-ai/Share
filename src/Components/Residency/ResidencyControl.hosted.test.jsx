/* eslint-disable no-magic-numbers */
import React from 'react'
import {act, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import {DEFAULT_COLOR} from '../../model/flatMeshToBatchedModel'
import {activeColorMode} from '../../viewer/display/colorMode'
import Cookies from 'js-cookie'
import {getRenderMode, setRenderMode} from '../../privacy/preferences'
import ResidencyControl from './ResidencyControl'


// As ResidencyControl.test.jsx: undo ShareMock's hoisted three automock, and
// pin the shading flag off so only the color section shows.
jest.mock('three', () => jest.requireActual('three'))
jest.mock('../../FeatureFlags', () => ({isFeatureEnabled: () => false}))
let mockIsLookOn = false
jest.mock('../../model/lookMode', () => ({
  ...jest.requireActual('../../model/lookMode'),
  isLookOn: () => mockIsLookOn,
}))
const mockNoteUserDisplayChange = jest.fn()
jest.mock('../Share/viewLink', () => ({
  ...jest.requireActual('../Share/viewLink'),
  noteUserDisplayChange: () => mockNoteUserDisplayChange(),
}))


/** @return {object} a batched double the synthetic palette applies to */
function colorOnlyModel() {
  const grey = () => ({x: DEFAULT_COLOR.x, y: DEFAULT_COLOR.y, z: DEFAULT_COLOR.z, w: 1})
  return {
    isBatchedMesh: true,
    instanceSourceColors: [grey(), grey()],
    instanceColors: [grey(), grey()],
    instanceParents: [11, 12],
    instanceGeometryIds: [500, 600],
    material: {wireframe: false},
    userData: {},
    setColorAt: jest.fn(),
  }
}


// The new shell's host (`isHosted`, Containers/Shell/ViewTools.jsx): no
// button, the same sections drawn into the Display card's body, whether
// there is anything to draw said to the shell (design/new/
// interface-shell.md Slice 4).
describe('ResidencyControl, hosted by the new shell', () => {
  let host
  let onOfferChange
  let onHostClose

  beforeEach(() => {
    jest.clearAllMocks()
    host = document.createElement('div')
    document.body.appendChild(host)
    onOfferChange = jest.fn()
    onHostClose = jest.fn()
    act(() => {
      useStore.getState().resetDisplayOverrides()
      useStore.setState({model: null, viewer: null, isModelReady: true})
    })
  })

  afterEach(() => {
    host.remove()
    mockIsLookOn = false
  })


  /**
   * @param {HTMLElement|null} hostEl
   * @return {object} the render
   */
  function renderHosted(hostEl) {
    return render(
      <ResidencyControl isHosted hostEl={hostEl} onHostClose={onHostClose} onOfferChange={onOfferChange}/>,
      {wrapper: ShareMock})
  }


  it('says it has nothing to offer without a model, and draws nothing', () => {
    renderHosted(host)
    expect(onOfferChange).toHaveBeenLastCalledWith(false)
    expect(host).toBeEmptyDOMElement()
    expect(screen.queryByTestId('control-button-residency')).toBeNull()
  })

  it('offers itself for a model with a choice, with no button and nothing drawn while the card is closed', () => {
    act(() => useStore.setState({model: colorOnlyModel()}))
    const {rerender} = renderHosted(null)
    expect(onOfferChange).toHaveBeenLastCalledWith(true)
    expect(screen.queryByTestId('control-button-residency')).toBeNull()
    expect(screen.queryByTestId('color-mode-group')).toBeNull()

    rerender(<ResidencyControl isHosted hostEl={host} onHostClose={onHostClose} onOfferChange={onOfferChange}/>)
    expect(within(host).getByTestId('color-mode-group')).toBeInTheDocument()
  })

  it('changes the model\'s display from the card as from the menu, noting the user\'s change', () => {
    const model = colorOnlyModel()
    act(() => useStore.setState({model}))
    renderHosted(host)
    fireEvent.click(within(host).getByTestId('color-mode-auto').querySelector('input'))
    expect(activeColorMode(model)).toBe('auto')
    expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
  })

  it('closes the card from the Render row, which opens the dock panel instead', () => {
    mockIsLookOn = true
    act(() => useStore.setState({model: colorOnlyModel()}))
    renderHosted(host)
    expect(onHostClose).not.toHaveBeenCalled()
    fireEvent.click(within(host).getByTestId('display-render'))
    expect(onHostClose).toHaveBeenCalledTimes(1)
  })

  // #2535: the look's Neutral / Flat moved here from the Profile menu,
  // grouped with Render....
  describe('the render look', () => {
    beforeEach(() => {
      Cookies.remove('preferences.renderMode')
    })

    it('is offered with the look on, as radios just before Render..., Neutral by default', () => {
      mockIsLookOn = true
      act(() => useStore.setState({model: colorOnlyModel()}))
      renderHosted(host)
      const group = within(host).getByRole('radiogroup', {name: 'Render'})
      expect(within(group).getByRole('radio', {name: 'Neutral'})).toBeChecked()
      expect(within(group).getByRole('radio', {name: 'Flat'})).not.toBeChecked()
      // Grouped with Render...: the button follows the group directly.
      expect(group.nextElementSibling).toBe(within(host).getByTestId('display-render'))
    })

    it('applies a choice to the viewer and keeps it in the same cookie', () => {
      mockIsLookOn = true
      const viewer = {applyLook: jest.fn()}
      act(() => useStore.setState({model: colorOnlyModel(), viewer}))
      renderHosted(host)
      fireEvent.click(within(host).getByRole('radio', {name: 'Flat'}))
      expect(viewer.applyLook).toHaveBeenCalledWith('flat')
      expect(getRenderMode()).toBe('flat')
      expect(within(host).getByRole('radio', {name: 'Flat'})).toBeChecked()
    })

    it('shows the stored choice', () => {
      mockIsLookOn = true
      setRenderMode('flat')
      act(() => useStore.setState({model: colorOnlyModel()}))
      renderHosted(host)
      expect(within(host).getByRole('radio', {name: 'Flat'})).toBeChecked()
    })

    it('is not offered with the look off (disableLook)', () => {
      act(() => useStore.setState({model: colorOnlyModel()}))
      renderHosted(host)
      expect(within(host).queryByRole('radiogroup', {name: 'Render'})).toBeNull()
    })
  })
})
