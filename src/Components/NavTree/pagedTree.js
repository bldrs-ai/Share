import {reifyName} from '@bldrs-ai/ifclib'
import {occurrencePathKey} from '../../utils/occurrencePaths'
import {compareNodeLabels, spatialChildren, spatialExtraRows, spatialRowFields} from './treeRows'


/**
 * The new shell's tree as a virtual sequence of rows (design/new/
 * interface-shell.md §2.2, Follow-up T, #2533; NavTreePanel's hosted
 * `isPaged`). The owner: "have the navtree expanded by default up to 2 full
 * windows.. for larger navtrees implement scrolled paging with both top and
 * bottom eviction after very generous memory allotments are used".
 *
 * Two parts, held differently:
 *
 * - The skeleton: one small record per node (its parent, its children, its
 *   place among them, and `inner`, how many rows its children take while it
 *   is open), built once per tree. A node's row count is 1, plus `inner`
 *   while it is open, so the list's length (`total`) is the whole tree's and
 *   the scrollbar reflects all of it. A row is found by index by walking
 *   the counts down from the top (depth times fan-out, nothing allocated
 *   for the rows above it), and a node's index by summing its earlier
 *   siblings' counts on the way up. A caret changes the counts of its
 *   node's ancestors only (`sync`), and a STEP part's transient rows only
 *   its own (`setTransient`): no scroll, key or caret walks the whole tree.
 * - The rows: what the list draws (a name from reifyName, a kind, the row
 *   object), built a page at a time, `PAGE_ROWS` rows, on demand. The list
 *   asks for the rows around its viewport (`ensure`); once more than the
 *   allotment's rows are held, the pages farthest from the viewport go, at
 *   either end, and are built again if scrolled back to. Below the
 *   allotment nothing is dropped. Any change of counts drops every page,
 *   since every index after the change moved; the list then builds the
 *   few pages it draws.
 *
 * Open is "expanded unless the user collapsed it" (`isOpenRule`): every
 * node starts open, so the tree reads as an outline in document order (each
 * node, then its children, down to the leaves).
 */


/**
 * How many rows the paged tree holds built before it drops the pages
 * farthest from the viewport. "Very generous" (the owner): a held row costs
 * about ROW_BYTES, so this is about 23 MB of rows, some 3,500 windows of a
 * desktop's rows, and a model with fewer nodes than this never drops a
 * page. The skeleton (about SKELETON_BYTES a node) is held for the whole
 * tree regardless; it is what keeps the scrollbar and a far selection's
 * index exact. (The old flatten held about 260 bytes a node, for every node,
 * on every change of the expansion.)
 */
export const ROW_ALLOTMENT = 100000


/**
 * A held row's cost in bytes: measured in Node's heap (after GC) on a
 * synthetic 200,000-node IFC-shaped tree with Revit-length names and kinds
 * (design/new/interface-shell.md, Follow-up T)
 */
export const ROW_BYTES = 230


/** A node's skeleton record's cost in bytes, its lookups included, measured likewise */
export const SKELETON_BYTES = 150


/** Rows built at a time */
export const PAGE_ROWS = 200


/**
 * @param {Set<string>} expanded The user's opened ids
 * @param {Set<string>} collapsed The user's closed ids
 * @param {string} nodeId
 * @return {boolean} Open unless the user closed it; an id in both (a
 *   selection's ancestors, opened by CadView after a collapse) is open
 */
export function isOpenRule(expanded, collapsed, nodeId) {
  return expanded.has(nodeId) || !collapsed.has(nodeId)
}


