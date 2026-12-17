/* eslint-disable no-magic-numbers */
import {IFC_TREE_GLOBAL_IDS, decoratedIfcModel, decoratedIfcTree} from '../../model/batchedModel.fixture'
import {makeBatchedEditContext} from './batchedEditContext'
import {applyEditOp, revertEditOp} from './editApply'
import {EditLayer, EditOpKind, makeEditOp} from './editOps'
import {linkParents, lookupFor} from '../../utils/TreeUtils'
import {createdElementProperties, createdNode, editedSpatialTree} from './editedTree'


const WALL = `g${IFC_TREE_GLOBAL_IDS.wall}`
const DOOR = `g${IFC_TREE_GLOBAL_IDS.door}`
const WINDOW = `g${IFC_TREE_GLOBAL_IDS.window}`
const BOX = {generator: 'extrusion', profile: {type: 'rectangle', xDim: 2, yDim: 2}, depth: 2, name: 'Plinth'}


/**
 * @param {object} node
 * @return {Array} `[expressID, [children…]]`, the tree's shape
 */
function shape(node) {
  return [node.expressID, (node.children ?? []).map(shape)]
}


describe('session/edit/editedTree', () => {
  let context
  let source
  const apply = (kind, targets, payload) => {
    const result = applyEditOp(makeEditOp({kind, layer: EditLayer.DOCUMENT, targets, payload}), context)
    expect(result.ok).toBe(true)
    return result
  }
  const edited = () => editedSpatialTree(source, context.backend)

  beforeEach(() => {
    source = decoratedIfcTree()
    context = makeBatchedEditContext(decoratedIfcModel().model, {spatialTree: source})
  })

  it('is the source tree itself while the log shows nothing', () => {
    expect(edited()).toBe(source)
    expect(editedSpatialTree(null, context.backend)).toBeNull()
  })

  it('leaves a deleted element out, and clones only the path to it', () => {
    apply(EditOpKind.DELETE, [DOOR])
    const tree = edited()
    expect(shape(tree)).toEqual([1, [[900, [[100, []], [300, []]]]]])
    expect(tree).not.toBe(source)
    expect(tree.children[0]).not.toBe(source.children[0])
    // The siblings are the source's own nodes, and the source is untouched.
    expect(tree.children[0].children[0]).toBe(source.children[0].children[0])
    expect(shape(source)).toEqual([1, [[900, [[100, []], [200, []], [300, []]]]]])
  })

  it('puts a created element under the root, after the root\'s own children', () => {
    const {op} = apply(EditOpKind.CREATE, undefined, BOX)
    const createdId = context.resolver.resolve(op.targets[0]).target
    const tree = edited()
    expect(shape(tree)).toEqual([1, [[900, [[100, []], [200, []], [300, []]]], [createdId, []]]])
    expect(tree.children[0]).toBe(source.children[0])
    expect(tree.children[1]).toEqual({
      expressID: createdId,
      type: 'IFCBUILDINGELEMENTPROXY',
      Name: {type: 1, value: 'Plinth'},
      GlobalId: {type: 1, value: op.targets[0].slice(1)},
      children: [],
    })
  })

  it('has a derived element lookup that follows the edits (lookupFor)', () => {
    linkParents(source)
    expect(lookupFor(source)[200]).toBe(source.children[0].children[1])
    const del = apply(EditOpKind.DELETE, [DOOR])
    const afterDelete = edited()
    linkParents(afterDelete)
    expect(lookupFor(afterDelete)[200]).toBeUndefined()
    expect(lookupFor(afterDelete)[100]).toBe(source.children[0].children[0])
    const create = apply(EditOpKind.CREATE, undefined, BOX)
    const createdId = context.resolver.resolve(create.op.targets[0]).target
    const afterCreate = edited()
    linkParents(afterCreate)
    expect(lookupFor(afterCreate)[createdId]).toBe(afterCreate.children[1])
    expect(lookupFor(afterCreate)).not.toBe(lookupFor(afterDelete))
    revertEditOp(create.op, create.undo, context)
    revertEditOp(del.op, del.undo, context)
    // undo returns the source tree object: its lookup is the cached one and
    // sees the door again, once the installer relinks
    expect(edited()).toBe(source)
    linkParents(source)
    expect(lookupFor(source)[200]).toBe(source.children[0].children[1])
    expect(source.children[0].children[1].parent).toBe(source.children[0])
  })

  it('returns to the source tree when every edit is undone', () => {
    const del = apply(EditOpKind.DELETE, [WALL, WINDOW])
    const create = apply(EditOpKind.CREATE, undefined, BOX)
    expect(edited()).not.toBe(source)
    revertEditOp(create.op, create.undo, context)
    revertEditOp(del.op, del.undo, context)
    expect(edited()).toBe(source)
  })

  it('keeps the root when everything under it is deleted', () => {
    apply(EditOpKind.DELETE, [WALL, DOOR, WINDOW])
    // The storey has no geometry and was not deleted: it stays, empty.
    expect(shape(edited())).toEqual([1, [[900, []]]])
  })

  it('keeps a deleted element that still has children, as their parent', () => {
    // An element that aggregates parts: the wall holds the door here.
    const nested = decoratedIfcTree()
    const [storey] = nested.children
    const [wall, door, window] = storey.children
    wall.children = [door]
    storey.children = [wall, window]
    context = makeBatchedEditContext(decoratedIfcModel().model, {spatialTree: nested})
    source = nested

    apply(EditOpKind.DELETE, [WALL])
    expect(shape(edited())).toEqual([1, [[900, [[100, [[200, []]]], [300, []]]]]])
    apply(EditOpKind.DELETE, [DOOR])
    expect(shape(edited())).toEqual([1, [[900, [[300, []]]]]])
  })

  it('names a created node by its class when it has no name', () => {
    expect(createdNode(7, {ref: WALL, props: {}})).toMatchObject({
      expressID: 7, type: 'IFCBUILDINGELEMENTPROXY', Name: {value: 'IfcBuildingElementProxy'},
    })
    expect(createdNode(7, {ref: WALL, props: {Type: 'IfcWall', Name: 'North wall'}})).toMatchObject({
      type: 'IFCWALL', Name: {value: 'North wall'}, GlobalId: {value: IFC_TREE_GLOBAL_IDS.wall},
    })
    // Properties gets the same fields without the tree's `children`.
    expect(createdElementProperties(7, {ref: WALL, props: {}})).not.toHaveProperty('children')
  })
})
