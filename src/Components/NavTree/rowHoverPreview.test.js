import {ROW_HOVER_DELAY_MS, ROW_MEMO_MAX, createRowHoverPreview, rowPreviewKey, rowPreviewTarget} from './rowHoverPreview'


/* eslint-disable no-magic-numbers */


/**
 * @param {object} [overrides] createRowHoverPreview's deps
 * @return {object} a preview on fake timers, recording what it shows and resolves
 */
function makePreview(overrides = {}) {
  const shown = []
  const resolved = []
  let cleared = 0
  let generation = ['model', 0]
  const preview = createRowHoverPreview({
    resolve: (row) => {
      resolved.push(row.id)
      return {ids: row.ids ?? [row.id], byOccurrence: false}
    },
    show: (target) => {
      shown.push(target.ids)
      return true
    },
    clear: () => {
      cleared++
    },
    generation: () => generation,
    ...overrides,
  })
  return {
    preview, shown, resolved,
    cleared: () => cleared,
    setGeneration: (next) => {
      generation = next
    },
  }
}


describe('NavTree/rowHoverPreview: which instances a row previews', () => {
  it('resolves a STEP row as a click does: a leaf exactly, an assembly with its descendants, a body by its own id', () => {
    const calls = []
    const viewer = {
      getInstanceIdsForOccurrencePath: (modelID, path, opts) => {
        calls.push([path, opts])
        return [7]
      },
    }
    expect(rowPreviewTarget(viewer, {node: {expressID: 12, occurrencePath: [3, 12], hasChildren: false}, isNavTree: true}))
      .toEqual({ids: [7], byOccurrence: true})
    rowPreviewTarget(viewer, {node: {expressID: 3, occurrencePath: [3], hasChildren: true}, isNavTree: true})
    rowPreviewTarget(viewer,
      {node: {expressID: 40, occurrencePath: [3, 12, 40], hasChildren: false, ephemeral: true}, isNavTree: true})
    expect(calls).toEqual([
      [[3, 12], {includeDescendants: false, geometryExpressId: null}],
      [[3], {includeDescendants: true, geometryExpressId: null}],
      [[3, 12, 40], {includeDescendants: false, geometryExpressId: 40}],
    ])
  })

  // A top-level product's empty path is no key for the occurrence lookup:
  // its click selects the whole product (rootLevelSelectionForAnchors).
  it('resolves a STEP root row as its click does: its root-level instances and every descendant\'s', () => {
    const child = {expressID: 20, occurrencePath: [20], children: []}
    const body = {expressID: 30, occurrencePath: [21], ephemeral: true, children: []}
    const root = {expressID: 10, occurrencePath: [], children: [child, body]}
    const calls = []
    const viewer = {
      getRootLevelInstances: () => ({
        instanceIds: [1, 2], parentExpressIds: [10], instanceOwners: [10, 10], instanceGeometryIds: [5, 6],
      }),
      getInstanceIdsForOccurrencePath: (modelID, path, opts) => {
        calls.push([path, opts])
        return path[0] === 20 ? [7, 8] : [9]
      },
    }
    const target = rowPreviewTarget(viewer, {node: {...root, children: undefined}, raw: root, isNavTree: true}, root)
    expect(target.byOccurrence).toBe(true)
    expect(target.ids.sort((a, b) => a - b)).toEqual([1, 2, 7, 8, 9])
    expect(calls).toEqual([
      [[20], {includeDescendants: true, geometryExpressId: null}],
      [[21], {includeDescendants: true, geometryExpressId: 30}],
    ])
    // A plain assembly (no root-level geometry): its ids, as its click selects.
    const plain = {...viewer, getRootLevelInstances: () => ({instanceIds: [], parentExpressIds: [], instanceOwners: []})}
    expect(rowPreviewTarget(plain, {node: root, raw: root, isNavTree: true}, root))
      .toEqual({ids: expect.arrayContaining([10, 20, 30]), byOccurrence: false})
  })

  it('resolves an IFC row to its element and every element under it, from the tree node', () => {
    const raw = {expressID: 1, children: [{expressID: 2, children: [{expressID: 4, children: []}]}, {expressID: 3}]}
    // A paged row carries no children; the tree node it was made from does.
    const target = rowPreviewTarget({}, {node: {expressID: 1, hasChildren: true}, raw, isNavTree: true})
    expect(target.byOccurrence).toBe(false)
    expect(target.ids.sort()).toEqual([1, 2, 3, 4])
  })

  it('resolves a Type group to its elements and a Type tab element to itself', () => {
    const group = {nodeId: 'type:IfcWall', hasChildren: true, children: [{expressID: 5}, {expressID: 9}]}
    expect(rowPreviewTarget({}, {node: group, isNavTree: false})).toEqual({ids: [5, 9], byOccurrence: false})
    expect(rowPreviewTarget({}, {node: {expressID: 5, hasChildren: false, children: []}, isNavTree: false}))
      .toEqual({ids: [5], byOccurrence: false})
  })

  it('previews nothing for a "more" row', () => {
    expect(rowPreviewTarget({}, {node: {isMoreRow: true}, isNavTree: true})).toBe(null)
    expect(rowPreviewKey({isMoreRow: true, nodeId: 'x'}, true)).toBe(null)
  })

  it('keys a reused part\'s occurrences, a body and its part, and the two tabs apart', () => {
    const keys = [
      rowPreviewKey({nodeId: '12', occurrencePath: [3, 12]}, true),
      rowPreviewKey({nodeId: '12', occurrencePath: [4, 12]}, true),
      rowPreviewKey({nodeId: '12', occurrencePath: [4, 12], ephemeral: true}, true),
      rowPreviewKey({nodeId: '12'}, true),
      rowPreviewKey({nodeId: '12'}, false),
    ]
    expect(new Set(keys).size).toBe(keys.length)
  })
})


