/**
 * STEP occurrence-path helpers.
 *
 * An occurrence path is the ordered list of NAUO express ids (root→leaf) that
 * uniquely places one instance of a reused STEP part — the key that lets
 * NavTree↔scene selection tell a reused part's occurrences apart when the
 * scalar expressID collides. See design/new/step-occurrence-selection.md.
 *
 * Every occurrence-path comparison and map key in the app must go through here
 * so the separator convention is single-sourced (see `occurrencePathKey`).
 */


/**
 * Canonical string key for an occurrence path.
 *
 * The `/` separator is load-bearing: it prevents a numeric-prefix collision
 * where `[1]` would otherwise match `[12]` under bare concatenation or a
 * `startsWith` descendant test (there's a dedicated ShareViewer test for this).
 * Keep every occurrence-path map key / equality test routed through this
 * function so that invariant can never drift between call sites.
 *
 * @param {Array<number>} path NAUO express ids, root→leaf
 * @return {string}
 */
export function occurrencePathKey(path) {
  return path.join('/')
}


/**
 * True when two occurrence paths denote the same occurrence. Ordered
 * comparison (paths are root→leaf sequences, not sets).
 *
 * @param {Array<number>|null|undefined} a
 * @param {Array<number>|null|undefined} b
 * @return {boolean}
 */
export function occurrencePathsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) {
    return false
  }
  return occurrencePathKey(a) === occurrencePathKey(b)
}


/**
 * Find the spatial-tree node whose `occurrencePath` is exactly `path` (DFS).
 * The permalink resolver uses this to recover the node behind a URL-encoded
 * occurrence path — its child count decides whether the scene resolution
 * needs the descendant prefix scan (assembly) or the exact-key lookup (leaf).
 *
 * The ephemeral fallback is what makes a conway#628 body reachable: a body
 * ends its path with its own express id, so this lookup lands ON the solid
 * node and the scene pick / permalink resolve it as the selection.
 *
 * A product node still wins over an ephemeral solid node carrying the *same*
 * path — the pre-#628 shape, where a body's identity was the (path, solid
 * expressID) pair and a path-only lookup therefore couldn't name one body.
 * No shipped producer feeds that shape to this code today: the engine no
 * longer emits it, and a cache artifact written by one that did is
 * unreachable because `BLDRS_GLB_SCHEMA_VERSION` is part of the artifact
 * FILENAME (`glbCacheKey.glbArtifactPath`), so an old artifact is never
 * opened, only missed. The preference is kept as defence against
 * engine/schema lockstep drift — a tree from *any* GLB reaches
 * `newGltfLoader`'s extension readers, cache lookup or not (`Loader.js`) —
 * and it costs one branch.
 *
 * @param {object|null|undefined} rootNode spatial-structure root element
 * @param {Array<number>|null|undefined} path NAUO express ids, root→leaf
 * @return {object|null} the matching node, or null
 */
export function findNodeByOccurrencePath(rootNode, path) {
  if (!rootNode || typeof rootNode !== 'object' || !Array.isArray(path) || path.length === 0) {
    return null
  }
  const target = occurrencePathKey(path)
  const stack = [rootNode]
  let ephemeralMatch = null
  while (stack.length > 0) {
    const node = stack.pop()
    if (Array.isArray(node.occurrencePath) && occurrencePathKey(node.occurrencePath) === target) {
      if (node.ephemeral !== true) {
        return node
      }
      ephemeralMatch = ephemeralMatch ?? node
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && typeof child === 'object') {
          stack.push(child)
        }
      }
    }
  }
  return ephemeralMatch
}


/**
 * Resolve a scene pick to the tree identity Share selects: which express id
 * becomes the selection, and whether it names one body (solid) of a part
 * rather than the part itself. Pure — the caller supplies the tree, the
 * pick's (trimmed) occurrence path and its `PlacedGeometry.geometryExpressID`,
 * plus a probe for how many instances sit at a path.
 *
 * Three shapes, in the order they're tried:
 *
 * 1. **The path names the body** (conway#628). An individually addressable
 *    body ends its occurrence path with its own express id, so the trimmed
 *    path lands directly on the `type:'solid'` node — nothing to search. This
 *    is the whole no-NAUO multibody case (BLSN_007: one product, 2,268 named
 *    bodies), where the part-level fallback would select the boat.
 * 2. **The path names the part, a solid child matches the geometry id.**
 *    Pre-#628 engines and cache artifacts key a body as the (path, solid
 *    expressID) pair, so the body is found among the node's children.
 * 3. **Anonymous piece of a multi-piece part** (conway#387): no tree node
 *    exists, but (path, geometry id) is a complete identity — select it as a
 *    solid and let the caller materialize a transient NavTree row. The
 *    >1-instance guard keeps single-solid parts (as1's nut, the NEMA screws)
 *    on the part-level selection, where the part node IS the piece.
 *
 * @param {object} args
 * @param {object|null|undefined} args.rootNode spatial-structure root element
 * @param {Array<number>} args.occurrencePath tree-trimmed occurrence path
 * @param {number|null} args.pickedGeometryId the instance's own geometry
 *   (solid) express id, null when the engine/cache carries none
 * @param {number} args.parentExpressId the geometry-owner product id, the
 *   fallback selection when the pick resolves to no body
 * @param {Function} args.instanceCountAtPath `(path) => number` instances
 *   placed exactly at a path (no descendants); only case 3 calls it
 * @return {object} `{targetId, solidExpressId, transientGeometryId,
 *   occurrencePath}` — a non-null `transientGeometryId` asks the caller to
 *   materialize a transient NavTree row for that piece. `occurrencePath` is
 *   the path the selection carries: the selected body's own tree path when a
 *   body resolves, else the path given. They differ when the geometry's path
 *   has drifted from the body row's (Share#2544: the pick trims to the part,
 *   shape 2 finds the body below it), and the selection must carry the row's,
 *   so the row highlights and a pick, a click and its link are one selection.
 */
