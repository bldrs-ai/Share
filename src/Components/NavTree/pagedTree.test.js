/* eslint-disable no-magic-numbers */
// Express ids, occurrence paths and sizes are fixture data, named by the trees they build.
import {__getVisibleNodesForTest as getVisibleNodes} from './NavTreePanel'
import {PAGE_ROWS, PagedTree, ROW_ALLOTMENT, isOpenRule} from './pagedTree'
import {treeFilter} from '../../Containers/Shell/pathDropdownState'


// The paged tree (Follow-up T, #2533; design/new/interface-shell.md §2.2) is
// checked against the old tree's flatten (getVisibleNodes) as the reference:
// the same rows, in the same order, at the same depths, for the same
// expansion, but built a page at a time.

let nextId = 1


/**
 * @param {string} name
 * @param {Array} [children]
 * @return {object} An IFC-shaped spatial node with a fresh id
 */
function node(name, children = []) {
  return {expressID: nextId++, type: 'IFCWALL', Name: {value: name}, children}
}


/**
 * A tree `depth` levels deep with `fanOut` children per node.
 *
 * @param {number} depth
 * @param {number} fanOut
 * @param {string} [name]
 * @return {object}
 */
function wideTree(depth, fanOut, name = 'n') {
  const children = depth > 0 ?
    Array.from({length: fanOut}, (_, i) => wideTree(depth - 1, fanOut, `${name}.${i}`)) : []
  return node(name, children)
}


/**
 * @param {Array<string>} expanded
 * @param {Array<string>} collapsed
 * @return {object} getVisibleNodes' expansion, with the paged tree's rule
 */
function openRule(expanded, collapsed) {
  const e = new Set(expanded)
  const c = new Set(collapsed)
  return {includes: (id) => isOpenRule(e, c, id)}
}


/**
 * @param {object} row
 * @return {string} What a row is, for comparing
 */
function rowKey(row) {
  return `${row.node.nodeId}@${row.depth}:${row.node.label}`
}


/**
 * @param {PagedTree} tree
 * @return {Array<string>} Every row, read by index
 */
function allRows(tree) {
  return Array.from({length: tree.total}, (_, i) => rowKey(tree.rowAt(i)))
}


/**
 * @param {object|Array} treeData
 * @param {Array<string>} expanded
 * @param {Array<string>} collapsed
 * @param {object} [options] getVisibleNodes' isNavTree, transient rows
 * @return {Array<string>} The old flatten's rows
 */
function reference(treeData, expanded, collapsed, {isNavTree = true, transient = {}, model = {}} = {}) {
  return getVisibleNodes(treeData, openRule(expanded, collapsed), isNavTree, model, transient).map(rowKey)
}


