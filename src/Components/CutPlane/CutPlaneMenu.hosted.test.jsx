import React from 'react'
import {__getShareViewerMockSingleton} from '../../../__mocks__/shareViewerTestHarness'
import {act, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import model from '../../__mocks__/MockModel.js'
import CutPlaneMenu from './CutPlaneMenu'


jest.mock('three')


// The new shell's host (`isHosted`, Containers/Shell/ViewTools.jsx): no
// Section button, the same rows drawn into the Cut card's body, and the
// same effects as the old shell's menu (design/new/interface-shell.md
// Slice 4).
describe('CutPlaneMenu, hosted by the new shell', () => {
  let viewer
  let host

  beforeEach(() => {
    delete global.window.location
    global.window.location = {hash: ''}
    viewer = __getShareViewerMockSingleton()
    viewer.clipper.createFromNormalAndCoplanarPoint.mockClear()
    viewer.clipper.setModel = jest.fn()
    host = document.createElement('div')
    document.body.appendChild(host)
    act(() => useStore.setState({viewer, model: null, cutPlanes: [], isCutPlaneActive: false}))
  })

  afterEach(() => {
    host.remove()
  })


  it('draws no button, and nothing while there is no card to draw into', () => {
    const {container} = render(<ShareMock><CutPlaneMenu isHosted hostEl={null}/></ShareMock>)
    expect(screen.queryByTitle('Section')).toBeNull()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(container).toBeEmptyDOMElement()
  })

  it('draws its rows into the card, and a pick leaves them there', () => {
    render(<ShareMock><CutPlaneMenu isHosted hostEl={host}/></ShareMock>)
    const menu = within(host).getByRole('menu', {name: 'Cut planes'})
    expect(within(menu).getAllByRole('menuitem').map((row) => row.textContent))
      .toEqual(['Plan', 'Section', 'Elevation', 'Clear all'])
    fireEvent.click(within(menu).getByTestId('menu-item-plan'))
    expect(viewer.clipper.createFromNormalAndCoplanarPoint.mock.calls.map((call) => call[2])).toEqual(['y'])
    expect(useStore.getState().cutPlanes).toEqual([{direction: 'y', offset: 0}])
    expect(within(host).getByTestId('menu-item-plan')).toHaveAttribute('aria-checked', 'true')
  })

  it('binds the clipper to the model with its card closed, as the old shell\'s menu does', () => {
    render(<ShareMock><CutPlaneMenu isHosted hostEl={null}/></ShareMock>)
    act(() => useStore.setState({model}))
    expect(viewer.clipper.setModel).toHaveBeenCalledWith(model)
    expect(viewer.clipper.onPlaneMoved).toEqual(expect.any(Function))
  })
})
