import {BufferAttribute, BufferGeometry, EdgesGeometry, LessEqualDepth, Matrix4, Scene, Vector2} from 'three'
import {LineMaterial} from 'three/examples/jsm/lines/LineMaterial.js'
import {LineSegments2} from 'three/examples/jsm/lines/LineSegments2.js'
import {LineSegmentsGeometry} from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import {batchEditRevision} from '../../model/batchedEdit'


/**
 * The x-ray outline: a hovered element drawn as its edges, seen through
 * whatever is in front of it (the owner on #2555, a tree row's preview:
 * "mousing over should give an x-ray outline of the sub-element").
 *
 * Drawn by the hover overlay (hoverOverlay.js) in place of its fill when a
 * hover asks for the outline look (`HoverLook.OUTLINE`), into the same input
 * buffer, after the cached frame is restored and before the post passes. So
 * it costs what the overlay's fill costs, an overlay paint over a cached
 * frame, plus the edges' own draw: no full-frame post pass, and nothing
 * redrawn but the lines.
 *
 * **Two draws of one set of lines.** First every edge with the depth test
 * off at `HIDDEN_OPACITY`: the x-ray, the element's shape through the
 * geometry in front of it. Then the same edges depth-tested (LEQUAL) against
 * the cached depth at full strength, so the edges the user can actually see
 * read brighter than the hidden ones. A visible edge lies on its own faces'
 * depth, which the composer's 16-bit buffer quantises
 * (CustomPostProcessor), so the second draw passes on only part of such an
 * edge; the first draw under it keeps the line whole.
 *
 * **Fat lines.** WebGL draws `LINES` one device pixel wide whatever is
 * asked, a hairline at DPR 2, so the edges are three's screen-space line
 * segments (`examples/jsm/lines`, instanced quads, not a dependency: part of
 * three), `LINE_WIDTH_CSS_PX` CSS pixels wide. Their material has three's log
 * depth and clipping chunks, so they sit in the same depth as the model and
 * a cut plane trims them as it trims the model (`renderer.clippingPlanes`).
 *
 * **Edges, memoised.** An instance's edges are its geometry's feature edges
 * (three's `EdgesGeometry`, faces meeting at more than
 * `EDGE_THRESHOLD_DEGREES`), computed once per (batch, geometry) from the
 * batch's own index range and kept in a WeakMap on the batch; a geometry an
 * edit re-uploaded at another range is computed again. Placement is the
 * instance's matrix, applied when the lines are assembled, and the batch's
 * own world matrix rides on the line object (not baked in float32 world
 * coordinates, which would jitter on a georeferenced model).
 *
 * **Budget.** Two costs grow with a row: computing edges is a pass over the
 * triangles not yet memoised, and assembling the lines copies a geometry's
 * edges once per INSTANCE, so a Type group or a storey of thousands of
 * placements of one small geometry costs instances × edges however few
 * triangles it has. A row that stands for much of a model would make the
 * hover a long frame, so the outline declines (`draw` returns false, and the
 * overlay draws its fill instead) when the triangles not yet memoised exceed
 * `OUTLINE_TRIANGLE_BUDGET`, or when the segments the lines would hold exceed
 * `OUTLINE_SEGMENT_BUDGET`. The segment count is exact: the triangle budget
 * is checked first, so extracting the edges it needs is already bounded, and
 * the count then reads each geometry's memoised edges. A decline is
 * remembered with the hover, so a declined row costs nothing per frame.
 *
 * **Indexed batches only.** A geometry's slice of a non-indexed batch is a
 * vertex range, and three's EdgesGeometry ignores a draw range (r187: it
 * walks the whole position attribute), so its edges would be the whole
 * batch's. Every batch the loaders build is indexed today, so the outline
 * declines a non-indexed one rather than carry an unused copy path.
 */


