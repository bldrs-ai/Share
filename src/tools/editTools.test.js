/* eslint-disable no-magic-numbers */
import {Matrix4} from 'three'
import {editContextFor} from '../Components/Edit/editActions'
import {forEachActiveInstance} from '../model/batchedInstanceTables'
import {IFC_TREE_GLOBAL_IDS, decoratedIfcModel, decoratedIfcTree} from '../model/batchedModel.fixture'
import useStore from '../store/useStore'
import {createRegistry} from '../assist'
import {createEditToolProvider} from './editTools'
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
    expect(await codeOf(call('edit.delete', {refs: [`e${WALL}`]}))).toBe('rejected')
    expect(scene(model)).toEqual(before)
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
})
