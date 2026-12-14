/* eslint-disable no-magic-numbers */
import {Matrix4} from 'three'
import {forEachActiveInstance} from '../../model/batchedInstanceTables'
import {SHAPE_ID, SPACING, decoratedIfcModel, decoratedStepBatch, decoratedStepTree} from '../../model/batchedModel.fixture'
import {makeBatchedEditContext} from './batchedEditContext'
import {editedSpatialTree} from './editedTree'
import {EditDirection, applyEditOp, revertEditOp} from './editApply'
import {EditLayer, EditOpKind, makeEditOp} from './editOps'


jest.mock('@sentry/react', () => ({captureException: jest.fn()}))


const PROJECT_GID = '0aaaaaaaaaaaaaaaaaaaaa'
const STOREY_GID = '0bbbbbbbbbbbbbbbbbbbbb'
const WALL_GID = '3hm2qpxcLC2QR6PjoCX$Ma'
const DOOR_GID = '1Bd8Kc$Pr2ExS0vV8q9Zz0'
const WINDOW_GID = '2cccccccccccccccccccccc'.slice(0, 22)
const WALL = `g${WALL_GID}`
const DOOR = `g${DOOR_GID}`
const WINDOW = `g${WINDOW_GID}`
const STOREY = `g${STOREY_GID}`
const BOX = {generator: 'extrusion', profile: {type: 'rectangle', xDim: 2, yDim: 2}, depth: 2}
const MOVE_UP = new Matrix4().makeTranslation(0, 7, 0).toArray()


/**
 * The fixture model's spatial tree: a project and a storey with no geometry
 * (expressIDs 1 and 900, the largest), and its three elements.
 *
 * @return {object}
 */
function tree() {
  return {
    expressID: 1,
    GlobalId: {value: PROJECT_GID},
    children: [{
      expressID: 900,
      GlobalId: {value: STOREY_GID},
      children: [
        {expressID: 100, GlobalId: {value: WALL_GID}, children: []},
        {expressID: 200, GlobalId: {value: DOOR_GID}, children: []},
        {expressID: 300, GlobalId: {value: WINDOW_GID}, children: []},
      ],
    }],
  }
}


/**
 * @param {object} fixture `{opaque, transparent}`
 * @return {object} per element id, its live instances' `[x, y]`, sorted
 */
function placements({opaque, transparent}) {
  const out = {}
  const matrix = new Matrix4()
  for (const mesh of [opaque, transparent]) {
    forEachActiveInstance(mesh, (batchId) => {
      mesh.getMatrixAt(batchId, matrix)
      const elementId = mesh.instanceParents[batchId]
      out[elementId] = [...(out[elementId] ?? []), [matrix.elements[12], matrix.elements[13]]].sort()
    })
  }
  return out
}


/**
 * @param {string} kind
 * @param {Array<string>} [targets]
 * @param {object} [payload]
 * @return {object} a document op
 */
function docOp(kind, targets, payload) {
  return makeEditOp({kind, layer: EditLayer.DOCUMENT, targets, payload})
}


