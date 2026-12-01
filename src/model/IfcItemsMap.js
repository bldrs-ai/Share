import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
} from 'three'


/**
 * IfcItemsMap — per-mesh per-instance triangle ↔ element-ID lookup.
 *
 * Two tables held together:
 *
 *   triangleIndexToExpressId: Uint32Array, one entry per triangle.
 *     triangleIndexToExpressId[t] = expressID of triangle t,
 *     or NO_EXPRESS_ID for triangles that straddle elements.
 *
 *   expressIdToTriangleIndices: Map<number, Uint32Array>, inverse.
 *     get(id) = sorted triangle indices belonging to that element.
 *
 * Why this shape — viewer-replacement §3b.i sketch
 * (design/new/viewer-replacement.md §3b.i) calls for exactly these two
 * tables on the model. We collapse web-ifc-three's per (expressID,
 * materialIndex) range structure (IFCLoader.js:309) down to a flat
 * triangle-index list per element; the subset path needs one material
 * at a time, and materialising the triangle indices eagerly turns
 * subset creation into O(matching triangles) instead of O(all
 * triangles + N range lookups).
 *
 * Why this matters — the per-vertex `expressID` attribute we read
 * today in `src/model/elementSubsets.js#buildSubsetMesh` is
 * a derived signal that conway can collapse when an IFC source uses
 * `IfcMappedItem` to share one representation across many visible
 * positions (design/new/viewer-replacement.md §3b.ii). Once we own
 * the populator we can fill the table per-IFC-instance directly from
 * conway's `streamAllMeshes`, bypassing the shared-geometry collapse
 * the vertex attribute encodes. This module is the receiver shape
 * that work targets.
 *
 * Source-agnostic by design — today we populate from the per-vertex
 * attribute (`fromPerVertexAttribute`); Phase 3 adds a populator
 * that takes conway's per-instance placed-geometry stream directly;
 * the GLB cache adds a populator that restores from the
 * `BLDRS_per_triangle_express_ids` glTF extension. All three feed
 * the same consumer surface (`createSubsetMesh`,
 * `getExpressIdByTriangle`).
 */


/**
 * Sentinel triangle-ID for triangles that straddle elements (a
 * triangle whose three vertices carry different expressIDs). Matches
 * the "drop straddling triangles" rule in `elementSubsets.buildSubsetMesh`.
 * Chosen as max-uint32 because real IFC expressIDs are positive 32-bit
 * integers that never reach this value in practice.
 */
export const NO_EXPRESS_ID = 0xFFFFFFFF


/**
 * Per-mesh items map.
 */
export class IfcItemsMap {
  /**
   * @param {object} fields
   * @param {Uint32Array} fields.triangleIndexToExpressId
   * @param {Map<number, Uint32Array>} fields.expressIdToTriangleIndices
   * @param {BufferGeometry} fields.sourceGeometry geometry the tables
   *   were built against. Subsets share its vertex attributes.
   */
  constructor({
    triangleIndexToExpressId,
    expressIdToTriangleIndices,
    sourceGeometry,
  }) {
    this.triangleIndexToExpressId = triangleIndexToExpressId
    this.expressIdToTriangleIndices = expressIdToTriangleIndices
    this.sourceGeometry = sourceGeometry
  }


  /** @return {number} triangles covered by the table. */
  get triangleCount() {
    return this.triangleIndexToExpressId.length
  }


  /** @return {number} distinct elements present. */
  get elementCount() {
    return this.expressIdToTriangleIndices.size
  }


  /**
   * Element ID for the triangle at the given face index. Returns
   * `null` for straddling triangles (sentinel NO_EXPRESS_ID) and
   * out-of-range indices. Replaces the per-vertex attribute lookup
   * `IFCLoader#getExpressId(geom, faceIndex)` does today.
   *
   * @param {number} triangleIndex
   * @return {number|null}
   */
  getExpressIdByTriangle(triangleIndex) {
    if (triangleIndex < 0 || triangleIndex >= this.triangleIndexToExpressId.length) {
      return null
    }
    const id = this.triangleIndexToExpressId[triangleIndex]
    if (id === NO_EXPRESS_ID) {
      return null
    }
    return id
  }


