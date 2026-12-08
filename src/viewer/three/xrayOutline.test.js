import {
  BatchedMesh, BoxGeometry, BufferAttribute, BufferGeometry, Matrix4, MeshLambertMaterial, PerspectiveCamera,
} from 'three'
import {setBatchedInstanceMatrix} from '../../model/batchedEdit'
import {addGeometryRanges} from '../../model/batchedGeometryRanges'
import {decoratedStepBatch} from '../../model/batchedModel.fixture'
import XrayOutline, {
  HIDDEN_OPACITY, LINE_WIDTH_CSS_PX, OUTLINE_SEGMENT_BUDGET, OUTLINE_TRIANGLE_BUDGET,
  geometryEdges, instanceEdges, outlineSegments, uncachedTriangles,
} from './xrayOutline'


/* eslint-disable no-magic-numbers */


// A box's feature edges: its 12 sides, each a pair of points (6 floats).
const BOX_EDGE_FLOATS = 12 * 6
// A flat quad's: its 4 sides (the diagonal joins coplanar faces), and a
// boundary edge has one face, which EdgesGeometry keeps.
const QUAD_EDGE_FLOATS = 4 * 6


/**
 * @param {Float32Array} edges segment pairs, as geometryEdges gives them
 * @return {Array<Array<number>>} each endpoint as [x, y, z]
 */
function endpoints(edges) {
  const points = []
  for (let i = 0; i < edges.length; i += 3) {
    points.push([edges[i], edges[i + 1], edges[i + 2]])
  }
  return points
}


/**
 * The quad's edges are the quad's, not four sides of another shape: every
 * endpoint in z = 0 and inside the unit square. The batch's index is
 * absolute (three's BatchedMesh offsets a geometry's indices by its vertex
 * start), so an extraction that read it as relative to the geometry's own
 * vertices would take the box's first four (BoxGeometry's +x face, at
 * x = 0.5 and z = ±0.5): another coplanar quad with exactly 4 sides, which
 * the length alone can't tell from this one. The z separates them.
 *
 * @param {Float32Array} edges
 */
function expectQuadEdges(edges) {
  expect(edges).toHaveLength(QUAD_EDGE_FLOATS)
  for (const [x, y, z] of endpoints(edges)) {
    expect(z).toBe(0)
    expect(x).toBeGreaterThanOrEqual(0)
    expect(x).toBeLessThanOrEqual(1)
    expect(y).toBeGreaterThanOrEqual(0)
    expect(y).toBeLessThanOrEqual(1)
  }
  // All four corners, so it is the whole quad and not a degenerate part.
  const corners = new Set(endpoints(edges).map((point) => point.join(',')))
  expect(corners).toEqual(new Set(['0,0,0', '1,0,0', '1,1,0', '0,1,0']))
}


/**
 * The box's edges are the unit box's: every endpoint a corner (each
 * coordinate ±0.5), and all 8 corners present.
 *
 * @param {Float32Array} edges
 */
function expectBoxEdges(edges) {
  expect(edges).toHaveLength(BOX_EDGE_FLOATS)
  for (const point of endpoints(edges)) {
    for (const c of point) {
      expect(Math.abs(c)).toBe(0.5)
    }
  }
  expect(new Set(endpoints(edges).map((point) => point.join(','))).size).toBe(8)
}


/**
 * @param {number} [instances]
 * @return {object} a BatchedMesh of `instances` unit boxes, one geometry
 */
function makeBatch(instances = 3) {
  const batch = new BatchedMesh(instances, 1024, 2048, new MeshLambertMaterial())
  const geometryId = batch.addGeometry(new BoxGeometry())
  for (let i = 0; i < instances; i++) {
    batch.addInstance(geometryId)
  }
  return batch
}


/** @return {object} a unit box, positions and index only */
function boxShape() {
  const box = new BoxGeometry()
  const shape = new BufferGeometry()
  shape.setAttribute('position', box.getAttribute('position'))
  shape.setIndex(box.getIndex())
  return shape
}


/**
 * A flat unit quad in z = 0, two triangles. Its vertices and index follow
 * the layout of each BoxGeometry face (corners in the order top-left,
 * top-right, bottom-left, bottom-right; triangles 0 2 1 and 2 3 1), so an
 * extraction that read its index against the box's first vertices would get
 * the box's +x face as a clean 4-sided quad (expectQuadEdges).
 *
 * @return {object}
 */