export function resolvePickedOccurrenceNode({
  rootNode, occurrencePath, pickedGeometryId, parentExpressId, instanceCountAtPath,
}) {
  const partLevel = {
    targetId: parentExpressId, solidExpressId: null, transientGeometryId: null, occurrencePath: occurrencePath ?? null,
  }
  if (!Array.isArray(occurrencePath) || occurrencePath.length === 0) {
    return partLevel
  }
  const pathNode = findNodeByOccurrencePath(rootNode, occurrencePath)
  if (!pathNode) {
    return partLevel
  }
  if (pathNode.ephemeral === true) {
    return {targetId: pathNode.expressID, solidExpressId: pathNode.expressID, transientGeometryId: null, occurrencePath}
  }
  if (pickedGeometryId === null) {
    return partLevel
  }
  const solidNode = pathNode.children?.find?.(
    (child) => child.ephemeral === true && child.expressID === pickedGeometryId)
  if (solidNode) {
    return {
      targetId: solidNode.expressID,
      solidExpressId: solidNode.expressID,
      transientGeometryId: null,
      // A conway#628 body's own path (the part's plus its id); a pre-#628
      // solid's is the part's, the same as the one given.
      occurrencePath: Array.isArray(solidNode.occurrencePath) ? solidNode.occurrencePath : occurrencePath,
    }
  }
  if (instanceCountAtPath(occurrencePath) > 1) {
    return {
      targetId: pickedGeometryId,
      solidExpressId: pickedGeometryId,
      transientGeometryId: pickedGeometryId,
      occurrencePath,
    }
  }
  return partLevel
}


/**
 * The element-path ids a permalink encodes for one occurrence selection —
 * `[rootExpressID, ...occurrencePath]`, plus the solid's express id when the
 * path doesn't already end with it.
 *
 * The conditional tail is the conway#628 seam: a body addressable in its own
 * right carries its express id as the path's last segment, so appending it
 * again would mint `/1020254/367733/367733`. That URL is not fatal — the
 * inverse resolver reads the repeat through the conway#387 anonymous-piece
 * branch and still lands the selection on the body — but it registers a
 * transient row for a piece that already has a tree node, so keep the URL a
 * body's canonical one. The extra segment is still required wherever a piece
 * shares its owner's path: an anonymous piece (which has no node at all), and
 * a pre-#628 solid, where the (path, expressID) pairing is the only thing
 * that tells "the part" from "one body inside it".
 * `resolveElementPathOccurrence` is the inverse.
 *
 * @param {number} rootExpressID the tree root's express id (paths omit it)
 * @param {Array<number>} occurrencePath NAUO express ids, root→leaf
 * @param {number|null} [solidExpressId] selected solid (body), if any
 * @return {Array<number>} element-path ids below the model file
 */
export function occurrenceElementPathIds(rootExpressID, occurrencePath, solidExpressId = null) {
  const ids = [rootExpressID, ...occurrencePath]
  if (solidExpressId !== null && ids[ids.length - 1] !== solidExpressId) {
    ids.push(solidExpressId)
  }
  return ids
}


/**
 * Resolve a permalink's element-path ids (below the root) back to the
 * occurrence selection that wrote them — the inverse of
 * `occurrenceElementPathIds`. Pure; the caller supplies the tree and a probe
 * for whether a geometry piece exists under a path.
 *
 * Returns `occurrencePath: null` when the tree doesn't know these ids at all
 * (IFC, a hand-trimmed URL, a pre-occurrence permalink), which is the
 * caller's signal to keep the legacy scalar-id selection.
 *
 * @param {object} args
 * @param {object|null|undefined} args.rootNode spatial-structure root element
 * @param {Array<number>} args.eltPathIds element-path ids below the root
 * @param {Function} args.hasGeometryAtPath `(path, geometryExpressId) =>
 *   boolean`, true when the instance map holds that piece under that path
 * @return {object} `{node, occurrencePath, solidExpressId,
 *   transientGeometryId}` — all null when the path resolves to nothing
 */
export function resolveElementPathOccurrence({rootNode, eltPathIds, hasGeometryAtPath}) {
  const none = {node: null, occurrencePath: null, solidExpressId: null, transientGeometryId: null}
  if (!Array.isArray(eltPathIds) || eltPathIds.length === 0) {
    return none
  }
  const node = findNodeByOccurrencePath(rootNode, eltPathIds)
  if (node) {
    // A conway#628 body IS the path's last segment, so the node found here can
    // be the solid itself; its express id is what narrows the scene highlight
    // and keys the per-body hide.
    return {
      node,
      occurrencePath: eltPathIds,
      solidExpressId: node.ephemeral === true ? node.expressID : null,
      transientGeometryId: null,
    }
  }
  // Pre-#628 solid / anonymous piece: the writer appended the piece's express
  // id below its parent part's occurrence path, so try the prefix as the path
  // and the trailing id as a body under it.
  const minSegmentsForSolid = 2
  if (eltPathIds.length < minSegmentsForSolid) {
    return none
  }
  const parentPathIds = eltPathIds.slice(0, -1)
  const targetId = eltPathIds[eltPathIds.length - 1]
  const parentNode = findNodeByOccurrencePath(rootNode, parentPathIds)
  if (!parentNode) {
    return none
  }
  const solidNode = parentNode.children?.find?.(
    (child) => child.ephemeral === true && child.expressID === targetId)
  if (solidNode) {
    return {
      node: parentNode, occurrencePath: parentPathIds,
      solidExpressId: targetId, transientGeometryId: null,
    }
  }
  if (hasGeometryAtPath(parentPathIds, targetId)) {
    // Anonymous-geometry permalink (conway#387): the trailing id names no tree
    // node, but the instance map holds geometry with that id under the parent
    // path — the piece exists, it just has no in-file identity beyond its
    // express id. The transient row makes the tree show what the URL
    // addressed.
    return {
      node: parentNode, occurrencePath: parentPathIds,
      solidExpressId: targetId, transientGeometryId: targetId,
    }
  }
  return none
}


// Memoizes the per-tree key set below. Keyed by the root node object so a
// model reload (new tree object) naturally gets a fresh set, and the old one
// is GC-able with its tree.
const treeKeySetCache = new WeakMap()


/**
 * Set of `occurrencePathKey`s for every node of a spatial tree — the "paths
 * the NavTree actually has" universe that `trimToTreeOccurrencePath` trims
 * geometry-side paths against. Memoized per root-node object (WeakMap), so
 * calling this per scene pick costs one tree walk per loaded model, not per
 * click. Returns null for a missing/invalid root. Empty set (still returned,
 * and cached) means the tree carries no occurrence paths — IFC, or a pre-0.9.0
 * cache artifact.
 *
 * @param {object|null|undefined} rootNode spatial-structure root element
 * @return {Set<string>|null}
 */