describe('NavTree/pagedTree', () => {
  beforeEach(() => {
    nextId = 1
  })

  it('opens expanded, in document order: each node, then its children, to the leaves', () => {
    const tree = wideTree(3, 3)
    const paged = new PagedTree({treeData: tree, isNavTree: true, model: {}})
    expect(paged.total).toBe(1 + 3 + 9 + 27)
    expect(allRows(paged)).toEqual(reference(tree, [], []))
    expect(allRows(paged).slice(0, 5).map((key) => key.split('@')[1]))
      .toEqual(['0:n', '1:n.0', '2:n.0.0', '3:n.0.0.0', '3:n.0.0.1'])
  })

  it('holds two windows of rows after the first ensure, and builds nothing else', () => {
    const paged = new PagedTree({treeData: wideTree(4, 6), isNavTree: true, model: {}, pageRows: 10})
    const windowRows = 15
    paged.ensure(0, (2 * windowRows) - 1)
    expect(paged.heldRows).toBe(30)
    expect(paged.total).toBeGreaterThan(1000)
  })

  it('pages down and back up through a large tree, row for row with the old flatten', () => {
    const tree = wideTree(4, 7)
    const paged = new PagedTree({treeData: tree, isNavTree: true, model: {}, pageRows: 50})
    const expected = reference(tree, [], [])
    expect(paged.total).toBe(expected.length)
    for (let first = 0; first < paged.total; first += 37) {
      paged.ensure(first, first + 36)
      for (let i = first; i < Math.min(first + 37, paged.total); i++) {
        expect(rowKey(paged.rowAt(i))).toBe(expected[i])
      }
    }
    for (let first = paged.total - 1; first >= 0; first -= 41) {
      paged.ensure(first - 40, first)
      expect(rowKey(paged.rowAt(first))).toBe(expected[first])
    }
  })

  it('holds everything below the allotment: a medium tree never drops a page', () => {
    const paged = new PagedTree({treeData: wideTree(4, 8), isNavTree: true, model: {}})
    expect(paged.total).toBeLessThan(ROW_ALLOTMENT)
    for (let first = 0; first < paged.total; first += PAGE_ROWS) {
      paged.ensure(first, first + PAGE_ROWS - 1)
    }
    expect(paged.evictedPages).toBe(0)
    expect(paged.heldRows).toBe(paged.total)
  })

  it('past the allotment, drops the pages farthest from the viewport at the top and at the bottom, and builds them again', () => {
    const tree = wideTree(4, 7)
    const expected = reference(tree, [], [])
    const paged = new PagedTree({treeData: tree, isNavTree: true, model: {}, pageRows: 10, allotment: 60})
    // Scrolling down: the top's pages go.
    for (let first = 0; first < 400; first += 10) {
      paged.ensure(first, first + 19)
    }
    const heldDown = [...paged.pages.keys()]
    expect(paged.heldRows).toBeLessThanOrEqual(60)
    expect(heldDown).not.toContain(0)
    expect(Math.min(...heldDown)).toBeGreaterThan(30)
    // Jumping back to the top: the bottom's pages go, the top's are built again.
    paged.ensure(0, 19)
    paged.ensure(20, 39)
    paged.ensure(40, 59)
    const heldUp = [...paged.pages.keys()]
    expect(heldUp).toContain(0)
    expect(heldUp).not.toContain(Math.max(...heldDown))
    expect(paged.heldRows).toBeLessThanOrEqual(60)
    expect(paged.evictedPages).toBeGreaterThan(0)
    for (let i = 0; i < 60; i++) {
      expect(rowKey(paged.rowAt(i))).toBe(expected[i])
    }
  })

  it('keeps the user\'s collapse and expand across a page-out, and counts them', () => {
    const tree = wideTree(3, 5)
    const paged = new PagedTree({treeData: tree, isNavTree: true, model: {}, pageRows: 10, allotment: 30})
    const collapsedId = String(tree.children[1].expressID)
    const collapsed = [collapsedId]
    paged.sync([], collapsed)
    expect(paged.total).toBe(reference(tree, [], collapsed).length)
    expect(paged.total).toBe(1 + 5 + 25 + 125 - 5 - 25)
    // Scroll to the end and back: the pages built again keep the collapse.
    for (let first = 0; first < paged.total; first += 10) {
      paged.ensure(first, first + 9)
    }
    expect(paged.evictedPages).toBeGreaterThan(0)
    paged.ensure(0, 9)
    expect(allRows(paged)).toEqual(reference(tree, [], collapsed))
    const row = paged.rowAt(paged.selectedIndex({pathKey: null, solidId: null, expressId: collapsedId}))
    expect(row.node.nodeId).toBe(collapsedId)
    // Opened again (the id leaves the collapsed list for the expanded one).
    paged.sync([collapsedId], [])
    expect(allRows(paged)).toEqual(reference(tree, [], []))
  })

  it('counts every caret change by its ancestors only, matching a full recount', () => {
    const tree = wideTree(4, 4)
    const ids = []
    const visit = (n) => {
      ids.push(String(n.expressID))
      n.children.forEach(visit)
    }
    visit(tree)
    const paged = new PagedTree({treeData: tree, isNavTree: true, model: {}})
    let collapsed = []
    let expanded = []
    // A fixed walk of collapses and re-opens, nested and not.
    for (let step = 0; step < 60; step++) {
      const id = ids[(step * 37) % ids.length]
      if (collapsed.includes(id)) {
        collapsed = collapsed.filter((x) => x !== id)
        expanded = [...expanded, id]
      } else {
        collapsed = [...collapsed, id]
        expanded = expanded.filter((x) => x !== id)
      }
      paged.sync(expanded, collapsed)
      expect(paged.total).toBe(reference(tree, expanded, collapsed).length)
    }
    expect(allRows(paged)).toEqual(reference(tree, expanded, collapsed))
  })

  it('opens a node in both lists (a selection\'s ancestor, after a collapse)', () => {
    const tree = wideTree(2, 2)
    const id = String(tree.children[0].expressID)
    const paged = new PagedTree({treeData: tree, isNavTree: true, model: {}, collapsedIds: [id]})
    expect(paged.total).toBe(5)
    paged.sync([id], [id])
    expect(paged.total).toBe(7)
  })

  it('finds a far row\'s index without building the rows before it', () => {
    const tree = wideTree(5, 6)
    const paged = new PagedTree({treeData: tree, isNavTree: true, model: {}, pageRows: 20})
    let last = tree
    while (last.children.length > 0) {
      last = last.children[last.children.length - 1]
    }
    const index = paged.selectedIndex({pathKey: null, solidId: null, expressId: String(last.expressID)})
    expect(index).toBe(paged.total - 1)
    expect(paged.heldRows).toBe(0)
    expect(paged.rowAt(index).node.expressID).toBe(last.expressID)
    // Only its own page, the last, which is short.
    expect(paged.heldRows).toBe(paged.total - (Math.floor(index / 20) * 20))
    // Its parent's row, for ArrowLeft.
    expect(paged.rowAt(paged.parentIndex(index)).depth).toBe(4)
    // Under a closed ancestor it isn't drawn.
    paged.sync([], [String(tree.children[5].expressID)])
    expect(paged.selectedIndex({pathKey: null, solidId: null, expressId: String(last.expressID)})).toBe(-1)
  })

  it('pages the filtered tree the same way', () => {
    const tree = wideTree(3, 6)
    const hits = []
    const visit = (n, at) => {
      if (n.children.length === 0 && at % 4 === 0) {
        hits.push({node: n, id: n.expressID})
      }
      n.children.forEach((child, i) => visit(child, i))
    }
    visit(tree, 0)
    const filter = treeFilter({hits, treeRoot: tree, elementTypesMap: []})
    const paged = new PagedTree({treeData: filter.root, isNavTree: true, model: {}, pageRows: 7, allotment: 14})
    const expected = getVisibleNodes(filter.root, filter.expandedIds, true, {}).map(rowKey)
    expect(paged.total).toBe(expected.length)
    for (let first = 0; first < paged.total; first += 7) {
      paged.ensure(first, first + 6)
    }
    expect(paged.evictedPages).toBeGreaterThan(0)
    expect(allRows(paged)).toEqual(expected)
  })

  it('keys STEP rows by occurrence: a repeated id opens and closes together, a selection finds its own occurrence', () => {
    // One sub-assembly (id 20) used twice, each with the same part (id 30).
    const occurrence = (path) => ({
      expressID: 20, Name: {value: 'Sub'}, occurrencePath: path,
      children: [{expressID: 30, Name: {value: 'Part'}, occurrencePath: [...path, 30], children: []}],
    })
    const tree = {expressID: 10, Name: {value: 'Root'}, children: [occurrence([20]), occurrence([21, 20])]}
    tree.children[1].occurrencePath = [21, 20]
    const paged = new PagedTree({treeData: tree, isNavTree: true, model: {}})
    expect(paged.total).toBe(5)
    const second = paged.selectedIndex({pathKey: '21/20/30', solidId: null, expressId: '30'})
    expect(second).toBe(4)
    expect(paged.rowAt(second).node.occurrencePath).toEqual([21, 20, 30])
    // The first occurrence by id alone.
    expect(paged.selectedIndex({pathKey: null, solidId: null, expressId: '30'})).toBe(2)
    paged.sync([], ['20'])
    expect(paged.total).toBe(3)
    expect(allRows(paged)).toEqual(reference(tree, [], ['20']))
  })

  it('adds a part\'s transient rows and "more" row by that part alone, and counts them', () => {
    const part = {expressID: 30, Name: {value: 'Part'}, occurrencePath: [30], droppedSolids: 3, children: []}
    const tree = {expressID: 10, Name: {value: 'Root'}, children: [part]}
    const paged = new PagedTree({treeData: tree, isNavTree: true, model: {}})
    // The part opens on its "more" row.
    expect(allRows(paged)).toEqual(reference(tree, [], []))
    expect(paged.total).toBe(3)
    const transient = {30: [{expressID: 77, label: 'Piece'}]}
    paged.setTransient(transient)
    expect(allRows(paged)).toEqual(reference(tree, [], [], {transient}))
    expect(paged.rowAt(2).node).toMatchObject({transient: true, expressID: 77})
    expect(paged.rowAt(3).node).toMatchObject({isMoreRow: true, remaining: 2})
    expect(paged.selectedIndex({pathKey: '30', solidId: 77, expressId: '30'})).toBe(2)
  })

  it('pages the Types tab by the same rule: each type, then its elements', () => {
    const wall = node('Wall')
    const slab = node('Slab')
    const door = node('Door')
    const types = [{name: 'IFCWALL', elements: [wall, door]}, {name: 'IFCSLAB', elements: [slab]}]
    const paged = new PagedTree({treeData: types, isNavTree: false, model: {}, hasKinds: true})
    expect(allRows(paged)).toEqual(reference(types, [], [], {isNavTree: false}))
    expect(paged.rowAt(0).node).toMatchObject({kind: '2', hasChildren: true})
    expect(paged.rowAt(0).node.children).toEqual([{expressID: wall.expressID}, {expressID: door.expressID}])
    paged.sync([], ['IFCWALL'])
    expect(allRows(paged)).toEqual(reference(types, [], ['IFCWALL'], {isNavTree: false}))
    expect(paged.selectedIndex({pathKey: null, solidId: null, expressId: String(slab.expressID)})).toBe(2)
  })

  it('sorts a scene graph\'s siblings by label, as the old tree does', () => {
    // reifyName's unnamed-node fallback resolves the type through the model.
    const model = {getIfcType: (eltType) => eltType}
    const tree = {...node('Scene', [node('b'), node('A'), node('_c', [node('z'), node('Y')])]), isObject3D: true}
    const paged = new PagedTree({treeData: tree, isNavTree: true, model})
    expect(allRows(paged)).toEqual(reference(tree, [], [], {model}))
    expect(allRows(paged).map((key) => key.split(':')[1])).toEqual(['Scene', 'A', '_c', 'Y', 'z', 'b'])
  })
})
