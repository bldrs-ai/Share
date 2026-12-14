/* eslint-disable no-magic-numbers */
// Decorated batched models for the create-300 L0 suites (#1915), built by
// the production one-shot builder and decorated by the production
// `decorateBatchMeshes` — so a suite that deletes or pastes an instance does
// it to the tables, index and colour state a real load leaves behind, not to
// a hand-rolled double that only has the fields the suite thought of.
import {BatchedMesh, Group, Mesh} from 'three'
import {
  acceleratedRaycast,
  computeBatchedBoundsTree,
  disposeBatchedBoundsTree,
} from 'three-mesh-bvh'
import {decorateBatchMeshes} from './buildBatchedConwayModel'
import {flatMeshToBatchedModel} from './flatMeshToBatchedModel'


export const RED = {x: 1, y: 0, z: 0, w: 1}
export const GREEN = {x: 0, y: 1, z: 0, w: 1}
export const BLUE = {x: 0, y: 0, z: 1, w: 1}
export const GREY = {x: 0.8, y: 0.8, z: 0.8, w: 1}

/** Conway geometry express id of the fixture's one shape. */
export const SHAPE_ID = 999

/** X spacing between placements, wide enough that no ray is ambiguous. */
export const SPACING = 10


/**
 * @param {number} x translation in X
 * @return {Array<number>} column-major translation matrix
 */
function translateX(x) {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]
}


/** @return {object} mock Conway IfcAPI serving one unit triangle at SHAPE_ID. */
export function unitTriangleApi() {
  const verts = new Float32Array([
    0, 0, 0, 0, 0, 1,
    1, 0, 0, 0, 0, 1,
    0, 1, 0, 0, 0, 1,
  ])
  const indices = new Uint32Array([0, 1, 2])
  return {
    GetGeometry: (_modelID, id) => (id === SHAPE_ID ? {
      GetVertexData: () => id,
      GetIndexData: () => id,
      GetVertexDataSize: () => verts.length,
      GetIndexDataSize: () => indices.length,
    } : null),
    GetVertexArray: () => verts,
    GetIndexArray: () => indices,
  }
}


/**
 * One decorated opaque batch of four placements of the unit triangle, in
 * emission order (= batch id = occurrence id), each at x = id * SPACING:
 *
 *   0: product 100, path [10, 11]   1: product 100, path [10, 12]
 *   2: product 200, path [20]       3: product 300, path [30]
 *
 * STEP-shaped (occurrence paths) so the reverse path index is live. Colors
 * default to RED/RED/GREEN/BLUE; pass `colors` (e.g. all GREY) for a
 * colorless model the auto palette applies to.
 *
 * @param {object} [opts]
 * @param {Array<object>} [opts.colors] four `{x,y,z,w}` colors
 * @param {Array<Array>} [opts.placements] four `[product, occurrencePath]`,
 *   for a suite that needs other paths
 * @return {object} the decorated THREE.BatchedMesh
 */
export function decoratedStepBatch({
  colors = [RED, RED, GREEN, BLUE],
  placements = [[100, [10, 11]], [100, [10, 12]], [200, [20]], [300, [30]]],
} = {}) {
  const flatMeshes = placements.map(([expressID, occurrencePath], i) => ({
    expressID,
    geometries: [{
      geometryExpressID: SHAPE_ID,
      flatTransformation: translateX(i * SPACING),
      color: {...colors[i]},
      occurrencePath,
    }],
  }))
  const {batches} = flatMeshToBatchedModel(flatMeshes, unitTriangleApi(), 0)
  decorateBatchMeshes(batches)
  return batches[0].mesh
}


/** A half-transparent blue, which the builder puts in the blended batch. */
export const GLASS = {x: 0, y: 0, z: 1, w: 0.5}


/**
 * An IFC-shaped decorated model: no occurrence paths, each row's parent an
 * element's expressID, and the opaque / transparent split of a real load
 * (a Group of two linked batches). Placements, each the unit triangle at
 * x = its index * SPACING:
 *
 *   0: element 100 (RED)     1: element 100 (RED), its second piece
 *   2: element 200 (GREEN)   3: element 300 (GLASS, the transparent batch)
 *
 * Element 100 has two instances, as an IFC product with two representation
 * items does, so an op on it has to reach both.
 *
 * @return {object} `{model, opaque, transparent}`: the Group and its batches
 */