export function occurrencePathKeySetForTree(rootNode) {
  if (!rootNode || typeof rootNode !== 'object') {
    return null
  }
  const cached = treeKeySetCache.get(rootNode)
  if (cached) {
    return cached
  }
  const keys = new Set()
  const stack = [rootNode]
  while (stack.length > 0) {
    const node = stack.pop()
    if (Array.isArray(node.occurrencePath) && node.occurrencePath.length > 0) {
      keys.add(occurrencePathKey(node.occurrencePath))
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && typeof child === 'object') {
          stack.push(child)
        }
      }
    }
  }
  treeKeySetCache.set(rootNode, keys)
  return keys
}


const soleRootCache = new WeakMap()


/**
 * The tree's root product, when it is the only node with an EMPTY occurrence
 * path; otherwise null.
 *
 * An empty path means "no NAUO above this". Conway gives it to the root of a
 * file's product structure and to that root's own geometry, so in a file with
 * ONE top-level product exactly one node has it and every empty-path
 * placement belongs to that node. This is what lets a scene pick of such a
 * placement name a NavTree row, which neither of the usual keys can (#1909):
 * the pick reports the geometry's `product_definition_shape` while the row is
 * the `product_definition`, and the empty path joins on nothing.
 *
 * A file with several disconnected top-level products is deliberately NOT
 * resolved. Conway wraps them in a synthetic `Model` node and gives the
 * wrapper and every genuine root `occurrencePath: []`, so the empty path names
 * no one part. Telling them apart needs the shape-to-definition link, which
 * the tree does not carry (it is the same gap as the multi-root half of
 * #1901, and `glbPortable.js#hasSingleEmptyPathNode` draws the same line for
 * the export). Returning null there leaves the pick at type level, as before:
 * no row highlighted, never the wrong one.
 *
 * Ephemeral solid rows are counted like any other, so a tree that gives a
 * solid its part's empty path (the pre-conway#628 shape) reads as ambiguous
 * and degrades the same way.
 *
 * Memoized per root-node object, like `occurrencePathKeySetForTree`.
 *
 * @param {object|null|undefined} rootNode spatial-structure root element
 * @return {object|null} the sole empty-path node, or null
 */
export function findSoleRootNode(rootNode) {
  if (!rootNode || typeof rootNode !== 'object') {
    return null
  }
  if (soleRootCache.has(rootNode)) {
    return soleRootCache.get(rootNode)
  }
  let found = null
  let count = 0
  const stack = [rootNode]
  while (stack.length > 0) {
    const node = stack.pop()
    if (Array.isArray(node.occurrencePath) && node.occurrencePath.length === 0) {
      found = node
      count++
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && typeof child === 'object') {
          stack.push(child)
        }
      }
    }
  }
  const sole = count === 1 ? found : null
  soleRootCache.set(rootNode, sole)
  return sole
}


/**
 * The key a placement and a tree node share under the (occurrence path, owner)
 * join: the path's `occurrencePathKey`, then the owner's express id.
 *
 * @param {Array<number>} path NAUO express ids, root→leaf (`[]` for a root)
 * @param {number|string} ownerId the placement's owner, the
 *   `product_definition_shape` its row reports as its parent
 * @return {string}
 */
export function occurrenceOwnerKey(path, ownerId) {
  return `${occurrencePathKey(path)}|${ownerId}`
}


const ownerIndexCache = new WeakMap()


/**
 * Every tree node, keyed by (occurrence path, owner) for each
 * `product_definition_shape` the node lists in
 * `productDefinitionShapeExpressIDs`, plus the own-id aliases below. Null
 * when that keys nothing: IFC, a scene-graph tree, or a one-product STEP tree
 * from an engine (or a cache artifact written by one) that predates the lists,
 * whose only empty-path node is the root.
 *
 * Why the pair: a placement reports its geometry's owner, the PDS, while the
 * tree is keyed on what that PDS describes (the `product_definition` for a
 * part's own geometry, the NAUO for an occurrence's). Conway lists on each
 * node the PDSs that describe it (conway#723), so path plus owner names
 * exactly one node. Neither half does alone: every top-level part of a
 * multi-root file has the path `[]`, and a part reused at many occurrences
 * reports one PDS from all of them.
 *
 * A placement can also report the part's own `product_definition` as its
 * owner, when its SDR names the definition directly with no PDS between —
 * the case `glbPortable.js#rowKeyOf` joins through `emptyPathNodeIds`. So
 * every empty-path node below the tree root is ALSO keyed by (`[]`, its own
 * `expressID`). Not the tree root itself: in a multi-root file that is
 * Conway's synthetic `Model` wrapper, which owns no geometry and must never
 * be named (in a one-product file it is the sole root, which
 * `findRootLevelOwnerNode` falls back to anyway). Added whether or not any
 * node lists a shape: when every part of a multi-root file uses a direct SDR,
 * no list is non-empty (and `bldrsSpatialTree#serializeNode` drops the empty
 * ones), yet these aliases are the only join there is. That is safe for a
 * list-less tree from an older engine or cache too. Express ids are unique
 * within a file, so an alias matches only a placement that really reports
 * that `product_definition` as its owner, and a definition's key cannot
 * collide with a shape's. A placement owned by a PDS the tree does not list
 * still finds nothing, as before. What a list-less tree does gain is a
 * `findRootLevelProductNode` answer for each part, so a row click or a
 * permalink reaches `rootLevelInstancesOfProduct`. Where that partition comes
 * back empty, its callers fall back to the selection the part had before
 * (`rootLevelSelectionForAnchors` adds nothing, `resolveRootOnlyElementPath`
 * hands the link back to the occurrence/scalar path).
 *
 * Memoized per root-node object, like `occurrencePathKeySetForTree`.
 *
 * @param {object|null|undefined} rootNode spatial-structure root element
 * @return {Map<string, object>|null}
 */