/** The paged tree; see the module's comment */
export class PagedTree {
  /**
   * @param {object} args
   * @param {object|Array|null} args.treeData The spatial root, or the types
   *   (NavTreePanel's treeData, the filter's when filtered)
   * @param {boolean} args.isNavTree Spatial (true) or types tree
   * @param {object} args.model For names
   * @param {object} [args.transientTreeNodes] Store `transientTreeNodes`
   * @param {Function} [args.typeLabel] The types tree's label for a type name
   * @param {boolean} [args.hasKinds] Give rows a `kind` (treeRows.js)
   * @param {Array<string>} [args.expandedIds] The user's opened ids
   * @param {Array<string>} [args.collapsedIds] The user's closed ids
   * @param {number} [args.allotment] Rows held before pages are dropped
   * @param {number} [args.pageRows] Rows per page
   */
  constructor({
    treeData, isNavTree, model, transientTreeNodes = {}, typeLabel = (name) => name, hasKinds = false,
    expandedIds = [], collapsedIds = [], allotment = ROW_ALLOTMENT, pageRows = PAGE_ROWS,
  }) {
    this.isNavTree = isNavTree
    this.model = model
    this.typeLabel = typeLabel
    this.hasKinds = hasKinds
    this.transientTreeNodes = transientTreeNodes
    this.expandedIds = expandedIds
    this.collapsedIds = collapsedIds
    this.expanded = new Set(expandedIds)
    this.collapsed = new Set(collapsedIds)
    this.allotment = allotment
    this.pageRows = pageRows
    // Ordering policy discriminant, as getVisibleNodes': a raw scenegraph
    // tree's siblings sort by label, an IFC / STEP tree's keep its order.
    this.isSceneGraphTree = treeData?.isObject3D === true
    /** Pages of built rows, by page number */
    this.pages = new Map()
    /** Pages dropped so far (for tests and the measurements) */
    this.evictedPages = 0
    /** Bumped on every change of counts, so a host can redraw */
    this.version = 0
    // The lookups hold a record, or an array of them where a key repeats,
    // so a tree of unique ids costs one Map entry a node (Follow-up T's
    // measurements). nodeId → records: a STEP id repeats under each
    // occurrence, and they open and close together, as the old tree's
    // expansion does. A tree node's nodeId is its expressID, so this is the
    // lookup by id for a selection too.
    this.byNodeId = new Map()
    // String expressID → records, for the rows whose nodeId isn't their id:
    // a STEP part's transient rows.
    this.extraByExpressId = new Map()
    // Occurrence path key → records (STEP only), for a STEP selection, and
    // for the parts whose transient rows a pick adds.
    this.byPathKey = new Map()
    this.top = {parent: null, kids: [], inner: 0, depth: -1, pos: 0, nodeId: null}
    if (treeData) {
      this.build(treeData)
    }
  }

  /** @return {number} Rows in the whole tree, as it is opened */
  get total() {
    return this.top.inner
  }

  /** @return {number} Rows held built */
  get heldRows() {
    let rows = 0
    for (const page of this.pages.values()) {
      rows += page.length
    }
    return rows
  }

  /**
   * @param {object} rec A skeleton record
   * @return {boolean}
   */
  isOpen(rec) {
    return rec.kids.length > 0 && isOpenRule(this.expanded, this.collapsed, rec.nodeId)
  }

  /**
   * @param {object} rec
   * @return {number} The rows `rec` takes: its own, and its open children's
   */
  count(rec) {
    return this.isOpen(rec) ? 1 + rec.inner : 1
  }

  /** @param {object|Array} treeData */
  build(treeData) {
    if (this.isNavTree) {
      const root = this.record(treeData, this.top, 0)
      this.top.kids = [root]
      this.buildSpatial(root)
    } else {
      this.top.kids = treeData.map((type, pos) => {
        const rec = this.record(null, this.top, pos)
        rec.nodeId = type.name
        rec.type = type
        rec.kids = type.elements.map((elt, eltPos) => {
          const kid = this.record(elt, rec, eltPos)
          this.index(kid)
          return kid
        })
        rec.inner = rec.kids.length
        this.index(rec)
        return rec
      })
    }
    this.top.inner = this.top.kids.reduce((sum, kid) => sum + this.count(kid), 0)
  }

