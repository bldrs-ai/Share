import {BatchedMesh, BoxGeometry, Matrix4, MeshLambertMaterial, PerspectiveCamera} from 'three'
import {setBatchedInstanceMatrix} from '../../model/batchedEdit'
import {decoratedStepBatch} from '../../model/batchedModel.fixture'
import XrayOutline, {
  HIDDEN_OPACITY, LINE_WIDTH_CSS_PX, OUTLINE_TRIANGLE_BUDGET, geometryEdges, instanceEdges, uncachedTriangles,
} from './xrayOutline'


/* eslint-disable no-magic-numbers */


// A box's feature edges: its 12 sides, each a pair of points (6 floats).
const BOX_EDGE_FLOATS = 12 * 6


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
    expect(outline.draw(renderer, new PerspectiveCamera(), {width: 4, height: 4}, live, {r: 1, g: 0, b: 0}))
      .toBe(true)
    outline.dispose()
  })
})