export function occurrenceOwnerIndex(rootNode) {
  if (!rootNode || typeof rootNode !== 'object') {
    return null
  }
  if (ownerIndexCache.has(rootNode)) {
    return ownerIndexCache.get(rootNode)
  }
  const index = new Map()
  const emptyPathParts = []
  const stack = [rootNode]
  while (stack.length > 0) {
    const node = stack.pop()
    const owners = node.productDefinitionShapeExpressIDs
    if (node !== rootNode && Array.isArray(node.occurrencePath) && node.occurrencePath.length === 0) {
      emptyPathParts.push(node)
    }
    if (Array.isArray(node.occurrencePath) && Array.isArray(owners)) {
      for (const owner of owners) {
        const key = occurrenceOwnerKey(node.occurrencePath, owner)
        // First in walk order wins. Conway's join test holds every row of its
        // fixtures to exactly one node, so a collision is a malformed tree.
        if (!index.has(key)) {
          index.set(key, node)
        }
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && typeof child === 'object') {
          stack.push(child)
        }
      }
    }
  }
  // Not gated on the tree listing any shape: an all-direct-SDR multi-root
  // file lists none, and these are its only keys (see the doc above).
  for (const part of emptyPathParts) {
    const key = occurrenceOwnerKey([], part.expressID)
    if (!index.has(key)) {
      index.set(key, part)
    }
  }
  const result = index.size > 0 ? index : null
  ownerIndexCache.set(rootNode, result)
  return result
}


/**
 * The top-level product that owns a ROOT-LEVEL placement (empty occurrence
 * path), or null.
 *
 * The exact answer is the (`[]`, owner) join (`occurrenceOwnerIndex`), which
 * is what tells the parts of a multi-root file apart: Conway gives each of
 * them, and the synthetic `Model` wrapper, the empty path (#1901, #1909). When
 * the join finds nothing — a tree without the owner lists, or an owner the
 * tree does not list (a free representation) — this falls back to the
 * one-product rule (`findSoleRootNode`), which is what every caller did
 * before the lists existed. In a one-product tree the two agree whenever the
 * join answers at all, since only the root has the empty path, so a
 * single-root file resolves as it always did.
 *
 * @param {object|null|undefined} rootNode spatial-structure root element
 * @param {number|string} ownerId the placement's owner express id
 * @return {object|null}
 */
export function findRootLevelOwnerNode(rootNode, ownerId) {
  const index = occurrenceOwnerIndex(rootNode)
  return index?.get(occurrenceOwnerKey([], ownerId)) ?? findSoleRootNode(rootNode)
}


/**
 * The top-level product row `id` names, or null: the sole empty-path node of
 * a one-product tree, or one of the parts of a multi-root tree (an empty-path
 * node the join keys, which every one below the root is, by its own id if by
 * nothing else). Never the synthetic `Model` wrapper, which lists no owner
 * and is never aliased. Naming a part says nothing about whether it has
 * root-level geometry to select: that is `rootLevelInstancesOfProduct`, and
 * an empty answer there leaves the row to its pre-#1901 selection.
 *
 * @param {object|null|undefined} rootNode spatial-structure root element
 * @param {number|string} id a row's express id
 * @return {object|null}
 */
export function findRootLevelProductNode(rootNode, id) {
  const wanted = Number(id)
  const sole = findSoleRootNode(rootNode)
  if (sole) {
    return sole.expressID === wanted ? sole : null
  }
  const index = occurrenceOwnerIndex(rootNode)
  if (!index) {
    return null
  }
  for (const [key, node] of index) {
    if (key.startsWith('|') && node.expressID === wanted) {
      return node
    }
  }
  return null
}


/**
 * The root-level instances of ONE top-level product, out of the model's
 * (`ShareViewer#getRootLevelInstances`).
 *
 * In a one-product tree that is all of them: every empty-path placement
 * belongs to the sole root, whatever its owner, which is the #1909 rule and
 * stays it. In a multi-root tree a placement belongs to the part whose
 * `productDefinitionShapeExpressIDs` lists its owner, or whose own id IS its
 * owner (a direct SDR, see `occurrenceOwnerIndex`).
 *
 * @param {object|null|undefined} rootNode spatial-structure root element
 * @param {object} productNode a top-level product (`findRootLevelProductNode`)
 * @param {object} rootLevel `{instanceIds, parentExpressIds, instanceOwners}`:
 *   the model's root-level instances, the ids owning them, and
 *   `instanceOwners[i]`, the owner of `instanceIds[i]` (optional)
 * @return {{instanceIds: Array<number>, ownerIds: Array<number>}}
 */
export function rootLevelInstancesOfProduct(rootNode, productNode, rootLevel) {
  const instanceIds = rootLevel?.instanceIds ?? []
  const instanceOwners = rootLevel?.instanceOwners ?? []
  if (findSoleRootNode(rootNode) === productNode) {
    return {instanceIds: [...instanceIds], ownerIds: [...(rootLevel?.parentExpressIds ?? [])]}
  }
  // The part's own id is an owner too: a placement whose SDR names the
  // product_definition directly reports it in place of a PDS (the direct-SDR
  // case `occurrenceOwnerIndex` keys the part by).
  const owners = new Set((productNode?.productDefinitionShapeExpressIDs ?? []).map(Number))
  if (productNode && productNode.expressID !== undefined) {
    owners.add(Number(productNode.expressID))
  }
  const mine = []
  const mineOwners = new Set()
  instanceIds.forEach((id, i) => {
    const owner = Number(instanceOwners[i])
    if (owners.has(owner)) {
      mine.push(id)
      mineOwners.add(owner)
    }
  })
  return {instanceIds: mine, ownerIds: [...mineOwners]}
}


