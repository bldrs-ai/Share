import useStore from '../store/useStore'
import {elementSelection} from './selection'


describe('elementSelection', () => {
  // A tiny spatial tree: 1 ⊃ 2 ⊃ 3.
  const leaf = {expressID: 3, children: []}
  const mid = {expressID: 2, children: [leaf]}
  const root = {expressID: 1, children: [mid]}
  const elementsById = {1: root, 2: mid, 3: leaf}

  /**
   * Minimal viewer stub for the isolator + scene-selection surface
   * elementSelection reads.
   *
   * @param {Array<number>} selectedIds currently selected in the scene
   * @param {boolean} pickable whether canBePickedInScene returns true
   * @return {object} viewer stub
   */
  function makeViewer(selectedIds = [], pickable = true) {
    return {
      isolator: {canBePickedInScene: jest.fn(() => pickable)},
      getSelectedIds: jest.fn(() => [...selectedIds]),
    }
  }

  it('selects a leaf element and updates navigation (non-shift)', () => {
    const viewer = makeViewer()
    const selectItemsInScene = jest.fn()
    elementSelection(viewer, elementsById, selectItemsInScene, false, 3)
    expect(selectItemsInScene).toHaveBeenCalledWith([3], true, [], null, null, [3], false)
  })

  // The scene needs the descendants (a container's geometry lives in
  // its children) but the anchor stays the clicked element, so NavTree,
  // Properties and the breadcrumb don't follow a child instead.
  it('anchors on the clicked element while selecting its descendants', () => {
    const viewer = makeViewer()
    const selectItemsInScene = jest.fn()
    elementSelection(viewer, elementsById, selectItemsInScene, false, 2)
    const [, , , , , anchors] = selectItemsInScene.mock.calls[0]
    expect(anchors).toEqual([2])
  })

  it('selects an element together with its descendants (non-shift)', () => {
    const viewer = makeViewer()
    const selectItemsInScene = jest.fn()
    elementSelection(viewer, elementsById, selectItemsInScene, false, 2)
    const [ids, updateNav] = selectItemsInScene.mock.calls[0]
    expect(new Set(ids)).toEqual(new Set([2, 3]))
    expect(updateNav).toBe(true)
  })

  // Regression: NavTree click handlers pass `node.expressID.toString()`
  // (a string) while scene picks pass a numeric `mesh.expressID`. A
  // string id must behave identically to the numeric one. Pre-fix the
  // shift toggle did `Set<number>.has("2")` — always false — so
  // shift-clicking an already-selected tree node RE-ADDED it instead of
  // removing it. With the Number() normalisation the toggle deselects.
  it('shift-clicking an already-selected element removes it — string id from NavTree', () => {
    const viewer = makeViewer([2]) // 2 already selected in the scene
    const selectItemsInScene = jest.fn()
    elementSelection(viewer, elementsById, selectItemsInScene, true, '2')
    expect(selectItemsInScene).toHaveBeenCalledWith([], false, [], null, null, [], true)
  })

  it('shift-clicking an unselected element adds it without updating navigation — string id', () => {
    const viewer = makeViewer([])
    const selectItemsInScene = jest.fn()
    elementSelection(viewer, elementsById, selectItemsInScene, true, '3')
    expect(selectItemsInScene).toHaveBeenCalledWith([3], false, [], null, null, [3], true)
  })

  // #1909: a shift-click keeps the root-level shells already shift-picked
  // (the selection's resolver reads this flag); a plain click means the whole row.
  it('tells the selection funnel whether a click was a shift-click', () => {
    const shifted = jest.fn()
    elementSelection(makeViewer([]), elementsById, shifted, true, 3)
    expect(shifted.mock.calls[0][6]).toBe(true)
    const plain = jest.fn()
    elementSelection(makeViewer([]), elementsById, plain, false, 3)
    expect(plain.mock.calls[0][6]).toBe(false)
  })

  // #1909: after a STEP scene pick the root row is an anchor while the
  // viewer's ids hold the shell's owner, so the visibly selected row is in no
  // viewer set. A shift-click on it must take it out, not add it again.
  it('shift-clicking an anchored row the viewer does not hold removes it', () => {
    const viewer = makeViewer([9]) // the geometry's owner, not the row
    useStore.setState({selectedAnchorIds: ['3']})
    const selectItemsInScene = jest.fn()
    elementSelection(viewer, elementsById, selectItemsInScene, true, 3)
    expect(selectItemsInScene).toHaveBeenCalledWith([9], false, [], null, null, [], true)
    useStore.setState({selectedAnchorIds: []})
  })

  // A child selected first, then its container: both are anchors, and the
  // viewer holds the child's id as the container's descendant too. Taking
  // the container out must leave the child selected, not an anchor with no
  // ids (the scene cleared while the tree still marked the row).
  it('shift-clicking a container out keeps a descendant that is its own anchor', () => {
    const viewer = makeViewer([3, 2])
    useStore.setState({selectedAnchorIds: ['3', '2']})
    const selectItemsInScene = jest.fn()
    elementSelection(viewer, elementsById, selectItemsInScene, true, 2)
    expect(selectItemsInScene).toHaveBeenCalledWith([3], false, [], null, null, [3], true)
    useStore.setState({selectedAnchorIds: []})
  })

  it('shift-clicking a container out takes a descendant that is no anchor', () => {
    const viewer = makeViewer([2, 3])
    useStore.setState({selectedAnchorIds: ['2']})
    const selectItemsInScene = jest.fn()
    elementSelection(viewer, elementsById, selectItemsInScene, true, 2)
    expect(selectItemsInScene).toHaveBeenCalledWith([], false, [], null, null, [], true)
    useStore.setState({selectedAnchorIds: []})
  })

  it('does nothing when the element cannot be picked in the scene', () => {
    const viewer = makeViewer([], false)
    const selectItemsInScene = jest.fn()
    elementSelection(viewer, elementsById, selectItemsInScene, false, 2)
    expect(selectItemsInScene).not.toHaveBeenCalled()
  })

  it('does nothing for a non-numeric id, without touching the isolator', () => {
    const viewer = makeViewer()
    const selectItemsInScene = jest.fn()
    elementSelection(viewer, elementsById, selectItemsInScene, false, undefined)
    expect(selectItemsInScene).not.toHaveBeenCalled()
    expect(viewer.isolator.canBePickedInScene).not.toHaveBeenCalled()
  })
})