describe('session/edit/batchedEditContext', () => {
  describe('the resolver', () => {
    it('resolves a source GlobalId to its element, live while it has instances', () => {
      const {model} = decoratedIfcModel()
      const {resolver} = makeBatchedEditContext(model, {spatialTree: tree()})
      expect(resolver.resolve(WALL)).toEqual({status: 'live', target: 100})
      expect(resolver.resolve(WINDOW)).toEqual({status: 'live', target: 300})
    })

    it('proves a GlobalId the tree does not hold absent', () => {
      const {resolver} = makeBatchedEditContext(decoratedIfcModel().model, {spatialTree: tree()})
      expect(resolver.resolve('g0zzzzzzzzzzzzzzzzzzzzz'))
        .toEqual({status: 'absent', reason: 'no element with this GlobalId in the loaded model'})
    })

    it('answers unknown for a tree element with nothing in the scene', () => {
      // A storey exists, so a create must not take its GlobalId; it has no
      // instances, so a delete has nothing to act on. Neither live nor absent.
      const {resolver} = makeBatchedEditContext(decoratedIfcModel().model, {spatialTree: tree()})
      expect(resolver.resolve(STOREY)).toEqual({
        status: 'unknown',
        reason: 'this element has no geometry in the scene, so there is nothing to edit',
      })
    })

    it('answers unknown for every source ref without a spatial tree', () => {
      const {resolver} = makeBatchedEditContext(decoratedIfcModel().model)
      expect(resolver.resolve(WALL).status).toBe('unknown')
    })

    it('answers unknown for occurrence refs on an IFC model, and for scene-graph refs, which have no lookup yet', () => {
      const {resolver} = makeBatchedEditContext(decoratedIfcModel().model, {spatialTree: tree()})
      expect(resolver.resolve('o10.11'))
        .toEqual({status: 'unknown', reason: 'o refs name STEP occurrences, and this model has none'})
      expect(resolver.resolve('nRoot/Part')).toEqual({status: 'unknown', reason: 'this model has no n refs'})
    })
  })

  describe('refOf', () => {
    it('names a source element by its GlobalId and a created one by its ref', () => {
      const context = makeBatchedEditContext(decoratedIfcModel().model, {spatialTree: tree()})
      expect(context.refOf(100)).toBe(WALL)
      expect(context.refOf(900)).toBe(STOREY)
      expect(context.refOf(12345)).toBeNull()

      const create = docOp(EditOpKind.CREATE, undefined, BOX)
      applyEditOp(create, context)
      const {target} = context.resolver.resolve(create.targets[0])
      expect(context.refOf(target)).toBe(create.targets[0])
    })

    it('gives no ref to elements that share a GlobalId, and still names the rest', () => {
      // A real defect of some exporters. The resolver answers unknown for
      // the shared id, so a ref from it could only be refused.
      const shared = tree()
      shared.children[0].children[1].GlobalId = {value: WALL_GID}
      const context = makeBatchedEditContext(decoratedIfcModel().model, {spatialTree: shared})
      expect(context.refOf(100)).toBeNull()
      expect(context.refOf(200)).toBeNull()
      expect(context.refOf(300)).toBe(WINDOW)
      expect(context.resolver.resolve(WALL)).toMatchObject({status: 'unknown'})
    })

    it('answers null for every element without a spatial tree', () => {
      const context = makeBatchedEditContext(decoratedIfcModel().model)
      expect(context.refOf(100)).toBeNull()
    })
  })

  describe('ops through L1, on a real batch', () => {
    it('delete then undo is the identity on the scene', () => {
      const fixture = decoratedIfcModel()
      const context = makeBatchedEditContext(fixture.model, {spatialTree: tree()})
      const before = placements(fixture)
      const op = docOp(EditOpKind.DELETE, [WALL, WINDOW])

      const applied = applyEditOp(op, context)
      expect(applied.ok).toBe(true)
      expect(placements(fixture)).toEqual({200: [[2 * SPACING, 0]]})
      expect(context.resolver.resolve(WALL)).toEqual({status: 'absent', reason: 'element is deleted'})
      // A second delete of the same element is a refusal, not a throw.
      expect(applyEditOp(docOp(EditOpKind.DELETE, [WALL]), context)).toMatchObject({
        ok: false,
        unresolved: [{ref: WALL, reason: 'element is deleted'}],
      })

      expect(revertEditOp(applied.op, applied.undo, context)).toEqual({ok: true})
      expect(placements(fixture)).toEqual(before)
      expect(context.resolver.resolve(WALL)).toEqual({status: 'live', target: 100})
    })

    it('transform then undo is the identity, and redo moves it again', () => {
      const fixture = decoratedIfcModel()
      const context = makeBatchedEditContext(fixture.model, {spatialTree: tree()})
      const before = placements(fixture)
      const op = docOp(EditOpKind.TRANSFORM, [WALL], {matrix: MOVE_UP})

      const applied = applyEditOp(op, context)
      expect(placements(fixture)[100]).toEqual([[0, 7], [SPACING, 7]])
      revertEditOp(applied.op, applied.undo, context)
      expect(placements(fixture)).toEqual(before)
      applyEditOp(applied.op, context, EditDirection.REDO)
      expect(placements(fixture)[100]).toEqual([[0, 7], [SPACING, 7]])
    })

    it('duplicates under the minted ref, which later ops can name', () => {
      const fixture = decoratedIfcModel()
      const context = makeBatchedEditContext(fixture.model, {spatialTree: tree()})
      const duplicate = docOp(EditOpKind.DUPLICATE, [DOOR], {matrix: MOVE_UP})
      const [copyRef] = duplicate.payload.copies

      const applied = applyEditOp(duplicate, context)
      expect(applied.ok).toBe(true)
      const {target: copyId} = context.resolver.resolve(copyRef)
      // Above the storey's 900, the tree's largest id.
      expect(copyId).toBe(901)
      expect(placements(fixture)[copyId]).toEqual([[2 * SPACING, 7]])

      // A later op targets the copy by its ref.
      expect(applyEditOp(docOp(EditOpKind.TRANSFORM, [copyRef], {matrix: MOVE_UP}), context).ok).toBe(true)
      expect(placements(fixture)[copyId]).toEqual([[2 * SPACING, 14]])

      // Undo of the duplicate deletes the copy; the ref is then proven
      // absent, which is what lets a redo make it again.
      expect(revertEditOp(applied.op, applied.undo, context)).toEqual({ok: true})
      expect(placements(fixture)[copyId]).toBeUndefined()
      expect(context.resolver.resolve(copyRef)).toEqual({status: 'absent', reason: 'element is deleted'})
      expect(applyEditOp(applied.op, context, EditDirection.REDO).ok).toBe(true)
      expect(context.resolver.resolve(copyRef)).toEqual({status: 'live', target: copyId})
    })

    it('creates an extrusion, undoes it and redoes it under one ref', () => {
      const fixture = decoratedIfcModel()
      const context = makeBatchedEditContext(fixture.model, {spatialTree: tree()})
      const before = placements(fixture)
      const create = docOp(EditOpKind.CREATE, undefined, {...BOX, matrix: MOVE_UP, name: 'Plinth'})
      const [ref] = create.targets

      const applied = applyEditOp(create, context)
      expect(applied.ok).toBe(true)
      const {target: elementId} = context.resolver.resolve(ref)
      expect(placements(fixture)[elementId]).toEqual([[0, 7]])
      expect(context.backend.createdElement(elementId).props.Name).toBe('Plinth')

      revertEditOp(applied.op, applied.undo, context)
      expect(placements(fixture)).toEqual(before)
      applyEditOp(applied.op, context, EditDirection.REDO)
      expect(placements(fixture)[elementId]).toEqual([[0, 7]])
    })

    it('refuses a create under a source element\'s GlobalId, live or without geometry', () => {
      // Only an op literal can ask for this (makeEditOp mints), which is
      // what a log from someone else's link is.
      const fixture = decoratedIfcModel()
      const context = makeBatchedEditContext(fixture.model, {spatialTree: tree()})
      const before = placements(fixture)
      const literal = (target) => ({...docOp(EditOpKind.CREATE, undefined, BOX), targets: [target]})

      expect(applyEditOp(literal(WALL), context)).toMatchObject({
        ok: false, live: [{ref: WALL, reason: 'already names a live element'}],
      })
      expect(applyEditOp(literal(STOREY), context)).toMatchObject({
        ok: false, unknown: [{ref: STOREY}],
      })
      expect(placements(fixture)).toEqual(before)
    })

    it('resolves a restored source element again after a create borrowed its ref', () => {
      // Delete the wall, create under its now-absent ref, undo both: the
      // registry keeps the ref for the create's redo, and the wall is the
      // live element (codex on #2559).
      const fixture = decoratedIfcModel()
      const context = makeBatchedEditContext(fixture.model, {spatialTree: tree()})
      const before = placements(fixture)
      const del = applyEditOp(docOp(EditOpKind.DELETE, [WALL]), context)
      const create = applyEditOp({...docOp(EditOpKind.CREATE, undefined, BOX), targets: [WALL]}, context)
      expect(create.ok).toBe(true)
      const createdId = context.resolver.resolve(WALL).target
      expect(createdId).not.toBe(100)

      revertEditOp(create.op, create.undo, context)
      expect(context.resolver.resolve(WALL)).toMatchObject({status: 'absent'})
      revertEditOp(del.op, del.undo, context)
      expect(context.resolver.resolve(WALL)).toEqual({status: 'live', target: 100})
      expect(placements(fixture)).toEqual(before)

      // And forward again, under the same created element id.
      applyEditOp(del.op, context, EditDirection.REDO)
      applyEditOp(create.op, context, EditDirection.REDO)
      expect(context.resolver.resolve(WALL)).toEqual({status: 'live', target: createdId})
    })

    it('refuses what the backend cannot do, before anything changes', () => {
      const fixture = decoratedIfcModel()
      const context = makeBatchedEditContext(fixture.model, {spatialTree: tree()})
      const before = placements(fixture)

      expect(applyEditOp(docOp(EditOpKind.SET_PROPERTY, [WALL], {key: 'Name', value: 'x'}), context)).toEqual({
        ok: false,
        reason: 'properties can be set only on elements the log created, for now; nothing was changed',
      })
      expect(applyEditOp(docOp(EditOpKind.CREATE, undefined, {generator: 'openscad'}), context)).toEqual({
        ok: false,
        reason: 'unknown generator "openscad"; this model can create: extrusion; nothing was changed',
      })
      expect(placements(fixture)).toEqual(before)
    })
  })

  describe('a STEP model, by occurrence (model-edit.md §5.2)', () => {
    const stepTree = decoratedStepTree

    /**
     * @param {object} mesh the STEP batch
     * @return {object} per occurrence path key, its live rows' `[x, y]`
     */
    function stepPlacements(mesh) {
      const out = {}
      const matrix = new Matrix4()
      forEachActiveInstance(mesh, (batchId) => {
        mesh.getMatrixAt(batchId, matrix)
        const key = (mesh.instanceOccurrencePaths[batchId] ?? ['copy', mesh.instanceParents[batchId]]).join('/')
        out[key] = [...(out[key] ?? []), [matrix.elements[12], matrix.elements[13]]]
      })
      return out
    }

    /**
     * @param {object} root
     * @return {Array<string>} every node's occurrence path (or name), depth first
     */
    function treeRows(root) {
      const rows = []
      const walk = (node) => {
        rows.push(Array.isArray(node.occurrencePath) ? node.occurrencePath.join('/') : node.Name.value)
        node.children.forEach(walk)
      }
      walk(root)
      return rows
    }

    it('names each occurrence of a reused part by its own path', () => {
      const context = makeBatchedEditContext(decoratedStepBatch(), {spatialTree: stepTree()})
      const one = context.resolver.resolve('o10.11')
      const other = context.resolver.resolve('o10.12')
      expect(one.status).toBe('live')
      expect(other.status).toBe('live')
      expect(one.target).not.toBe(other.target)
      // Minted above every tree id and every row's parent, so neither can
      // be mistaken for the product both nuts share.
      expect(one.target).toBeGreaterThan(400)
      // Asked again: the same element.
      expect(context.resolver.resolve('o10.11')).toEqual(one)
      expect(context.resolver.resolve('o10')).toMatchObject({status: 'live'})
    })

    it('answers absent for a path nothing is at, unknown for one with no geometry, and absent for any g ref', () => {
      const context = makeBatchedEditContext(decoratedStepBatch(), {spatialTree: stepTree()})
      expect(context.resolver.resolve('o99'))
        .toEqual({status: 'absent', reason: 'no occurrence at this path in the loaded model'})
      expect(context.resolver.resolve('o40')).toMatchObject({status: 'unknown'})
      // STEP has no GlobalIds, so a g ref is only ever one the log made:
      // this is what lets a duplicate mint its copy's.
      expect(context.resolver.resolve(WALL))
        .toEqual({status: 'absent', reason: 'no element with this GlobalId in the loaded model'})
    })

    it('reads a trailing id as a body under the part when the path alone names nothing', () => {
      // A body that shares its part's path (pre-conway#628, or an anonymous
      // piece) is the part's path plus its geometry id, as a permalink
      // writes it (utils/occurrencePaths.js#occurrenceElementPathIds).
      const context = makeBatchedEditContext(decoratedStepBatch(), {spatialTree: stepTree()})
      const body = context.resolver.resolve(`o10.11.${SHAPE_ID}`)
      expect(body.status).toBe('live')
      expect(context.refOf(body.target)).toBe(`o10.11.${SHAPE_ID}`)
      expect(context.resolver.resolve('o10.11.12345'))
        .toEqual({status: 'absent', reason: 'no occurrence at this path in the loaded model'})
    })

    it('follows a body whose tree path is not its rows\' path, in the tree and the status (Share#2544)', () => {
      // The body row's geometry path drifted ([20, 660, SHAPE_ID]) from its
      // tree node's ([20, SHAPE_ID]): its ref resolves through its part and
      // geometry id, and the status of the tree's path has to agree.
      const mesh = decoratedStepBatch({
        placements: [[100, [10, 11]], [100, [10, 12]], [200, [20, 660, SHAPE_ID]], [300, [30]]],
      })
      const bodyTree = stepTree()
      const part = bodyTree.children.find((node) => node.expressID === 200)
      part.children = [{
        expressID: SHAPE_ID, Name: {value: 'body'}, type: 'PRODUCT', ephemeral: true,
        occurrencePath: [20, SHAPE_ID], children: [],
      }]
      const context = makeBatchedEditContext(mesh, {spatialTree: bodyTree})
      const ref = context.occurrenceRefOf([20, SHAPE_ID], SHAPE_ID)
      expect(context.resolver.resolve(ref)).toMatchObject({status: 'live'})
      expect(applyEditOp(docOp(EditOpKind.DELETE, [ref]), context).ok).toBe(true)
      expect(context.backend.occurrenceStatus([20, SHAPE_ID], SHAPE_ID)).toBe('deleted')
      expect(context.resolver.resolve(ref)).toEqual({status: 'absent', reason: 'element is deleted'})
      expect(treeRows(editedSpatialTree(context.sourceTree, context.backend))).not.toContain(`20/${SHAPE_ID}`)
    })

    it('refuses targets that overlap, an assembly and a part inside it, and changes nothing', () => {
      const mesh = decoratedStepBatch()
      const context = makeBatchedEditContext(mesh, {spatialTree: stepTree()})
      const before = stepPlacements(mesh)
      const refused = {ok: false, reason: expect.stringMatching(/^two targets overlap.*nothing was changed$/)}
      expect(applyEditOp(docOp(EditOpKind.DELETE, ['o10', 'o10.11']), context)).toEqual(refused)
      expect(applyEditOp(docOp(EditOpKind.TRANSFORM, ['o10.11', 'o10'], {matrix: MOVE_UP}), context)).toEqual(refused)
      expect(stepPlacements(mesh)).toEqual(before)
      // Siblings do not overlap.
      expect(applyEditOp(docOp(EditOpKind.DELETE, ['o10.11', 'o10.12']), context).ok).toBe(true)
    })

    it('deletes one nut and leaves the other, in the scene and the tree, and undo brings it back', () => {
      const mesh = decoratedStepBatch()
      const context = makeBatchedEditContext(mesh, {spatialTree: stepTree()})
      const before = stepPlacements(mesh)

      const applied = applyEditOp(docOp(EditOpKind.DELETE, ['o10.11']), context)
      expect(applied.ok).toBe(true)
      const {'10/11': deleted, ...rest} = before
      expect(deleted).toBeDefined()
      expect(stepPlacements(mesh)).toEqual(rest)
      expect(context.resolver.resolve('o10.11')).toEqual({status: 'absent', reason: 'element is deleted'})
      expect(context.resolver.resolve('o10.12')).toMatchObject({status: 'live'})
      expect(treeRows(editedSpatialTree(context.sourceTree, context.backend))).toEqual(['', '10', '10/12', '20', '30', '40'])

      expect(revertEditOp(applied.op, applied.undo, context)).toEqual({ok: true})
      expect(stepPlacements(mesh)).toEqual(before)
      expect(editedSpatialTree(context.sourceTree, context.backend)).toBe(context.sourceTree)
    })

    it('deletes a sub-assembly with everything in it, and what is inside reads deleted though nobody named it', () => {
      const mesh = decoratedStepBatch()
      const context = makeBatchedEditContext(mesh, {spatialTree: stepTree()})
      const before = stepPlacements(mesh)

      const applied = applyEditOp(docOp(EditOpKind.DELETE, ['o10']), context)
      expect(applied.ok).toBe(true)
      expect(Object.keys(stepPlacements(mesh)).sort()).toEqual(['20', '30'])
      expect(context.resolver.resolve('o10.12')).toEqual({status: 'absent', reason: 'element is deleted'})
      expect(context.occurrenceRefOf([10, 12])).toBeNull()
      expect(treeRows(editedSpatialTree(context.sourceTree, context.backend))).toEqual(['', '20', '30', '40'])

      revertEditOp(applied.op, applied.undo, context)
      expect(stepPlacements(mesh)).toEqual(before)
      expect(context.occurrenceRefOf([10, 12])).toBe('o10.12')
    })

    it('moves one occurrence of a reused part and no other', () => {
      const mesh = decoratedStepBatch()
      const context = makeBatchedEditContext(mesh, {spatialTree: stepTree()})
      const before = stepPlacements(mesh)

      const applied = applyEditOp(docOp(EditOpKind.TRANSFORM, ['o10.12'], {matrix: MOVE_UP}), context)
      expect(applied.ok).toBe(true)
      expect(stepPlacements(mesh)).toEqual({...before, '10/12': [[SPACING, 7]]})
      revertEditOp(applied.op, applied.undo, context)
      expect(stepPlacements(mesh)).toEqual(before)
    })

    it('duplicates an occurrence as a created element named after it', () => {
      const mesh = decoratedStepBatch()
      const context = makeBatchedEditContext(mesh, {spatialTree: stepTree()})
      const duplicate = docOp(EditOpKind.DUPLICATE, ['o10.11'], {matrix: MOVE_UP})
      const [copyRef] = duplicate.payload.copies

      expect(applyEditOp(duplicate, context).ok).toBe(true)
      const {status, target: copyId} = context.resolver.resolve(copyRef)
      expect(status).toBe('live')
      // The copy is no occurrence of the source: no path, its own parent.
      expect(stepPlacements(mesh)[`copy/${copyId}`]).toEqual([[0, 7]])
      expect(context.backend.createdElement(copyId).props).toEqual({Name: 'nut', Type: 'PRODUCT'})
      expect(context.refOf(copyId)).toBe(copyRef)
      const edited = editedSpatialTree(context.sourceTree, context.backend)
      expect(edited.children.at(-1)).toMatchObject({expressID: copyId, Name: {value: 'nut'}})
    })

    it('gives a STEP row no ref by its id, which every occurrence of its product shares', () => {
      const context = makeBatchedEditContext(decoratedStepBatch(), {spatialTree: stepTree()})
      expect(context.isOccurrenceModel).toBe(true)
      expect(context.refOf(100)).toBeNull()
      expect(context.occurrenceRefOf([10, 11])).toBe('o10.11')
      expect(context.occurrenceRefOf([10, 11], SHAPE_ID)).toBe(`o10.11.${SHAPE_ID}`)
      expect(context.occurrenceRefOf([40])).toBeNull()
      expect(context.occurrenceRefOf([])).toBeNull()
    })
  })
})