/**
 * The top-level product a ROOT-ONLY permalink names, or null.
 *
 * A pick of a root-level STEP placement writes an element path of just the
 * root's id (`part.step/7`, #1909): occurrence paths omit the root and this
 * selection has none. `CadView#selectElementBasedOnFilepath` otherwise reads
 * only paths of two or more segments as occurrence paths, so such a link
 * restored nothing. This is the gate, kept narrow so every other path is read
 * exactly as before:
 *
 *   - every segment is a whole-segment number (app-written paths are pure ids;
 *     parseInt's prefix parsing would accept `12abc`),
 *   - the first is the root's id, and
 *   - ONE segment: the root is the tree's sole empty-path node
 *     (`findSoleRootNode`), which is what makes "the root's own geometry" mean
 *     one thing. Null for IFC (no occurrence paths).
 *   - TWO segments, in a multi-root file only: a part sits under Conway's
 *     synthetic wrapper, so the link a pick of its own geometry writes is
 *     `wrapper/part` (`part.step/0/3007`, the element table's path to the
 *     row). It names the part when the part is one of the wrapper's children
 *     (`findRootLevelProductNode`) AND, given `getRootLevel`, claims some of the
 *     model's root-level instances (`rootLevelInstancesOfProduct`). A part
 *     that claims none — a multi-root tree without owner lists whose
 *     placements report shapes, or a part with no geometry of its own — stays
 *     null, so the link takes the occurrence/scalar path it did before
 *     (#1901, #1909). A one-product tree never takes this branch, so a
 *     two-segment link there is still an occurrence path.
 *
 * @param {object|null|undefined} rootNode spatial-structure root element
 * @param {Array<string>} parts the element path split on '/', below the model
 *   file
 * @param {Function} [getRootLevel] returns the model's root-level instances
 *   (`ShareViewer#getRootLevelInstances`) as `rootLevelInstancesOfProduct`
 *   takes them. A function, so only a two-segment multi-root link pays for
 *   it; omitted, a part is named without that check.
 * @return {object|null} the product node, or null
 */
export function resolveRootOnlyElementPath(rootNode, parts, getRootLevel) {
  if (!rootNode || !Array.isArray(parts) || !parts.every((part) => /^\d+$/.test(part))) {
    return null
  }
  if (parseInt(parts[0], 10) !== rootNode.expressID) {
    return null
  }
  if (parts.length === 1) {
    return findSoleRootNode(rootNode) === rootNode ? rootNode : null
  }
  // A part of a multi-root file sits under Conway's synthetic wrapper, so the
  // link a pick of its own geometry writes is `wrapper/part` (the element
  // table's path to the row). It is the same root-only selection one level
  // down, and needs the owner lists to name the part (#1901, #1909).
  const twoSegments = 2
  if (parts.length !== twoSegments || findSoleRootNode(rootNode)) {
    return null
  }
  const part = findRootLevelProductNode(rootNode, parts[1])
  if (!part || !(rootNode.children ?? []).includes(part)) {
    return null
  }
  if (typeof getRootLevel === 'function' &&
      rootLevelInstancesOfProduct(rootNode, part, getRootLevel()).instanceIds.length === 0) {
    return null
  }
  return part
}


/**
 * The scene half of a selection that has a top-level product among its
 * anchors: the instances to light and the ids that own the product's own
 * geometry. A top-level product is the sole root of a one-product file, or one
 * of the parts of a multi-root file (`findRootLevelProductNode`); several may
 * be anchored at once, and their instances are unioned.
 *
 * The rule every way of selecting the root agrees on (#1909):
 *   - a scene PICK narrows to the shell(s) clicked: `selectFromInstancePick`
 *     and `toggleRootLevelInstanceSelection` name the instances themselves;
 *   - a ROW click or a PERMALINK means the WHOLE product: the root-level
 *     instances (its own geometry, whose empty path is no key for
 *     `selectedOccurrences`) plus those of every descendant occurrence, which
 *     the lookup would find by path but for the root being skipped. Leaving
 *     the descendants out would narrow an assembly that has geometry of its
 *     own to just that geometry.
 * A shift-click on another row after shift-picking shells recomputes the
 * instances from the anchors, which would widen the picked shells to the whole
 * product (and drop them if the root were skipped), so `keepNarrowing` carries
 * the product's instances already selected instead, so long as the root was
 * already an anchor of the current selection. (A whole-product selection
 * carries whole: all its instances are in that set.)
 *
 * In a multi-root file a part's own instances are the root-level ones whose
 * owner its `productDefinitionShapeExpressIDs` lists
 * (`rootLevelInstancesOfProduct`); in a one-product file they are all of them.
 *
 * Null when no anchor is a top-level product (IFC; the synthetic wrapper), or
 * none of them has root-level geometry it can claim. The last is a plain
 * assembly, or a part of a multi-root tree without owner lists whose
 * placements report shapes it cannot name: its row selects what it always
 * did, and this adds nothing.
 *
 * @param {object} args
 * @param {object|null} args.rootNode spatial-structure root element
 * @param {Array<number|string>} args.anchorIds the selection's anchor rows
 * @param {object} args.rootLevel `{instanceIds, parentExpressIds,
 *   instanceOwners, descendantInstanceIds, descendantInstanceIdsOf}`: the
 *   model's root-level instances, their owners (`ShareViewer#
 *   getRootLevelInstances`), and the instances of every descendant occurrence
 *   of the sole root, or of a given part (both optional)
 * @param {{anchors: Array, instances: Array}} args.current the selection held now
 * @param {boolean} [args.keepNarrowing] carry the selected instances of the product
 * @return {{instanceIds: Array<number>, ownerIds: Array<number>}|null}
 */
export function rootLevelSelectionForAnchors({rootNode, anchorIds, rootLevel, current, keepNarrowing = false}) {
  if (!Array.isArray(anchorIds) || !rootLevel || rootLevel.instanceIds.length === 0) {
    return null
  }
  const products = [...new Set(anchorIds.map((id) => findRootLevelProductNode(rootNode, id)).filter(Boolean))]
  const instanceIds = []
  const ownerIds = []
  for (const product of products) {
    const own = rootLevelInstancesOfProduct(rootNode, product, rootLevel)
    if (own.instanceIds.length === 0) {
      continue
    }
    const isSole = findSoleRootNode(rootNode) === product
    const descendants = isSole ?
      (rootLevel.descendantInstanceIds ?? []) :
      (rootLevel.descendantInstanceIdsOf?.(product) ?? [])
    const wholeProduct = [...new Set([...own.instanceIds, ...descendants])]
    let chosen = wholeProduct
    if (keepNarrowing && Array.isArray(current?.anchors) &&
        current.anchors.map(Number).includes(product.expressID)) {
      const ofProduct = new Set(wholeProduct)
      const productInstances = new Set(own.instanceIds)
      const narrowed = (current.instances ?? []).map(Number).filter((id) => ofProduct.has(id))
      // Only a selection that holds some of the product's OWN geometry is a
      // selection of the product; descendant instances alone belong to their rows.
      if (narrowed.some((id) => productInstances.has(id))) {
        chosen = narrowed
      }
    }
    instanceIds.push(...chosen)
    ownerIds.push(...own.ownerIds)
  }
  if (instanceIds.length === 0) {
    return null
  }
  return {instanceIds: [...new Set(instanceIds)], ownerIds: [...new Set(ownerIds)]}
}


