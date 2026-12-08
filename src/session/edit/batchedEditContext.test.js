/* eslint-disable no-magic-numbers */
import {Matrix4} from 'three'
import {forEachActiveInstance} from '../../model/batchedInstanceTables'
import {SPACING, decoratedIfcModel} from '../../model/batchedModel.fixture'
import {makeBatchedEditContext} from './batchedEditContext'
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

    it('answers unknown for STEP and scene-graph refs, which have no lookup yet', () => {
      const {resolver} = makeBatchedEditContext(decoratedIfcModel().model, {spatialTree: tree()})
      expect(resolver.resolve('o10.11')).toEqual({status: 'unknown', reason: 'this model has no o refs'})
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
})