  /**
   * Build a Mesh containing only the triangles whose triangle-index
   * belongs to one of the requested expressIDs.
   *
   * Vertex attributes are **shared** with the source geometry — same
   * underlying typed arrays — so the only allocation is the new
   * index buffer + the subset Mesh.
   *
   * Returns `null` when nothing matches.
   *
   * @param {Array<number>|Set<number>} ids element IDs to keep
   * @param {object} [opts]
   * @param {object} [opts.material] override material (defaults to
   *   the caller-passed `defaultMaterial` if supplied).
   * @param {object} [opts.defaultMaterial] fallback material when
   *   `opts.material` is not supplied.
   * @param {boolean} [opts.raycastInvisible] when true (default), the
   *   returned Mesh's `raycast` is a no-op — matches
   *   elementSubsets.buildSubsetMesh's behavior so picks always
   *   resolve through the source mesh.
   * @return {Mesh|null}
   */
  createSubsetMesh(ids, opts = {}) {
    const {material, defaultMaterial, raycastInvisible = true} = opts
    if (!this.sourceGeometry) {
      return null
    }
    const srcIndex = this.sourceGeometry.getIndex()
    if (!srcIndex) {
      return null
    }
    const srcIndexArr = srcIndex.array
    // First pass: total matching triangle count, so we can allocate
    // the destination index buffer exactly.
    let total = 0
    for (const id of ids) {
      const triList = this.expressIdToTriangleIndices.get(id)
      if (triList) {
        total += triList.length
      }
    }
    if (total === 0) {
      return null
    }
    const ArrayCtor = srcIndexArr.constructor
    const dstIndexArr = new ArrayCtor(total * 3)
    let w = 0
    for (const id of ids) {
      const triList = this.expressIdToTriangleIndices.get(id)
      if (!triList) {
        continue
      }
      for (let i = 0; i < triList.length; i++) {
        const t = triList[i]
        const base = t * 3
        dstIndexArr[w++] = srcIndexArr[base]
        dstIndexArr[w++] = srcIndexArr[base + 1]
        dstIndexArr[w++] = srcIndexArr[base + 2]
      }
    }
    const dstGeom = new BufferGeometry()
    for (const name of Object.keys(this.sourceGeometry.attributes)) {
      dstGeom.setAttribute(name, this.sourceGeometry.attributes[name])
    }
    dstGeom.setIndex(new BufferAttribute(dstIndexArr, 1))
    const subsetMaterial = material ?? defaultMaterial ?? null
    const mesh = new Mesh(dstGeom, subsetMaterial)
    if (raycastInvisible) {
      // Same rationale as elementSubsets.buildSubsetMesh: the subset
      // is coplanar with the source and its bounding sphere covers
      // the full shared vertex buffer, so leaving it raycast-active
      // breaks pick tie-breaking. Subsets exist to drive the
      // OutlineEffect, not to be picked through.
      mesh.raycast = () => {/* see comment above */}
    }
    return mesh
  }
}


/**
 * Build an IfcItemsMap from an ordered stream of per-instance triangle
 * ranges. Each entry contributes `triangleCount` consecutive triangles
 * to the flat mesh, tagged with `expressID`.
 *
 * **This is the per-instance populator the viewer-replacement §3b.ii
 * spec calls for.** `expressID` is the *placing* element's ID — for
 * IfcMappedItem instances, this is the instance's own expressID, NOT
 * the shared representation's. Each instance contributes its own
 * range with its own ID, so the table is per-instance even when the
 * underlying shapes are shared. The per-vertex `expressID` attribute
 * (conway tags via `getElementByLocalID(geometry.localID)`) collapses
 * this — see design/new/viewer-replacement.md §3b.ii. Driving the
 * populator from an ordered range stream sidesteps the collapse.
 *
 * The caller is responsible for keeping the stream order consistent
 * with the geometry assembler's triangle emission order — the table
 * is positional. A natural pairing: produce the range stream from
 * the same iteration that builds the geometry index buffer.
 *
 * @param {Array<{expressID: number, triangleCount: number}>} ranges
 *   per-instance triangle ranges in emission order (any iterable is
 *   accepted at runtime; documented as Array for the lint surface)
 * @param {object} [opts]
 * @param {BufferGeometry} [opts.geometry] destination geometry the
 *   table will index into. Attached to the returned IfcItemsMap so
 *   `createSubsetMesh` can share its vertex attributes.
 * @return {IfcItemsMap}
 */
