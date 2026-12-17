import React from 'react'
import {act, cleanup, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {decoratedIfcModel, decoratedIfcTree} from '../../model/batchedModel.fixture'
import {editContextFor} from '../../session/edit/editContext'
import {getModelSessionHost} from '../../session/modelSession'
import useStore from '../../store/useStore'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import EditSession from './EditSession'
import {addBox} from './editActions'


// Undo ShareMock's hoisted three automock: the fixture builds a real batch.
jest.mock('three', () => jest.requireActual('three'))


// The connector (#2624): it hands the page's `?feature=edit` and viewer to
// the model sessions' editing, and decides nothing about a model. What the
// session does with them is session/edit/modelEditing.test.js's.
describe('Components/Edit/EditSession', () => {
  let unregister

  beforeEach(() => {
    unregister = registerSelectionFunnel((ids) => {
      useStore.setState({selectedElements: ids.map((id) => `${id}`)})
    })
  })

  afterEach(() => {
    cleanup()
    unregister()
    useStore.getState().setEditContext(null)
    useStore.setState({viewer: null, selectedElements: []})
  })

  it('turns the page host\'s editing on while `?feature=edit` is in the URL, and off when it unmounts', () => {
    const host = getModelSessionHost()
    expect(host.isEditingOn()).toBe(false)
    const {unmount} = render(<ShareMock initialEntries={['/share/v/p/index.ifc?feature=edit']}><EditSession/></ShareMock>)
    expect(host.isEditingOn()).toBe(true)
    unmount()
    expect(host.isEditingOn()).toBe(false)
  })

  it('leaves editing off without the flag', () => {
    render(<ShareMock initialEntries={['/share/v/p/index.ifc']}><EditSession/></ShareMock>)
    expect(getModelSessionHost().isEditingOn()).toBe(false)
  })

  it('keeps the viewer\'s isolator in step with the elements the installed context adds', async () => {
    const isolator = {visualElementsIds: []}
    const {model} = decoratedIfcModel()
    const {unmount} = render(<ShareMock><EditSession/></ShareMock>)
    await act(() => {
      useStore.setState({viewer: {isolator}, model})
      useStore.getState().setEditContext(editContextFor(model, decoratedIfcTree()))
    })
    await act(() => {
      addBox()
    })
    expect(isolator.visualElementsIds).toHaveLength(1)

    // Unmounted: nothing follows the backend any more.
    unmount()
    addBox()
    expect(isolator.visualElementsIds).toHaveLength(1)
  })
})
