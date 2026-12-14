import {captureException} from '@sentry/react'
import {BufferAttribute, Matrix4} from 'three'
import {
  BatchEditKind,
  addBatchedGeometry,
  addBatchedInstance,
  deleteBatchedInstance,
  mintElementId,
  mintGeometryId,
  mintOccurrenceId,
  onBatchEdit,
  reserveElementIds,
  setBatchedInstanceMatrix,
} from './batchedEdit'
import {forEachActiveInstance} from './batchedInstanceTables'
import {modelBatchesOf} from './batchedModel'
import {occurrencePathKey} from '../utils/occurrencePaths'
import {extrusionError, extrusionGeometry} from './extrusionGeometry'
import {DEFAULT_COLOR} from './flatMeshToBatchedModel'


/**
 * batchedEditBackend — the op log's `EditBackend` over a batched model
 * (create-300 L2, #1917; design/new/model-edit.md §6c).
 *
 * L1 (`session/edit/editApply.js`) turns an op into calls on this object,
 * one element at a time. An **element** here is what the batch tables call
 * a parent: every live instance whose `instanceParents` row holds one id.
 * For a source IFC element that id is its expressID; for an element the
 * log made it is an id minted for this load (`batchedEdit#mintElementId`).
 * That id is the `target` the resolver hands back. It is per-load, like a
 * batch id, and never reaches an op.
 *
 * Every change goes through `batchedEdit.js`, the one mutation API, so the
 * highlight, residency, the isolation mask and the pick tree are right when
 * a method returns.
 *
 * **The contract L1 relies on** (editApply.js#EditBackend):
 *
 * - A method either does all of its work or throws, and a throw means the
 *   scene's state is unknown. Nothing here catches a `batchedEdit` error to
 *   carry on.
 * - `unsupported` is asked before anything runs,
 *   so an op this backend cannot perform is a refusal that changes nothing,
 *   not a throw.
 * - One backend object per built scene. `makeBatchedEditBackend` is called
 *   once per loaded model root; a rebuilt scene gets a new one.
 *
 * **Which formats.** The element is keyed by parent id, which names one
 * element in an IFC model. A STEP model's rows share a parent across the
 * occurrences of a part (every nut of an assembly is one product), so a
 * STEP element is an **occurrence** instead: the rows whose
 * `instanceOccurrencePaths` entry starts with one NAUO path, optionally
 * narrowed to one body's geometry id (`occurrenceElement` below;
 * model-edit.md §5.2). Each occurrence the session names gets an element
 * id minted for this load, as a created element does, so every method
 * below takes either kind and the op log never sees the difference.
 * Rows a duplicate makes are not occurrences: they carry no path and a
 * parent of their own, as in IFC.
 *
 * **Frame.** Every matrix is in the batch's own frame, the one its instance
 * matrices are in. model-edit.md §6c records that as an open decision for
 * L3, which persists them.
 */


/** What the backend's `elementStatus` answers. */
export const ElementStatus = Object.freeze({
  /** It has live instances. */
  LIVE: 'live',
  /** This backend deleted it (or it was a created element, undone). */
  DELETED: 'deleted',
  /** Nothing in the scene has this id, and nothing ever did since load. */
  NONE: 'none',
})

/** The `generator` a `create` payload may name. */
export const CreateGenerator = Object.freeze({
  EXTRUSION: 'extrusion',
})

/** The kinds of change the backend's `onElementChange` reports. */
export const ElementChange = Object.freeze({
  ADDED: 'added',
  REMOVED: 'removed',
  MOVED: 'moved',
  CHANGED: 'changed',
})

/** An instance is drawn by the blended batch when its alpha is below this. */
const OPAQUE_ALPHA = 1

const MATRIX_ELEMENTS = 16
const RGBA = 4

/** The property keys a created element starts with. */
const NAME = 'Name'
const TYPE = 'Type'

const DEFAULT_IFC_CLASS = 'IfcBuildingElementProxy'

/** The keys an extrusion payload may hold; anything else is refused. */
const EXTRUSION_KEYS = Object.freeze(['generator', 'profile', 'depth', 'matrix', 'color', 'name', 'ifcClass'])

const _matrix = new Matrix4()
const _delta = new Matrix4()


