import {EngineHost} from '../../engine/EngineHost'
import {forEachActiveInstance} from '../../model/batchedInstanceTables'
import {decoratedIfcModel, decoratedIfcTree} from '../../model/batchedModel.fixture'
import {addBox, deleteSelected} from '../../Components/Edit/editActions'
import {storeProjection, unbindSession} from '../../store/modelProjection'
import useStore from '../../store/useStore'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import {loadEditLogText} from '../../workspace/persistence'
import {LoadState, ModelSessionHost} from '../modelSession'
import {editContextFor} from './editContext'


const WALL = 100


/** @return {Promise<void>} once the sessions' editing has acted on what was just written */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}


/**
 * @param {object} model
 * @return {number} how many elements have a live instance
 */
function liveCount(model) {
  const ids = new Set()
  model.traverse((mesh) => {
    if (mesh.isBatchedMesh) {
      forEachActiveInstance(mesh, (batchId) => ids.add(mesh.instanceParents[batchId]))
    }
  })
  return ids.size
}


// The model's editing is its session's (#2624; DESIGN.md §"Controllers are
// not components"): the session makes, installs and replays its own edit
// context from its state, with no component mounted, and the store shows
// the bound session's. These drive the session as the view's run and
// resume do (CadView: `job.set` of the model, its tree and `isModelReady`),
// and read what the menu, the keys and the assistant read: the store.
describe('session/edit/modelEditing', () => {
  let originalLocation
  let host
  let stopEditing
  let unregister

  /** @param {string} search */
  function setSearch(search) {
    Object.defineProperty(window, 'location', {writable: true, value: {...originalLocation, search}})
  }

  /**
   * Open `key` and show a fresh scene of the IFC fixture in it, as a load's
   * run ends.
   *
   * @param {string} key
   * @param {object} [state] more of the session's state, written with it
   * @return {Promise<object>} `{session, job, model}`
   */
  async function load(key, state = {}) {
    const session = host.open(key)
    const job = session.beginLoad({isAbortable: true})
    const model = decoratedIfcModel().model
    job.set({model, rootElement: decoratedIfcTree(), isModelReady: true, ...state})
    job.markLoaded()
    job.markReady()
    await settle()
    return {session, job, model}
  }

  /**
   * A return to a session kept in the background, as CadView's
   * resumeSession shows it: active again, then not ready while its root is
   * attached, then ready.
   *
   * @param {string} key
   * @return {Promise<object>} the session
   */
  async function returnTo(key) {
    const session = host.open(key)
    session.job.set({isModelReady: false})
    await settle()
    session.job.set({isModelReady: true})
    await settle()
    return session
  }

  const select = (...ids) => useStore.setState({selectedElements: ids.map((id) => `${id}`)})

  beforeEach(() => {
    originalLocation = window.location
    localStorage.clear()
    unbindSession()
    host = new ModelSessionHost({
      engineHost: new EngineHost({installGate: false, device: () => ({deviceMemoryGiB: 8, isMobile: false})}),
      projection: storeProjection,
      editContextFor,
      // Nothing rests behind a test's back.
      whenIdle: () => undefined,
    })
    stopEditing = host.enableEditing()
    useStore.setState({snackMessage: null, alert: null, selectedElements: []})
    unregister = registerSelectionFunnel((ids) => select(...ids))
  })

  afterEach(() => {
    stopEditing()
    host.closeActive()
    unbindSession()
    unregister()
    Object.defineProperty(window, 'location', {writable: true, value: originalLocation})
  })


  describe('install', () => {
    it('installs the model\'s context once it is ready, and not before', async () => {
      const session = host.open('A')
      const job = session.beginLoad({isAbortable: true})
      const model = decoratedIfcModel().model
      job.set({model, rootElement: decoratedIfcTree()})
      await settle()
      expect(useStore.getState().editContext).toBeNull()

      job.set({isModelReady: true})
      await settle()
      const context = editContextFor(model, decoratedIfcTree())
      expect(useStore.getState().editContext).toBe(context)
      expect(session.state.get('editContext')).toBe(context)
    })

    it('installs nothing for a host the view gave no way to make a context (headless)', async () => {
      host.editContextFor = null
      await load('A')
      expect(useStore.getState().editContext).toBeNull()
    })

    it('installs nothing for a model the backend cannot edit', async () => {
      const session = host.open('A')
      session.beginLoad({isAbortable: true}).set({
        model: {traverse: () => undefined}, rootElement: decoratedIfcTree(), isModelReady: true,
      })
      await settle()
      expect(useStore.getState().editContext).toBeNull()
    })

    it('installs nothing while the page has editing off, and takes its context out when it goes off', async () => {
      stopEditing()
      const {session} = await load('A')
      expect(useStore.getState().editContext).toBeNull()

      const stop = host.enableEditing()
      await settle()
      expect(useStore.getState().editContext).not.toBeNull()
      select(WALL)
      expect(deleteSelected().ok).toBe(true)

      stop()
      await settle()
      expect(session.state.get('editContext')).toBeNull()
      // The log stays with the model for when editing comes back.
      expect(session.edits.appliedOps).toHaveLength(1)
      stopEditing = host.enableEditing()
      await settle()
      expect(useStore.getState().canUndoEdit).toBe(true)
    })
  })


  describe('replay', () => {
    it('replays the saved edits over the next scene of the model, exactly once', async () => {
      await load('A')
      select(WALL)
      deleteSelected()
      addBox()
      await settle()
      expect(loadEditLogText('A')).not.toBeNull()

      const {session, model} = await load('A')
      expect(session.edits.appliedOps.map((op) => op.kind)).toEqual(['delete', 'create'])
      expect(session.edits.cursor).toBe(2)
      const edited = liveCount(model)

      // Editing off and on over the same scene (an isolation does this)
      // replays nothing more.
      session.job.set({isTempIsolationModeOn: true})
      await settle()
      session.job.set({isTempIsolationModeOn: false})
      await settle()
      expect(session.edits.cursor).toBe(2)
      expect(liveCount(model)).toBe(edited)
    })

    it('waits for the source\'s cache write before it installs a model with saved edits', async () => {
      await load('A')
      select(WALL)
      deleteSelected()
      await settle()

      const {session, job, model} = await load('A', {isCacheWriteInFlight: true})
      const context = editContextFor(model, decoratedIfcTree())
      expect(useStore.getState().editContext, 'not editable while its edits are still to come').toBeNull()
      expect(context.backend.elementStatus(WALL), 'not replayed yet').toBe('live')

      job.set({isCacheWriteInFlight: false})
      await settle()
      expect(useStore.getState().editContext).toBe(context)
      expect(context.backend.elementStatus(WALL)).toBe('deleted')
      expect(session.edits.cursor).toBe(1)
    })

    it('does not wait for a model with nothing saved', async () => {
      await load('A', {isCacheWriteInFlight: true})
      expect(useStore.getState().editContext).not.toBeNull()
    })

    // A link that opens a model isolated: the saved edits must be in the
    // scene, and editing off until the isolation ends.
    it('replays while isolated, offers no editing, and picks the log up when the isolation ends', async () => {
      await load('A')
      select(WALL)
      deleteSelected()
      await settle()

      const {session, job, model} = await load('A', {isTempIsolationModeOn: true})
      expect(editContextFor(model, decoratedIfcTree()).backend.elementStatus(WALL)).toBe('deleted')
      expect(useStore.getState().editContext).toBeNull()

      job.set({isTempIsolationModeOn: false})
      await settle()
      expect(useStore.getState().editContext).toBe(editContextFor(model, decoratedIfcTree()))
      expect(useStore.getState().canUndoEdit).toBe(true)
      expect(session.edits.cursor).toBe(1)
    })
  })


  describe('return to a kept model', () => {
    beforeEach(() => {
      setSearch('?feature=workspace')
    })

    it('shows the context and log it was left with, and replays nothing', async () => {
      const a = await load('A')
      select(WALL)
      deleteSelected()
      await settle()
      const contextOfA = useStore.getState().editContext

      const b = await load('B')
      expect(a.session.isClosed, 'kept in the background').toBe(false)
      expect(useStore.getState().editContext).not.toBe(contextOfA)
      expect(useStore.getState().canUndoEdit).toBe(false)
      // B's edits are B's: A's log does not move.
      addBox()
      await settle()
      expect(b.session.edits.cursor).toBe(1)
      expect(a.session.edits.cursor).toBe(1)

      const session = await returnTo('A')
      expect(session).toBe(a.session)
      const state = useStore.getState()
      expect(state.editContext).toBe(contextOfA)
      expect(state.canUndoEdit).toBe(true)
      expect(session.edits.cursor).toBe(1)
      expect(contextOfA.backend.elementStatus(WALL)).toBe('deleted')
    })

    // A session left during its source's cache write: the write ends in
    // the background, but the replay waits for the session to be shown
    // again, so a throw reaches the user's alert and a session that will
    // rest does not replay into a scene it is about to drop.
    it('does not replay a session left during its cache write until the user returns to it', async () => {
      await load('A')
      select(WALL)
      deleteSelected()
      await settle()

      const a = await load('A', {isCacheWriteInFlight: true})
      const context = editContextFor(a.model, decoratedIfcTree())
      expect(useStore.getState().editContext, 'waiting on the cache write').toBeNull()

      await load('B')
      expect(a.session.isClosed, 'kept in the background').toBe(false)
      a.job.set({isCacheWriteInFlight: false})
      await settle()
      expect(context.backend.elementStatus(WALL), 'no replay in the background').toBe('live')
      expect(a.session.state.get('editContext')).not.toBe(context)

      await returnTo('A')
      expect(context.backend.elementStatus(WALL)).toBe('deleted')
      expect(useStore.getState().editContext).toBe(context)
      expect(a.session.edits.cursor).toBe(1)
    })

    it('replays the saved edits into a new scene when the kept one was dropped', async () => {
      const a = await load('A')
      select(WALL)
      deleteSelected()
      await settle()
      const contextOfA = a.session.state.get('editContext')

      await load('B')
      a.session.dropScene()
      a.session.loadState = LoadState.DORMANT
      await settle()
      expect(a.session.state.get('editContext'), 'out with its scene').toBeNull()

      // A return to a dropped session is a new run of it.
      host.open('A')
      const job = a.session.beginLoad({isAbortable: true})
      const model = decoratedIfcModel().model
      job.set({model, rootElement: decoratedIfcTree(), isModelReady: true})
      await settle()
      const context = useStore.getState().editContext
      expect(context).not.toBe(contextOfA)
      expect(context.backend.elementStatus(WALL)).toBe('deleted')
      expect(a.session.edits.cursor).toBe(1)
    })
  })
})