  /**
   * @param {object|null} raw The tree node, or null for a type or an extra row
   * @param {object} parent Its parent's record
   * @param {number} pos Its place among the parent's children
   * @return {object} A skeleton record
   */
  record(raw, parent, pos) {
    return {
      raw,
      parent,
      pos,
      depth: parent.depth + 1,
      // Shared until the record gets children (a leaf's never changes).
      kids: NO_KIDS,
      inner: 0,
      nodeId: raw ? String(raw.expressID) : null,
    }
  }

  /** @param {object} rec Add to the lookups */
  index(rec) {
    addTo(this.byNodeId, rec.nodeId, rec)
    if (rec.extra?.expressID !== undefined) {
      addTo(this.extraByExpressId, String(rec.extra.expressID), rec)
    }
    const path = rec.raw ? rec.raw.occurrencePath : rec.extra?.occurrencePath
    if (Array.isArray(path)) {
      addTo(this.byPathKey, occurrencePathKey(path), rec)
    }
  }

  /** @param {object} rec Remove from the lookups (a transient row going) */
  unindex(rec) {
    removeFrom(this.byNodeId, rec.nodeId, rec)
    if (rec.extra?.expressID !== undefined) {
      removeFrom(this.extraByExpressId, String(rec.extra.expressID), rec)
    }
    if (Array.isArray(rec.extra?.occurrencePath)) {
      removeFrom(this.byPathKey, occurrencePathKey(rec.extra.occurrencePath), rec)
    }
  }

  /**
   * Build the spatial skeleton below `rootRec`. Iterative, so a deep tree
   * doesn't run out of stack; children before their parent's sum.
   *
   * @param {object} rootRec
   */
  buildSpatial(rootRec) {
    this.index(rootRec)
    const order = []
    const stack = [rootRec]
    while (stack.length > 0) {
      const rec = stack.pop()
      order.push(rec)
      const children = spatialChildren(rec.raw)
      const kids = children.map((child, pos) => this.record(child, rec, pos))
      if (this.isSceneGraphTree) {
        for (const kid of kids) {
          kid.label = reifyName({properties: this.model}, kid.raw)
        }
        // Stable: unnamed siblings keep their scenegraph order.
        kids.sort(compareNodeLabels)
        kids.forEach((kid, pos) => {
          kid.pos = pos
        })
      }
      const extras = this.extraRecords(rec, kids)
      if (kids.length > 0 || extras.length > 0) {
        rec.kids = extras.length > 0 ? kids.concat(extras) : kids
      }
      for (const kid of kids) {
        this.index(kid)
        stack.push(kid)
      }
    }
    // Children are counted before their parents: reverse of a pre-order.
    for (let i = order.length - 1; i >= 0; i--) {
      const rec = order[i]
      rec.inner = rec.kids.reduce((sum, kid) => sum + this.count(kid), 0)
    }
  }

  /**
   * A STEP part's transient and "N more…" rows (treeRows.js#spatialExtraRows)
   *
   * @param {object} rec The part's record
   * @param {Array<object>} treeKids Its tree children's records
   * @return {Array<object>} Records, indexed, to follow them
   */
  extraRecords(rec, treeKids) {
    const childIds = treeKids.map((kid) => kid.raw.expressID)
    return spatialExtraRows(rec.raw, childIds, this.transientTreeNodes).map((extra, i) => {
      const kid = this.record(null, rec, treeKids.length + i)
      kid.nodeId = extra.nodeId
      kid.extra = extra
      this.index(kid)
      return kid
    })
  }