/**
 * The `rootLevel` input `rootLevelSelectionForAnchors` takes, read off the
 * viewer: the model's root-level instances (an empty path), the ids that own
 * them (`instanceOwners`) and their geometry ids (`instanceGeometryIds`), from
 * `ShareViewer#getRootLevelInstances`; plus the instances of every occurrence
 * below the sole root (`descendantInstanceIds`), or below a given part of a
 * multi-root file (`descendantInstanceIdsOf`). Empty where the viewer can't
 * say.
 *
 * One function for every caller that resolves a top-level product's row as
 * its click selects it: CadView's tree funnel and the path dropdown's row
 * preview (NavTree/rowHoverPreview.js, #2555), which had a copy that drifted.
 * A descendant row's `expressID` is passed to the occurrence lookup as the
 * tree holds it, unconverted: `getInstanceIdsForOccurrencePath` filters by it
 * with `===` against the batch's geometry ids, so a converted id in one
 * caller and not the other would make a hover and a click disagree.
 *
 * @param {object|null|undefined} viewer has `getRootLevelInstances` and
 *   `getInstanceIdsForOccurrencePath`; either may be missing
 * @param {object|null|undefined} rootNode the model's tree
 * @return {{instanceIds: Array<number>, parentExpressIds: Array<number>,
 *   instanceOwners: Array<number>, instanceGeometryIds: Array<number|null>,
 *   descendantInstanceIds: Array<number>, descendantInstanceIdsOf: Function}}
 */
export function rootLevelInstancesWithDescendants(viewer, rootNode) {
  const occurrenceIds = (path, geometryExpressId) =>
    typeof viewer?.getInstanceIdsForOccurrencePath === 'function' ?
      viewer.getInstanceIdsForOccurrencePath(0, path, {includeDescendants: true, geometryExpressId}) :
      []
  const descendantsOf = (product) => [...new Set((product?.children ?? []).flatMap((child) =>
    (Array.isArray(child.occurrencePath) && child.occurrencePath.length > 0) ?
      occurrenceIds(child.occurrencePath, child.ephemeral === true ? child.expressID : null) :
      []))]
  if (typeof viewer?.getRootLevelInstances !== 'function') {
    return {
      instanceIds: [], parentExpressIds: [], instanceOwners: [], instanceGeometryIds: [],
      descendantInstanceIds: [], descendantInstanceIdsOf: () => [],
    }
  }
  const rootLevel = viewer.getRootLevelInstances(0)
  // The whole product is the root's own geometry and every occurrence below
  // it. Only worth resolving when the root has geometry of its own.
  const root = findSoleRootNode(rootNode)
  const descendantInstanceIds = (root && rootLevel.instanceIds.length > 0) ? descendantsOf(root) : []
  return {...rootLevel, descendantInstanceIds, descendantInstanceIdsOf: descendantsOf}
}


/**
 * The selection after a shift-pick of one root-level STEP shell (#1909): the
 * instance joins, or leaves if it is already in. Pure; `CadView` supplies the
 * store's selection and the model's root-level instances.
 *
 * The unit toggled is the INSTANCE. Every such shell shares the product's row,
 * so toggling the row (what a shift-click on any other row does) would drop the
 * product on the second shell; and the shell's owner id (`ownerId`, the
 * `product_definition_shape`) is no row, so it cannot be toggled at all. The
 * root row is an anchor while any root-level instance is selected and leaves
 * with the last, taking the root's owner ids with it. Everything else selected
 * (other rows, their instances) is carried over untouched, and `elements` only
 * gains owner ids otherwise, since the instance narrowing decides what is lit.
 *
 * @param {object} args
 * @param {{elements: Array, anchors: Array, instances: Array}} args.selection
 *   the current selection; ids as numbers or strings
 * @param {number} args.rootId the tree root's express id (the product's row)
 * @param {number} args.ownerId the picked shell's owner express id
 * @param {number} args.instanceId the picked instance
 * @param {Array<number>} args.rootInstanceIds every root-level instance
 * @param {Array<number>} args.rootOwnerIds the express ids owning them
 * @param {number|null} [args.occurrenceRow] the row of a single occurrence
 *   selected by a scene pick, which replaces its owner anchor
 * @return {{elements: Array<number>, anchors: Array<number>, instances: Array<number>}}
 */
export function toggleRootLevelInstanceSelection({
  selection, rootId, ownerId, instanceId, rootInstanceIds, rootOwnerIds, occurrenceRow = null,
}) {
  const numbers = (list) => (Array.isArray(list) ? list.map(Number) : [])
  let elements = numbers(selection.elements)
  // A scene pick of a part's occurrence is anchored on the geometry's owner,
  // which is no tree row: its row is `occurrenceRow` (the selection's path
  // leaf, or its solid). Re-express it, as `elementSelection` does for a
  // shift-click, or the pick would join the selection without its NavTree row
  // and be dropped from the `#sel:` link, which only names rows.
  let anchors = occurrenceRow === null ? numbers(selection.anchors) : [Number(occurrenceRow)]
  let instances = numbers(selection.instances)
  if (instances.includes(instanceId)) {
    instances = instances.filter((id) => id !== instanceId)
    const rootLevel = new Set(rootInstanceIds)
    if (!instances.some((id) => rootLevel.has(id))) {
      const owners = new Set(rootOwnerIds.map(Number))
      anchors = anchors.filter((id) => id !== rootId)
      elements = elements.filter((id) => !owners.has(id))
    }
  } else {
    instances = [...instances, instanceId]
    if (!anchors.includes(rootId)) {
      anchors = [...anchors, rootId]
    }
    if (!elements.includes(Number(ownerId))) {
      elements = [...elements, Number(ownerId)]
    }
  }
  return {elements, anchors, instances}
}


