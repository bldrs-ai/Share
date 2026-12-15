/* eslint-disable no-magic-numbers */
import {Matrix4} from 'three'
import {editContextFor} from '../Components/Edit/editActions'
import {forEachActiveInstance} from '../model/batchedInstanceTables'
import {
  IFC_TREE_GLOBAL_IDS,
  decoratedIfcModel,
  decoratedIfcTree,
  decoratedStepBatch,
  decoratedStepTree,
} from '../model/batchedModel.fixture'
import {appliedOps} from '../session/edit/editLog'
import useStore from '../store/useStore'
import {createRegistry} from '../assist'
import {NOT_EDITABLE_MESSAGE, createEditToolProvider} from './editTools'
import {registerSelectionFunnel} from './selectionFunnel'


jest.mock('@sentry/react', () => ({captureException: jest.fn()}))

const WALL = 100
const DOOR = 200
const WINDOW = 300
const round = (n) => Number(n.toFixed(4))


/**
 * @param {object} model
 * @return {object} per element id, the rounded [x, y, z] of each live instance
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
      out[id] = [...(out[id] ?? []), matrix.elements.slice(12, 15).map(round)]
    })
  })
  return out
}


/**
 * @param {object} model
 * @param {number} id an element id
 * @param {number} column 0, 1 or 2: the local x, y or z axis
 * @return {Array<number>} where that axis of the element's first instance
 *   points, rounded
 */
function axisOf(model, id, column) {
  let axis = null
  const matrix = new Matrix4()
  model.traverse((mesh) => {
    if (!mesh.isBatchedMesh) {
      return
    }
    forEachActiveInstance(mesh, (batchId) => {
      if (mesh.instanceParents[batchId] === id && axis === null) {
        mesh.getMatrixAt(batchId, matrix)
        axis = matrix.elements.slice(column * 4, (column * 4) + 3).map((n) => round(n) + 0)
      }
    })
  })
  return axis
}

const sweepOf = (model, id) => axisOf(model, id, 2)