export function itemsMapFromOrderedRanges(ranges, opts = {}) {
  let total = 0
  const buffered = []
  for (const r of ranges) {
    if (!r || r.triangleCount <= 0) {
      continue
    }
    buffered.push(r)
    total += r.triangleCount
  }
  const triangleIndexToExpressId = new Uint32Array(total)
  const triangleListsById = new Map()
  let cursor = 0
  for (const {expressID, triangleCount} of buffered) {
    let list = triangleListsById.get(expressID)
    if (!list) {
      list = []
      triangleListsById.set(expressID, list)
    }
    for (let i = 0; i < triangleCount; i++) {
      triangleIndexToExpressId[cursor] = expressID
      list.push(cursor)
      cursor++
    }
  }
  const expressIdToTriangleIndices = new Map()
  for (const [id, list] of triangleListsById) {
    expressIdToTriangleIndices.set(id, Uint32Array.from(list))
  }
  return new IfcItemsMap({
    triangleIndexToExpressId,
    expressIdToTriangleIndices,
    sourceGeometry: opts.geometry ?? null,
  })
}


/**
 * Iterate a Conway FlatMesh vector (or any FlatMesh source) and feed
 * per-PlacedGeometry triangle ranges into `itemsMapFromOrderedRanges`.
 *
 * The `flatMeshes` source must expose either:
 *   - `size()` + `get(i)` (Conway's Vector<FlatMesh>), or
 *   - a `length` + numeric index (plain Array, test fixtures).
 *
 * Triangle counts are read via `geometry.GetGeometry(modelID, geomExpressID).GetIndexDataSize() / 3`.
 * Conway emits one PlacedGeometry per visible instance with the
 * placing element's `FlatMesh.expressID` — so the resulting items
 * map is per-instance even when the underlying geometry is shared
 * via IfcMappedItem (design/new/viewer-replacement.md §3b.ii).
 *
 * **Why this is a separate entry point from `itemsMapFromConwayStream`:**
 * Conway's `StreamAllMeshes` (and `LoadAllGeometry`) mutate per-call
 * — each invocation re-walks `scene.walk()` and pushes a fresh
 * PlacedGeometry copy onto every cached `meshMap` entry. Calling
 * `StreamAllMeshes` a second time after web-ifc-three's parse
 * doubles every triangle count in the cached vector (and 3x on the
 * third call, etc.). The parity-check path on the live parse path
 * uses this entry point with the *cached* `vectorFlatMesh` Conway
 * stored during the original walk; the fresh-Conway-driver path
 * (Phase 3) uses `itemsMapFromConwayStream` directly because there
 * is no prior walk to collide with.
 *
 * conway#657 closes this at the source for models opened with
 * `STREAMING_CONSUMER` (which engine/ConwayEngine.js declares on every
 * deferred open, and which this pin now carries): there is no cache for the
 * walk to re-push into, so conway's own re-walk clears and rebuilds instead
 * of appending and the second call returns what the first did. Doubling
 * still happens on every non-streaming open, so this entry point is not
 * going away — but a doubling seen on a `STREAMING_CONSUMER` open is now a
 * bug rather than the documented behaviour.
 *
 * @param {object|Array} flatMeshes FlatMesh source (size()/get(i) or Array)
 * @param {object} geometry a GeometrySource (engine/Engine.js): needs `GetGeometry`
 * @param {number} modelID
 * @param {object} [opts]
 * @param {BufferGeometry} [opts.geometry] destination geometry to
 *   attach to the IfcItemsMap (for subset attribute sharing)
 * @return {IfcItemsMap}
 */
