import React from 'react'
import {act, cleanup, fireEvent, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {decoratedIfcModel, decoratedIfcTree} from '../../model/batchedModel.fixture'
import useStore from '../../store/useStore'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import EditControl from './EditControl'


// Undo ShareMock's hoisted three automock: the fixture builds a real batch.
jest.mock('three', () => jest.requireActual('three'))
jest.mock('@sentry/react', () => ({captureException: jest.fn()}))


describe('Components/Edit/EditControl', () => {
  let unregister

  beforeEach(() => {
    unregister = registerSelectionFunnel((ids) => {
      useStore.setState({selectedElements: ids.map((id) => `${id}`)})
    })
    useStore.getState().setEditContext(null)
    useStore.setState({model: null, rootElement: null, isModelReady: false, selectedElements: [], viewer: null})
  })

  afterEach(() => {
    // Unmount first: the resets below would otherwise update a mounted
    // control outside act().
    cleanup()
    unregister()
    useStore.getState().setEditContext(null)
    useStore.setState({model: null, rootElement: null, isModelReady: false, selectedElements: []})
  })

  /** Show the fixture model as a finished load leaves it. */
  async function showModel() {
    await act(() => {
      useStore.setState({model: decoratedIfcModel().model, rootElement: decoratedIfcTree(), isModelReady: true})
    })
  }


  it('draws nothing and installs nothing until a model it can edit is ready', async () => {
    const {queryByTestId} = render(<ShareMock><EditControl/></ShareMock>)
    expect(queryByTestId('control-button-edit')).toBeNull()

    // A scene-graph model: not batched, so no backend.
    await act(() => {
      useStore.setState({model: {traverse: () => undefined}, rootElement: decoratedIfcTree(), isModelReady: true})
    })
    expect(queryByTestId('control-button-edit')).toBeNull()
    expect(useStore.getState().editContext).toBeNull()

    await showModel()
    expect(queryByTestId('control-button-edit')).not.toBeNull()
    expect(useStore.getState().editContext).not.toBeNull()
  })

  it('offers only what the selection and the log allow', async () => {
    const {getByTestId} = render(<ShareMock><EditControl/></ShareMock>)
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
    const {getByTestId, queryByTestId} = render(<ShareMock><EditControl/></ShareMock>)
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

  it('removes its context when it unmounts, and the model keeps its log for a return', async () => {
    const {getByTestId, unmount} = render(<ShareMock><EditControl/></ShareMock>)
    await showModel()
    fireEvent.click(getByTestId('control-button-edit'))
    await act(() => {
      fireEvent.click(getByTestId('edit-add-box'))
    })
    unmount()
    expect(useStore.getState().editContext).toBeNull()

    // Mounted again over the same model (ElementsControl takes it down for
    // an isolation): the same backend, so the log and its undo are kept.
    render(<ShareMock><EditControl/></ShareMock>)
    expect(useStore.getState().editContext).not.toBeNull()
    expect(useStore.getState().canUndoEdit).toBe(true)
  })
})
