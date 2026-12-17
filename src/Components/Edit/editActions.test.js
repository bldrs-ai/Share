/* eslint-disable no-magic-numbers */
import {Box3, Matrix4, Vector3} from 'three'
import {forEachActiveInstance} from '../../model/batchedInstanceTables'
import {
  IFC_TREE_GLOBAL_IDS,
  decoratedIfcModel,
  decoratedIfcTree,
  decoratedStepBatch,
  decoratedStepTree,
} from '../../model/batchedModel.fixture'
import {appliedOps} from '../../session/edit/editLog'
import {EDIT_FAILED_MESSAGE} from '../../session/edit/editLogActions'
import {editContextFor} from '../../session/edit/editContext'
import useStore from '../../store/useStore'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import {
  addBox,
  copySelected,
  deleteSelected,
  duplicateSelected,
  editToolsState,
  followElementChanges,
  pasteCopied,
  redoEdit,
  resetCopiedForTests,
  undoEdit,
} from './editActions'


const WALL = 100
const DOOR = 200
const WINDOW = 300
const STOREY = 900
const round = (n) => Number(n.toFixed(4))


/**
 * @param {object} model
 * @return {object} per element id, the X of each of its live instances
 */
function scene(model) {
  const out = {}
  const matrix = new Matrix4()
  model.traverse((mesh) => {
    if (!mesh.isBatchedMesh) {
      return
    }
    forEachActiveInstance(mesh, (batchId) => {
      mesh.getMatrixAt(batchId, matrix)
      const id = mesh.instanceParents[batchId]
      out[id] = [...(out[id] ?? []), matrix.elements[12]].sort((a, b) => a - b)
    })
  })
  return out
}


