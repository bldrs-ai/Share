/* eslint-disable no-magic-numbers */
import {Box3, BufferAttribute, Matrix4, Vector3} from 'three'
import {captureException} from '@sentry/react'
import {batchEditListenerCount, deleteBatchedInstance, modelHasPostLoadEdits} from './batchedEdit'
import {
  ElementChange,
  ElementStatus,
  createPayloadError,
  makeBatchedEditBackend,
} from './batchedEditBackend'
import {applyBatchedSelection} from './batchedHighlight'
import {forEachActiveInstance} from './batchedInstanceTables'
import {GLASS, GREEN, RED, SPACING, decoratedIfcModel, decoratedStepBatch} from './batchedModel.fixture'


jest.mock('@sentry/react', () => ({captureException: jest.fn()}))


const BOX = Object.freeze({generator: 'extrusion', profile: {type: 'rectangle', xDim: 2, yDim: 2}, depth: 2})
const MOVE_UP = new Matrix4().makeTranslation(0, 7, 0).toArray()
const WALL = 'g3hm2qpxcLC2QR6PjoCX$Ma'
const COPY = 'g1Bd8Kc$Pr2ExS0vV8q9Zz0'


/**
 * What the scene holds, without batch ids: per element, each live instance
 * as `{batch, x, y, occurrenceId, color}`, sorted. "Undo is the identity"
 * is judged on this.
 *
 * @param {object} fixture `{opaque, transparent}`
 * @return {object}
 */
function sceneState({opaque, transparent}) {
  const out = {}
  const matrix = new Matrix4()
  for (const [batch, mesh] of [['opaque', opaque], ['transparent', transparent]]) {
    forEachActiveInstance(mesh, (batchId) => {
      mesh.getMatrixAt(batchId, matrix)
      const elementId = mesh.instanceParents[batchId]
      out[elementId] = out[elementId] ?? []
      out[elementId].push({
        batch,
        x: matrix.elements[12],
        y: matrix.elements[13],
        occurrenceId: mesh.instanceOccurrenceIds[batchId],
        color: {...mesh.instanceColors[batchId]},
      })
    })
  }
  for (const list of Object.values(out)) {
    list.sort((a, b) => a.occurrenceId - b.occurrenceId)
  }
  return out
}


/**
 * @param {object} mesh
 * @return {number} live instances
 */
function liveCount(mesh) {
  let count = 0
  forEachActiveInstance(mesh, () => {
    count++
  })
  return count
}


