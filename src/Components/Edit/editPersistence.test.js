/* eslint-disable no-magic-numbers */
import {forEachActiveInstance} from '../../model/batchedInstanceTables'
import {
  IFC_TREE_GLOBAL_IDS,
  decoratedIfcModel,
  decoratedIfcTree,
  decoratedStepBatch,
  decoratedStepTree,
} from '../../model/batchedModel.fixture'
import {SOURCE_HASH_KEY} from '../../model/sourceHash'
import {SOURCE_CHANGED_REASON, parseEditLog, serializeEditLog} from '../../session/edit/editLogFile'
import {EditLayer, EditOpKind, makeEditOp} from '../../session/edit/editOps'
import {globalIdRef} from '../../session/edit/editRefs'
import useStore from '../../store/useStore'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import {loadEditLogText, saveEditLogText} from '../../workspace/persistence'
import {EDIT_FAILED_MESSAGE, addBox, deleteSelected, editContextFor, undoEdit} from './editActions'
import {
  EDITS_NOT_SAVED_MESSAGE,
  SAVED_EDITS_UNREADABLE_MESSAGE,
  followEditLog,
  isRestoreWaiting,
  restoreSavedEdits,
  skippedMessage,
} from './editPersistence'


const WALL = 100
const DOOR = 200
const KEY = 'https://example.test/model.ifc'
const APPLIED = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -50, 0, 0, 1]


/**
 * @param {object} model
 * @return {Array<number>} the ids of the elements with a live instance
 */
function liveElements(model) {
  const ids = new Set()
  model.traverse((mesh) => {
    if (mesh.isBatchedMesh) {
      forEachActiveInstance(mesh, (batchId) => ids.add(mesh.instanceParents[batchId]))
    }
  })
  return [...ids].sort((a, b) => a - b)
}