describe('Components/Edit/editActions', () => {
  let model
  let unregister

  beforeEach(() => {
    jest.clearAllMocks()
    resetCopiedForTests()
    model = decoratedIfcModel().model
    const state = useStore.getState()
    state.setEditContext(null)
    useStore.setState({model, selectedElements: [], snackMessage: null, alert: null})
    expect(state.setEditContext(editContextFor(model, decoratedIfcTree()))).toEqual({ok: true})
    // The funnel as CadView registers it, as far as these actions go.
    unregister = registerSelectionFunnel((ids) => {
      useStore.setState({selectedElements: ids.map((id) => `${id}`)})
    })
  })

  afterEach(() => {
    unregister()
    useStore.getState().setEditContext(null)
    useStore.setState({model: null, selectedElements: []})
  })

  const select = (...ids) => useStore.setState({selectedElements: ids.map((id) => `${id}`)})
  const selected = () => useStore.getState().selectedElements.map(Number)


  describe('editContextFor', () => {
    it('hands one model the same context every time, so its log is kept', () => {
      const tree = decoratedIfcTree()
      const other = decoratedIfcModel().model
      const context = editContextFor(other, tree)
      expect(context.backend).toBeDefined()
      expect(editContextFor(other, tree)).toBe(context)
      expect(editContextFor(decoratedIfcModel().model, tree)).not.toBe(context)
    })

    it('has none for a model whose tree has a node without a GlobalId', () => {
      const tree = decoratedIfcTree()
      delete tree.children[0].children[0].GlobalId
      expect(editContextFor(decoratedIfcModel().model, tree)).toBeNull()
    })

    it('has one for a model where two elements share a GlobalId: only those two cannot be edited', () => {
      const tree = decoratedIfcTree()
      tree.children[0].children[1].GlobalId = {value: IFC_TREE_GLOBAL_IDS.wall}
      const shared = decoratedIfcModel().model
      const context = editContextFor(shared, tree)
      expect(context).not.toBeNull()
      useStore.getState().setEditContext(context)
      useStore.setState({model: shared})
      select(WALL)
      expect(editToolsState(useStore.getState()).hasSelection).toBe(false)
      select(WINDOW)
      expect(editToolsState(useStore.getState()).hasSelection).toBe(true)
    })

    it('has none for a model that is not batched, or before the tree is read', () => {
      expect(editContextFor({traverse: () => undefined}, decoratedIfcTree())).toBeNull()
      expect(editContextFor(decoratedIfcModel().model, null)).toBeNull()
      expect(editContextFor(null, decoratedIfcTree())).toBeNull()
    })
  })


  describe('editToolsState', () => {
    it('follows the context, the selection and the log', () => {
      expect(editToolsState(useStore.getState())).toEqual({
        isEditable: true, hasSelection: false, canPaste: false, canUndo: false, canRedo: false,
      })
      select(WALL)
      copySelected()
      expect(editToolsState(useStore.getState())).toMatchObject({hasSelection: true, canPaste: true})
      deleteSelected()
      expect(editToolsState(useStore.getState())).toMatchObject({hasSelection: false, canUndo: true, canRedo: false})
      undoEdit()
      expect(editToolsState(useStore.getState())).toMatchObject({canUndo: false, canRedo: true})
    })

    it('offers nothing without a context, and no selection for an id with no ref', () => {
      select(12345)
      expect(editToolsState(useStore.getState()).hasSelection).toBe(false)
      useStore.getState().setEditContext(null)
      select(WALL)
      expect(editToolsState(useStore.getState())).toEqual({
        isEditable: false, hasSelection: false, canPaste: false, canUndo: false, canRedo: false,
      })
    })
  })


  describe('delete', () => {
    it('removes every instance of the selected elements and clears the selection', () => {
      select(WALL, DOOR)
      expect(deleteSelected()).toEqual({ok: true})
      expect(scene(model)).toEqual({[WINDOW]: [30]})
      expect(selected()).toEqual([])
      expect(useStore.getState().isEditDirty).toBe(true)
    })

    it('deletes a storey\'s elements when the storey is selected with them', () => {
      // A NavTree click on a container selects it and everything under it.
      // The container has no geometry: it is left out, not a refusal.
      select(STOREY, WALL, DOOR)
      expect(deleteSelected()).toEqual({ok: true})
      expect(scene(model)).toEqual({[WINDOW]: [30]})

      select(STOREY)
      expect(editToolsState(useStore.getState()).hasSelection).toBe(false)
    })

    it('comes back on undo and goes again on redo', () => {
      const before = scene(model)
      select(WALL)
      deleteSelected()
      expect(undoEdit()).toEqual({ok: true})
      expect(scene(model)).toEqual(before)
      expect(redoEdit()).toEqual({ok: true})
      expect(scene(model)[WALL]).toBeUndefined()
    })

    it('changes nothing with nothing selected', () => {
      const before = scene(model)
      expect(deleteSelected()).toEqual({ok: false, reason: 'nothing is selected'})
      expect(scene(model)).toEqual(before)
      expect(useStore.getState().canUndoEdit).toBe(false)
    })
  })


  describe('a STEP model, by occurrence', () => {
    let stepModel

    /**
     * @return {Array<string>} the occurrence path of each live row
     */
    const stepRows = () => {
      const rows = []
      forEachActiveInstance(stepModel, (batchId) => {
        rows.push((stepModel.instanceOccurrencePaths[batchId] ?? ['copy']).join('/'))
      })
      return rows.sort()
    }

    beforeEach(() => {
      stepModel = decoratedStepBatch()
      const state = useStore.getState()
      state.setEditContext(null)
      useStore.setState({model: stepModel})
      // Its tree has no GlobalIds and still gets a context.
      expect(state.setEditContext(editContextFor(stepModel, decoratedStepTree()))).toEqual({ok: true})
    })

    afterEach(() => {
      useStore.setState({selectedOccurrencePath: null, selectedSolidExpressId: null, selectedOccurrenceRows: null})
    })

    it('deletes the one nut selected, though its id is the other nut\'s too', () => {
      // How a NavTree click or a pick on one nut leaves the selection: its
      // product's id, and the occurrence beside it.
      useStore.setState({selectedElements: ['100'], selectedOccurrencePath: [10, 11]})
      expect(editToolsState(useStore.getState()).hasSelection).toBe(true)
      expect(deleteSelected()).toEqual({ok: true})
      expect(stepRows()).toEqual(['10/12', '20', '30'])
      expect(appliedOps(useStore.getState().editLog).map((op) => op.targets)).toEqual([['o10.11']])
    })

    it('offers nothing for a row selected by its id alone', () => {
      useStore.setState({selectedElements: ['100'], selectedOccurrencePath: null})
      expect(editToolsState(useStore.getState()).hasSelection).toBe(false)
    })

    it('deletes each occurrence of a multi-selection', () => {
      useStore.setState({
        selectedElements: ['100', '300'],
        selectedOccurrenceRows: [
          {nodeId: 100, occurrencePath: [10, 12], solidExpressId: null},
          {nodeId: 300, occurrencePath: [30], solidExpressId: null},
        ],
      })
      expect(deleteSelected()).toEqual({ok: true})
      expect(stepRows()).toEqual(['10/11', '20'])
    })

    it('takes an assembly and a part inside it, both selected, as the assembly', () => {
      useStore.setState({
        selectedElements: ['50', '100'],
        selectedOccurrenceRows: [
          {nodeId: 100, occurrencePath: [10, 11], solidExpressId: null},
          {nodeId: 50, occurrencePath: [10], solidExpressId: null},
        ],
      })
      expect(deleteSelected()).toEqual({ok: true})
      expect(stepRows()).toEqual(['20', '30'])
      expect(appliedOps(useStore.getState().editLog).at(-1).targets).toEqual(['o10'])
    })

    it('drops a selection whose occurrence a redo takes away', () => {
      useStore.setState({selectedElements: ['100'], selectedOccurrencePath: [10, 11]})
      deleteSelected()
      undoEdit()
      useStore.setState({selectedElements: ['100'], selectedOccurrencePath: [10, 11]})
      expect(redoEdit()).toEqual({ok: true})
      expect(selected()).toEqual([])
    })

    it('duplicates an occurrence and selects the copy', () => {
      useStore.setState({selectedElements: ['200'], selectedOccurrencePath: [20]})
      expect(duplicateSelected()).toEqual({ok: true})
      expect(stepRows()).toEqual(['10/11', '10/12', '20', '30', 'copy'])
      const [copyId] = selected()
      useStore.setState({selectedOccurrencePath: null})
      // The copy is a created element: selected by its id, and an op on it
      // names it by its own ref.
      expect(editToolsState(useStore.getState()).hasSelection).toBe(true)
      expect(useStore.getState().editContext.backend.createdElement(copyId).props.Name).toBe('plate')
    })
  })


  describe('duplicate', () => {
    it('copies each instance beside its original and selects the copy', () => {
      select(WALL)
      expect(duplicateSelected()).toEqual({ok: true})
      const after = scene(model)
      const [copyId] = Object.keys(after).map(Number).filter((id) => ![WALL, DOOR, WINDOW].includes(id))
      // The model spans 31 in X (three placements 10 apart and the unit
      // triangle), so a copy is moved 5% of that.
      expect(after[copyId].map(round)).toEqual([1.55, 11.55])
      expect(after[WALL]).toEqual([0, 10])
      expect(selected()).toEqual([copyId])
    })

    it('an undo takes the copy away and the selection with it', () => {
      const before = scene(model)
      select(DOOR)
      duplicateSelected()
      undoEdit()
      expect(scene(model)).toEqual(before)
      expect(selected()).toEqual([])
    })

    it('pastes what was copied, after the selection has moved on', () => {
      select(DOOR)
      copySelected()
      select(WALL)
      expect(pasteCopied()).toEqual({ok: true})
      const after = scene(model)
      const [copyId] = Object.keys(after).map(Number).filter((id) => ![WALL, DOOR, WINDOW].includes(id))
      expect(after[copyId].map(round)).toEqual([21.55])
    })

    it('offers no paste in another model\'s scene, though it holds the same GlobalId', () => {
      select(DOOR)
      copySelected()
      // Another version of the model: same GlobalIds, its own scene.
      const other = decoratedIfcModel().model
      const state = useStore.getState()
      expect(state.setEditContext(editContextFor(other, decoratedIfcTree()))).toEqual({ok: true})
      useStore.setState({model: other, selectedElements: []})
      const before = scene(other)

      expect(editToolsState(useStore.getState()).canPaste).toBe(false)
      expect(pasteCopied().ok).toBe(false)
      expect(scene(other)).toEqual(before)
      expect(scene(model)).toEqual(scene(decoratedIfcModel().model))
    })

    it('refuses a paste of an element deleted since, and says so', () => {
      const before = scene(model)
      select(DOOR)
      copySelected()
      deleteSelected()
      const afterDelete = scene(model)
      expect(afterDelete).not.toEqual(before)

      const result = pasteCopied()
      expect(result.ok).toBe(false)
      expect(scene(model)).toEqual(afterDelete)
      expect(useStore.getState().snackMessage.text).toMatch(/^Can't do that: /)
      // A refusal is not a failure: no alert, so nothing reaches Sentry.
      expect(useStore.getState().alert).toBeNull()
    })
  })


  describe('add box', () => {
    it('adds a box a tenth of the model\'s size, on top of it, and selects it', () => {
      const bounds = new Box3().setFromObject(model)
      expect(addBox()).toEqual({ok: true})
      const {backend} = useStore.getState().editContext
      const [box] = backend.createdElements()
      expect(box.props.Name).toBe('Box')
      expect(selected()).toEqual([box.elementId])

      // Where it is: read back from the scene, not from the payload.
      const boxBounds = new Box3()
      const mesh = model.children.find((child) => !child.material.transparent)
      forEachActiveInstance(mesh, (batchId) => {
        if (mesh.instanceParents[batchId] === box.elementId) {
          mesh.getBoundingBoxAt(mesh.getGeometryIdAt(batchId), boxBounds)
          boxBounds.applyMatrix4(mesh.getMatrixAt(batchId, new Matrix4()))
        }
      })
      const size = boxBounds.getSize(new Vector3())
      const want = Math.max(...bounds.getSize(new Vector3()).toArray()) * 0.1
      expect(size.toArray().map((n) => Number(n.toFixed(6)))).toEqual([want, want, want])
      expect(boxBounds.min.y).toBeCloseTo(bounds.max.y)
      expect(boxBounds.getCenter(new Vector3()).x).toBeCloseTo(bounds.getCenter(new Vector3()).x)
    })

    it('still adds one after every element was deleted', () => {
      // The model's bounds are empty then; the placement must stay finite.
      select(WALL, DOOR, WINDOW)
      deleteSelected()
      expect(scene(model)).toEqual({})

      expect(addBox()).toEqual({ok: true})
      const [boxId] = selected()
      expect(scene(model)).toEqual({[boxId]: [0]})
    })

    it('is undone and redone under one element id', () => {
      const before = scene(model)
      addBox()
      const [boxId] = selected()
      undoEdit()
      expect(scene(model)).toEqual(before)
      expect(selected()).toEqual([])
      redoEdit()
      expect(Object.keys(scene(model)).map(Number)).toContain(boxId)
    })
  })


  describe('when the backend throws', () => {
    it('raises one alert that carries the cause, and refuses every later edit', () => {
      const {backend} = useStore.getState().editContext
      const cause = new Error('boom')
      jest.spyOn(backend, 'delete').mockImplementation(() => {
        throw cause
      })
      select(WALL)

      expect(deleteSelected()).toEqual({ok: false, reason: 'the edit failed'})
      // An Error alert: AlertDialog is what reports it, once
      // (AlertDialog.jsx, the `instanceof Error` arm), so nothing here does.
      const {alert} = useStore.getState()
      expect(alert).toBeInstanceOf(Error)
      expect(alert.message).toBe(EDIT_FAILED_MESSAGE)
      expect(alert.cause).toBe(cause)
      expect(useStore.getState().isEditInconsistent).toBe(true)

      // The slice is fail-stopped: nothing is offered, and a later action
      // is an ordinary refusal that leaves the one alert as it is.
      expect(editToolsState(useStore.getState()).isEditable).toBe(false)
      expect(addBox().ok).toBe(false)
      expect(useStore.getState().alert).toBe(alert)
    })
  })


  describe('followElementChanges', () => {
    it('adds a created element to the isolator\'s list and takes a deleted one off', () => {
      const viewer = {isolator: {visualElementsIds: [WALL, DOOR, WINDOW]}}
      const stop = followElementChanges(useStore.getState().editContext.backend, viewer)
      addBox()
      const [boxId] = selected()
      expect(viewer.isolator.visualElementsIds).toEqual([WALL, DOOR, WINDOW, boxId])
      undoEdit()
      expect(viewer.isolator.visualElementsIds).toEqual([WALL, DOOR, WINDOW])
      select(WALL)
      deleteSelected()
      expect(viewer.isolator.visualElementsIds).toEqual([DOOR, WINDOW])

      stop()
      undoEdit()
      expect(viewer.isolator.visualElementsIds).toEqual([DOOR, WINDOW])
    })
  })

  it('names elements by GlobalId in the ops it records', () => {
    select(WALL)
    deleteSelected()
    const {editLog} = useStore.getState()
    expect(JSON.stringify(editLog)).toContain(`g${IFC_TREE_GLOBAL_IDS.wall}`)
  })
})
