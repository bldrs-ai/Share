/* eslint-disable no-magic-numbers */
import {EngineHost} from '../../engine/EngineHost'
import {forEachActiveInstance} from '../../model/batchedInstanceTables'
import {
  IFC_TREE_GLOBAL_IDS,
  decoratedIfcModel,
  decoratedIfcTree,
  decoratedStepBatch,
  decoratedStepTree,
} from '../../model/batchedModel.fixture'
import {SOURCE_HASH_KEY} from '../../model/sourceHash'
import {addBox, deleteSelected, undoEdit} from '../../Components/Edit/editActions'
import {storeProjection, unbindSession} from '../../store/modelProjection'
import useStore from '../../store/useStore'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import {loadEditLogText, saveEditLogText} from '../../workspace/persistence'
import {ModelSessionHost} from '../modelSession'
import {EDIT_FAILED_MESSAGE} from './editLogActions'
import {parseEditLog, serializeEditLog} from './editLogFile'
import {EditLayer, EditOpKind, makeEditOp} from './editOps'
import {globalIdRef} from './editRefs'
import {
  EDITS_NOT_SAVED_MESSAGE,
  SAVED_EDITS_UNREADABLE_MESSAGE,
  isRestoreWaiting,
  restoreSavedEdits,
  skippedMessage,
} from './editPersistence'
import {editContextFor} from './editContext'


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


/** @return {Promise<void>} once the session's editing has acted on what was just written */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}