/** Faces meeting at more than this are an edge (three's own default is 1). */
export const EDGE_THRESHOLD_DEGREES = 30
/**
 * Triangles a single outline may newly extract edges from. EdgesGeometry
 * took about 3 µs a triangle in Node on a shared 4-core box (a 65 k-triangle
 * sphere 190 ms, 261 k 930 ms), so this bounds the first hover of a row at
 * about 150 ms there, once: the edges are memoised.
 */
export const OUTLINE_TRIANGLE_BUDGET = 50_000
/**
 * Line segments a single outline may hold, summed over its instances. A
 * rebuild (`instanceEdges` placing each instance's edges, then three's
 * `LineSegmentsGeometry#setPositions`, which also bounds them) took about
 * 0.09 µs a segment in Node on a shared 4-core box (120 k segments 11.5 ms,
 * 600 k 53 ms, 1.2 M 97 ms; a unit box's 12 edges placed per instance), so
 * this keeps a rebuild near 10 ms of CPU there, plus a 2.4 MB upload (24
 * bytes a segment) and two draws of 2 triangles a segment. A rebuild runs
 * when the hover changes and when its drawn instances do (`isCurrent_`).
 */
export const OUTLINE_SEGMENT_BUDGET = 100_000
export const LINE_WIDTH_CSS_PX = 2
/** The strength of the edges drawn through other geometry. */
export const HIDDEN_OPACITY = 0.45

const TRIANGLE = 3
// Two points of three floats.
const SEGMENT_FLOATS = 6

// batch -> Map(geometryIndex -> {start, count, edges: Float32Array})
const edgeCache = new WeakMap()


/**
 * A geometry's index range in its batch.
 *
 * @param {object} mesh BatchedMesh
 * @param {number} geometryIndex
 * @return {{start: number, count: number}|null} null for a geometry no
 *   longer live, or a non-indexed batch (module doc, "Indexed batches only")
 */
function geometryRange(mesh, geometryIndex) {
  const info = mesh._geometryInfo?.[geometryIndex]
  if (!info || info.active === false || !isIndexed(mesh)) {
    return null
  }
  return {start: info.start, count: info.count}
}


/**
 * @param {object} mesh BatchedMesh
 * @return {boolean}
 */
function isIndexed(mesh) {
  return mesh.geometry.getIndex() !== null
}


/**
 * @param {object} mesh BatchedMesh
 * @param {number} geometryIndex
 * @return {boolean} whether this geometry's edges are memoised for its
 *   current range
 */
function isCached(mesh, geometryIndex) {
  const range = geometryRange(mesh, geometryIndex)
  const entry = edgeCache.get(mesh)?.get(geometryIndex)
  return Boolean(range && entry && entry.start === range.start && entry.count === range.count)
}


/**
 * The feature edges of one of a batch's geometries, in that geometry's own
 * space, as segment pairs (x0 y0 z0 x1 y1 z1 …). Memoised (module doc).
 *
 * @param {object} mesh BatchedMesh
 * @param {number} geometryIndex
 * @return {Float32Array} empty for a geometry no longer live, or in a
 *   non-indexed batch
 */
export function geometryEdges(mesh, geometryIndex) {
  const range = geometryRange(mesh, geometryIndex)
  if (range === null) {
    return new Float32Array(0)
  }
  let perBatch = edgeCache.get(mesh)
  if (!perBatch) {
    perBatch = new Map()
    edgeCache.set(mesh, perBatch)
  }
  const entry = perBatch.get(geometryIndex)
  if (entry && entry.start === range.start && entry.count === range.count) {
    return entry.edges
  }
  // A view over the batch's own buffers: only the index is sliced, so no
  // vertex is copied. EdgesGeometry reads positions through the index.
  const source = new BufferGeometry()
  source.setAttribute('position', mesh.geometry.getAttribute('position'))
  const index = mesh.geometry.getIndex()
  source.setIndex(new BufferAttribute(index.array.subarray(range.start, range.start + range.count), 1))
  let edges
  try {
    const edgesGeometry = new EdgesGeometry(source, EDGE_THRESHOLD_DEGREES)
    edges = edgesGeometry.getAttribute('position').array
    edgesGeometry.dispose()
  } finally {
    source.dispose()
  }
  perBatch.set(geometryIndex, {start: range.start, count: range.count, edges})
  return edges
}


