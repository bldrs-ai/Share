import React from 'react'
import {act, cleanup, fireEvent, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {decoratedIfcModel, decoratedIfcTree} from '../../model/batchedModel.fixture'
import useStore from '../../store/useStore'
import {editContextFor} from '../../session/edit/editContext'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import EditControl from './EditControl'


// Undo ShareMock's hoisted three automock: the fixture builds a real batch.
jest.mock('three', () => jest.requireActual('three'))
jest.mock('@sentry/react', () => ({captureException: jest.fn()}))


/**
 * The old shell's button, as ElementsControl draws it. The context it reads
 * is the model session's (session/edit/modelEditing.js, whose own tests
 * cover the install, the replay and a return); here the store is given one.
 *
 * @return {React.ReactElement}
 */
function Edit() {
  const isHidden = useStore((state) => state.isTempIsolationModeOn)
  return (
    <ShareMock>
      <EditControl isHidden={isHidden}/>
    </ShareMock>
  )
}


describe('Components/Edit/EditControl', () => {
  let unregister

  beforeEach(() => {
    unregister = registerSelectionFunnel((ids) => {
      useStore.setState({selectedElements: ids.map((id) => `${id}`)})
    })
    useStore.getState().setEditContext(null)
    useStore.setState({
      model: null, rootElement: null, isModelReady: false, selectedElements: [], viewer: null,
      modelPath: null, isCacheWriteInFlight: false, isTempIsolationModeOn: false,
    })
    localStorage.clear()
  })

  afterEach(() => {
    // Unmount first: the resets below would otherwise update a mounted
    // control outside act().
    cleanup()
    unregister()
    useStore.getState().setEditContext(null)
    useStore.setState({
      model: null, rootElement: null, isModelReady: false, selectedElements: [], modelPath: null, isCacheWriteInFlight: false,
      isTempIsolationModeOn: false,
    })
  })

  /**
   * Show the fixture model as a finished load leaves it, with the context
   * its session installs.
   *
   * @return {object} the model
   */
  async function showModel() {
    const {model} = decoratedIfcModel()
    await act(() => {
      useStore.setState({model, rootElement: decoratedIfcTree(), isModelReady: true})
      useStore.getState().setEditContext(editContextFor(model, decoratedIfcTree()))
    })
    return model
  }


  it('draws nothing until there is a context, and nothing while hidden', async () => {
    const {queryByTestId} = render(<Edit/>)
    expect(queryByTestId('control-button-edit')).toBeNull()

    await showModel()
    expect(queryByTestId('control-button-edit')).not.toBeNull()

    await act(() => {
      useStore.setState({isTempIsolationModeOn: true})
    })
    expect(queryByTestId('control-button-edit')).toBeNull()
  })

  it('offers only what the selection and the log allow', async () => {
    const {getByTestId} = render(<Edit/>)
    await showModel()
    fireEvent.click(getByTestId('control-button-edit'))
    const isDisabled = (testId) => getByTestId(testId).getAttribute('aria-disabled') === 'true'
    expect(['edit-add-box', 'edit-duplicate', 'edit-delete', 'edit-undo', 'edit-redo'].map(isDisabled))
      .toEqual([false, true, true, true, true])

    await act(() => {
      useStore.setState({selectedElements: ['100']})
    })
    expect(['edit-duplicate', 'edit-delete'].map(isDisabled)).toEqual([false, false])
  })

  it('runs an item\'s action and closes: Add box, then Undo, then Redo', async () => {
    const {getByTestId, queryByTestId} = render(<Edit/>)
    await showModel()
    const pick = async (testId) => {
      fireEvent.click(getByTestId('control-button-edit'))
      await act(() => {
        fireEvent.click(getByTestId(testId))
      })
    }
    const created = () => useStore.getState().editContext.backend.createdElements().length

    await pick('edit-add-box')
    expect(created()).toBe(1)
    expect(useStore.getState().selectedElements).toHaveLength(1)
    expect(queryByTestId('menu-edit')?.getAttribute('aria-hidden') ?? 'true').toBe('true')

    await pick('edit-undo')
    expect(created()).toBe(0)
    await pick('edit-redo')
    expect(created()).toBe(1)
  })
})