  /**
   * Bring the counts up to the user's expansion: only the ids whose open
   * state changed, and for each of their records only its ancestors
   * (`bubble`). Idempotent, so a host can call it on every render.
   *
   * @param {Array<string>} expandedIds
   * @param {Array<string>} collapsedIds
   * @return {boolean} Whether any count changed
   */
  sync(expandedIds, collapsedIds) {
    if (expandedIds === this.expandedIds && collapsedIds === this.collapsedIds) {
      return false
    }
    const nextExpanded = new Set(expandedIds)
    const nextCollapsed = new Set(collapsedIds)
    const candidates = new Set()
    for (const [before, after] of [[this.expanded, nextExpanded], [this.collapsed, nextCollapsed]]) {
      for (const id of before) {
        if (!after.has(id)) {
          candidates.add(id)
        }
      }
      for (const id of after) {
        if (!before.has(id)) {
          candidates.add(id)
        }
      }
    }
    const flips = [...candidates].filter((id) =>
      isOpenRule(this.expanded, this.collapsed, id) !== isOpenRule(nextExpanded, nextCollapsed, id))
    // One id at a time: `isOpen` reads the sets, so each flip moves the id
    // into the next sets before its records' counts bubble up, and the
    // ancestors it passes are as open as they are at that moment.
    for (const id of flips) {
      const wasOpen = isOpenRule(this.expanded, this.collapsed, id)
      if (wasOpen) {
        this.expanded.delete(id)
        this.collapsed.add(id)
      } else {
        this.collapsed.delete(id)
        this.expanded.add(id)
      }
      for (const rec of listOf(this.byNodeId, id)) {
        if (rec.kids.length > 0) {
          this.bubble(rec.parent, wasOpen ? -rec.inner : rec.inner)
        }
      }
    }
    this.expanded = nextExpanded
    this.collapsed = nextCollapsed
    this.expandedIds = expandedIds
    this.collapsedIds = collapsedIds
    if (flips.length > 0) {
      this.changed()
      return true
    }
    return false
  }

  /**
   * New transient rows (a pick, a permalink or a "more" click): rebuild the
   * extra rows of only the parts whose entry changed.
   *
   * @param {object} transientTreeNodes Store `transientTreeNodes`
   * @return {boolean} Whether any count changed
   */
  setTransient(transientTreeNodes) {
    const before = this.transientTreeNodes
    if (transientTreeNodes === before || !this.isNavTree) {
      this.transientTreeNodes = transientTreeNodes
      return false
    }
    this.transientTreeNodes = transientTreeNodes
    const keys = new Set([...Object.keys(before), ...Object.keys(transientTreeNodes)])
    let isChanged = false
    for (const key of keys) {
      if (before[key] === transientTreeNodes[key]) {
        continue
      }
      for (const rec of [...listOf(this.byPathKey, key)]) {
        if (!rec.raw || rec.raw.ephemeral === true) {
          continue
        }
        const oldCount = this.count(rec)
        const treeKids = rec.kids.filter((kid) => kid.raw)
        rec.kids.filter((kid) => !kid.raw).forEach((kid) => this.unindex(kid))
        const extras = this.extraRecords(rec, treeKids)
        rec.kids = (treeKids.length > 0 || extras.length > 0) ? treeKids.concat(extras) : NO_KIDS
        rec.inner = rec.kids.reduce((sum, kid) => sum + this.count(kid), 0)
        // The part's own count moved (it may have gained its first row,
        // and so opened): its parent's children take that much more.
        this.bubble(rec.parent, this.count(rec) - oldCount)
        isChanged = true
      }
    }
    if (isChanged) {
      this.changed()
    }
    return isChanged
  }

  /**
   * A child of `rec` now takes `delta` more rows: add it to `rec`'s
   * children's rows and, while `rec` is open (so its own count changed too),
   * to its parent's, up to the top.
   *
   * @param {object|null} rec
   * @param {number} delta
   */
  bubble(rec, delta) {
    let at = rec
    while (at && delta !== 0) {
      at.inner += delta
      if (at === this.top || !this.isOpen(at)) {
        return
      }
      at = at.parent
    }
  }

  /** Counts changed: every index after the change moved */
  changed() {
    this.pages.clear()
    this.version++
  }