/**
 * Trim a geometry-side occurrence path to the deepest prefix the spatial tree
 * knows.
 *
 * Why geometry and tree paths can differ: Conway stamps geometry with one path
 * segment per child `shape_representation` level of the assembly walk, and
 * only CDSR-placed children carry a NAUO id — a part whose brep hangs off its
 * placement representation through a plain `shape_representation_relationship`
 * (Alibre / ST-Developer exports, e.g. the Arty_Z7 board) gets the SRR's own
 * express id appended. The product-structure tree keys nodes on NAUO ids only,
 * so those geometry paths are strictly deeper than any tree node's path and an
 * exact-key join misses. Trimming to the deepest tree-known prefix restores
 * the shared key space (see design/new/step-occurrence-selection.md
 * §"Geometry paths can extend below tree leaves").
 *
 * Returns the path unchanged when the tree has no occurrence keys to trim
 * against (null/empty set — IFC or an old cache), and null when the path is
 * empty or shares no prefix with the tree (callers degrade to type-level
 * selection, same as having no path).
 *
 * @param {Array<number>|null|undefined} path geometry-side occurrence path
 * @param {Set<string>|null|undefined} treeKeys from `occurrencePathKeySetForTree`
 * @return {Array<number>|null}
 */
export function trimToTreeOccurrencePath(path, treeKeys) {
  if (!Array.isArray(path) || path.length === 0) {
    return null
  }
  if (!treeKeys || treeKeys.size === 0) {
    return path
  }
  for (let len = path.length; len > 0; len--) {
    if (treeKeys.has(occurrencePathKey(path.slice(0, len)))) {
      return path.slice(0, len)
    }
  }
  return null
}


/**
 * The STEP occurrences a selection names, for the operations that act on
 * geometry — highlight, hide, isolate. A tree node's id is its NAUO (or, for
 * a named body, the solid's) express id, which never owns geometry: the
 * geometry is keyed by the shared product_definition_shape, so those ids have
 * to be resolved through each node's occurrence path
 * (`ShareViewer.getInstanceIdsForOccurrencePath`).
 *
 * A single selection carries its exact occurrence (`occurrencePath` /
 * `solidExpressId`, from the selection funnel). A multi-selection carries
 * its occurrences as rows (`rows`, store `selectedOccurrenceRows`) when its
 * source knew them: a scoped search's hits, a shift-click on a row or a pick,
 * a `#sel:o…` link (#2531). Those are taken as they are. Without rows (an
 * IFC tree, a model-wide search, a `#sel:e…` link written before #2531, an
 * assistant tool's row ids), the anchors are looked up in the tree, taking
 * every node with that id: the duplicates of a reused sub-assembly share
 * NAUO ids, and the ids alone can't tell which was meant.
 *
 * Rows, when given, are the whole of the selection's pathful occurrences: an
 * anchor with no row of its own is one with no path (a top-level product,
 * which `rootLevelSelectionForAnchors` resolves), not one to look up by id.
 *
 * Empty for IFC and scene-graph trees, whose nodes carry no occurrence path.
 *
 * @param {object} args
 * @param {object|null} args.rootNode spatial-structure root element
 * @param {Array<number|string>} args.anchorIds the ids the user selected
 * @param {Array<number>|null} [args.occurrencePath] the single selection's path
 * @param {number|null} [args.solidExpressId] the single selection's solid
 * @param {Array<object>|null} [args.rows] a multi-selection's own
 *   occurrences, `{nodeId, occurrencePath, solidExpressId}` each
 * @return {Array<object>} `{nodeId, occurrencePath, solidExpressId}`, one per
 *   occurrence (solidExpressId null unless a named body is meant)
 */
export function selectedOccurrences({rootNode, anchorIds, occurrencePath = null, solidExpressId = null, rows = null}) {
  if (Array.isArray(occurrencePath) && occurrencePath.length > 0) {
    return [{
      nodeId: solidExpressId ?? occurrencePath[occurrencePath.length - 1],
      occurrencePath,
      solidExpressId: solidExpressId ?? null,
    }]
  }
  if (Array.isArray(rows) && rows.length > 0) {
    return rows.map(({nodeId, occurrencePath: path, solidExpressId: solid}) =>
      ({nodeId: Number(nodeId), occurrencePath: path, solidExpressId: solid ?? null}))
  }
  const wanted = new Set((anchorIds ?? []).map(Number).filter(Number.isFinite))
  if (!rootNode || wanted.size === 0 || !(occurrencePathKeySetForTree(rootNode)?.size > 0)) {
    return []
  }
  const out = []
  const seen = new Set()
  const stack = [rootNode]
  while (stack.length > 0) {
    const node = stack.pop()
    const id = Number(node.expressID)
    if (wanted.has(id) && Array.isArray(node.occurrencePath) && node.occurrencePath.length > 0) {
      const solid = node.ephemeral === true ? id : null
      const key = `${occurrencePathKey(node.occurrencePath)}#${solid}`
      if (!seen.has(key)) {
        seen.add(key)
        out.push({nodeId: id, occurrencePath: node.occurrencePath, solidExpressId: solid})
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && typeof child === 'object') {
          stack.push(child)
        }
      }
    }
  }
  return out
}


/**
 * The occurrences under `nodes` that together hold exactly the instances in
 * `wanted`, as few as the tree allows: a node all of whose instances (its
 * descendants' included) are wanted is one entry, and the walk goes below a
 * node only when some of them are not. This is how a whole-product hide or
 * isolate of a top-level STEP product is split into rows (#1924): the
 * product's own root-level instances have no path and stay with the
 * product's row, and everything below it goes to the occurrences it belongs
 * to, so each row's eye reads its own state and each is written to the `#d:`
 * link by its path.
 *
 * Every entry stands for exactly the instances its ref reads back as: a row's
 * `o<path>` resolves to everything at and below the path, and a geometry
 * piece's `o<path>.<geometry id>` to that geometry at and below it
 * (`visibilityHash.js#resolveOccurrence`). So a node that is only partly
 * wanted, whose children don't account for the rest (geometry placed at the
 * node's own path, beside children), can't keep that rest as its own row:
 * its row reads back as all of it, children included (codex on #2001). The
 * rest is named by the node's geometry pieces (`piecesOf`) that lie wholly
 * inside it. What no piece names exactly is left as one entry marked
 * `inexact`: hidden exactly in the session, but with no ref that reads back
 * as just it, so the link leaves the state out (`visibilityHash.js`).
 *
 * @param {Array<object>} nodes tree nodes (a product's children)
 * @param {Set<number>} wanted instance ids to cover
 * @param {Function} instancesOf `(node) => Array<number>`: a node's
 *   instances, its descendants' included (`getInstanceIdsForOccurrencePath`)
 * @param {Function} [piecesOf] `(node) => Array<{geometryExpressId,
 *   instanceIds}>`: the geometry pieces at and below a node, each with the
 *   instances it resolves to the way the link reads it back. Without it,
 *   every such rest is `inexact`.
 * @return {Array<object>} `{nodeId, occurrencePath, solidExpressId,
 *   instanceIds}`, the same row identity `selectedOccurrences` gives (for a
 *   piece, the geometry id is the node id and the solid id), plus
 *   `inexact: true` on a rest no ref names
 */