describe('NavTree/rowHoverPreview: the preview', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('shows a row only after the pointer rests on it, and a row only crossed resolves nothing', () => {
    const {preview, shown, resolved} = makePreview()
    preview.enter('a', {id: 1})
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS - 1)
    preview.leave('a')
    preview.enter('b', {id: 2})
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS - 1)
    expect(resolved).toEqual([])
    expect(shown).toEqual([])
    jest.advanceTimersByTime(1)
    expect(resolved).toEqual([2])
    expect(shown).toEqual([[2]])
  })

  it('takes the preview off when the pointer leaves its row, and only then', () => {
    const {preview, cleared} = makePreview()
    preview.enter('a', {id: 1})
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
    preview.leave('b')
    expect(cleared()).toBe(0)
    preview.leave('a')
    expect(cleared()).toBe(1)
    preview.leave('a')
    expect(cleared()).toBe(1)
  })

  it('takes the old row\'s preview off as soon as another row is entered', () => {
    const {preview, shown, cleared} = makePreview()
    preview.enter('a', {id: 1})
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
    // No leave (a row unmounted under a still pointer, say): the next
    // enter takes the old preview off before its own delay starts.
    preview.enter('b', {id: 2})
    expect(cleared()).toBe(1)
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
    expect(shown).toEqual([[1], [2]])
  })

  it('takes the preview off and cancels a waiting one on dispose (the dropdown closed, the model switched)', () => {
    const {preview, shown, cleared} = makePreview()
    preview.enter('a', {id: 1})
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
    preview.dispose()
    expect(cleared()).toBe(1)
    expect(shown).toEqual([[1]])
    // Still usable after (StrictMode runs the cleanup, then the effect again).
    preview.enter('b', {id: 2})
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
    expect(shown).toEqual([[1], [2]])

    const other = makePreview()
    other.preview.enter('a', {id: 1})
    other.preview.dispose()
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
    expect(other.shown).toEqual([])
    expect(other.cleared()).toBe(0)
  })

  it('remembers a row\'s instances until the model or its batches change', () => {
    const {preview, resolved, setGeneration} = makePreview()
    const hover = (key, row) => {
      preview.enter(key, row)
      jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
      preview.leave(key)
    }
    hover('a', {id: 1})
    hover('a', {id: 1})
    expect(resolved).toEqual([1])
    // An edit bumps a batch's revision.
    setGeneration(['model', 1])
    hover('a', {id: 1})
    expect(resolved).toEqual([1, 1])
    // Another model, equal revisions.
    setGeneration(['other', 1])
    hover('a', {id: 1})
    expect(resolved).toEqual([1, 1, 1])
    hover('a', {id: 1})
    expect(resolved).toEqual([1, 1, 1])
  })

  it('keeps at most ROW_MEMO_MAX rows, dropping the oldest', () => {
    const {preview, resolved} = makePreview()
    for (let i = 0; i <= ROW_MEMO_MAX; i++) {
      preview.enter(`r${i}`, {id: i})
      jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
      preview.leave(`r${i}`)
    }
    preview.enter('r0', {id: 0})
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
    expect(resolved.filter((id) => id === 0)).toHaveLength(2)
  })

  // An in-app switch attaches the new model before React re-renders the
  // old tree's rows, so their timer could fire on the new model.
  it('hands show the model the row was entered on, and drops a row whose model changed during its delay', () => {
    let model = 'A'
    const targets = []
    const {preview, resolved} = makePreview({
      currentModel: () => model,
      show: (target) => {
        targets.push(target)
        return true
      },
    })
    preview.enter('a', {id: 1})
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
    expect(targets).toEqual([{ids: [1], byOccurrence: false, model: 'A'}])
    preview.leave('a')
    preview.enter('b', {id: 2})
    model = 'B'
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
    // Neither shown nor resolved into the memo.
    expect(targets).toHaveLength(1)
    expect(resolved).toEqual([1])
  })

  it('shows nothing for a row with no instances (none drawn, all hidden from it)', () => {
    const {preview, shown, cleared} = makePreview()
    preview.enter('a', {id: 1, ids: []})
    jest.advanceTimersByTime(ROW_HOVER_DELAY_MS)
    preview.leave('a')
    expect(shown).toEqual([])
    expect(cleared()).toBe(0)
  })
})