export function decoratedIfcModel() {
  const placements = [[100, RED], [100, RED], [200, GREEN], [300, GLASS]]
  const flatMeshes = placements.map(([expressID, color], i) => ({
    expressID,
    geometries: [{
      geometryExpressID: SHAPE_ID,
      flatTransformation: translateX(i * SPACING),
      color: {...color},
    }],
  }))
  const {batches} = flatMeshToBatchedModel(flatMeshes, unitTriangleApi(), 0)
  decorateBatchMeshes(batches)
  const model = new Group()
  for (const batch of batches) {
    model.add(batch.mesh)
  }
  return {
    model,
    opaque: batches.find((batch) => !batch.transparent).mesh,
    transparent: batches.find((batch) => batch.transparent).mesh,
  }
}


/**
 * Run `fn` with three-mesh-bvh's batched raycast + bounds trees installed on
 * the prototypes, as `ShareIfc.js` installs them in production (the Jest
 * harness mocks ShareIfc), and put the prototypes back afterwards.
 *
 * @param {Function} raycast the `BatchedMesh.prototype.raycast` to install
 * @param {Function} fn
 * @return {*} fn's result
 */
export function withBvhPrototypes(raycast, fn) {
  const original = {
    raycast: BatchedMesh.prototype.raycast,
    meshRaycast: Mesh.prototype.raycast,
    computeBoundsTree: BatchedMesh.prototype.computeBoundsTree,
    disposeBoundsTree: BatchedMesh.prototype.disposeBoundsTree,
  }
  BatchedMesh.prototype.computeBoundsTree = computeBatchedBoundsTree
  BatchedMesh.prototype.disposeBoundsTree = disposeBatchedBoundsTree
  BatchedMesh.prototype.raycast = raycast
  // The batched raycast delegates to a scratch Mesh, and only the
  // accelerated Mesh.raycast consults the bounds tree it is handed.
  Mesh.prototype.raycast = acceleratedRaycast
  try {
    return fn()
  } finally {
    BatchedMesh.prototype.raycast = original.raycast
    Mesh.prototype.raycast = original.meshRaycast
    BatchedMesh.prototype.computeBoundsTree = original.computeBoundsTree
    BatchedMesh.prototype.disposeBoundsTree = original.disposeBoundsTree
  }
}


/**
 * A spatial tree for {@link decoratedStepBatch}, as a STEP load's: every
 * row carries its occurrence path (empty at the root), and a row's
 * expressID is its product's. Product 100, a nut, is used twice in
 * assembly 50, at [10, 11] and [10, 12]; 200 and 300 are top-level
 * occurrences; 400 is an occurrence with no geometry, the largest id.
 *
 * @return {object} the tree's root
 */
export function decoratedStepTree() {
  const node = (expressID, occurrencePath, name, children = []) =>
    ({expressID, type: 'PRODUCT', Name: {value: name}, occurrencePath, children})
  return node(1, [], 'root', [
    node(50, [10], 'bolted', [node(100, [10, 11], 'nut'), node(100, [10, 12], 'nut')]),
    node(200, [20], 'plate'),
    node(300, [30], 'rod'),
    node(400, [40], 'empty'),
  ])
}


/** GlobalIds of {@link decoratedIfcTree}'s nodes. */
export const IFC_TREE_GLOBAL_IDS = Object.freeze({
  project: '0aaaaaaaaaaaaaaaaaaaaa',
  storey: '0bbbbbbbbbbbbbbbbbbbbb',
  wall: '3hm2qpxcLC2QR6PjoCX$Ma',
  door: '1Bd8Kc$Pr2ExS0vV8q9Zz0',
  window: '2ccccccccccccccccccccc',
})


/**
 * A spatial tree for {@link decoratedIfcModel}: a project and a storey with
 * no geometry (express ids 1 and 900, the largest) over its three elements
 * (100 the wall, 200 the door, 300 the glazed window).
 *
 * @return {object} the tree's root
 */
export function decoratedIfcTree() {
  const node = (expressID, globalId, children = []) => ({expressID, GlobalId: {value: globalId}, children})
  const ids = IFC_TREE_GLOBAL_IDS
  return node(1, ids.project, [
    node(900, ids.storey, [node(100, ids.wall), node(200, ids.door), node(300, ids.window)]),
  ])
}