export function coverInstancesByOccurrences(nodes, wanted, instancesOf, piecesOf = null) {
  const out = []
  if (!(wanted?.size > 0)) {
    return out
  }
  for (const node of nodes ?? []) {
    if (!node || !Array.isArray(node.occurrencePath) || node.occurrencePath.length === 0) {
      continue
    }
    const ids = instancesOf(node)
    const hit = ids.filter((id) => wanted.has(id))
    if (hit.length === 0) {
      continue
    }
    const id = Number(node.expressID)
    const solid = node.ephemeral === true ? id : null
    const path = node.occurrencePath
    if (hit.length === ids.length) {
      out.push({nodeId: id, occurrencePath: path, solidExpressId: solid, instanceIds: ids})
      continue
    }
    const below = coverInstancesByOccurrences(node.children, new Set(hit), instancesOf, piecesOf)
    out.push(...below)
    const rest = new Set(hit)
    below.forEach(({instanceIds}) => instanceIds.forEach((instanceId) => rest.delete(instanceId)))
    for (const {geometryExpressId, instanceIds} of (rest.size > 0 && piecesOf ? piecesOf(node) : [])) {
      if (instanceIds.length > 0 && instanceIds.every((instanceId) => rest.has(instanceId))) {
        out.push({nodeId: geometryExpressId, occurrencePath: path, solidExpressId: geometryExpressId, instanceIds})
        instanceIds.forEach((instanceId) => rest.delete(instanceId))
      }
    }
    if (rest.size > 0) {
      out.push({
        nodeId: id, occurrencePath: path, solidExpressId: solid,
        instanceIds: hit.filter((instanceId) => rest.has(instanceId)), inexact: true,
      })
    }
  }
  return out
}


/**
 * One occurrence's identity, as a map key: its path plus, for a named body,
 * the solid's id. A row id can't be the key: the duplicates of a reused
 * sub-assembly share theirs, and each copy hides on its own.
 *
 * @param {Array<number>|null} occurrencePath
 * @param {number|null} [solidExpressId]
 * @param {number} [nodeId] the fallback for an occurrence hidden without its
 *   path
 * @return {string}
 */
export function occurrenceKey(occurrencePath, solidExpressId = null, nodeId = undefined) {
  return Array.isArray(occurrencePath) && occurrencePath.length > 0 ?
    `${occurrencePathKey(occurrencePath)}#${solidExpressId ?? ''}` :
    `#${nodeId}`
}


/**
 * The occurrence row a tree node is, in the identity `selectedOccurrences`
 * gives a multi-selection's rows: the node's path, and its own id as the
 * solid when it is a named body (an ephemeral solid row). Null for a node
 * with no path (IFC, scene graphs, a top-level product), which is selected by
 * its id.
 *
 * @param {object} node a spatial-tree node, or a NavTree row mapped from one
 * @return {object|null} `{nodeId, occurrencePath, solidExpressId}`
 */
export function occurrenceRowOfNode(node) {
  if (!node || !Array.isArray(node.occurrencePath) || node.occurrencePath.length === 0) {
    return null
  }
  const id = Number(node.expressID)
  return {nodeId: id, occurrencePath: node.occurrencePath, solidExpressId: node.ephemeral === true ? id : null}
}


/**
 * The keys (`occurrenceKey`) of a multi-selection's occurrence rows, for the
 * readers that ask "is this tree node selected?" (NavTree rows, the path
 * dropdown's hits). Null without rows: the reader then decides by id, as it
 * always has (IFC, a selection made without its occurrences).
 *
 * @param {Array<object>|null|undefined} rows store `selectedOccurrenceRows`
 * @return {Set<string>|null}
 */
export function occurrenceRowKeySet(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return null
  }
  return new Set(rows.map(({occurrencePath, solidExpressId}) => occurrenceKey(occurrencePath, solidExpressId ?? null)))
}


/**
 * Whether a tree node is one of a multi-selection's occurrence rows.
 * Undefined when the rows can't say (no rows, or a node with no path), so
 * the caller falls back to its id test.
 *
 * @param {object} node a spatial-tree node, or a NavTree row mapped from one
 * @param {Set<string>|null} rowKeys from `occurrenceRowKeySet`
 * @return {boolean|undefined}
 */
export function isNodeInOccurrenceRows(node, rowKeys) {
  if (rowKeys === null || rowKeys === undefined) {
    return undefined
  }
  const row = occurrenceRowOfNode(node)
  return row === null ? undefined : rowKeys.has(occurrenceKey(row.occurrencePath, row.solidExpressId))
}


/**
 * A multi-selection's rows after a shift-click or shift-pick on one
 * occurrence (#2531): it joins at the end, or leaves when it is already in.
 * The unit is the occurrence, not the id: a reused part's other occurrences,
 * which share its id, are left as they are. Pure.
 *
 * @param {Array<object>} rows the rows held now
 * @param {object} row the clicked occurrence, `{nodeId, occurrencePath, solidExpressId}`
 * @return {{rows: Array<object>, isAdded: boolean}}
 */
export function toggleOccurrenceRow(rows, row) {
  const key = occurrenceKey(row.occurrencePath, row.solidExpressId ?? null)
  const held = Array.isArray(rows) ? rows : []
  const kept = held.filter(({occurrencePath, solidExpressId}) =>
    occurrenceKey(occurrencePath, solidExpressId ?? null) !== key)
  if (kept.length < held.length) {
    return {rows: kept, isAdded: false}
  }
  return {
    rows: [...held, {nodeId: Number(row.nodeId), occurrencePath: row.occurrencePath, solidExpressId: row.solidExpressId ?? null}],
    isAdded: true,
  }
}