  /**
   * @param {number} index
   * @return {object|null} `{node, depth, rec}`: the row, built if its page
   *   isn't held
   */
  rowAt(index) {
    if (index < 0 || index >= this.total) {
      return null
    }
    const pageNo = Math.floor(index / this.pageRows)
    let page = this.pages.get(pageNo)
    if (!page) {
      page = this.buildPage(pageNo)
      this.pages.set(pageNo, page)
    }
    return page[index - (pageNo * this.pageRows)] ?? null
  }

  /**
   * Hold the rows `[first, last]` built (the viewport and a window either
   * side; NavTreePanel), then, past the allotment, drop the held pages
   * farthest from them, at either end.
   *
   * @param {number} first
   * @param {number} last
   */
  ensure(first, last) {
    const lo = Math.max(0, first)
    const hi = Math.min(this.total - 1, last)
    if (hi < lo) {
      return
    }
    const firstPage = Math.floor(lo / this.pageRows)
    const lastPage = Math.floor(hi / this.pageRows)
    for (let pageNo = firstPage; pageNo <= lastPage; pageNo++) {
      if (!this.pages.has(pageNo)) {
        this.pages.set(pageNo, this.buildPage(pageNo))
      }
    }
    if (this.pages.size * this.pageRows <= this.allotment) {
      return
    }
    const distance = (pageNo) => (pageNo < firstPage ? firstPage - pageNo : pageNo - lastPage)
    const far = [...this.pages.keys()]
      .filter((pageNo) => pageNo < firstPage || pageNo > lastPage)
      .sort((a, b) => distance(b) - distance(a))
    for (const pageNo of far) {
      if (this.heldRows <= this.allotment) {
        break
      }
      this.pages.delete(pageNo)
      this.evictedPages++
    }
  }

  /**
   * @param {number} pageNo
   * @return {Array<object>} The page's rows
   */
  buildPage(pageNo) {
    const start = pageNo * this.pageRows
    const end = Math.min(this.total, start + this.pageRows)
    const rows = []
    if (start >= end) {
      return rows
    }
    // Walk down to the first row, keeping the way as a stack of frames
    // (a parent and the place of the child being visited), then step on
    // in document order.
    const stack = this.locate(start)
    while (rows.length < end - start && stack.length > 0) {
      const frame = stack[stack.length - 1]
      const rec = frame.parent.kids[frame.pos]
      rows.push(this.row(rec))
      if (this.isOpen(rec)) {
        stack.push({parent: rec, pos: 0})
        continue
      }
      while (stack.length > 0) {
        const top = stack[stack.length - 1]
        if (top.pos + 1 < top.parent.kids.length) {
          top.pos++
          break
        }
        stack.pop()
      }
    }
    return rows
  }

  /**
   * @param {number} index A row's index, in range
   * @return {Array<object>} Frames `{parent, pos}` from the top down to it
   */
  locate(index) {
    const stack = []
    let parent = this.top
    let left = index
    for (;;) {
      const kids = parent.kids
      let pos = 0
      for (; pos < kids.length; pos++) {
        const rows = this.count(kids[pos])
        if (left < rows) {
          break
        }
        left -= rows
      }
      stack.push({parent, pos})
      if (left === 0) {
        return stack
      }
      left -= 1
      parent = kids[pos]
    }
  }

  /**
   * @param {object} rec
   * @return {object} The row the list draws: getVisibleNodes' shape
   */
  row(rec) {
    let node
    if (rec.extra) {
      node = rec.extra
    } else if (rec.type) {
      node = {
        nodeId: rec.nodeId,
        label: this.typeLabel(rec.type.name),
        ...(this.hasKinds ? {kind: String(rec.type.elements.length)} : {}),
        hasChildren: true,
        // The group row's selection is its elements' (RenderRow#handleSelect).
        children: rec.type.elements.map((elt) => ({expressID: elt.expressID})),
      }
    } else if (!this.isNavTree) {
      node = {
        nodeId: rec.nodeId,
        label: reifyName({properties: this.model}, rec.raw),
        expressID: rec.raw.expressID,
        hasChildren: false,
        children: [],
      }
    } else {
      node = {...spatialRowFields(rec.raw, this.model, this.hasKinds), hasChildren: rec.kids.length > 0}
      if (rec.label !== undefined) {
        node.label = rec.label
      }
    }
    return {node, depth: rec.depth, rec}
  }

