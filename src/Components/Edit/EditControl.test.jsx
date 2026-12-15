import React from 'react'
import {act, cleanup, fireEvent, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {decoratedIfcModel, decoratedIfcTree} from '../../model/batchedModel.fixture'
import useStore from '../../store/useStore'
import {noteEditLogKey} from '../../session/edit/editLogKey'
import {loadEditLogText} from '../../workspace/persistence'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import EditControl from './EditControl'
import EditSession from './EditSession'
import {addBox, editContextFor} from './editActions'


// Undo ShareMock's hoisted three automock: the fixture builds a real batch.
jest.mock('three', () => jest.requireActual('three'))
jest.mock('@sentry/react', () => ({captureException: jest.fn()}))


/**
 * The page as both shells have it: the edit session CadView mounts, and the
 * old shell's button. An isolation hides both the button and the context
 * (ElementsControl passes it as `isHidden`; the session reads the store).
 *
 * @return {React.ReactElement}
 */
function Edit() {
  const isHidden = useStore((state) => state.isTempIsolationModeOn)
  return (
    <ShareMock>
      <EditSession/>
      <EditControl isHidden={isHidden}/>
    </ShareMock>
  )
}


describe('Components/Edit/EditControl and EditSession', () => {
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
   * Show the fixture model as a finished load leaves it.
   *
   * @param {?string} key the key the load recorded for it, if any
   * @return {object} the model
   */
  async function showModel(key = null) {
    const {model} = decoratedIfcModel()
    if (key !== null) {
      noteEditLogKey(model, key)
    }
    await act(() => {
      useStore.setState({model, rootElement: decoratedIfcTree(), isModelReady: true})
    })
    return model
  }


  it('draws nothing and installs nothing until a model it can edit is ready', async () => {
    const {queryByTestId} = render(<Edit/>)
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

  describe('saved edits (L3)', () => {
    const KEY = 'https://example.test/model.ifc'
    const OTHER_PATH = {downloadUrl: 'https://example.test/other.ifc'}
    const OTHER_KEY = 'https://example.test/other.ifc'

    /** Add a box to the model saved under KEY, then take the control down. */
    async function saveOneEdit() {
      const {getByTestId, unmount} = render(<Edit/>)
      await showModel(KEY)
      fireEvent.click(getByTestId('control-button-edit'))
      await act(() => {
        fireEvent.click(getByTestId('edit-add-box'))
      })
      unmount()
      expect(loadEditLogText(KEY)).not.toBeNull()
    }

    it('saves an edit under the model\'s key and replays it over the model\'s next scene', async () => {
      await saveOneEdit()

      // The same model, built again: a new scene, so a new backend.
      render(<Edit/>)
      await showModel(KEY)
      const {editContext, canUndoEdit, isEditDirty} = useStore.getState()
      expect(editContext.backend.createdElements()).toHaveLength(1)
      expect(canUndoEdit).toBe(true)
      expect(isEditDirty).toBe(false)
    })

    it('waits for the source\'s cache write before it installs a model with saved edits', async () => {
      await saveOneEdit()

      useStore.setState({isCacheWriteInFlight: true})
      const {queryByTestId} = render(<Edit/>)
      await showModel(KEY)
      // Not editable yet: no context, so no button and no keys.
      expect(useStore.getState().editContext).toBeNull()
      expect(queryByTestId('control-button-edit')).toBeNull()

      await act(() => {
        useStore.setState({isCacheWriteInFlight: false})
      })
      expect(useStore.getState().editContext.backend.createdElements()).toHaveLength(1)
      expect(queryByTestId('control-button-edit')).not.toBeNull()
    })

    it('does not wait for a model with nothing saved', async () => {
      useStore.setState({isCacheWriteInFlight: true})
      const {queryByTestId} = render(<Edit/>)
      await showModel(KEY)
      expect(queryByTestId('control-button-edit')).not.toBeNull()
    })

    // A switch moves the page's `modelPath` to the next model while the
    // store still shows this one. The wait and the key must stay this
    // model's, or its edits are saved under, and replayed over, the other.
    it('keeps waiting, under its own key, when the page\'s path moves to another model', async () => {
      await saveOneEdit()

      useStore.setState({isCacheWriteInFlight: true})
      render(<Edit/>)
      await showModel(KEY)
      await act(() => {
        useStore.setState({modelPath: OTHER_PATH})
      })
      expect(useStore.getState().editContext).toBeNull()

      await act(() => {
        useStore.setState({isCacheWriteInFlight: false})
      })
      const {backend} = useStore.getState().editContext
      expect(backend.createdElements()).toHaveLength(1)
      const saved = loadEditLogText(KEY)
      await act(() => {
        addBox()
      })
      expect(backend.createdElements()).toHaveLength(2)
      expect(loadEditLogText(KEY)).not.toBe(saved)
      expect(loadEditLogText(OTHER_KEY)).toBeNull()
    })

    // A link that opens the model isolated: ElementsControl hides the
    // control, and the saved edits must still be in the scene.
    it('replays saved edits while hidden, offers no editing, and picks the log up when shown', async () => {
      await saveOneEdit()

      useStore.setState({isTempIsolationModeOn: true})
      const {queryByTestId} = render(<Edit/>)
      const model = await showModel(KEY)
      expect(editContextFor(model, decoratedIfcTree()).backend.createdElements()).toHaveLength(1)
      expect(useStore.getState().editContext).toBeNull()
      expect(queryByTestId('control-button-edit')).toBeNull()

      await act(() => {
        useStore.setState({isTempIsolationModeOn: false})
      })
      const state = useStore.getState()
      expect(state.editContext.backend.createdElements()).toHaveLength(1)
      expect(state.canUndoEdit).toBe(true)
      expect(queryByTestId('control-button-edit')).not.toBeNull()
    })

    it('saves nothing for a model no load recorded a key for', async () => {
      const {getByTestId} = render(<Edit/>)
      await showModel()
      fireEvent.click(getByTestId('control-button-edit'))
      await act(() => {
        fireEvent.click(getByTestId('edit-add-box'))
      })
      expect(useStore.getState().editContext.backend.createdElements()).toHaveLength(1)
      expect(window.localStorage).toHaveLength(0)
    })
  })

  it('removes its context when it unmounts, and the model keeps its log for a return', async () => {
    const {getByTestId, unmount} = render(<Edit/>)
    await showModel()
    fireEvent.click(getByTestId('control-button-edit'))
    await act(() => {
      fireEvent.click(getByTestId('edit-add-box'))
    })
    unmount()
    expect(useStore.getState().editContext).toBeNull()

    // Mounted again over the same model (CadView takes the session down when
    // `?feature=edit` goes): the same backend, so the log and its undo are kept.
    render(<Edit/>)
    expect(useStore.getState().editContext).not.toBeNull()
    expect(useStore.getState().canUndoEdit).toBe(true)
  })
})