describe('Components/Edit/editPersistence', () => {
  let stops
  let unregister

  /**
   * A freshly built scene with its context installed, restored and
   * followed: what the edit session (useModelEditSession.js) does for a model.
   *
   * @param {string|null} modelKey
   * @return {object} `{model, context, restoredEdits}`
   */
  function open(modelKey = KEY) {
    const {model} = decoratedIfcModel()
    model.userData.appliedCoordination = APPLIED
    const context = editContextFor(model, decoratedIfcTree())
    useStore.setState({model, selectedElements: []})
    expect(useStore.getState().setEditContext(context)).toEqual({ok: true})
    const restoredEdits = restoreSavedEdits(context, modelKey, model)
    stops.push(followEditLog(context, model))
    return {model, context, restoredEdits}
  }

  const select = (...ids) => useStore.setState({selectedElements: ids.map((id) => `${id}`)})
  const savedOps = (key = KEY) => parseEditLog(loadEditLogText(key)).ops

  beforeEach(() => {
    localStorage.clear()
    stops = []
    useStore.getState().setEditContext(null)
    useStore.setState({snackMessage: null, alert: null})
    unregister = registerSelectionFunnel((ids) => {
      useStore.setState({selectedElements: ids.map((id) => `${id}`)})
    })
  })

  afterEach(() => {
    stops.forEach((stop) => stop())
    unregister()
    useStore.getState().setEditContext(null)
    useStore.setState({model: null, selectedElements: []})
    jest.restoreAllMocks()
  })


  it('saves the applied ops at every change, and the log is then clean', () => {
    open()
    expect(loadEditLogText(KEY)).toBeNull()

    select(WALL)
    expect(deleteSelected().ok).toBe(true)
    expect(savedOps().map((op) => [op.kind, op.targets])).toEqual([['delete', [globalIdRef(IFC_TREE_GLOBAL_IDS.wall)]]])
    expect(useStore.getState().isEditDirty).toBe(false)

    expect(addBox().ok).toBe(true)
    expect(savedOps().map((op) => op.kind)).toEqual(['delete', 'create'])
    expect(parseEditLog(loadEditLogText(KEY)).frame).toEqual({applied: APPLIED, offset: null})

    // An undo is a change too: what is saved is the applied prefix.
    expect(undoEdit().ok).toBe(true)
    expect(savedOps().map((op) => op.kind)).toEqual(['delete'])
    expect(useStore.getState().isEditDirty).toBe(false)
  })

  it('forgets the model\'s log when every edit is undone', () => {
    open()
    select(WALL)
    deleteSelected()
    expect(loadEditLogText(KEY)).not.toBeNull()
    undoEdit()
    expect(loadEditLogText(KEY)).toBeNull()
  })

  it('replays the saved ops over a freshly built scene, undoable and clean', () => {
    const first = open()
    select(WALL)
    deleteSelected()
    addBox()
    const edited = liveElements(first.model)
    expect(edited).not.toContain(WALL)
    expect(edited).toHaveLength(liveElements(decoratedIfcModel().model).length)
    stops.pop()()

    const {model, restoredEdits} = open()
    expect(restoredEdits).toEqual({applied: 2, skipped: []})
    expect(liveElements(model)).not.toContain(WALL)
    expect(liveElements(model)).toHaveLength(edited.length)
    const state = useStore.getState()
    expect(state.editLog.cursor).toBe(2)
    expect(state.isEditDirty).toBe(false)
    expect(state.snackMessage).toBeNull()

    // A restored edit is an edit: undo it, and that is what is saved.
    expect(undoEdit().ok).toBe(true)
    expect(savedOps().map((op) => op.kind)).toEqual(['delete'])
  })

  it('replays once per built scene: a second ask over the same backend does nothing', () => {
    open()
    select(WALL)
    deleteSelected()
    stops.pop()()

    const {model, context} = open()
    expect(useStore.getState().editLog.cursor).toBe(1)
    expect(restoreSavedEdits(context, KEY, model)).toBeNull()
    expect(useStore.getState().editLog.cursor).toBe(1)
  })

  it('says how many saved edits no longer apply, and keeps them saved until the next edit', () => {
    const gone = makeEditOp({kind: EditOpKind.DELETE, layer: EditLayer.DOCUMENT, targets: ['g0000000000000000000000']})
    const wall = makeEditOp({
      kind: EditOpKind.DELETE, layer: EditLayer.DOCUMENT, targets: [globalIdRef(IFC_TREE_GLOBAL_IDS.wall)],
    })
    saveEditLogText(KEY, serializeEditLog([gone, wall], {applied: APPLIED, offset: null}).text)

    const {model, restoredEdits} = open()
    expect(restoredEdits.applied).toBe(1)
    expect(restoredEdits.skipped.map(({op}) => op)).toEqual([gone])
    expect(liveElements(model)).not.toContain(WALL)
    expect(useStore.getState().snackMessage).toBe(skippedMessage(1, 2))
    // Not rewritten by the replay itself.
    expect(savedOps()).toHaveLength(2)

    select(DOOR)
    deleteSelected()
    expect(savedOps().map((op) => op.id)).toEqual([wall.id, useStore.getState().editLog.entries[1].op.id])
  })

  it('leaves out an edit that places by a matrix when the model\'s frame is not the saved one', () => {
    open()
    select(WALL)
    deleteSelected()
    addBox()
    stops.pop()()
    const saved = parseEditLog(loadEditLogText(KEY))
    saveEditLogText(KEY, serializeEditLog(saved.ops, {applied: null, offset: [1, 2, 3]}).text)

    const {model, restoredEdits} = open()
    expect(restoredEdits.applied).toBe(1)
    expect(restoredEdits.skipped.map(({op}) => op.kind)).toEqual(['create'])
    expect(liveElements(model)).toEqual(liveElements(decoratedIfcModel().model).filter((id) => id !== WALL))
  })

  it('shows the model without edits when the saved text is not a log, and says so', () => {
    saveEditLogText(KEY, '{"format":"something else"}')
    const {model, restoredEdits} = open()
    expect(restoredEdits).toBeNull()
    expect(liveElements(model)).toEqual(liveElements(decoratedIfcModel().model))
    expect(useStore.getState().snackMessage).toBe(SAVED_EDITS_UNREADABLE_MESSAGE)
    expect(useStore.getState().editLog.cursor).toBe(0)
  })

  it('alerts, once, when the backend throws during the replay', () => {
    open()
    select(WALL)
    deleteSelected()
    stops.pop()()

    const {model} = decoratedIfcModel()
    const context = editContextFor(model, decoratedIfcTree())
    useStore.getState().setEditContext(context)
    jest.spyOn(context.backend, 'delete').mockImplementation(() => {
      throw new Error('allocation failed')
    })
    expect(restoreSavedEdits(context, KEY, model)).toBeNull()
    const {alert, isEditInconsistent} = useStore.getState()
    expect(alert.message).toBe(EDIT_FAILED_MESSAGE)
    expect(alert.cause.message).toBe('allocation failed')
    expect(isEditInconsistent).toBe(true)
    // Dropped, or the reload the alert asks for would throw the same way
    // on every open of this model.
    expect(loadEditLogText(KEY)).toBeNull()
  })

  it('tells the user once when a change cannot be stored, and leaves the log dirty', () => {
    open()
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    select(WALL)
    deleteSelected()
    expect(useStore.getState().snackMessage).toBe(EDITS_NOT_SAVED_MESSAGE)
    expect(useStore.getState().isEditDirty).toBe(true)

    useStore.setState({snackMessage: null})
    select(DOOR)
    deleteSelected()
    expect(useStore.getState().snackMessage).toBeNull()
  })

  it('saves nothing for a model with no key', () => {
    open(null)
    select(WALL)
    deleteSelected()
    expect(localStorage.length).toBe(0)
    expect(useStore.getState().isEditDirty).toBe(true)
  })

  it('keeps each model\'s log under its own key', () => {
    open()
    select(WALL)
    deleteSelected()
    stops.pop()()
    open('https://example.test/other.ifc')
    select(DOOR)
    deleteSelected()
    expect(savedOps()[0].targets).toEqual([globalIdRef(IFC_TREE_GLOBAL_IDS.wall)])
    expect(savedOps('https://example.test/other.ifc')[0].targets).toEqual([globalIdRef(IFC_TREE_GLOBAL_IDS.door)])
  })


  describe('isRestoreWaiting', () => {
    it('holds a model with saved edits back while its source is being cached, and no other', () => {
      const {model} = decoratedIfcModel()
      const context = editContextFor(model, decoratedIfcTree())
      expect(isRestoreWaiting(context, KEY, true)).toBe(false)
      saveEditLogText(KEY, serializeEditLog([], {applied: null, offset: null}).text)
      expect(isRestoreWaiting(context, KEY, true)).toBe(true)
      expect(isRestoreWaiting(context, KEY, false)).toBe(false)
      expect(isRestoreWaiting(context, null, true)).toBe(false)

      // Once its edits are back, a later cache write is not waited for.
      useStore.getState().setEditContext(context)
      restoreSavedEdits(context, KEY, model)
      expect(isRestoreWaiting(context, KEY, true)).toBe(false)
    })
  })

  describe('a STEP model, whose edits name occurrences by their place in the file', () => {
    const STEP_KEY = 'https://example.test/assembly.step'
    const SOURCE = 'a94a8fe5ccb19ba61c4c0873d391e987982fbbd3'

    /**
     * @param {?string} sourceHash what the loader stamped, or null for none
     * @return {object} `{model, restoredEdits}`
     */
    function openStep(sourceHash) {
      const model = decoratedStepBatch()
      if (sourceHash !== null) {
        model.userData[SOURCE_HASH_KEY] = sourceHash
      }
      const context = editContextFor(model, decoratedStepTree())
      useStore.setState({model, selectedElements: [], selectedOccurrencePath: null})
      expect(useStore.getState().setEditContext(context)).toEqual({ok: true})
      const restoredEdits = restoreSavedEdits(context, STEP_KEY, model)
      stops.push(followEditLog(context, model))
      return {model, restoredEdits}
    }

    const liveRows = (model) => {
      const rows = []
      forEachActiveInstance(model, (batchId) => rows.push(model.instanceOccurrencePaths[batchId].join('/')))
      return rows.sort()
    }

    const deleteNut = () => {
      useStore.setState({selectedElements: ['100'], selectedOccurrencePath: [10, 11]})
      expect(deleteSelected().ok).toBe(true)
    }

    afterEach(() => {
      useStore.setState({selectedOccurrencePath: null})
    })

    it('saves the log bound to the file\'s bytes and replays it over the same bytes', () => {
      openStep(SOURCE)
      deleteNut()
      const saved = parseEditLog(loadEditLogText(STEP_KEY))
      expect(saved.source).toBe(SOURCE)
      expect(saved.ops.map((op) => op.targets)).toEqual([['o10.11']])

      const {model, restoredEdits} = openStep(SOURCE)
      expect(restoredEdits).toEqual({applied: 1, skipped: []})
      expect(liveRows(model)).toEqual(['10/12', '20', '30'])
    })

    it('leaves the edit out over other bytes, where the same path may be another part', () => {
      openStep(SOURCE)
      deleteNut()

      const {model, restoredEdits} = openStep('b94a8fe5ccb19ba61c4c0873d391e987982fbbd3')
      expect(restoredEdits.skipped.map(({reason}) => reason)).toEqual([SOURCE_CHANGED_REASON])
      expect(liveRows(model)).toEqual(['10/11', '10/12', '20', '30'])
      expect(useStore.getState().snackMessage).toBe(skippedMessage(1, 1))
    })

    it('tells the user the edits are not saved when the file\'s bytes are not known', () => {
      openStep(null)
      deleteNut()
      expect(loadEditLogText(STEP_KEY)).toBeNull()
      expect(useStore.getState().snackMessage).toBe(EDITS_NOT_SAVED_MESSAGE)
    })
  })
})