function quadShape() {
  const shape = new BufferGeometry()
  shape.setAttribute('position', new BufferAttribute(new Float32Array([
    0, 1, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0,
  ]), 3))
  shape.setIndex(new BufferAttribute(new Uint32Array([0, 2, 1, 2, 3, 1]), 1))
  return shape
}


/**
 * @param {number} instances
 * @return {object} a BatchedMesh of `instances` placements of one quad
 */
function makeQuadBatch(instances) {
  const batch = new BatchedMesh(instances, 4, 6, new MeshLambertMaterial())
  const geometryId = batch.addGeometry(quadShape())
  for (let i = 0; i < instances; i++) {
    batch.addInstance(geometryId)
  }
  return batch
}


/** @return {object} a renderer stand-in that records what it renders */
function makeRenderer() {
  const renders = []
  return {
    renders,
    autoClear: true,
    shadowMap: {autoUpdate: true},
    getPixelRatio: () => 2,
    setRenderTarget(target) {
      this.target = target
    },
    render(scene, camera) {
      renders.push({scene, camera, target: this.target, autoClear: this.autoClear})
    },
  }
}


describe('viewer/three/xrayOutline', () => {
  it('extracts a geometry\'s feature edges once, from its own index range', () => {
    const batch = makeBatch()
    const edges = geometryEdges(batch, 0)
    // A box's 12 sides, not its 18 triangle diagonals and sides: the
    // diagonals lie between coplanar faces, under the threshold.
    expect(edges).toHaveLength(BOX_EDGE_FLOATS)
    expect(geometryEdges(batch, 0)).toBe(edges)
    expect(uncachedTriangles([{mesh: batch, ids: [0, 1, 2]}])).toBe(0)
  })

  // The whole batch index would give both geometries 16 sides.
  it('takes each geometry\'s edges from its own index range, in a batch of two', () => {
    const batch = new BatchedMesh(2, 64, 64, new MeshLambertMaterial())
    const box = batch.addGeometry(boxShape())
    const quad = batch.addGeometry(quadShape())
    batch.addInstance(box)
    batch.addInstance(quad)
    expectBoxEdges(geometryEdges(batch, box))
    expectQuadEdges(geometryEdges(batch, quad))
    expect(outlineSegments([{mesh: batch, ids: [0, 1]}])).toBe(12 + 4)
  })

  // A collapsed artifact's batch (glb-export-premium.md §1.1d): one upload,
  // each element a range of it registered as its own geometry id.
  it('takes each range\'s edges from its own slice, in a collapsed range batch', () => {
    const box = boxShape()
    const quad = quadShape()
    const boxVertices = box.getAttribute('position').count
    const boxIndices = box.getIndex().count
    const positions = new Float32Array((boxVertices + 4) * 3)
    positions.set(box.getAttribute('position').array, 0)
    positions.set(quad.getAttribute('position').array, boxVertices * 3)
    const indices = new Uint32Array(boxIndices + 6)
    indices.set(box.getIndex().array, 0)
    quad.getIndex().array.forEach((v, i) => {
      indices[boxIndices + i] = v + boxVertices
    })
    const merged = new BufferGeometry()
    merged.setAttribute('position', new BufferAttribute(positions, 3))
    merged.setIndex(new BufferAttribute(indices, 1))
    const batch = new BatchedMesh(2, boxVertices + 4, boxIndices + 6, new MeshLambertMaterial())
    const ids = addGeometryRanges(batch, merged, [
      {vertexStart: 0, vertexCount: boxVertices, indexStart: 0, indexCount: boxIndices},
      {vertexStart: boxVertices, vertexCount: 4, indexStart: boxIndices, indexCount: 6},
    ])
    expect(ids).toHaveLength(2)
    expectBoxEdges(geometryEdges(batch, ids[0]))
    expectQuadEdges(geometryEdges(batch, ids[1]))
  })

  it('counts a geometry\'s triangles once while its edges are not memoised', () => {
    const batch = makeBatch()
    // 12 triangles, however many instances share the geometry.
    expect(uncachedTriangles([{mesh: batch, ids: [0, 1, 2]}])).toBe(12)
  })

  it('places each instance\'s edges by its instance matrix', () => {
    const batch = makeBatch(2)
    batch.setMatrixAt(1, new Matrix4().makeTranslation(10, 0, 0))
    const local = geometryEdges(batch, 0)
    const placed = instanceEdges(batch, [1])
    expect(placed).toHaveLength(local.length)
    for (let i = 0; i < local.length; i += 3) {
      expect(placed[i]).toBeCloseTo(local[i] + 10)
      expect(placed[i + 1]).toBeCloseTo(local[i + 1])
      expect(placed[i + 2]).toBeCloseTo(local[i + 2])
    }
    expect(instanceEdges(batch, [0, 1])).toHaveLength(2 * local.length)
  })

  it('draws the edges twice into the target, through everything and then depth-tested, in the hover colour', () => {
    const batch = makeBatch(2)
    const outline = new XrayOutline()
    const renderer = makeRenderer()
    const camera = new PerspectiveCamera()
    const target = {width: 400, height: 300}
    expect(outline.draw(renderer, camera, target, [{mesh: batch, ids: [1]}], {r: 1, g: 0.5, b: 0})).toBe(true)
    expect(renderer.renders).toHaveLength(1)
    expect(renderer.renders[0].target).toBe(target)
    // Drawn over the restored frame, never clearing it; put back after.
    expect(renderer.renders[0].autoClear).toBe(false)
    expect(renderer.autoClear).toBe(true)
    expect(renderer.shadowMap.autoUpdate).toBe(true)
    const [hidden, visible] = outline.scene.children
    expect(hidden.material.depthTest).toBe(false)
    expect(hidden.material.opacity).toBe(HIDDEN_OPACITY)
    expect(visible.material.depthTest).toBe(true)
    expect(visible.renderOrder).toBeGreaterThan(hidden.renderOrder)
    expect(visible.material.color.toArray()).toEqual([1, 0.5, 0])
    // CSS pixels at the renderer's pixel ratio, in the target's pixels.
    expect(visible.material.linewidth).toBe(LINE_WIDTH_CSS_PX * 2)
    expect(visible.material.resolution.toArray()).toEqual([400, 300])
    outline.dispose()
  })

  it('rebuilds its lines only when the hover names other instances', () => {
    const batch = makeBatch(3)
    const outline = new XrayOutline()
    const renderer = makeRenderer()
    const camera = new PerspectiveCamera()
    const target = {width: 4, height: 4}
    outline.draw(renderer, camera, target, [{mesh: batch, ids: [0]}], {r: 1, g: 0, b: 0})
    const first = outline.entries[0].geometry
    outline.draw(renderer, camera, target, [{mesh: batch, ids: [0]}], {r: 1, g: 0, b: 0})
    expect(outline.entries[0].geometry).toBe(first)
    outline.draw(renderer, camera, target, [{mesh: batch, ids: [0, 2]}], {r: 1, g: 0, b: 0})
    expect(outline.entries[0].geometry).not.toBe(first)
    expect(outline.scene.children).toHaveLength(2)
    outline.dispose()
    expect(outline.scene.children).toHaveLength(0)
  })

  it('re-places its lines for a row previewed again after an edit moved its instance', () => {
    const mesh = decoratedStepBatch()
    const outline = new XrayOutline()
    const renderer = makeRenderer()
    const camera = new PerspectiveCamera()
    const target = {width: 4, height: 4}
    const live = [{mesh, ids: [0]}]
    const positionsOf = () => Array.from(outline.entries[0].geometry.getAttribute('instanceStart').data.array)
    outline.draw(renderer, camera, target, live, {r: 1, g: 0, b: 0})
    const before = positionsOf()
    // The preview ends and the same row is hovered again after the edit.
    setBatchedInstanceMatrix(mesh, 0, new Matrix4().makeTranslation(500, 0, 0))
    outline.draw(renderer, camera, target, live, {r: 1, g: 0, b: 0})
    const after = positionsOf()
    expect(after).toHaveLength(before.length)
    // Every point moved by the edit's translation (x is each point's first float).
    expect(after[0] - before[0]).toBeCloseTo(500)
    outline.dispose()
  })

  it('declines, drawing nothing, past its triangle budget', () => {
    const batch = makeBatch(1)
    const outline = new XrayOutline()
    const renderer = makeRenderer()
    const live = [{mesh: batch, ids: [0]}]
    // A geometry's triangles are counted from its range, so fake a big one.
    const info = batch._geometryInfo[0]
    const count = info.count
    info.count = (OUTLINE_TRIANGLE_BUDGET + 1) * 3
    expect(outline.draw(renderer, new PerspectiveCamera(), {width: 4, height: 4}, live, {r: 1, g: 0, b: 0}))
      .toBe(false)
    expect(renderer.renders).toHaveLength(0)
    info.count = count
    // A decline is remembered for its hover (a range only changes through an
    // edit, which bumps the key's revision); the hover coming off forgets it.
    outline.release()
    expect(outline.draw(renderer, new PerspectiveCamera(), {width: 4, height: 4}, live, {r: 1, g: 0, b: 0}))
      .toBe(true)
    outline.dispose()
  })

  // A Type group of many placements of one small geometry: few triangles,
  // but the lines copy its edges once per instance.
  it('declines past its segment budget, and draws under it', () => {
    const quadSegments = 4
    const over = Math.floor(OUTLINE_SEGMENT_BUDGET / quadSegments) + 1
    const batch = makeQuadBatch(over)
    const all = Array.from({length: over}, (_, i) => i)
    const outline = new XrayOutline()
    const renderer = makeRenderer()
    const camera = new PerspectiveCamera()
    const target = {width: 4, height: 4}
    expect(uncachedTriangles([{mesh: batch, ids: all}])).toBeLessThan(OUTLINE_TRIANGLE_BUDGET)
    expect(outline.draw(renderer, camera, target, [{mesh: batch, ids: all}], {r: 1, g: 0, b: 0})).toBe(false)
    expect(renderer.renders).toHaveLength(0)
    expect(outline.entries).toHaveLength(0)
    // Remembered: the same hover next frame neither rebuilds nor draws.
    expect(outline.draw(renderer, camera, target, [{mesh: batch, ids: all}], {r: 1, g: 0, b: 0})).toBe(false)
    expect(outline.rebuilds).toBe(0)
    const under = all.slice(0, over - 1)
    expect(outline.draw(renderer, camera, target, [{mesh: batch, ids: under}], {r: 1, g: 0, b: 0})).toBe(true)
    expect(renderer.renders).toHaveLength(1)
    expect(outline.entries[0].geometry.getAttribute('instanceStart').count).toBe(OUTLINE_SEGMENT_BUDGET)
    outline.dispose()
  })

  it('does not rebuild an unchanged hover across frames, and rebuilds when its drawn instances change', () => {
    const batch = makeBatch(3)
    const outline = new XrayOutline()
    const renderer = makeRenderer()
    const camera = new PerspectiveCamera()
    const target = {width: 4, height: 4}
    // A fresh array each frame, as the overlay resolves and filters the
    // hover each frame.
    for (let frame = 0; frame < 5; frame++) {
      outline.draw(renderer, camera, target, [{mesh: batch, ids: [0, 2]}], {r: 1, g: 0, b: 0})
    }
    expect(outline.rebuilds).toBe(1)
    expect(renderer.renders).toHaveLength(5)
    // Residency hid instance 2: the overlay hands over [0] alone, once.
    for (let frame = 0; frame < 3; frame++) {
      outline.draw(renderer, camera, target, [{mesh: batch, ids: [0]}], {r: 1, g: 0, b: 0})
    }
    expect(outline.rebuilds).toBe(2)
  })

  it('drops its lines and every batch reference on release, and rebuilds after', () => {
    const batch = makeBatch(2)
    const outline = new XrayOutline()
    const renderer = makeRenderer()
    const live = [{mesh: batch, ids: [0]}]
    outline.draw(renderer, new PerspectiveCamera(), {width: 4, height: 4}, live, {r: 1, g: 0, b: 0})
    expect(outline.entries[0].mesh).toBe(batch)
    outline.release()
    expect(outline.entries).toEqual([])
    expect(outline.key).toBeNull()
    expect(outline.scene.children).toHaveLength(0)
    outline.draw(renderer, new PerspectiveCamera(), {width: 4, height: 4}, live, {r: 1, g: 0, b: 0})
    expect(outline.rebuilds).toBe(2)
    outline.dispose()
  })

  // three's EdgesGeometry ignores a draw range, so a non-indexed slice
  // would be outlined as the whole batch.
  it('declines a non-indexed batch', () => {
    const batch = new BatchedMesh(1, 64, 0, new MeshLambertMaterial())
    batch.addInstance(batch.addGeometry(new BoxGeometry().toNonIndexed()))
    expect(batch.geometry.getIndex()).toBeNull()
    const outline = new XrayOutline()
    const renderer = makeRenderer()
    expect(outline.draw(renderer, new PerspectiveCamera(), {width: 4, height: 4}, [{mesh: batch, ids: [0]}],
      {r: 1, g: 0, b: 0})).toBe(false)
    expect(renderer.renders).toHaveLength(0)
    expect(geometryEdges(batch, 0)).toHaveLength(0)
    outline.dispose()
  })
})