// Saving and replaying through the owner that does it on the page: the
// model's session (modelEditing.js, #2624). Each `open` is a load of the
// model into its session as the view's run leaves it, and the session
// installs, replays and saves by itself; the actions are the store's, as
// the menu and the keys call them.
describe('session/edit/editPersistence', () => {
  let unregister
  let host
  let stopEditing

  /**
   * A freshly built scene of the model saved under `modelKey`, as a load
   * leaves it: the session's editing has installed and restored it.
   *
   * @param {string} modelKey
   * @param {object} [scene] `{model, tree}`; the IFC fixture by default
   * @return {Promise<object>} `{model, context, session}`
   */
  async function open(modelKey = KEY, scene = {}) {
    const model = scene.model ?? decoratedIfcModel().model
    if (!scene.model) {
      model.userData.appliedCoordination = APPLIED
    }
    const session = host.open(modelKey)
    const job = session.beginLoad({isAbortable: true})
    useStore.setState({selectedElements: []})
    job.set({model, rootElement: scene.tree ?? decoratedIfcTree(), isModelReady: true})
    await settle()
    return {model, session, context: editContextFor(model, scene.tree ?? decoratedIfcTree())}
  }

  const select = (...ids) => useStore.setState({selectedElements: ids.map((id) => `${id}`)})
  const savedOps = (key = KEY) => parseEditLog(loadEditLogText(key)).ops

  beforeEach(() => {
    localStorage.clear()
    unbindSession()
    host = new ModelSessionHost({
      engineHost: new EngineHost({installGate: false}),
      projection: storeProjection,
      editContextFor,
    })
    stopEditing = host.enableEditing()
    useStore.setState({snackMessage: null, alert: null})
    unregister = registerSelectionFunnel((ids) => {
      useStore.setState({selectedElements: ids.map((id) => `${id}`)})
    })
  })

  afterEach(() => {
    stopEditing()
    host.closeActive()
    unbindSession()
    unregister()
    jest.restoreAllMocks()
  })


  it('saves the applied ops at every change, and the log is then clean', async () => {
    await open()
    expect(loadEditLogText(KEY)).toBeNull()

    select(WALL)
    expect(deleteSelected().ok).toBe(true)
    await settle()
    expect(savedOps().map((op) => [op.kind, op.targets])).toEqual([['delete', [globalIdRef(IFC_TREE_GLOBAL_IDS.wall)]]])
    expect(useStore.getState().isEditDirty).toBe(false)

    expect(addBox().ok).toBe(true)
    await settle()
    expect(savedOps().map((op) => op.kind)).toEqual(['delete', 'create'])
    expect(parseEditLog(loadEditLogText(KEY)).frame).toEqual({applied: APPLIED, offset: null})

    // An undo is a change too: what is saved is the applied prefix.
    expect(undoEdit().ok).toBe(true)
    await settle()
    expect(savedOps().map((op) => op.kind)).toEqual(['delete'])
    expect(useStore.getState().isEditDirty).toBe(false)
  })

  it('forgets the model\'s log when every edit is undone', async () => {
    await open()
    select(WALL)
    deleteSelected()
    await settle()
    expect(loadEditLogText(KEY)).not.toBeNull()
    undoEdit()
    await settle()
    expect(loadEditLogText(KEY)).toBeNull()
  })

  it('replays the saved ops over a freshly built scene, undoable and clean', async () => {
    const first = await open()
    select(WALL)
    deleteSelected()
    addBox()
    await settle()
    const edited = liveElements(first.model)
    expect(edited).not.toContain(WALL)
    expect(edited).toHaveLength(liveElements(decoratedIfcModel().model).length)

    const {model} = await open()
    expect(model).not.toBe(first.model)
    expect(liveElements(model)).not.toContain(WALL)
    expect(liveElements(model)).toHaveLength(edited.length)
    const state = useStore.getState()
    expect(state.editLog.cursor).toBe(2)
    expect(state.isEditDirty).toBe(false)
    expect(state.snackMessage).toBeNull()

    // A restored edit is an edit: undo it, and that is what is saved.
    expect(undoEdit().ok).toBe(true)
    await settle()
    expect(savedOps().map((op) => op.kind)).toEqual(['delete'])
  })

  it('replays once per built scene: a second ask over the same backend does nothing', async () => {
    await open()
    select(WALL)
    deleteSelected()
    await settle()

    const {model, context, session} = await open()
    expect(useStore.getState().editLog.cursor).toBe(1)
    expect(restoreSavedEdits(context, KEY, model, session.editing.io)).toBeNull()
    expect(useStore.getState().editLog.cursor).toBe(1)
  })

  it('says how many saved edits no longer apply, and keeps them saved until the next edit', async () => {
    const gone = makeEditOp({kind: EditOpKind.DELETE, layer: EditLayer.DOCUMENT, targets: ['g0000000000000000000000']})
    const wall = makeEditOp({
      kind: EditOpKind.DELETE, layer: EditLayer.DOCUMENT, targets: [globalIdRef(IFC_TREE_GLOBAL_IDS.wall)],
    })
    saveEditLogText(KEY, serializeEditLog([gone, wall], {applied: APPLIED, offset: null}).text)

    const {model} = await open()
    expect(useStore.getState().editLog.cursor).toBe(1)
    expect(liveElements(model)).not.toContain(WALL)
    expect(useStore.getState().snackMessage).toBe(skippedMessage(1, 2))
    // Not rewritten by the replay itself.
    expect(savedOps()).toHaveLength(2)

    select(DOOR)
    deleteSelected()
    await settle()
    expect(savedOps().map((op) => op.id)).toEqual([wall.id, useStore.getState().editLog.entries[1].op.id])
  })

  it('leaves out an edit that places by a matrix when the model\'s frame is not the saved one', async () => {
    await open()
    select(WALL)
    deleteSelected()
    addBox()
    await settle()
    const saved = parseEditLog(loadEditLogText(KEY))
    saveEditLogText(KEY, serializeEditLog(saved.ops, {applied: null, offset: [1, 2, 3]}).text)

    const {model} = await open()
    expect(useStore.getState().editLog.entries.map((entry) => entry.op.kind)).toEqual(['delete'])
    expect(useStore.getState().snackMessage).toBe(skippedMessage(1, 2))
    expect(liveElements(model)).toEqual(liveElements(decoratedIfcModel().model).filter((id) => id !== WALL))
  })

  it('shows the model without edits when the saved text is not a log, and says so', async () => {
    saveEditLogText(KEY, '{"format":"something else"}')
    const {model} = await open()
    expect(liveElements(model)).toEqual(liveElements(decoratedIfcModel().model))
    expect(useStore.getState().snackMessage).toBe(SAVED_EDITS_UNREADABLE_MESSAGE)
    expect(useStore.getState().editLog.cursor).toBe(0)
  })

  it('alerts, once, when the backend throws during the replay', async () => {
    await open()
    select(WALL)
    deleteSelected()
    await settle()

    // The next scene's context, made before the load shows it, so its
    // backend can be made to throw at the replay.
    const model = decoratedIfcModel().model
    model.userData.appliedCoordination = APPLIED
    const context = editContextFor(model, decoratedIfcTree())
    jest.spyOn(context.backend, 'delete').mockImplementation(() => {
      throw new Error('allocation failed')
    })
    await open(KEY, {model})
    const {alert, isEditInconsistent} = useStore.getState()
    expect(alert.message).toBe(EDIT_FAILED_MESSAGE)
    expect(alert.cause.message).toBe('allocation failed')
    expect(isEditInconsistent).toBe(true)
    // Dropped, or the reload the alert asks for would throw the same way
    // on every open of this model.
    expect(loadEditLogText(KEY)).toBeNull()
  })

  it('tells the user once when a change cannot be stored, and leaves the log dirty', async () => {
    await open()
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    select(WALL)
    deleteSelected()
    await settle()
    expect(useStore.getState().snackMessage).toBe(EDITS_NOT_SAVED_MESSAGE)
    expect(useStore.getState().isEditDirty).toBe(true)

    useStore.setState({snackMessage: null})
    select(DOOR)
    deleteSelected()
    await settle()
    expect(useStore.getState().snackMessage).toBeNull()
  })

  it('keeps each model\'s log under its own key', async () => {
    await open()
    select(WALL)
    deleteSelected()
    await settle()
    await open('https://example.test/other.ifc')
    select(DOOR)
    deleteSelected()
    await settle()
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
      const state = useStore.getState()
      state.setEditContext(context)
      restoreSavedEdits(context, KEY, model, {edits: state, write: (partial) => useStore.setState(partial)})
      expect(isRestoreWaiting(context, KEY, true)).toBe(false)
      state.setEditContext(null)
    })
  })

  describe('a STEP model, whose edits name occurrences by their place in the file', () => {
    const STEP_KEY = 'https://example.test/assembly.step'
    const SOURCE = 'a94a8fe5ccb19ba61c4c0873d391e987982fbbd3'

    /**
     * @param {?string} sourceHash what the loader stamped, or null for none
     * @return {Promise<object>} `{model}`
     */
    function openStep(sourceHash) {
      const model = decoratedStepBatch()
      if (sourceHash !== null) {
        model.userData[SOURCE_HASH_KEY] = sourceHash
      }
      useStore.setState({selectedOccurrencePath: null})
      return open(STEP_KEY, {model, tree: decoratedStepTree()})
    }

    const liveRows = (model) => {
      const rows = []
      forEachActiveInstance(model, (batchId) => rows.push(model.instanceOccurrencePaths[batchId].join('/')))
      return rows.sort()
    }

    const deleteNut = async () => {
      useStore.setState({selectedElements: ['100'], selectedOccurrencePath: [10, 11]})
      expect(deleteSelected().ok).toBe(true)
      await settle()
    }

    afterEach(() => {
      useStore.setState({selectedOccurrencePath: null})
    })

    it('saves the log bound to the file\'s bytes and replays it over the same bytes', async () => {
      await openStep(SOURCE)
      await deleteNut()
      const saved = parseEditLog(loadEditLogText(STEP_KEY))
      expect(saved.source).toBe(SOURCE)
      expect(saved.ops.map((op) => op.targets)).toEqual([['o10.11']])

      const {model} = await openStep(SOURCE)
      expect(useStore.getState().editLog.cursor).toBe(1)
      expect(liveRows(model)).toEqual(['10/12', '20', '30'])
    })

    it('leaves the edit out over other bytes, where the same path may be another part', async () => {
      await openStep(SOURCE)
      await deleteNut()

      const {model} = await openStep('b94a8fe5ccb19ba61c4c0873d391e987982fbbd3')
      expect(useStore.getState().editLog.cursor).toBe(0)
      expect(liveRows(model)).toEqual(['10/11', '10/12', '20', '30'])
      expect(useStore.getState().snackMessage).toBe(skippedMessage(1, 1))
    })

    it('tells the user the edits are not saved when the file\'s bytes are not known', async () => {
      await openStep(null)
      await deleteNut()
      expect(loadEditLogText(STEP_KEY)).toBeNull()
      expect(useStore.getState().snackMessage).toBe(EDITS_NOT_SAVED_MESSAGE)
    })
  })
})