/**
 * The triangles a draw of `live` would newly extract edges from.
 *
 * @param {Array<{mesh: object, ids: Array<number>}>} live
 * @return {number}
 */
export function uncachedTriangles(live) {
  let triangles = 0
  for (const {mesh, ids} of live) {
    const seen = new Set()
    for (const id of ids) {
      const geometryIndex = mesh._instanceInfo[id].geometryIndex
      if (!seen.has(geometryIndex) && !isCached(mesh, geometryIndex)) {
        seen.add(geometryIndex)
        triangles += (geometryRange(mesh, geometryIndex)?.count ?? 0) / TRIANGLE
      }
    }
  }
  return triangles
}


/**
 * The segments the lines for `live` would hold: each instance's geometry's
 * feature edges, counted once per instance. Extracts (and memoises) the
 * edges of any geometry not yet memoised, so call it only once
 * `uncachedTriangles` is within its budget.
 *
 * @param {Array<{mesh: object, ids: Array<number>}>} live
 * @return {number}
 */
export function outlineSegments(live) {
  let segments = 0
  for (const {mesh, ids} of live) {
    const perGeometry = new Map()
    for (const id of ids) {
      const geometryIndex = mesh._instanceInfo[id].geometryIndex
      let count = perGeometry.get(geometryIndex)
      if (count === undefined) {
        count = geometryEdges(mesh, geometryIndex).length / SEGMENT_FLOATS
        perGeometry.set(geometryIndex, count)
      }
      segments += count
    }
  }
  return segments
}


/**
 * Whether the outline draws `live` (module doc, "Budget" and "Indexed
 * batches only"); false has the overlay draw its fill.
 *
 * @param {Array<{mesh: object, ids: Array<number>}>} live
 * @return {boolean}
 */
export function isWithinBudget(live) {
  return live.every(({mesh}) => isIndexed(mesh)) &&
    uncachedTriangles(live) <= OUTLINE_TRIANGLE_BUDGET &&
    outlineSegments(live) <= OUTLINE_SEGMENT_BUDGET
}


/**
 * The edges of `ids` in their batch's space: each instance's geometry edges
 * placed by its instance matrix.
 *
 * @param {object} mesh BatchedMesh
 * @param {Array<number>} ids drawable batch ids
 * @return {Float32Array}
 */
export function instanceEdges(mesh, ids) {
  const parts = ids.map((id) => geometryEdges(mesh, mesh._instanceInfo[id].geometryIndex))
  const out = new Float32Array(parts.reduce((n, part) => n + part.length, 0))
  const matrix = new Matrix4()
  let at = 0
  ids.forEach((id, i) => {
    mesh.getMatrixAt(id, matrix)
    const e = matrix.elements
    const part = parts[i]
    for (let p = 0; p < part.length; p += TRIANGLE) {
      const x = part[p]
      const y = part[p + 1]
      const z = part[p + 2]
      // Matrix4 is column-major (three's `applyMatrix4`, w = 1).
      out[at++] = (e[0] * x) + (e[4] * y) + (e[8] * z) + e[12]
      out[at++] = (e[1] * x) + (e[5] * y) + (e[9] * z) + e[13]
      out[at++] = (e[2] * x) + (e[6] * y) + (e[10] * z) + e[14]
    }
  })
  return out
}