// #2531: a STEP tree repeats a reused part's id under each occurrence of the
// sub-assembly holding it. A shift-click toggles the clicked occurrence, not
// every node with its id.
/* eslint-disable no-magic-numbers */
describe('elementSelection, STEP occurrences', () => {
  // Root 1 holds two copies (10 and 11) of a sub-assembly whose part is 20.
  const partUnder10 = {expressID: 20, occurrencePath: [10, 20], children: []}
  const partUnder11 = {expressID: 20, occurrencePath: [11, 20], children: []}
  const copy10 = {expressID: 10, occurrencePath: [10], children: [partUnder10]}
  const copy11 = {expressID: 11, occurrencePath: [11], children: [partUnder11]}
  const root = {expressID: 1, occurrencePath: [], children: [copy10, copy11]}
  const elementsById = {1: root, 10: copy10, 11: copy11, 20: partUnder11}
  const viewer = (ids = []) => ({
    isolator: {canBePickedInScene: () => true},
    getSelectedIds: () => [...ids],
  })
  const rowsOf = (call) => (call[7]?.occurrenceRows ?? null)
  const keysOf = (rows) => (rows ?? []).map((row) => row.occurrencePath.join('/'))

  beforeEach(() => {
    useStore.setState({
      rootElement: root,
      selectedAnchorIds: [],
      selectedOccurrencePath: null,
      selectedSolidExpressId: null,
      selectedOccurrenceRows: null,
    })
  })

  afterEach(() => {
    useStore.setState({rootElement: null, selectedAnchorIds: [], selectedOccurrenceRows: null})
  })

  it('adds the clicked occurrence to a single occurrence selection, not its twin', () => {
    useStore.setState({selectedOccurrencePath: [10], selectedAnchorIds: ['10']})
    const funnel = jest.fn()
    elementSelection(viewer([10]), elementsById, funnel, true, '20', {occurrencePath: [11, 20], solidExpressId: null})
    const call = funnel.mock.calls[0]
    expect(call[5]).toEqual([10, 20])
    expect(keysOf(rowsOf(call))).toEqual(['10', '11/20'])
  })

  it('takes one occurrence out and keeps the id while its twin stays selected', () => {
    useStore.setState({
      selectedAnchorIds: ['20'],
      selectedOccurrenceRows: [
        {nodeId: 20, occurrencePath: [10, 20], solidExpressId: null},
        {nodeId: 20, occurrencePath: [11, 20], solidExpressId: null},
      ],
    })
    const funnel = jest.fn()
    elementSelection(viewer([20]), elementsById, funnel, true, 20, {occurrencePath: [11, 20], solidExpressId: null})
    const call = funnel.mock.calls[0]
    expect(call[5]).toEqual([20])
    expect(keysOf(rowsOf(call))).toEqual(['10/20'])
  })

  it('drops the id with its last occurrence', () => {
    useStore.setState({
      selectedAnchorIds: ['10', '20'],
      selectedOccurrenceRows: [
        {nodeId: 10, occurrencePath: [10], solidExpressId: null},
        {nodeId: 20, occurrencePath: [11, 20], solidExpressId: null},
      ],
    })
    const funnel = jest.fn()
    elementSelection(viewer([10, 20]), elementsById, funnel, true, 20, {occurrencePath: [11, 20], solidExpressId: null})
    const call = funnel.mock.calls[0]
    expect(call[5]).toEqual([10])
    expect(keysOf(rowsOf(call))).toEqual(['10'])
  })

  // A part shift-clicked under its selected sub-assembly is a row of its
  // own. Taking the sub-assembly out leaves the part selected with its id,
  // so the funnel still resolves its instances.
  it('keeps a part selected when its selected parent occurrence is taken out', () => {
    useStore.setState({
      selectedAnchorIds: ['10', '20'],
      selectedOccurrenceRows: [
        {nodeId: 10, occurrencePath: [10], solidExpressId: null},
        {nodeId: 20, occurrencePath: [10, 20], solidExpressId: null},
      ],
    })
    const funnel = jest.fn()
    elementSelection(viewer([10, 20]), elementsById, funnel, true, 10, {occurrencePath: [10], solidExpressId: null})
    const call = funnel.mock.calls[0]
    expect(call[0]).toEqual([20])
    expect(call[5]).toEqual([20])
    expect(keysOf(rowsOf(call))).toEqual(['10/20'])
  })

  it('starts from what an id-only selection lights, every occurrence of its ids', () => {
    useStore.setState({selectedAnchorIds: ['20']})
    const funnel = jest.fn()
    elementSelection(viewer([20]), elementsById, funnel, true, 20, {occurrencePath: [10, 20], solidExpressId: null})
    expect(keysOf(rowsOf(funnel.mock.calls[0]))).toEqual(['11/20'])
  })

  it('adds every occurrence of an id a source names without one', () => {
    useStore.setState({
      selectedAnchorIds: ['10'],
      selectedOccurrenceRows: [{nodeId: 10, occurrencePath: [10], solidExpressId: null}],
    })
    const funnel = jest.fn()
    elementSelection(viewer([10]), elementsById, funnel, true, 20)
    expect(keysOf(rowsOf(funnel.mock.calls[0])).sort()).toEqual(['10', '10/20', '11/20'])
  })

  it('hands no rows over for a plain click', () => {
    useStore.setState({selectedOccurrenceRows: [{nodeId: 10, occurrencePath: [10], solidExpressId: null}]})
    const funnel = jest.fn()
    elementSelection(viewer([10]), elementsById, funnel, false, 20)
    expect(funnel.mock.calls[0]).toHaveLength(7)
  })
})
/* eslint-enable no-magic-numbers */