export function itemsMapFromFlatMeshes(flatMeshes, geometry, modelID, opts = {}) {
  const ranges = []
  const size = typeof flatMeshes?.size === 'function' ?
    flatMeshes.size() : (flatMeshes?.length ?? 0)
  for (let i = 0; i < size; i++) {
    const flatMesh = typeof flatMeshes.get === 'function' ?
      flatMeshes.get(i) : flatMeshes[i]
    const placedVec = flatMesh?.geometries
    if (!placedVec) {
      continue
    }
    const placedSize = typeof placedVec.size === 'function' ?
      placedVec.size() : placedVec.length
    for (let j = 0; j < placedSize; j++) {
      const placed = typeof placedVec.get === 'function' ?
        placedVec.get(j) : placedVec[j]
      // eslint-disable-next-line new-cap
      const geom = geometry.GetGeometry(modelID, placed.geometryExpressID)
      if (!geom) {
        continue
      }
      // `GetIndexDataSize` returns a count of u32 indices (verified
      // via the adapter's `getSubArray` math at ifc_api.js:333 —
      // sizeBytes there is misnamed; the slice math treats it as an
      // element count). Three indices per triangle.
      // eslint-disable-next-line new-cap
      const triangleCount = (geom.GetIndexDataSize() / 3) | 0
      if (triangleCount <= 0) {
        continue
      }
      ranges.push({expressID: flatMesh.expressID, triangleCount})
    }
  }
  return itemsMapFromOrderedRanges(ranges, opts)
}


/**
 * Conway-direct populator for the fresh-parse path. Calls
 * `api.StreamAllMeshes(modelID, cb)`, accumulates the FlatMesh stream,
 * and threads it through `itemsMapFromFlatMeshes`.
 *
 * Do **not** call this against an api+model that has already been
 * walked by `StreamAllMeshes` (or `LoadAllGeometry`) — see the
 * mutation note on `itemsMapFromFlatMeshes`. Use that function with
 * the cached `vectorFlatMesh` instead.
 *
 * @param {object} api a Conway-compatible object with `StreamAllMeshes` and
 *   the GeometrySource calls (not a GeometrySource itself: no engine serves
 *   `StreamAllMeshes` through `geometry`, and only tests call this)
 * @param {number} modelID
 * @param {object} [opts]
 * @param {BufferGeometry} [opts.geometry] destination geometry
 * @return {IfcItemsMap}
 */
export function itemsMapFromConwayStream(api, modelID, opts = {}) {
  const flatMeshes = []
  // Conway's IfcAPI uses PascalCase method names matching the upstream
  // web-ifc C-API (see ifc_api.d.ts). Inline disables for `new-cap`
  // mirror the pattern Loader.js#newIfcLoader uses for the same API.
  // eslint-disable-next-line new-cap
  api.StreamAllMeshes(modelID, (flatMesh) => {
    flatMeshes.push(flatMesh)
  })
  return itemsMapFromFlatMeshes(flatMeshes, api, modelID, opts)
}


/**
 * Build an IfcItemsMap from a geometry's per-vertex element-ID
 * attribute. This is the "clean room" populator — same data shape
 * elementSubsets.buildSubsetMesh consumes today, repackaged into the
 * decoupled IfcItemsMap structure so subset creation no longer needs
 * to know where the IDs came from.
 *
 * Triangle-level classification rule matches buildSubsetMesh:
 * a triangle belongs to element X iff all three of its vertices
 * carry ID X. Straddling triangles get NO_EXPRESS_ID.
 *
 * Returns `null` when the geometry has no usable per-vertex attribute
 * (missing, single-value synthetic, or no index buffer).
 *
 * @param {BufferGeometry} geometry
 * @param {object} [opts]
 * @param {string} [opts.attrName] per-vertex element-ID attribute
 *   name. Default `expressID`.
 * @return {IfcItemsMap|null}
 */
