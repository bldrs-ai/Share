import {followEditedTree} from './editedTreeFollow'
import {IFC_TREE_GLOBAL_IDS, decoratedIfcModel, decoratedIfcTree} from '../model/batchedModel.fixture'
import {makeBatchedEditContext} from '../session/edit/batchedEditContext'
import {applyEditOp, revertEditOp} from '../session/edit/editApply'
import {EditLayer, EditOpKind, makeEditOp} from '../session/edit/editOps'
import {lookupFor} from '../utils/TreeUtils'


describe('followEditedTree', () => {
  let context
  let source
  let state
  const door = `g${IFC_TREE_GLOBAL_IDS.door}`

  beforeEach(() => {
    source = decoratedIfcTree()
    context = makeBatchedEditContext(decoratedIfcModel().model, {spatialTree: source})
    state = {
      editContext: {sourceTree: source, backend: context.backend},
      editLog: [],
      rootElement: source,
      setRootElement: jest.fn((t) => {
        state.rootElement = t
      }),
      setElementTypesMap: jest.fn(),
    }
  })

  it('does nothing without an edit context', () => {
    const prev = {...state}
    expect(followEditedTree({...state, editContext: null, editLog: [1]}, prev)).toBe(false)
    expect(state.setRootElement).not.toHaveBeenCalled()
  })

  it('does nothing while the log shows nothing: the tree is the source itself', () => {
    const prev = {...state}
    expect(followEditedTree({...state, editLog: [{}]}, prev)).toBe(false)
    expect(state.setRootElement).not.toHaveBeenCalled()
  })

  it('does nothing when neither the log nor the context changed', () => {
    expect(followEditedTree(state, {...state})).toBe(false)
  })

  it('installs, relinked, an edited tree, and the source again on undo', () => {
    const prev = {...state}
    const del = applyEditOp(
      makeEditOp({kind: EditOpKind.DELETE, layer: EditLayer.DOCUMENT, targets: [door], payload: undefined}), context)
    expect(followEditedTree({...state, editLog: [1]}, prev)).toBe(true)
    const edited = state.rootElement
    expect(edited).not.toBe(source)
    expect(state.setElementTypesMap).toHaveBeenCalledTimes(1)
    expect(edited.children[0].children[0].parent).toBe(edited.children[0])
    expect(lookupFor(edited)[200]).toBeUndefined()

    revertEditOp(del.op, del.undo, context)
    expect(followEditedTree({...state, editLog: []}, {...state, editLog: [1]})).toBe(true)
    expect(state.rootElement).toBe(source)
    expect(source.children[0].children[0].parent).toBe(source.children[0])
    expect(lookupFor(source)[200]).toBe(source.children[0].children[1])
  })
})