/**
 * One outline's lines and their two materials, kept by the overlay across
 * frames: rebuilt only when what it draws changes, so a full paint while a
 * preview is up (the camera moving under a row the pointer rests on)
 * redraws the lines without re-placing them.
 *
 * **What a rebuild is keyed on** (`isCurrent_`, checked on every drawn
 * frame, so it compares and never builds anything): per batch, the batch,
 * its edit revision, and the drawn ids element by element against the ones
 * the lines were built from (a copy kept at the rebuild).
 *
 * - The edit revision (`batchedEdit.js#batchEditRevision`), because the
 *   lines bake each instance's matrix and its geometry's edges in at the
 *   rebuild, and every edit that moves, re-shapes, adds or deletes an
 *   instance bumps it. Without it a previewed row would be redrawn at its
 *   pre-edit place for as long as its ids repeat. The overlay only draws
 *   while a hover is up and nothing wakes it on an edit, so a row hovered at
 *   the very moment of the edit keeps its old lines until the pointer next
 *   moves.
 * - The drawn ids are the ones the overlay hands over: its hover's resolved
 *   ids less those the batch doesn't draw (hoverOverlay.js#isDrawable), so
 *   an instance hidden by Hide, Isolate or residency is never outlined.
 *   That makes a visibility change of a previewed instance a rebuild. The
 *   batch keeps no visibility revision to key on (three's
 *   `_visibilityChanged` is cleared by its own next draw), so the ids are
 *   compared instead: a rebuild happens only on the frames where the drawn
 *   set really changed. Motion residency changes it when a gesture starts,
 *   at Auto's steps and at rest, but `MotionResidency#frame` applies at most
 *   `MAX_FLIPS_PER_FRAME` visibility flips a frame (`stepMotion`), so a cut
 *   larger than that is spread over consecutive frames and a previewed
 *   instance's drawn set can change, and its lines be rebuilt, on several
 *   frames in a row. Frames where it doesn't change rebuild nothing, and
 *   each rebuild is bounded by `OUTLINE_SEGMENT_BUDGET`. A decline is
 *   recounted on such a frame too, not kept: fewer drawn instances can fit
 *   either budget (fewer segments, or fewer geometries whose edges aren't
 *   memoised), and the count is a pass over the ids that extracts nothing
 *   while over the triangle budget. Drawing hidden instances' lines masked out
 *   instead would need a per-segment visibility attribute and a patched
 *   line shader, for a cost the budget already bounds.
 *
 * A decline is remembered under the same key, so a row over budget is
 * neither re-counted nor redrawn as lines frame after frame.
 */
export default class XrayOutline {
  /** */
  constructor() {
    this.scene = new Scene()
    this.scene.matrixWorldAutoUpdate = false
    // Per batch: a hidden (x-ray) and a visible line object over one geometry.
    this.entries = []
    // What the lines (or the decline) were made for: `[{mesh, revision,
    // ids}]`, or null for nothing (`isCurrent_`).
    this.key = null
    this.isDeclined = false
    // How many times the lines were rebuilt, for tests.
    this.rebuilds = 0
    this.hidden = new LineMaterial({
      linewidth: LINE_WIDTH_CSS_PX,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: HIDDEN_OPACITY,
    })
    this.visible = new LineMaterial({
      linewidth: LINE_WIDTH_CSS_PX,
      depthTest: true,
      depthFunc: LessEqualDepth,
      depthWrite: false,
      transparent: true,
    })
    this.size = new Vector2()
  }