export function itemsMapFromPerVertexAttribute(geometry, opts = {}) {
  if (!geometry) {
    return null
  }
  const {attrName = 'expressID'} = opts
  const idAttr = geometry.attributes?.[attrName]
  if (!idAttr || idAttr.count <= 1) {
    return null
  }
  const index = geometry.getIndex?.()
  if (!index) {
    return null
  }
  const indexArr = index.array
  const triCount = (indexArr.length / 3) | 0
  const triangleIndexToExpressId = new Uint32Array(triCount)
  const triangleListsById = new Map()
  for (let t = 0; t < triCount; t++) {
    const base = t * 3
    const a = indexArr[base]
    const b = indexArr[base + 1]
    const c = indexArr[base + 2]
    const idA = idAttr.getX(a)
    if (idAttr.getX(b) !== idA || idAttr.getX(c) !== idA) {
      triangleIndexToExpressId[t] = NO_EXPRESS_ID
      continue
    }
    triangleIndexToExpressId[t] = idA
    let list = triangleListsById.get(idA)
    if (!list) {
      list = []
      triangleListsById.set(idA, list)
    }
    list.push(t)
  }
  const expressIdToTriangleIndices = new Map()
  for (const [id, list] of triangleListsById) {
    expressIdToTriangleIndices.set(id, Uint32Array.from(list))
  }
  return new IfcItemsMap({
    triangleIndexToExpressId,
    expressIdToTriangleIndices,
    sourceGeometry: geometry,
  })
}


/**
 * Compare two IfcItemsMap instances. Used for the parallel-run
 * parity test that validates the Conway populator against the
 * per-vertex-attribute populator on a live model.
 *
 * The interesting signal is **element-count divergence**. When an
 * IFC source uses `IfcMappedItem` to share one representation
 * across multiple positions, the per-vertex populator collapses
 * those instances onto one ID; the Conway populator keeps them
 * separate (design/new/viewer-replacement.md §3b.ii). So
 * `onlyInB` (Conway IDs absent from per-vertex) is the per-instance
 * delta — every entry in it is a window/door/desk/etc. that the
 * per-vertex path can't pick individually.
 *
 * For overlapping IDs, `agreeingTriangleCounts` reports whether the
 * triangle assignments match. A divergence here is a deeper issue
 * (likely a triangle-ordering mismatch between the two emission
 * paths) and warrants investigation before promoting the Conway
 * populator to the live subset path.
 *
 * @param {IfcItemsMap} a first map (typically the per-vertex /
 *   "current behavior" map)
 * @param {IfcItemsMap} b second map (typically the Conway /
 *   "destination" map)
 * @return {{
 *   bothElements: number,
 *   onlyInA: number,
 *   onlyInB: number,
 *   agreeingTriangleCounts: boolean,
 *   triangleCountDeltas: Array<{id: number, a: number, b: number}>,
 * }}
 */
export function compareItemsMaps(a, b) {
  const idsA = new Set(a.expressIdToTriangleIndices.keys())
  const idsB = new Set(b.expressIdToTriangleIndices.keys())
  let onlyInA = 0
  let onlyInB = 0
  let bothElements = 0
  const triangleCountDeltas = []
  for (const id of idsA) {
    if (idsB.has(id)) {
      bothElements++
      const ca = a.expressIdToTriangleIndices.get(id).length
      const cb = b.expressIdToTriangleIndices.get(id).length
      if (ca !== cb) {
        triangleCountDeltas.push({id, a: ca, b: cb})
      }
    } else {
      onlyInA++
    }
  }
  for (const id of idsB) {
    if (!idsA.has(id)) {
      onlyInB++
    }
  }
  return {
    bothElements,
    onlyInA,
    onlyInB,
    agreeingTriangleCounts: triangleCountDeltas.length === 0,
    triangleCountDeltas,
  }
}


/**
 * Format the result of `compareItemsMaps` as a single-line summary.
 * Goes to console for the live parity-check log line.
 *
 * @param {object} cmp result of `compareItemsMaps`
 * @return {string}
 */
export function formatComparison(cmp) {
  const parts = [
    `both=${cmp.bothElements}`,
    `onlyA=${cmp.onlyInA}`,
    `onlyB=${cmp.onlyInB}`,
  ]
  if (!cmp.agreeingTriangleCounts) {
    parts.push(`triCountDeltas=${cmp.triangleCountDeltas.length}`)
  }
  return parts.join(' ')
}