/**
 * @param {*} value
 * @return {boolean} sixteen finite numbers
 */
function isMatrixArray(value) {
  return Array.isArray(value) && value.length === MATRIX_ELEMENTS && value.every(Number.isFinite)
}


/**
 * Why a `create` payload cannot be built, or null when it can.
 *
 * Exact: a key it does not list is refused, which is the schema
 * model-edit.md §6b asked each generator to bring so the per-load key scan
 * is no longer the only gate on this payload.
 *
 * @param {object} payload
 * @return {string|null}
 */
export function createPayloadError(payload) {
  if (payload?.generator !== CreateGenerator.EXTRUSION) {
    return `unknown generator ${JSON.stringify(payload?.generator)}; this model can create: ${CreateGenerator.EXTRUSION}`
  }
  const extra = Object.keys(payload).filter((key) => !EXTRUSION_KEYS.includes(key))
  if (extra.length > 0) {
    return `an extrusion payload has no ${extra.join(', ')}`
  }
  const shapeError = extrusionError(payload)
  if (shapeError) {
    return shapeError
  }
  if (payload.matrix !== undefined && !isMatrixArray(payload.matrix)) {
    return 'matrix is 16 finite numbers, column-major'
  }
  const {color} = payload
  if (color !== undefined &&
      !(Array.isArray(color) && color.length === RGBA && color.every((c) => Number.isFinite(c) && c >= 0 && c <= 1))) {
    return 'color is [r, g, b, a], each from 0 to 1'
  }
  for (const key of ['name', 'ifcClass']) {
    if (payload[key] !== undefined && typeof payload[key] !== 'string') {
      return `${key} is a string`
    }
  }
  return null
}


/**
 * @param {object} color `{x, y, z, w}`
 * @return {object} a copy
 */
function copyColor(color) {
  return {x: color.x, y: color.y, z: color.z, w: color.w}
}


/**
 * A copy of a created element's properties with no prototype. The keys are
 * a log's (`setProperty` takes any non-empty string), so on an ordinary
 * object `__proto__` would be swallowed by the inherited setter and
 * `toString` or `constructor` would read as properties nobody set (codex on
 * #2559).
 *
 * @param {object} [props]
 * @return {object}
 */
function copyProps(props) {
  return Object.assign(Object.create(null), props)
}


/**
 * Give a generated geometry every vertex attribute its batch carries.
 *
 * three refuses a geometry that lacks one (`BatchedMesh#_validateGeometry`:
 * "All geometries must have consistent attributes"), and which attributes a
 * batch has depends on how the model reached the page: a fresh parse builds
 * position and normal, while a batch read back from the GLB cache also
 * carries what the artifact's primitives did (a per-vertex `expressID`).
 * A generator knows neither, so the missing ones are added here, zeroed.
 * Zero is safe for those: an element of a batched model is named by its
 * instance row (`instanceParents`), never by a vertex attribute.
 *
 * @param {object} geometry a BufferGeometry with at least `position`
 * @param {object} mesh the BatchedMesh it is for
 * @return {object} `geometry`
 */
function conformToBatch(geometry, mesh) {
  const vertexCount = geometry.getAttribute('position').count
  for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
    if (!geometry.hasAttribute(name)) {
      const array = new attribute.array.constructor(vertexCount * attribute.itemSize)
      geometry.setAttribute(name, new BufferAttribute(array, attribute.itemSize, attribute.normalized))
    }
  }
  return geometry
}


/**
 * Build the backend for one loaded batched model.
 *
 * @param {object} model the model root (a BatchedMesh, or the Group holding
 *   the opaque and transparent batches), decorated
 * @param {object} [options]
 * @param {number} [options.firstFreeElementId] one past the largest id the
 *   model uses for an element that has no geometry (a storey, a site). The
 *   ids minted for created elements start above it and above every row's
 *   parent, so one can never be mistaken for a source element in the tree,
 *   the selection or a permalink made this load.
 * @param {function(number): ?object} [options.describeElement] the
 *   `{Name, Type}` a copy of a source element starts with, from what the
 *   session knows of it (its tree node); without one a copy is named as a
 *   created element is
 * @return {object} an `EditBackend` (session/edit/editApply.js), plus what
 *   the session's resolver and the UI read: `elementStatus`,
 *   `createdElementId`, `createdElement(s)`, `instanceCount`,
 *   `onElementChange` and `dispose`
 * @throws {TypeError} when `model` holds no decorated batch
 */