  /**
   * Draw `live` as its outline into `target`.
   *
   * @param {object} renderer WebGLRenderer
   * @param {object} camera the camera the base pass used
   * @param {object} target the render target to draw into
   * @param {Array<{mesh: object, ids: Array<number>}>} live what to draw:
   *   drawable ids only
   * @param {{r: number, g: number, b: number}} color the hover colour
   * @return {boolean} false, drawing nothing, when the outline declines
   *   (module doc, "Budget", "Indexed batches only"): the caller draws the
   *   fill instead
   */
  draw(renderer, camera, target, live, color) {
    if (!this.isCurrent_(live)) {
      this.clear_()
      this.isDeclined = !isWithinBudget(live)
      if (!this.isDeclined) {
        this.rebuild_(live)
      }
      this.key = live.map(({mesh, ids}) => ({mesh, revision: batchEditRevision(mesh), ids: ids.slice()}))
    }
    if (this.isDeclined) {
      return false
    }
    const pixelRatio = renderer.getPixelRatio()
    this.size.set(target.width, target.height)
    for (const material of [this.hidden, this.visible]) {
      material.color.setRGB(color.r, color.g, color.b)
      // The width is in the resolution's pixels: the target's are device
      // pixels, so scale the CSS width by the pixel ratio.
      material.linewidth = LINE_WIDTH_CSS_PX * pixelRatio
      material.resolution.copy(this.size)
    }
    for (const {mesh, hidden, visible} of this.entries) {
      for (const line of [hidden, visible]) {
        line.matrixWorld.copy(mesh.matrixWorld)
        line.layers.mask = camera.layers.mask
      }
    }
    const autoClear = renderer.autoClear
    const shadowAutoUpdate = renderer.shadowMap.autoUpdate
    try {
      renderer.autoClear = false
      // No lights in this scene, so no shadow work; set as drawInstances
      // sets it all the same, so the base pass's map is never touched.
      renderer.shadowMap.autoUpdate = false
      renderer.setRenderTarget(target)
      renderer.render(this.scene, camera)
    } finally {
      renderer.autoClear = autoClear
      renderer.shadowMap.autoUpdate = shadowAutoUpdate
    }
    return true
  }


  /**
   * @param {Array<{mesh: object, ids: Array<number>}>} live
   * @return {boolean} whether the lines (or the decline) are for `live`
   *   as it is now (class doc, "What a rebuild is keyed on")
   */
  isCurrent_(live) {
    const key = this.key
    if (key === null || key.length !== live.length) {
      return false
    }
    for (let i = 0; i < key.length; i++) {
      const {mesh, ids} = live[i]
      const held = key[i]
      if (held.mesh !== mesh || held.revision !== batchEditRevision(mesh) || held.ids.length !== ids.length) {
        return false
      }
      for (let j = 0; j < ids.length; j++) {
        if (held.ids[j] !== ids[j]) {
          return false
        }
      }
    }
    return true
  }


  /**
   * @param {Array<{mesh: object, ids: Array<number>}>} live
   */
  rebuild_(live) {
    this.rebuilds++
    for (const {mesh, ids} of live) {
      const positions = instanceEdges(mesh, ids)
      if (positions.length === 0) {
        continue
      }
      const geometry = new LineSegmentsGeometry()
      geometry.setPositions(positions)
      const hidden = new LineSegments2(geometry, this.hidden)
      const visible = new LineSegments2(geometry, this.visible)
      for (const line of [hidden, visible]) {
        line.matrixAutoUpdate = false
        line.matrixWorldAutoUpdate = false
        // Its bounds are the edges', for three's frustum culling.
        line.frustumCulled = false
      }
      // The x-ray first, then the visible edges over it.
      hidden.renderOrder = 0
      visible.renderOrder = 1
      this.scene.add(hidden, visible)
      this.entries.push({mesh, geometry, hidden, visible})
    }
  }


  /**
   * Drop the lines and what they were built for, so nothing here keeps a
   * batch (and so its model) reachable once the hover is gone: the overlay
   * calls it whenever its hover comes off (hoverOverlay.js#clear). The edge
   * memo is a WeakMap on the batch, so the next preview rebuilds the lines
   * from it without extracting edges again. The materials stay.
   */
  release() {
    this.clear_()
  }


  /** Drop the lines, the key and a remembered decline. */
  clear_() {
    for (const {geometry, hidden, visible} of this.entries) {
      this.scene.remove(hidden, visible)
      geometry.dispose()
    }
    this.entries = []
    this.key = null
    this.isDeclined = false
  }


  /** Free everything. */
  dispose() {
    this.clear_()
    this.hidden.dispose()
    this.visible.dispose()
  }
}