describe('tools/editTools', () => {
  let model
  let registry
  let unregister

  beforeEach(() => {
    model = decoratedIfcModel().model
    const rootElement = decoratedIfcTree()
    const state = useStore.getState()
    state.setEditContext(null)
    useStore.setState({model, rootElement, viewer: {}, selectedElements: [], alert: null})
    expect(state.setEditContext(editContextFor(model, rootElement))).toEqual({ok: true})
    unregister = registerSelectionFunnel((ids) => {
      useStore.setState({selectedElements: ids.map((id) => `${id}`)})
    })
    registry = createRegistry([createEditToolProvider()])
  })

  afterEach(() => {
    unregister()
    registry.dispose()
    useStore.getState().setEditContext(null)
    useStore.setState({model: null, rootElement: null, viewer: null, selectedElements: []})
  })

  const call = (name, input, ctx) => registry.call(name, input, ctx)
  const codeOf = (promise) => promise.then(() => 'ok', (error) => error.code)
  const createdIds = () => Object.keys(scene(model)).map(Number).filter((id) => ![WALL, DOOR, WINDOW].includes(id))


  it('asks before every tool: each one changes the document', () => {
    expect(registry.list().map(({name, policy}) => [name, policy])).toEqual([
      ['edit.delete', 'confirm'],
      ['edit.move', 'confirm'],
      ['edit.duplicate', 'confirm'],
      ['edit.createBox', 'confirm'],
      ['edit.createExtrusion', 'confirm'],
    ])
  })

  it('deletes by an e ref or a GlobalId, as one op the Edit menu can undo', async () => {
    const before = scene(model)
    const result = await call('edit.delete', {refs: [`e${WALL}`, IFC_TREE_GLOBAL_IDS.door]})
    expect(result.content).toEqual({deleted: 2})
    expect(result.echo).toBe('Deleted 2 elements')
    expect(Object.keys(scene(model)).map(Number)).toEqual([WINDOW])
    // In the model's log, as a user's delete is.
    expect(useStore.getState().canUndoEdit).toBe(true)
    useStore.getState().undoEdit()
    expect(scene(model)).toEqual(before)
  })

  it('moves by a scene offset', async () => {
    const before = scene(model)
    const result = await call('edit.move', {refs: [`e${DOOR}`], by: [1, 2, 3]})
    expect(result.refs).toEqual([`g${IFC_TREE_GLOBAL_IDS.door}`])
    const after = scene(model)
    expect(after[DOOR]).toEqual(before[DOOR].map(([x, y, z]) => [x + 1, y + 2, z + 3]))
    expect(after[WALL]).toEqual(before[WALL])
  })

  it('duplicates, and hands back refs the next call can use', async () => {
    const before = scene(model)
    const {content, refs} = await call('edit.duplicate', {refs: [`e${DOOR}`], by: [5, 0, 0]})
    expect(content.copies).toHaveLength(1)
    expect(refs).toEqual(content.copies)
    const [copyId] = createdIds()
    expect(scene(model)[copyId]).toEqual(before[DOOR].map(([x, y, z]) => [x + 5, y, z]))

    // The copy is in no index of the source; its ref still resolves.
    await call('edit.delete', {refs})
    expect(scene(model)).toEqual(before)
    expect(await codeOf(call('edit.delete', {refs}))).toBe('unresolved_refs')
  })

  it('adds a box of the asked size about the asked centre', async () => {
    const {content, refs, echo} = await call('edit.createBox', {size: [2, 4, 6], center: [10, 20, 30], name: 'Plinth'})
    expect(echo).toBe('Added Plinth')
    expect(refs).toEqual([content.ref])
    const [id] = createdIds()
    // The placement is the profile's origin: the centre, half the depth back.
    expect(scene(model)[id]).toEqual([[10, 20, 27]])
    expect(useStore.getState().editContext.backend.createdElement(id).props.Name).toBe('Plinth')
    expect(await codeOf(call('edit.createBox', {size: [1, 0, 1], center: [0, 0, 0]}))).toBe('rejected')
  })

  it('adds an extrusion: up by default, with the name, class and colour asked', async () => {
    const before = scene(model)
    const {content, refs, echo, undo} = await call('edit.createExtrusion', {
      // A stray field of another profile type is not recorded in the op.
      profile: {type: 'circle', radius: 0.25, xDim: 9},
      height: 3,
      base: [10, 20, 30],
      name: 'Column',
      ifcClass: 'IfcColumn',
      color: [1, 0, 0, 1],
    })
    expect(echo).toBe('Added Column')
    expect(refs).toEqual([content.ref])
    const [id] = createdIds()
    expect(scene(model)[id]).toEqual([[10, 20, 30]])
    const {backend} = useStore.getState().editContext
    expect(backend.createdElement(id).props).toEqual(expect.objectContaining({Name: 'Column', Type: 'IfcColumn'}))
    const [op] = appliedOps(useStore.getState().editLog)
    expect(op.payload.profile).toEqual({type: 'circle', radius: 0.25})
    expect(op.payload.depth).toBe(3)
    expect(op.payload.color).toEqual([1, 0, 0, 1])
    // The sweep is the scene's up: the generator's local +Z lands on +Y.
    expect(sweepOf(model, id)).toEqual([0, 1, 0])
    await undo()
    expect(scene(model)).toEqual(before)
  })

  it('sweeps an extrusion along the asked direction and turns its profile about it', async () => {
    await call('edit.createExtrusion', {
      profile: {type: 'rectangle', xDim: 4, yDim: 1}, height: 2, base: [0, 0, 0], direction: [0, 0, 5], rotation: 90,
    })
    const [id] = createdIds()
    expect(sweepOf(model, id)).toEqual([0, 0, 1])
    // Profile x was scene X; a quarter turn about +Z puts it on +Y.
    expect(axisOf(model, id, 0)).toEqual([0, 1, 0])

    // Along the scene's X, where X itself cannot be the profile's x.
    await call('edit.createExtrusion', {profile: {type: 'circle', radius: 1}, height: 2, base: [0, 0, 0], direction: [-1, 0, 0]})
    const second = createdIds().find((other) => other !== id)
    expect(sweepOf(model, second)).toEqual([-1, 0, 0])
    expect(axisOf(model, second, 0)).toEqual([0, 0, 1])
  })

  it('ignores a direction\'s length, however large or small', async () => {
    for (const direction of [[1e200, 0, 0], [0, 0, -1e-200]]) {
      await call('edit.createExtrusion', {profile: {type: 'circle', radius: 1}, height: 2, base: [0, 0, 0], direction})
    }
    const [first, second] = createdIds()
    expect(sweepOf(model, first)).toEqual([1, 0, 0])
    expect(sweepOf(model, second)).toEqual([0, 0, -1])
    expect(axisOf(model, second, 0)).toEqual([1, 0, 0])
  })

  it('refuses a shape the generator cannot build, and changes nothing', async () => {
    const before = scene(model)
    const base = [0, 0, 0]
    const circle = {type: 'circle', radius: 1}
    const cases = [
      {profile: circle, height: 0, base},
      {profile: {type: 'circle'}, height: 1, base},
      {profile: {type: 'rectangle', xDim: 1}, height: 1, base},
      {profile: {type: 'polygon', points: [[0, 0], [1, 1], [2, 2]]}, height: 1, base},
      {profile: circle, height: 1, base, direction: [0, 0, 0]},
      {profile: circle, height: 1, base, ifcClass: 'Wall; DROP'},
    ]
    for (const input of cases) {
      expect(await codeOf(call('edit.createExtrusion', input))).toBe('rejected')
    }
    expect(await codeOf(call('edit.createExtrusion', {profile: {type: 'star'}, height: 1, base}))).toBe('invalid_input')
    expect(scene(model)).toEqual(before)
    expect(useStore.getState().canUndoEdit).toBe(false)
  })

  it('undoes its own call while it is the last edit, and refuses once another sits on top', async () => {
    const before = scene(model)
    const first = await call('edit.delete', {refs: [`e${WALL}`]})
    await first.undo()
    expect(scene(model)).toEqual(before)

    const second = await call('edit.delete', {refs: [`e${WALL}`]})
    await call('edit.delete', {refs: [`e${DOOR}`]})
    const after = scene(model)
    expect(await codeOf(second.undo())).toBe('expired')
    expect(scene(model)).toEqual(after)
  })

  it('does not report an undo the model refused: a later edit\'s failure turned editing off', async () => {
    const first = await call('edit.delete', {refs: [`e${WALL}`]})
    const after = scene(model)
    jest.spyOn(useStore.getState().editContext.backend, 'delete').mockImplementation(() => {
      throw new Error('allocation failed')
    })
    expect(await codeOf(call('edit.delete', {refs: [`e${DOOR}`]}))).toBe('rejected')
    // The first op is still the log's last, and the slice refuses to undo.
    expect(await codeOf(first.undo())).toBe('rejected')
    expect(scene(model)).toEqual(after)
  })

  it('changes nothing when a ref does not resolve, or names what cannot be edited', async () => {
    const before = scene(model)
    expect(await codeOf(call('edit.delete', {refs: [`e${WALL}`, 'e424242']}))).toBe('unresolved_refs')
    // The storey: in the tree, with a GlobalId, and no geometry of its own.
    const result = await call('edit.delete', {refs: ['e900']}).catch((error) => error)
    expect(result.code).toBe('rejected')
    expect(result.message).toMatch(/Nothing was changed/)
    expect(scene(model)).toEqual(before)
    expect(useStore.getState().canUndoEdit).toBe(false)
  })

  it('refuses a model with no edit context, and a call the user stopped', async () => {
    const before = scene(model)
    expect(await codeOf(call('edit.delete', {refs: [`e${WALL}`]}, {shouldCommit: () => false}))).toBe('rolled_back')
    useStore.getState().setEditContext(null)
    // Refused; which code says why (the describe below).
    expect(await codeOf(call('edit.delete', {refs: [`e${WALL}`]}))).toBe('not_ready')
    expect(scene(model)).toEqual(before)
  })

  it('deletes a STEP occurrence by its o ref: the one nut named, not every use of its part', async () => {
    const step = decoratedStepBatch()
    const rows = () => {
      const out = []
      forEachActiveInstance(step, (batchId) => out.push((step.instanceOccurrencePaths[batchId] ?? []).join('/')))
      return out.sort()
    }
    // What `resolveOccurrence` asks of the viewer: the rows at a path.
    const viewer = {
      getInstanceIdsForOccurrencePath(modelId, path, {includeDescendants}) {
        const ids = []
        forEachActiveInstance(step, (batchId) => {
          const at = step.instanceOccurrencePaths[batchId] ?? []
          const under = includeDescendants ? at.length >= path.length : at.length === path.length
          if (under && path.every((id, i) => at[i] === id)) {
            ids.push(batchId)
          }
        })
        return ids
      },
    }
    const state = useStore.getState()
    state.setEditContext(null)
    const rootElement = decoratedStepTree()
    useStore.setState({model: step, rootElement, viewer})
    expect(state.setEditContext(editContextFor(step, rootElement))).toEqual({ok: true})
    const result = await call('edit.delete', {refs: ['o10.11']})
    expect(result.content).toEqual({deleted: 1})
    expect(rows()).toEqual(['10/12', '20', '30'])
    expect(appliedOps(useStore.getState().editLog)[0].targets).toEqual(['o10.11'])
  })

  it('reports a backend throw once, through the alert, and turns editing off', async () => {
    jest.spyOn(useStore.getState().editContext.backend, 'delete').mockImplementation(() => {
      throw new Error('allocation failed')
    })
    expect(await codeOf(call('edit.delete', {refs: [`e${WALL}`]}))).toBe('rejected')
    const {alert, isEditInconsistent} = useStore.getState()
    expect(alert.cause.message).toBe('allocation failed')
    expect(isEditInconsistent).toBe(true)
    expect(await codeOf(call('edit.createBox', {size: [1, 1, 1], center: [0, 0, 0]}))).toBe('rejected')
  })
  describe('without an edit context, names the cause', () => {
    const errorOf = (promise) => promise.then(() => null, (error) => error)
    const deleteWall = () => errorOf(call('edit.delete', {refs: [`e${WALL}`]}))

    beforeEach(() => {
      useStore.getState().setEditContext(null)
      useStore.setState({isModelReady: true, isTempIsolationModeOn: false})
    })

    afterEach(() => {
      useStore.setState({isModelReady: false, isTempIsolationModeOn: false})
    })

    it('an isolation', async () => {
      useStore.setState({isTempIsolationModeOn: true})
      const error = await deleteWall()
      expect(error.code).toBe('rejected')
      expect(error.message).toMatch(/isolated/)
    })

    it('a load still running', async () => {
      useStore.setState({isModelReady: false})
      expect((await deleteWall()).code).toBe('not_ready')
    })

    it('a format the backend cannot edit', async () => {
      // A scene graph: no batched elements, so no context can be made.
      useStore.setState({model: {traverse: () => undefined}})
      const error = await deleteWall()
      expect(error.code).toBe('rejected')
      expect(error.message).toBe(NOT_EDITABLE_MESSAGE)
    })

    it('an editable model whose context is not in yet', async () => {
      const error = await deleteWall()
      expect(error.code).toBe('not_ready')
      expect(error.message).toMatch(/still starting/)
    })
  })
})
