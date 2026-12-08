/* eslint-disable no-magic-numbers */
// Express ids and occurrence paths are fixture data, named by the trees they build.
import {findTreePath, selectionRootKey, treeNodeKey} from './treeRoot'


/**
 * @param {number} expressID
 * @param {Array} [children]
 * @param {object} [more] Extra fields (occurrencePath, ephemeral)
 * @return {object} A spatial-tree node
 */
function node(expressID, children = [], more = {}) {
  return {expressID, children, ...more}
}


// The home model's shape: project, site, building, storey, then elements.
const STOREY = node(154, [node(396), node(400)])
const IFC_TREE = node(89, [node(112, [node(139, [STOREY])])])

// A STEP assembly reusing sub-assembly 20 (NAUO 20 holds NAUO 30) under two
// occurrences, so ids 20 and 30 repeat; only the paths tell them apart.
const STEP_TREE = node(1, [
  node(10, [node(20, [node(30, [], {occurrencePath: [10, 20, 30]})], {occurrencePath: [10, 20]})],
    {occurrencePath: [10]}),
  node(11, [node(20, [node(30, [], {occurrencePath: [11, 20, 30]})], {occurrencePath: [11, 20]})],
    {occurrencePath: [11]}),
])


describe('NavTree/treeRoot', () => {
  it('keys an IFC node by its expressID and a STEP node by its occurrence path', () => {
    expect(treeNodeKey(node(396))).toBe('396')
    expect(treeNodeKey(node(30, [], {occurrencePath: [11, 20, 30]}))).toBe('o:11/20/30')
    // A STEP root has no path.
    expect(treeNodeKey(node(1, [], {occurrencePath: []}))).toBe('1')
  })

  it('finds the path from the root down to an IFC node', () => {
    expect(findTreePath(IFC_TREE, '396').map((n) => n.expressID)).toEqual([89, 112, 139, 154, 396])
    expect(findTreePath(IFC_TREE, '89').map((n) => n.expressID)).toEqual([89])
  })

  it('tells a reused STEP part\'s occurrences apart by their paths', () => {
    expect(findTreePath(STEP_TREE, 'o:11/20/30').map((n) => n.expressID)).toEqual([1, 11, 20, 30])
    expect(findTreePath(STEP_TREE, 'o:11/20/30')[1]).toBe(STEP_TREE.children[1])
    expect(findTreePath(STEP_TREE, 'o:10/20/30')[1]).toBe(STEP_TREE.children[0])
  })

  it('names the part, not an ephemeral solid that shares its path', () => {
    const part = node(30, [node(31, [], {occurrencePath: [10, 30], ephemeral: true})], {occurrencePath: [10, 30]})
    const tree = node(1, [node(10, [part], {occurrencePath: [10]})])
    expect(findTreePath(tree, 'o:10/30').at(-1)).toBe(part)
  })

  it('names a body that has a path of its own, though it is ephemeral', () => {
    // The multibody shape (conway#628): each body ends its occurrence path
    // with its own id, so no part shares the key.
    const body = node(31, [], {occurrencePath: [10, 30, 31], ephemeral: true})
    const part = node(30, [body, node(32, [], {occurrencePath: [10, 30, 32], ephemeral: true})], {occurrencePath: [10, 30]})
    const tree = node(1, [node(10, [part], {occurrencePath: [10]})])
    const found = findTreePath(tree, 'o:10/30/31')
    expect(found.map((n) => n.expressID)).toEqual([1, 10, 30, 31])
    expect(found.at(-1)).toBe(body)
  })

  it('prefers the part even when an ephemeral node with its key comes first', () => {
    const solid = node(31, [], {occurrencePath: [10, 30], ephemeral: true})
    const part = node(30, [], {occurrencePath: [10, 30]})
    const tree = node(1, [node(10, [solid, part], {occurrencePath: [10]})])
    expect(findTreePath(tree, 'o:10/30').at(-1)).toBe(part)
  })

  it('returns null for a key no node has, a missing key or no tree', () => {
    expect(findTreePath(IFC_TREE, '9999')).toBeNull()
    expect(findTreePath(IFC_TREE, null)).toBeNull()
    expect(findTreePath(IFC_TREE, undefined)).toBeNull()
    expect(findTreePath(null, '396')).toBeNull()
  })

  it('skips children without an expressID, as the tree does', () => {
    const tree = node(1, [{children: [node(2)]}, node(3)])
    expect(findTreePath(tree, '2')).toBeNull()
    expect(findTreePath(tree, '3').map((n) => n.expressID)).toEqual([1, 3])
  })

  it('roots at the selected occurrence, else the last picked element, else nothing', () => {
    expect(selectionRootKey({selectedOccurrencePath: [11, 20], selectedAnchorIds: ['20'], selectedElements: ['20']}))
      .toBe('o:11/20')
    expect(selectionRootKey({selectedOccurrencePath: null, selectedAnchorIds: ['154'], selectedElements: ['154', '396']}))
      .toBe('154')
    expect(selectionRootKey({selectedOccurrencePath: null, selectedAnchorIds: [], selectedElements: ['396']}))
      .toBe('396')
    // A shift-click adds B after A: B is what Properties and the element
    // crumb show (CadView's last anchor), so the tree roots there too.
    expect(selectionRootKey({selectedOccurrencePath: null, selectedAnchorIds: ['154', '396'], selectedElements: ['154', '396']}))
      .toBe('396')
    // The occurrence still wins over the anchors.
    expect(selectionRootKey({selectedOccurrencePath: [11, 20], selectedAnchorIds: ['5', '20'], selectedElements: []}))
      .toBe('o:11/20')
    expect(selectionRootKey({selectedOccurrencePath: [], selectedAnchorIds: [], selectedElements: []})).toBeNull()
  })

  // #2531: the last anchor of a multi-selection that carries its
  // occurrences is its own occurrence, not the first node with its id
  // (which for a reused part can be the twin under the other parent).
  it('roots a multi-selection with occurrences at the last anchor\'s own occurrence', () => {
    const rows = [
      {nodeId: 20, occurrencePath: [10, 20], solidExpressId: null},
      {nodeId: 20, occurrencePath: [11, 20], solidExpressId: null},
      {nodeId: 5, occurrencePath: [5], solidExpressId: null},
    ]
    expect(selectionRootKey({selectedOccurrencePath: null, selectedAnchorIds: ['5', '20'], selectedOccurrenceRows: rows}))
      .toBe('o:11/20')
    // An anchor without a row (a top-level product) stays its id.
    expect(selectionRootKey({selectedOccurrencePath: null, selectedAnchorIds: ['20', '1'], selectedOccurrenceRows: rows}))
      .toBe('1')
  })
})