  /**
   * @param {object} rec
   * @return {number} Its row's index, or -1 while an ancestor is closed
   */
  indexOf(rec) {
    let index = 0
    let at = rec
    while (at.parent) {
      const parent = at.parent
      if (parent !== this.top && !this.isOpen(parent)) {
        return -1
      }
      for (let pos = 0; pos < at.pos; pos++) {
        index += this.count(parent.kids[pos])
      }
      if (parent !== this.top) {
        index += 1
      }
      at = parent
    }
    return index
  }

  /**
   * @param {number} index A row's index
   * @return {number} Its parent's row, or -1 at the top level
   */
  parentIndex(index) {
    const row = this.rowAt(index)
    if (!row || row.rec.parent === this.top) {
      return -1
    }
    return this.indexOf(row.rec.parent)
  }

  /**
   * The selected row's index, as NavTreePanel's scroll effect decides it for
   * the old tree: a STEP occurrence by its path (and, for a body, its solid
   * id), else the first row of the selected id; the first in display order
   * whose ancestors are open.
   *
   * @param {object} args
   * @param {string|null} args.pathKey The selected occurrence's path key
   * @param {number|null} args.solidId The selected body's express id
   * @param {string|undefined} args.expressId The first selected id
   * @return {number} -1 if none is drawn
   */
  selectedIndex({pathKey, solidId, expressId}) {
    let index = -1
    if (pathKey !== null) {
      index = this.firstIndex(listOf(this.byPathKey, pathKey).filter((rec) => {
        const node = rec.extra ?? rec.raw
        if (!node || !Array.isArray(node.occurrencePath)) {
          return false
        }
        return solidId !== null ?
          (node.ephemeral === true && node.expressID === solidId) :
          node.ephemeral !== true
      }))
    }
    if (index < 0 && expressId) {
      const id = String(expressId)
      // A tree node by its nodeId (its id), else a transient row by its id;
      // a type group's nodeId is its name, which no id equals.
      index = this.firstIndex([
        ...listOf(this.byNodeId, id).filter((rec) => rec.raw),
        ...listOf(this.extraByExpressId, id),
      ])
    }
    return index
  }

  /**
   * @param {Array<object>} recs
   * @return {number} The least drawn index among them, or -1
   */
  firstIndex(recs) {
    let least = -1
    for (const rec of recs) {
      const index = this.indexOf(rec)
      if (index >= 0 && (least < 0 || index < least)) {
        least = index
      }
    }
    return least
  }
}


// A leaf's children: one shared empty list.
const NO_KIDS = Object.freeze([])


/**
 * @param {Map} map A lookup: key → a record, or an array of them
 * @param {string} key
 * @return {Array<object>} The key's records
 */
function listOf(map, key) {
  const held = map.get(key)
  if (held === undefined) {
    return NO_KIDS
  }
  return Array.isArray(held) ? held : [held]
}


/**
 * @param {Map} map
 * @param {string} key
 * @param {object} value
 */
function addTo(map, key, value) {
  const held = map.get(key)
  if (held === undefined) {
    map.set(key, value)
  } else if (Array.isArray(held)) {
    held.push(value)
  } else {
    map.set(key, [held, value])
  }
}


/**
 * @param {Map} map
 * @param {string} key
 * @param {object} value
 */
function removeFrom(map, key, value) {
  const list = listOf(map, key).filter((held) => held !== value)
  if (list.length === 0) {
    map.delete(key)
  } else {
    map.set(key, list.length === 1 ? list[0] : list)
  }
}