describe('model/batchedEditBackend', () => {
  beforeEach(() => {
    captureException.mockClear()
  })

  it('refuses a model that is not a decorated batch', () => {
    expect(() => makeBatchedEditBackend({})).toThrow('not a decorated batched model')
  })

  it('costs an unedited model nothing: no index, no mint floor, no edit', () => {
    const fixture = decoratedIfcModel()
    const backend = makeBatchedEditBackend(fixture.model, {firstFreeElementId: 5000})
    expect(modelHasPostLoadEdits(fixture.model)).toBe(false)
    // One listener per batch, and dispose takes them away again.
    expect(batchEditListenerCount(fixture.opaque)).toBe(1)
    backend.dispose()
    expect(batchEditListenerCount(fixture.opaque)).toBe(0)
    expect(batchEditListenerCount(fixture.transparent)).toBe(0)
  })

  describe('delete and restore', () => {
    it('deletes every instance of the element and nothing else', () => {
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      expect(backend.elementStatus(100)).toBe(ElementStatus.LIVE)
      expect(backend.instanceCount(100)).toBe(2)

      backend.delete(100)

      expect(liveCount(fixture.opaque)).toBe(1)
      expect(liveCount(fixture.transparent)).toBe(1)
      expect(Object.keys(sceneState(fixture))).toEqual(['200', '300'])
      expect(backend.elementStatus(100)).toBe(ElementStatus.DELETED)
      expect(backend.elementStatus(200)).toBe(ElementStatus.LIVE)
      // Never in the scene, and not deleted by this backend either.
      expect(backend.elementStatus(999)).toBe(ElementStatus.NONE)
    })

    it('restores the element as it was: placement, colours, rows and occurrence ids', () => {
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      const before = sceneState(fixture)

      const snapshot = backend.capture(100)
      backend.delete(100)
      backend.restore(WALL, snapshot)

      expect(sceneState(fixture)).toEqual(before)
      expect(backend.elementStatus(100)).toBe(ElementStatus.LIVE)
    })

    it('restores a selected element in its own colour, and selected', () => {
      // The snapshot reads the restore table, not what is drawn: a delete
      // made while the element is highlighted must not bake the highlight in.
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      applyBatchedSelection(fixture.model, [200])

      const snapshot = backend.capture(200)
      expect(snapshot.instances[0].row.color).toEqual(GREEN)
      backend.delete(200)
      backend.restore(WALL, snapshot)

      expect(sceneState(fixture)[200][0].color).toEqual(GREEN)
    })

    it('reaches an element in the transparent batch', () => {
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      const before = sceneState(fixture)
      const snapshot = backend.capture(300)

      backend.delete(300)
      expect(liveCount(fixture.transparent)).toBe(0)
      backend.restore(WALL, snapshot)

      expect(sceneState(fixture)).toEqual(before)
      expect(sceneState(fixture)[300][0]).toMatchObject({batch: 'transparent', color: GLASS})
    })

    it('throws for an element with nothing live, rather than deleting nothing', () => {
      const backend = makeBatchedEditBackend(decoratedIfcModel().model)
      expect(() => backend.delete(999)).toThrow('element 999 has no live instances')
      backend.delete(200)
      expect(() => backend.delete(200)).toThrow('element 200 has no live instances')
    })

    it('follows a batch edit made by something else', () => {
      // #1913's eviction will delete through batchedEdit too; the index
      // must not keep naming an instance it removed.
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      expect(backend.instanceCount(100)).toBe(2)

      deleteBatchedInstance(fixture.opaque, 0)

      expect(backend.instanceCount(100)).toBe(1)
      backend.delete(100)
      expect(liveCount(fixture.opaque)).toBe(1)
    })
  })

  describe('transform', () => {
    it('pre-multiplies the delta onto every instance of the element', () => {
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)

      backend.transform(100, MOVE_UP)

      const state = sceneState(fixture)
      expect(state[100].map(({x, y}) => [x, y])).toEqual([[0, 7], [SPACING, 7]])
      expect(state[200][0].y).toBe(0)
    })

    it('applies the delta in the batch frame, before the placement (pre-multiplied)', () => {
      // A quarter turn about Z takes the instance at x = SPACING round to
      // y = SPACING. Post-multiplied, it would turn the triangle where it
      // stands and leave it at x = SPACING: translations alone cannot tell
      // the two apart.
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)

      backend.transform(100, new Matrix4().makeRotationZ(Math.PI / 2).toArray())

      const [, second] = sceneState(fixture)[100]
      expect(second.x).toBeCloseTo(0)
      expect(second.y).toBeCloseTo(SPACING)
    })

    it('puts a placement back by occurrence, across a delete and its undo', () => {
      // The batch ids change when the element is restored; the placement an
      // earlier transform recorded must still find its instances.
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      const before = sceneState(fixture)
      const prior = backend.getMatrix(100)
      backend.transform(100, MOVE_UP)

      // Delete three's lowest id first so the restore reuses ids in a
      // different order from the one the placement was read in.
      const snapshot = backend.capture(100)
      snapshot.instances.reverse()
      backend.delete(100)
      backend.restore(WALL, snapshot)
      backend.setMatrix(100, prior)

      expect(sceneState(fixture)).toEqual(before)
    })

    it('moves what a pick and the framing see', () => {
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      fixture.model.updateMatrixWorld(true)

      backend.transform(200, new Matrix4().makeTranslation(500, 0, 0).toArray())

      // three recomputes the whole-batch bounds the edit dropped.
      const box = new Box3().setFromObject(fixture.opaque)
      expect(box.max.x).toBeCloseTo((2 * SPACING) + 500 + 1)
    })

    it('throws when a recorded placement does not match the element', () => {
      const backend = makeBatchedEditBackend(decoratedIfcModel().model)
      const prior = backend.getMatrix(100)
      expect(() => backend.setMatrix(200, prior)).toThrow('element 200 has 1 instances, its recorded placement 2')
    })
  })

  describe('duplicate', () => {
    it('copies every instance under a new element id, offset, sharing the shape', () => {
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model, {firstFreeElementId: 5000})
      const before = sceneState(fixture)

      backend.duplicate(100, COPY, {copies: [COPY], matrix: MOVE_UP})

      const copyId = backend.createdElementId(COPY)
      // Above the tree's ids, not merely above the rows' (300).
      expect(copyId).toBe(5000)
      const state = sceneState(fixture)
      expect(state[copyId].map(({x, y, color}) => [x, y, color])).toEqual([[0, 7, RED], [SPACING, 7, RED]])
      // New occurrences, so selecting the copy does not select the source.
      const occurrenceIds = Object.values(state).flat().map(({occurrenceId}) => occurrenceId)
      expect(new Set(occurrenceIds).size).toBe(occurrenceIds.length)
      // No new shape: the copy points at the source's geometry.
      expect(fixture.opaque._geometryCount).toBe(1)
      // The source is untouched.
      expect(state[100]).toEqual(before[100])
      expect(backend.elementStatus(copyId)).toBe(ElementStatus.LIVE)
      expect(backend.createdElements().map(({elementId, ref}) => [elementId, ref])).toEqual([[copyId, COPY]])
    })

    it('gives the copy back its element id when a redo makes it again', () => {
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      backend.duplicate(200, COPY, {copies: [COPY]})
      const copyId = backend.createdElementId(COPY)

      backend.delete(copyId)
      expect(backend.elementStatus(copyId)).toBe(ElementStatus.DELETED)
      expect(backend.createdElements()).toEqual([])
      backend.duplicate(200, COPY, {copies: [COPY]})

      expect(backend.createdElementId(COPY)).toBe(copyId)
      expect(backend.elementStatus(copyId)).toBe(ElementStatus.LIVE)
    })
  })

  describe('create', () => {
    it('adds the extrusion as a new element in the opaque batch, where the payload places it', () => {
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model, {firstFreeElementId: 5000})

      backend.create(WALL, {...BOX, matrix: MOVE_UP, name: 'Plinth', ifcClass: 'IfcSlab'})

      const elementId = backend.createdElementId(WALL)
      expect(elementId).toBe(5000)
      const [instance] = sceneState(fixture)[elementId]
      expect(instance).toMatchObject({batch: 'opaque', x: 0, y: 7, color: {x: 0.8, y: 0.8, z: 0.8, w: 1}})
      expect(backend.createdElement(elementId)).toEqual({ref: WALL, props: {Name: 'Plinth', Type: 'IfcSlab'}})
      // The shape is in the batch: the box is 2 x 2 x 2 at y = 7.
      fixture.model.updateMatrixWorld(true)
      const box = new Box3().setFromObject(fixture.opaque)
      expect(box.max.y).toBeCloseTo(8)
      expect(box.getSize(new Vector3()).z).toBeCloseTo(2)
    })

    it('fills in a vertex attribute the batch carries and the generator does not', () => {
      // A batch read back from the GLB cache has a per-vertex `expressID`
      // (the artifact's primitives carry one); three refuses a geometry
      // without every attribute the batch has.
      const fixture = decoratedIfcModel()
      const batchGeometry = fixture.opaque.geometry
      const vertexCapacity = batchGeometry.getAttribute('position').count
      batchGeometry.setAttribute('expressID', new BufferAttribute(new Float32Array(vertexCapacity).fill(9), 1))
      const backend = makeBatchedEditBackend(fixture.model, {firstFreeElementId: 5000})

      backend.create(WALL, {...BOX, matrix: MOVE_UP})

      const [instance] = sceneState(fixture)[5000]
      expect(instance).toMatchObject({batch: 'opaque', y: 7})
      // The box's own vertices got zeros, not a neighbour's ids.
      const geometryId = fixture.opaque.getGeometryIdAt(fixture.opaque.instanceParents.indexOf(5000))
      const {vertexStart, vertexCount} = fixture.opaque.getGeometryRangeAt(geometryId)
      // Read off the mesh again: adding a geometry may have grown the batch into new buffers.
      const ids = fixture.opaque.geometry.getAttribute('expressID').array.slice(vertexStart, vertexStart + vertexCount)
      expect(vertexCount).toBeGreaterThan(0)
      expect([...new Set(ids)]).toEqual([0])
    })

    it('puts a see-through element in the transparent batch', () => {
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      backend.create(WALL, {...BOX, color: [1, 0, 0, 0.25]})
      const [instance] = sceneState(fixture)[backend.createdElementId(WALL)]
      expect(instance).toMatchObject({batch: 'transparent', color: {x: 1, y: 0, z: 0, w: 0.25}})
    })

    it('reuses the shape and the element id when an undone create is redone', () => {
      // three cannot give a geometry's space back, so a create that added
      // its shape again on every redo would grow the batch without bound.
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      const geometryCount = () => fixture.opaque._geometryCount
      backend.create(WALL, BOX)
      const elementId = backend.createdElementId(WALL)
      const afterFirst = geometryCount()
      expect(afterFirst).toBe(2)

      backend.delete(elementId)
      backend.create(WALL, BOX)

      expect(geometryCount()).toBe(afterFirst)
      expect(backend.createdElementId(WALL)).toBe(elementId)
      expect(sceneState(fixture)[elementId]).toHaveLength(1)
    })

    it('stores a property under any key, an Object.prototype name included', () => {
      const backend = makeBatchedEditBackend(decoratedIfcModel().model)
      backend.create(WALL, BOX)
      const elementId = backend.createdElementId(WALL)
      // Never set: an inherited `toString` is not a property of the element.
      expect(backend.getProperty(elementId, 'toString')).toBeNull()
      expect(backend.getProperty(elementId, 'constructor')).toBeNull()

      backend.setProperty(elementId, '__proto__', 'kept')
      expect(backend.getProperty(elementId, '__proto__')).toBe('kept')
      // And across a delete and its undo, and in the copy handed out.
      const snapshot = backend.capture(elementId)
      backend.delete(elementId)
      backend.restore(WALL, snapshot)
      expect(backend.getProperty(elementId, '__proto__')).toBe('kept')
      expect(Object.keys(backend.createdElement(elementId).props)).toContain('__proto__')
    })

    it('keeps a created element\'s properties across a delete and its undo', () => {
      const backend = makeBatchedEditBackend(decoratedIfcModel().model)
      backend.create(WALL, BOX)
      const elementId = backend.createdElementId(WALL)
      backend.setProperty(elementId, 'Name', 'Kerb')
      backend.setProperty(elementId, 'Type', null)
      expect(backend.getProperty(elementId, 'Type')).toBeNull()

      const snapshot = backend.capture(elementId)
      backend.delete(elementId)
      backend.restore(WALL, snapshot)

      expect(backend.createdElement(elementId).props).toEqual({Name: 'Kerb'})
      // And it is listed again: the delete took it off the list.
      expect(backend.createdElements().map((element) => element.elementId)).toEqual([elementId])
    })
  })

  describe('unsupported', () => {
    const op = (kind, payload = {}) => ({kind, payload})

    it('accepts what it can do', () => {
      const backend = makeBatchedEditBackend(decoratedIfcModel().model)
      expect(backend.unsupported(op('create', BOX), [])).toBeNull()
      expect(backend.unsupported(op('delete'), [100])).toBeNull()
      expect(backend.unsupported(op('transform', {matrix: MOVE_UP}), [100])).toBeNull()
      expect(backend.unsupported(op('duplicate', {copies: [COPY]}), [100])).toBeNull()
    })

    it.each([
      ['an unknown generator', {generator: 'openscad', code: 'cube(1);'},
        'unknown generator "openscad"; this model can create: extrusion'],
      ['a key the schema does not list', {...BOX, batchIds: [1]}, 'an extrusion payload has no batchIds'],
      ['a shape that cannot be built', {...BOX, depth: 0}, 'an extrusion needs a depth above zero'],
      ['a short matrix', {...BOX, matrix: [1, 0, 0]}, 'matrix is 16 finite numbers, column-major'],
      ['a colour out of range', {...BOX, color: [2, 0, 0, 1]}, 'color is [r, g, b, a], each from 0 to 1'],
      ['a name that is not text', {...BOX, name: 7}, 'name is a string'],
    ])('refuses a create with %s', (_name, payload, reason) => {
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      expect(createPayloadError(payload)).toBe(reason)
      expect(backend.unsupported(op('create', payload), [])).toBe(reason)
      // And the method itself would throw rather than build something else.
      expect(() => backend.create(WALL, payload)).toThrow(reason)
      expect(modelHasPostLoadEdits(fixture.model)).toBe(false)
    })

    it('refuses a see-through create in a model with no transparent batch', () => {
      const backend = makeBatchedEditBackend(decoratedStepBatch())
      expect(backend.unsupported(op('create', {...BOX, color: [1, 1, 1, 0.5]}), []))
        .toBe('this model has no transparent batch to create the element in')
      expect(backend.unsupported(op('create', BOX), [])).toBeNull()
    })

    it('allows a property edit on a created element only', () => {
      const backend = makeBatchedEditBackend(decoratedIfcModel().model)
      backend.create(WALL, BOX)
      const elementId = backend.createdElementId(WALL)
      const setName = op('setProperty', {key: 'Name', value: 'x'})
      expect(backend.unsupported(setName, [elementId])).toBeNull()
      expect(backend.unsupported(setName, [elementId, 100]))
        .toBe('properties can be set only on elements the log created, for now')
    })

    it('refuses a shape swap', () => {
      const backend = makeBatchedEditBackend(decoratedIfcModel().model)
      expect(backend.unsupported(op('setGeometry', {geometry: {}}), [100]))
        .toBe('replacing an element\'s shape is not supported yet')
    })
  })

  describe('onElementChange', () => {
    it('reports each element-level change, with the ref of a created element', () => {
      const backend = makeBatchedEditBackend(decoratedIfcModel().model, {firstFreeElementId: 5000})
      const seen = []
      const unsubscribe = backend.onElementChange((change) => seen.push(change))

      backend.transform(100, MOVE_UP)
      backend.duplicate(100, COPY, {copies: [COPY]})
      backend.delete(200)
      backend.setProperty(5000, 'Name', 'Copy')
      unsubscribe()
      backend.delete(100)

      expect(seen).toEqual([
        {kind: ElementChange.MOVED, elementId: 100, ref: null},
        {kind: ElementChange.ADDED, elementId: 5000, ref: COPY},
        {kind: ElementChange.REMOVED, elementId: 200, ref: null},
        {kind: ElementChange.CHANGED, elementId: 5000, ref: COPY},
      ])
    })

    it('reports a listener that throws and still finishes the edit', () => {
      // Throwing to L1 here would fail-stop the log over a stale panel.
      const fixture = decoratedIfcModel()
      const backend = makeBatchedEditBackend(fixture.model)
      const error = new Error('panel broke')
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined)
      const second = jest.fn()
      backend.onElementChange(() => {
        throw error
      })
      backend.onElementChange(second)

      expect(() => backend.delete(200)).not.toThrow()

      expect(backend.elementStatus(200)).toBe(ElementStatus.DELETED)
      expect(second).toHaveBeenCalledTimes(1)
      expect(captureException).toHaveBeenCalledWith(error)
      expect(consoleError).toHaveBeenCalledWith(
        '[batchedEditBackend] an element listener failed; the edit stands', error)
      consoleError.mockRestore()
    })
  })
})