export function makeBatchedEditBackend(model, {firstFreeElementId = 0, describeElement = null} = {}) {
  const {meshes} = modelBatchesOf(model)
  if (meshes.length === 0 || meshes.some((mesh) => !mesh.instanceParents)) {
    throw new TypeError('makeBatchedEditBackend: not a decorated batched model')
  }

  /**
   * @return {number} a fresh element id. The reservation is made here and
   *   not when the backend is built: it takes the model's mint floor, a walk
   *   of every row, which a model nobody edits should not pay.
   */
  function nextElementId() {
    reserveElementIds(model, firstFreeElementId)
    return mintElementId(model)
  }

  // element id → its live instances, `{mesh, batchId}`, in the order they
  // were added. Built at the first use, so installing a backend for a model
  // nobody edits costs nothing, then kept in step by the batch edits
  // themselves: an edit made by anything else that uses `batchedEdit` (the
  // memory half's eviction, #1913) is seen too.
  let instancesByElement = null
  // Elements this backend deleted and has not restored.
  const deleted = new Set()
  // ref → element id, for every element the log made, live or not. A created
  // ref keeps naming its element while it is deleted, as a source GlobalId
  // does, so an undo can bring it back under the same id.
  const createdIds = new Map()
  // element id → `{ref, props}` for created elements. `props` is the whole
  // truth for one: nothing in the source describes it.
  const created = new Map()
  // ref → `{mesh, geometryId, sourceGeometryId, payloadKey}`: the shape a
  // create built. A redo of an undone create builds the same payload, and
  // three cannot give a geometry's space back, so the shape is kept and
  // reused rather than added again on every redo.
  const createdShapes = new Map()
  const listeners = new Set()

  // STEP occurrences (see "Which formats" above). Path key → the live rows
  // at or below that path, built at the first occurrence lookup and kept in
  // step by the batch edits, like `instancesByElement`.
  let rowsByPrefix = null
  // mesh → batchId → the path keys the row was indexed under. A delete's
  // event does not carry the row's path (the row is cleared before it is
  // reported), so the keys to take it out of are kept here.
  const prefixesOfRow = new Map(meshes.map((mesh) => [mesh, new Map()]))
  // occurrence key ({@link occurrenceKey}) → element id, for every
  // occurrence named this load, live or deleted: an undo must find a
  // deleted one under the id it had.
  const occurrenceIds = new Map()
  // element id → `{path, geometryId}`, the other direction.
  const occurrenceOf = new Map()

  const unsubscribes = meshes.map((mesh) => onBatchEdit(mesh, ({events}) => {
    for (const event of events) {
      if (event.kind === BatchEditKind.ADD_INSTANCE) {
        if (instancesByElement !== null) {
          indexInstance(mesh, event.batchId)
        }
        if (rowsByPrefix !== null) {
          indexRowPaths(mesh, event.batchId)
        }
      } else if (event.kind === BatchEditKind.DELETE_INSTANCE) {
        if (instancesByElement !== null) {
          removeFrom(instancesByElement, event.parent, mesh, event.batchId)
        }
        if (rowsByPrefix !== null) {
          for (const key of prefixesOfRow.get(mesh).get(event.batchId) ?? []) {
            removeFrom(rowsByPrefix, key, mesh, event.batchId)
          }
          prefixesOfRow.get(mesh).delete(event.batchId)
        }
      }
    }
  }))

  /**
   * @param {Map} map key → `{mesh, batchId}` list
   * @param {*} key
   * @param {object} mesh
   * @param {number} batchId
   */
  function removeFrom(map, key, mesh, batchId) {
    const list = map.get(key)
    const at = list?.findIndex((instance) => instance.mesh === mesh && instance.batchId === batchId) ?? -1
    if (at >= 0) {
      list.splice(at, 1)
      if (list.length === 0) {
        map.delete(key)
      }
    }
  }

  /**
   * Index one row under its occurrence path and every prefix of it, so an
   * assembly's rows are found by its own path.
   *
   * @param {object} mesh
   * @param {number} batchId a live instance
   */
  function indexRowPaths(mesh, batchId) {
    const path = mesh.instanceOccurrencePaths?.[batchId]
    if (!Array.isArray(path) || path.length === 0) {
      return
    }
    const keys = []
    for (let length = 1; length <= path.length; length++) {
      const key = occurrencePathKey(path.slice(0, length))
      keys.push(key)
      const list = rowsByPrefix.get(key)
      if (list) {
        list.push({mesh, batchId})
      } else {
        rowsByPrefix.set(key, [{mesh, batchId}])
      }
    }
    prefixesOfRow.get(mesh).set(batchId, keys)
  }

  /**
   * @param {Array<number>} path
   * @param {?number} geometryId a body's geometry (solid) id, or null for
   *   every row under the path
   * @return {Array<object>} the live rows at or below `path`, a new array
   */
  function rowsAt(path, geometryId) {
    if (rowsByPrefix === null) {
      rowsByPrefix = new Map()
      for (const mesh of meshes) {
        forEachActiveInstance(mesh, (batchId) => indexRowPaths(mesh, batchId))
      }
    }
    const list = rowsByPrefix.get(occurrencePathKey(path)) ?? []
    return geometryId === null ? [...list] :
      list.filter(({mesh, batchId}) => mesh.instanceGeometryIds?.[batchId] === geometryId)
  }

  /**
   * @param {Array<number>} path
   * @param {?number} geometryId
   * @return {string} the key one occurrence element is known by. `#` cannot
   *   occur in a path key, so a path with a body and the same path without
   *   one never collide.
   */
  function occurrenceKey(path, geometryId) {
    return `${occurrencePathKey(path)}#${geometryId ?? ''}`
  }

  /**
   * Whether the rows at `path` (narrowed to one body) are live, deleted by
   * this backend, or were never there. Deleted counts the occurrence's own
   * delete and a delete of any assembly above it: a nut inside a deleted
   * sub-assembly is gone too, though nobody named it.
   *
   * @param {Array<number>} path
   * @param {?number} geometryId
   * @return {string} an {@link ElementStatus}
   */
  function statusAt(path, geometryId) {
    if (rowsAt(path, geometryId).length > 0) {
      return ElementStatus.LIVE
    }
    const isDeleted = (key) => deleted.has(occurrenceIds.get(key))
    for (let length = 1; length <= path.length; length++) {
      if (isDeleted(occurrenceKey(path.slice(0, length), null))) {
        return ElementStatus.DELETED
      }
    }
    return geometryId !== null && isDeleted(occurrenceKey(path, geometryId)) ?
      ElementStatus.DELETED : ElementStatus.NONE
  }

  /**
   * @param {object} mesh
   * @param {number} batchId a live instance
   */
  function indexInstance(mesh, batchId) {
    const elementId = mesh.instanceParents[batchId]
    const list = instancesByElement.get(elementId)
    if (list) {
      list.push({mesh, batchId})
    } else {
      instancesByElement.set(elementId, [{mesh, batchId}])
    }
  }

  /** @return {Map<number, Array<object>>} the index, built on first use */
  function index() {
    if (instancesByElement === null) {
      instancesByElement = new Map()
      for (const mesh of meshes) {
        forEachActiveInstance(mesh, (batchId) => indexInstance(mesh, batchId))
      }
    }
    return instancesByElement
  }

  /**
   * The ways one occurrence path can be read, in order, the way a permalink's
   * are (`visibilityHash.js#resolveOccurrence`): as written, then, when it
   * names nothing, as a part's path with one body's geometry id after it.
   * A body narrowed already whose path ends with its own id (a tree body
   * node, conway#628) may likewise be its part's path and that id.
   *
   * @param {Array<number>} path
   * @param {?number} geometryId
   * @return {Array<Array>} `[path, geometryId]` pairs
   */
  function readingsOf(path, geometryId) {
    const readings = [[path, geometryId]]
    const last = path[path.length - 1]
    if (path.length > 1 && (geometryId === null || geometryId === last)) {
      readings.push([path.slice(0, -1), last])
    }
    return readings
  }


  /**
   * @param {Array<number>} targets element ids
   * @return {boolean} whether any instance belongs to two of them
   */
  function overlapping(targets) {
    const seen = new Map()
    for (const elementId of new Set(targets)) {
      for (const {mesh, batchId} of instancesOf(elementId)) {
        const ids = seen.get(mesh) ?? new Set()
        if (ids.has(batchId)) {
          return true
        }
        seen.set(mesh, ids.add(batchId))
      }
    }
    return false
  }


  /**
   * @param {number} elementId
   * @return {Array<object>} its live instances
   * @throws {Error} when it has none: L1 resolved it live a moment ago, so
   *   the scene is not what the log believes
   */
  function instancesOf(elementId) {
    const occurrence = occurrenceOf.get(elementId)
    const list = occurrence ? rowsAt(occurrence.path, occurrence.geometryId) : index().get(elementId)
    if (!list || list.length === 0) {
      throw new Error(`batchedEditBackend: element ${elementId} has no live instances`)
    }
    return list
  }

  /**
   * Tell the listeners what changed. One that throws is reported and the
   * rest still run: by now the edit has happened, and failing it would
   * fail-stop the log over a stale panel (the rule `batchedEdit#commit`
   * follows for its own listeners).
   *
   * @param {string} kind an {@link ElementChange}
   * @param {number} elementId
   */
  function notify(kind, elementId) {
    for (const listener of [...listeners]) {
      try {
        listener({kind, elementId, ref: created.get(elementId)?.ref ?? null})
      } catch (err) {
        console.error('[batchedEditBackend] an element listener failed; the edit stands', err)
        captureException(err)
      }
    }
  }

  /**
   * Everything that brings one instance back, read from the batch.
   *
   * @param {object} instance `{mesh, batchId}`
   * @return {object}
   */
  function captureInstance({mesh, batchId}) {
    mesh.getMatrixAt(batchId, _matrix)
    const color = mesh.instanceColors[batchId]
    return {
      mesh,
      geometryId: mesh.getGeometryIdAt(batchId),
      matrix: _matrix.toArray(),
      row: {
        parent: mesh.instanceParents[batchId],
        occurrenceId: mesh.instanceOccurrenceIds[batchId],
        // A batch without the column (an IFC cache hit) still needs a value
        // for the row writer, which drops it again.
        geometryId: mesh.instanceGeometryIds?.[batchId] ?? 0,
        occurrencePath: mesh.instanceOccurrencePaths?.[batchId] ?? null,
        // `instanceColors` is the table the highlight restores from, so it
        // holds the instance's own colour even while it is drawn selected.
        color: copyColor(color),
        sourceColor: copyColor(mesh.instanceSourceColors?.[batchId] ?? color),
      },
    }
  }

  /**
   * @param {boolean} transparent
   * @return {object|undefined} the batch that draws such an instance
   */
  function batchFor(transparent) {
    return meshes.find((mesh) => Boolean(mesh.material?.transparent) === transparent)
  }

  /**
   * @param {object} payload a create payload
   * @return {object} `{x, y, z, w}`
   */
  function colorOf(payload) {
    if (!payload.color) {
      // The grey the builder gives a product with no presentation data.
      return copyColor(DEFAULT_COLOR)
    }
    const [x, y, z, w] = payload.color
    return {x, y, z, w}
  }

  /**
   * The batch and shape for a create, building the shape unless this ref
   * built the same payload before.
   *
   * @param {string} ref
   * @param {object} payload
   * @return {object} `{mesh, geometryId, sourceGeometryId}`
   */
  function shapeFor(ref, payload) {
    const payloadKey = JSON.stringify([payload.profile, payload.depth, colorOf(payload).w < OPAQUE_ALPHA])
    const kept = createdShapes.get(ref)
    if (kept?.payloadKey === payloadKey) {
      return kept
    }
    const mesh = batchFor(colorOf(payload).w < OPAQUE_ALPHA)
    const geometry = conformToBatch(extrusionGeometry(payload), mesh)
    const geometryId = addBatchedGeometry(mesh, geometry)
    geometry.dispose()
    const shape = {mesh, geometryId, sourceGeometryId: mintGeometryId(model), payloadKey}
    createdShapes.set(ref, shape)
    return shape
  }

  /**
   * @param {number} elementId
   * @return {object} a created element's record
   * @throws {Error} for a source element, whose properties this backend
   *   cannot read (`unsupported` refuses those ops first)
   */
  function createdRecord(elementId) {
    const record = created.get(elementId)
    if (!record) {
      throw new Error(`batchedEditBackend: element ${elementId} is not one the log created`)
    }
    return record
  }

  return {
    // ---- EditBackend ----

    create(ref, payload) {
      const error = createPayloadError(payload)
      if (error) {
        throw new TypeError(`batchedEditBackend: ${error}`)
      }
      const {mesh, geometryId, sourceGeometryId} = shapeFor(ref, payload)
      // The same element id on a redo, so anything that named the element
      // this load (the selection, a panel) names it again.
      const elementId = createdIds.get(ref) ?? nextElementId()
      const color = colorOf(payload)
      _matrix.identity()
      if (payload.matrix) {
        _matrix.fromArray(payload.matrix)
      }
      addBatchedInstance(mesh, geometryId, {
        parent: elementId,
        occurrenceId: mintOccurrenceId(model),
        geometryId: sourceGeometryId,
        occurrencePath: null,
        color,
        sourceColor: color,
      }, _matrix)
      createdIds.set(ref, elementId)
      const ifcClass = payload.ifcClass ?? DEFAULT_IFC_CLASS
      created.set(elementId, {ref, props: copyProps({[NAME]: payload.name ?? ifcClass, [TYPE]: ifcClass})})
      deleted.delete(elementId)
      notify(ElementChange.ADDED, elementId)
    },

    delete(elementId) {
      // A copy: each delete removes its instance from the indexed list.
      for (const {mesh, batchId} of [...instancesOf(elementId)]) {
        deleteBatchedInstance(mesh, batchId)
      }
      deleted.add(elementId)
      notify(ElementChange.REMOVED, elementId)
    },

    capture(elementId) {
      const record = created.get(elementId)
      return {
        elementId,
        instances: instancesOf(elementId).map(captureInstance),
        created: record ? {ref: record.ref, props: copyProps(record.props)} : null,
      }
    },

    restore(ref, snapshot) {
      const {elementId} = snapshot
      for (const {mesh, geometryId, matrix, row} of snapshot.instances) {
        // The row as it was, occurrence id included: it is the same element
        // again, and the mint never hands a retired id to anything else. The
        // batch id is whatever three gives; nothing kept it.
        addBatchedInstance(mesh, geometryId, row, _matrix.fromArray(matrix))
      }
      if (snapshot.created) {
        created.set(elementId, {ref: snapshot.created.ref, props: copyProps(snapshot.created.props)})
        createdIds.set(ref, elementId)
      }
      deleted.delete(elementId)
      notify(ElementChange.ADDED, elementId)
    },

    duplicate(elementId, copyRef, payload) {
      const copyId = createdIds.get(copyRef) ?? nextElementId()
      _delta.identity()
      if (payload.matrix) {
        _delta.fromArray(payload.matrix)
      }
      // A copy of the list: a copy of an element into its own batch joins
      // no list but its own, but the source's must not be walked while the
      // index changes under it.
      for (const instance of [...instancesOf(elementId)]) {
        const {mesh, geometryId, matrix, row} = captureInstance(instance)
        addBatchedInstance(mesh, geometryId, {
          ...row,
          parent: copyId,
          occurrenceId: mintOccurrenceId(model),
          // `row.geometryId` rides along: the shape's own source id, so
          // export writes the shape once (model-edit.md §6.2).
          occurrencePath: null,
        }, _matrix.fromArray(matrix).premultiply(_delta))
      }
      createdIds.set(copyRef, copyId)
      const source = created.get(elementId)
      created.set(copyId, {ref: copyRef, props: copyProps(source ? source.props : describeElement?.(elementId))})
      deleted.delete(copyId)
      notify(ElementChange.ADDED, copyId)
    },

    transform(elementId, matrix) {
      _delta.fromArray(matrix)
      for (const {mesh, batchId} of instancesOf(elementId)) {
        mesh.getMatrixAt(batchId, _matrix)
        setBatchedInstanceMatrix(mesh, batchId, _matrix.premultiply(_delta))
      }
      notify(ElementChange.MOVED, elementId)
    },

    /**
     * An element's placement: one matrix per instance, keyed by the row's
     * occurrence id, which a delete and its undo keep while the batch id
     * changes. L1 hands it back to `setMatrix` and never looks inside.
     *
     * @param {number} elementId
     * @return {Array<Array>} `[occurrenceId, matrix]` pairs
     */
    getMatrix(elementId) {
      return instancesOf(elementId).map(({mesh, batchId}) => {
        mesh.getMatrixAt(batchId, _matrix)
        return [mesh.instanceOccurrenceIds[batchId], _matrix.toArray()]
      })
    },

    setMatrix(elementId, placements) {
      const byOccurrence = new Map(placements)
      const instances = instancesOf(elementId)
      if (instances.length !== byOccurrence.size) {
        throw new Error(`batchedEditBackend: element ${elementId} has ${instances.length} instances, ` +
          `its recorded placement ${byOccurrence.size}`)
      }
      for (const {mesh, batchId} of instances) {
        const matrix = byOccurrence.get(mesh.instanceOccurrenceIds[batchId])
        if (!matrix) {
          throw new Error(`batchedEditBackend: element ${elementId} has an instance its recorded placement does not name`)
        }
        setBatchedInstanceMatrix(mesh, batchId, _matrix.fromArray(matrix))
      }
      notify(ElementChange.MOVED, elementId)
    },

    getProperty(elementId, key) {
      return createdRecord(elementId).props[key] ?? null
    },

    setProperty(elementId, key, value) {
      const {props} = createdRecord(elementId)
      if (value === null) {
        delete props[key]
      } else {
        props[key] = value
      }
      notify(ElementChange.CHANGED, elementId)
    },

    getGeometry() {
      throw new Error('batchedEditBackend: setGeometry is not supported yet')
    },

    setGeometry() {
      throw new Error('batchedEditBackend: setGeometry is not supported yet')
    },

    /**
     * Why this backend cannot perform an op, or null when it can. L1 asks
     * after the refs resolve and before the first call
     * (editApply.js#applyEditOp), so the answer is a refusal that changes
     * nothing.
     *
     * @param {object} op a canonical op
     * @param {Array<number>} targets the element ids its live refs resolved to
     * @return {string|null}
     */
    unsupported(op, targets) {
      switch (op.kind) {
        case 'create': {
          const error = createPayloadError(op.payload)
          if (error) {
            return error
          }
          const transparent = colorOf(op.payload).w < OPAQUE_ALPHA
          return batchFor(transparent) ? null :
            `this model has no ${transparent ? 'transparent' : 'opaque'} batch to create the element in`
        }
        case 'setProperty':
          // A source element's properties live in the engine, which this
          // backend cannot read, so it could not record what an undo puts
          // back. Named as a follow-up in model-edit.md §6c.
          return targets.every((elementId) => created.has(elementId)) ? null :
            'properties can be set only on elements the log created, for now'
        case 'setGeometry':
          return 'replacing an element\'s shape is not supported yet'
        default:
          // A STEP assembly and one of its parts name the same rows. Run one
          // after the other, a delete would find the part already gone and
          // throw mid-op, and a move would move it twice: refuse before
          // anything changes (the Edit menu keeps only the assembly).
          return overlapping(targets) ?
            'two targets overlap: name an assembly or a part inside it, not both' : null
      }
    },

    // ---- what the resolver and the UI read ----

    /**
     * @param {number} elementId
     * @return {string} an {@link ElementStatus}
     */
    elementStatus(elementId) {
      const occurrence = occurrenceOf.get(elementId)
      if (occurrence) {
        return statusAt(occurrence.path, occurrence.geometryId)
      }
      if ((index().get(elementId)?.length ?? 0) > 0) {
        return ElementStatus.LIVE
      }
      return deleted.has(elementId) ? ElementStatus.DELETED : ElementStatus.NONE
    },

    /**
     * @param {string} ref
     * @return {number|undefined} the element id of an element the log made
     *   under this ref, live or deleted
     */
    createdElementId(ref) {
      return createdIds.get(ref)
    },

    /**
     * @param {number} elementId
     * @return {object|null} `{ref, props}` of a created element (a copy),
     *   or null for a source element
     */
    createdElement(elementId) {
      const record = created.get(elementId)
      return record ? {ref: record.ref, props: copyProps(record.props)} : null
    },

    /** @return {Array<object>} `{elementId, ref, props}` of every live created element */
    createdElements() {
      const out = []
      for (const [elementId, record] of created) {
        if (!deleted.has(elementId)) {
          out.push({elementId, ref: record.ref, props: copyProps(record.props)})
        }
      }
      return out
    },

    /**
     * @param {number} elementId
     * @return {number} how many live instances it has
     */
    instanceCount(elementId) {
      const occurrence = occurrenceOf.get(elementId)
      return occurrence ? rowsAt(occurrence.path, occurrence.geometryId).length : (index().get(elementId)?.length ?? 0)
    },

    /**
     * The element a STEP occurrence ref's ids name (`o` refs,
     * model-edit.md §5.2), minting its id the first time it is named.
     *
     * The ids are a NAUO path, read two ways, as the permalink's
     * (utils/occurrencePaths.js#occurrenceElementPathIds) are: first as a
     * path whose rows are the element (an assembly, a part, or a body that
     * ends its path with its own id, conway#628); then, when that names
     * nothing, as a part's path with one body's geometry id after it.
     *
     * Only an occurrence with live rows gets an id. One named before keeps
     * its id while it is deleted, so an undo puts it back under the same
     * one.
     *
     * @param {Array<number>} ids the ref's ids, root→leaf below the file
     * @return {?number} its element id, or null when no rows are or were
     *   there for this backend to act on
     */
    occurrenceElement(ids) {
      if (!Array.isArray(ids) || ids.length === 0) {
        return null
      }
      for (const [path, geometryId] of readingsOf(ids, null)) {
        const key = occurrenceKey(path, geometryId)
        let elementId = occurrenceIds.get(key)
        if (elementId === undefined && rowsAt(path, geometryId).length > 0) {
          elementId = nextElementId()
          occurrenceIds.set(key, elementId)
          occurrenceOf.set(elementId, {path: [...path], geometryId})
        }
        if (elementId !== undefined) {
          return elementId
        }
      }
      return null
    },

    /**
     * @param {number} elementId
     * @return {?object} `{path, geometryId}` (copies) when the id is an
     *   occurrence's, else null
     */
    occurrenceOf(elementId) {
      const occurrence = occurrenceOf.get(elementId)
      return occurrence ? {path: [...occurrence.path], geometryId: occurrence.geometryId} : null
    },

    /**
     * {@link ElementStatus} of the rows at an occurrence path, whether or
     * not anything has named it: what the tree asks of each STEP node
     * (session/edit/editedTree.js).
     *
     * @param {Array<number>} path
     * @param {?number} [geometryId] narrow to one body
     * @return {string}
     */
    occurrenceStatus(path, geometryId = null) {
      if (!Array.isArray(path) || path.length === 0) {
        return ElementStatus.NONE
      }
      // The first reading that names something, as `occurrenceElement`
      // takes the first that names rows: a body's tree path ([20, 327]) can
      // differ from its rows' ([20, 660, 327], Share#2544), and then its ref
      // and its delete are keyed by its part and geometry id ([20] # 327).
      for (const [readPath, readGeometryId] of readingsOf(path, geometryId)) {
        const status = statusAt(readPath, readGeometryId)
        if (status !== ElementStatus.NONE) {
          return status
        }
      }
      return ElementStatus.NONE
    },

    /**
     * Be told after each element-level change: `{kind, elementId, ref}`,
     * `kind` an {@link ElementChange} and `ref` the element's ref when the
     * log created it. This is what keeps product-level state in step (the
     * isolator's product list, the selection store, the tree), which the
     * batch's own listeners cannot see (model-edit.md §6.4).
     *
     * @param {function(object): void} listener
     * @return {function(): void} unsubscribe
     */
    onElementChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    /** Stop following the batches' edits. The model is going away. */
    dispose() {
      for (const unsubscribe of unsubscribes) {
        unsubscribe()
      }
      listeners.clear()
    },
  }
}
