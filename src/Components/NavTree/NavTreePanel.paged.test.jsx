/* eslint-disable no-magic-numbers */
// Express ids, sizes and counts are fixture data, named by the trees they build.
import React from 'react'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import NavTreePanel from './NavTreePanel'
import {PagedTree} from './pagedTree'


// NavTreePanel's hosted `isPaged` (Follow-up T, #2533; design/new/
// interface-shell.md §2.2): the new shell's tree opens expanded, holds two
// windows of rows, pages on scroll and drops far pages past its allotment.
// pagedTree.test.js checks the rows themselves; these check the panel.

// jsdom lays nothing out: the panel measures its box with a ResizeObserver
// and the list's height with clientHeight, so both are given sizes here.
const WIDTH = 300
const HEIGHT = 280
const ROW = 28
const WINDOW_ROWS = HEIGHT / ROW
let resizeCallbacks


/**
 * @param {number} expressID
 * @param {string} name
 * @param {Array} [children]
 * @return {object} An IFC-shaped spatial node
 */
function node(expressID, name, children = []) {
  return {expressID, type: 'IFCWALL', Name: {value: name}, children}
}


// A project with 4 storeys of 100 walls each: 1 + 4 + 400 rows expanded.
const STOREYS = Array.from({length: 4}, (_, s) =>
  node(100 + s, `Storey ${s}`, Array.from({length: 100}, (__, w) => node(1000 + (s * 100) + w, `Wall ${s}.${w}`))))
const ROOT = node(1, 'Project', STOREYS)
const TOTAL = 1 + 4 + 400
const LAST_WALL = 1399


/** @return {Array<string>} The labels of the rows drawn, in order */
function rowLabels() {
  return screen.queryAllByTestId('NavTreeNode').map((row) => row.getAttribute('data-node-label'))
}


/** @return {HTMLElement} The tree */
function tree() {
  return screen.getByTestId('NavTreePanel')
}


/**
 * @param {object} props NavTreePanel's props beyond the required ones
 * @return {object} the render
 */
function renderPanel(props = {}) {
  const result = render(
    <ShareMock>
      <NavTreePanel
        model={{}}
        pathPrefix='/share/v/p'
        selectWithShiftClickEvents={jest.fn()}
        isHosted
        isPaged
        rowMinHeight={ROW}
        {...props}
      />
    </ShareMock>)
  act(() => {
    resizeCallbacks.forEach((callback) => callback([{contentRect: {width: WIDTH, height: HEIGHT}}]))
  })
  return result
}


describe('NavTreePanel, hosted and paged', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {configurable: true, get: () => HEIGHT})
  })

  afterAll(() => {
    delete HTMLElement.prototype.clientHeight
  })

  beforeEach(() => {
    resizeCallbacks = []
    window.ResizeObserver = jest.fn((callback) => {
      resizeCallbacks.push(callback)
      return {observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn()}
    })
    window.requestAnimationFrame = (callback) => setTimeout(callback, 0)
    useStore.setState({
      rootElement: ROOT,
      elementTypesMap: [{name: 'IFCWALL', elements: STOREYS.flatMap((storey) => storey.children)}],
      expandedElements: [],
      expandedTypes: [],
      collapsedElements: [],
      collapsedTypes: [],
      selectedElements: [],
      selectedAnchorIds: [],
      selectedOccurrencePath: null,
      selectedSolidExpressId: null,
      transientTreeNodes: {},
      viewer: {isolator: {canBeHidden: () => false}},
    })
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
    delete window.ResizeObserver
  })


  it('without isHosted, ignores isPaged: the old tree, opened only where expandedElements says', () => {
    render(
      <ShareMock>
        <NavTreePanel model={{}} pathPrefix='/share/v/p' selectWithShiftClickEvents={jest.fn()} isPaged/>
      </ShareMock>)
    act(() => {
      resizeCallbacks.forEach((callback) => callback([{contentRect: {width: WIDTH, height: HEIGHT}}]))
    })
    expect(rowLabels()).toEqual(['Project'])
    expect(tree()).not.toHaveAttribute('data-row-count')
  })

  it('hosted without isPaged, opens as the old tree does', () => {
    renderPanel({isPaged: false})
    expect(rowLabels()).toEqual(['Project'])
  })

  it('opens expanded in document order, its height the whole tree\'s, with two windows of rows held', () => {
    const ensure = jest.spyOn(PagedTree.prototype, 'ensure')
    renderPanel()
    // The viewport and a window either side: from the first row, two
    // windows (pages are bigger than that, so the held count alone can't say).
    expect(ensure).toHaveBeenCalled()
    const [first, last] = ensure.mock.calls[0]
    expect(first).toBeLessThanOrEqual(0)
    expect(last).toBeGreaterThanOrEqual((2 * WINDOW_ROWS) - 1)
    ensure.mockRestore()
    expect(rowLabels().slice(0, 4)).toEqual(['Project', 'Storey 0', 'Wall 0.0', 'Wall 0.1'])
    expect(tree()).toHaveAttribute('data-row-count', String(TOTAL))
    // react-window's inner box: one row's height per row of the whole tree.
    const inner = tree().querySelector('[role="tree"] > div > div')
    expect(inner.style.height).toBe(`${TOTAL * ROW}px`)
    expect(Number(tree().getAttribute('data-held-rows'))).toBeGreaterThanOrEqual(2 * WINDOW_ROWS)
    expect(Number(tree().getAttribute('data-held-rows'))).toBeLessThan(TOTAL)
  })

  it('keeps a node the user collapses collapsed, in the store and across a remount', () => {
    renderPanel()
    const storey = () => within(document.querySelector('[data-node-label="Storey 0"]'))
    fireEvent.click(storey().getByTestId('NavTreeNodeToggle'))
    expect(useStore.getState().collapsedElements).toEqual(['100'])
    expect(rowLabels().slice(0, 4)).toEqual(['Project', 'Storey 0', 'Storey 1', 'Wall 1.0'])
    expect(tree()).toHaveAttribute('data-row-count', String(TOTAL - 100))
    cleanup()
    renderPanel()
    expect(rowLabels().slice(0, 3)).toEqual(['Project', 'Storey 0', 'Storey 1'])
    fireEvent.click(storey().getByTestId('NavTreeNodeToggle'))
    expect(useStore.getState().collapsedElements).toEqual([])
    expect(useStore.getState().expandedElements).toEqual(['100'])
    expect(rowLabels().slice(0, 3)).toEqual(['Project', 'Storey 0', 'Wall 0.0'])
  })

  it('opens a collapsed selection\'s ancestor when CadView opens it', () => {
    useStore.setState({collapsedElements: ['103']})
    renderPanel()
    expect(tree()).toHaveAttribute('data-row-count', String(TOTAL - 100))
    act(() => useStore.setState({expandedElements: ['103']}))
    expect(tree()).toHaveAttribute('data-row-count', String(TOTAL))
  })

  it('scrolls a far selection\'s row into view, though it was never built', () => {
    renderPanel({rowAllotment: 40})
    expect(document.querySelector(`[data-express-id="${LAST_WALL}"]`)).toBeNull()
    act(() => useStore.setState({selectedElements: [`${LAST_WALL}`]}))
    const row = document.querySelector(`[data-express-id="${LAST_WALL}"]`)
    expect(row).not.toBeNull()
    expect(row).toHaveAttribute('data-is-selected', 'true')
    expect(row.closest('[data-row-index]')).toHaveAttribute('data-row-index', String(TOTAL - 1))
    // The jump dropped the top's pages, past the small allotment.
    expect(Number(tree().getAttribute('data-held-rows'))).toBeLessThanOrEqual(40 + 200)
    expect(document.querySelector('[data-node-label="Project"]')).toBeNull()
  })

  it('steps ArrowLeft to a parent pages above, and ArrowLeft/Right close and open', async () => {
    renderPanel()
    act(() => useStore.setState({selectedElements: ['1399']}))
    const label = document.querySelector('[data-express-id="1399"] [data-testid="NavTreeNodeLabel"]')
    act(() => label.focus())
    fireEvent.keyDown(label, {key: 'ArrowLeft'})
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    // Storey 3's row: index 1 + 3 * 101, a hundred rows above.
    expect(document.activeElement.closest('[data-row-index]')).toHaveAttribute('data-row-index', '304')
    expect(document.activeElement.closest('[data-node-label]')).toHaveAttribute('data-node-label', 'Storey 3')
    fireEvent.keyDown(document.activeElement, {key: 'ArrowLeft'})
    expect(useStore.getState().collapsedElements).toEqual(['103'])
    fireEvent.keyDown(document.activeElement, {key: 'ArrowRight'})
    expect(useStore.getState().collapsedElements).toEqual([])
  })

  it('pages the Types tab expanded too, by its own lists', () => {
    renderPanel({navigationMode: 'element-types'})
    expect(rowLabels().slice(0, 2)).toEqual(['Wall', 'Wall 0.0'])
    expect(tree()).toHaveAttribute('data-row-count', String(401))
    fireEvent.click(within(document.querySelector('[data-node-label="Wall"]')).getByTestId('NavTreeNodeToggle'))
    expect(useStore.getState().collapsedTypes).toEqual(['IFCWALL'])
    expect(useStore.getState().collapsedElements).toEqual([])
    expect(tree()).toHaveAttribute('data-row-count', '1')
  })

  // #2531: a STEP tree repeats a reused part's id under each copy of the
  // sub-assembly holding it. A multi-selection that carries its occurrences
  // lights only the rows it names; one made by id lights every copy, as
  // before. Break-it: drop the occurrence-row test in RenderRow and both
  // nuts light up.
  it('lights a multi-selection\'s own occurrences of a reused part, not their twins', () => {
    const nut = (parent) => ({expressID: 30, type: 'PART', Name: {value: 'Nut'}, occurrencePath: [parent, 30], children: []})
    const bracket = (id) => ({expressID: id, type: 'ASSEMBLY', Name: {value: `Bracket ${id}`},
      occurrencePath: [id], children: [nut(id)]})
    const step = {expressID: 1, type: 'ASSEMBLY', Name: {value: 'Board'}, occurrencePath: [],
      children: [bracket(20), bracket(21)]}
    useStore.setState({rootElement: step, elementTypesMap: []})
    renderPanel()
    const nutRows = () => [...document.querySelectorAll('[data-express-id="30"]')]
      .map((row) => row.getAttribute('data-is-selected'))
    act(() => useStore.setState({
      selectedElements: ['30', '20'],
      selectedAnchorIds: ['30', '20'],
      selectedOccurrenceRows: [
        {nodeId: 30, occurrencePath: [21, 30], solidExpressId: null},
        {nodeId: 20, occurrencePath: [20], solidExpressId: null},
      ],
    }))
    expect(nutRows()).toEqual(['false', 'true'])
    expect(document.querySelector('[data-express-id="20"]')).toHaveAttribute('data-is-selected', 'true')
    expect(document.querySelector('[data-express-id="21"]')).toHaveAttribute('data-is-selected', 'false')
    act(() => useStore.setState({selectedOccurrenceRows: null}))
    expect(nutRows()).toEqual(['true', 'true'])
  })


  // Follow-up V (#2543): the path dropdown fits its box to the rows, so the
  // panel reports its count. Paged, that is the whole outline's length (not
  // the pages built), and it follows a collapse, an expand and a filter.
  // Break-it: report pagedTree.heldRows instead, or drop the report, and
  // the counts below go wrong.
  describe('onRowCount', () => {
    it('reports the whole outline\'s rows, and follows a collapse and an expand', () => {
      const onRowCount = jest.fn()
      renderPanel({onRowCount, rowAllotment: 40})
      expect(onRowCount).toHaveBeenLastCalledWith(TOTAL)
      // Far more than the pages built: the count is the outline's, not theirs.
      expect(Number(tree().getAttribute('data-held-rows'))).toBeLessThan(TOTAL)
      const storey = () => within(document.querySelector('[data-node-label="Storey 0"]'))
      fireEvent.click(storey().getByTestId('NavTreeNodeToggle'))
      expect(onRowCount).toHaveBeenLastCalledWith(TOTAL - 100)
      fireEvent.click(storey().getByTestId('NavTreeNodeToggle'))
      expect(onRowCount).toHaveBeenLastCalledWith(TOTAL)
    })

    it('reports a filter\'s rows, and the Types tab\'s', () => {
      const onRowCount = jest.fn()
      const wall = STOREYS[2].children[5]
      const filtered = {...ROOT, children: [{...STOREYS[2], children: [wall]}]}
      const filter = {root: filtered, types: [], expandedIds: []}
      const {rerender} = renderPanel({onRowCount, filter})
      // Project, the storey, the wall.
      expect(onRowCount).toHaveBeenLastCalledWith(3)
      rerender(
        <ShareMock>
          <NavTreePanel
            model={{}}
            pathPrefix='/share/v/p'
            selectWithShiftClickEvents={jest.fn()}
            isHosted
            isPaged
            rowMinHeight={ROW}
            onRowCount={onRowCount}
            navigationMode='element-types'
          />
        </ShareMock>)
      expect(onRowCount).toHaveBeenLastCalledWith(401)
    })

    it('reports nothing when not hosted', () => {
      const onRowCount = jest.fn()
      render(
        <ShareMock>
          <NavTreePanel model={{}} pathPrefix='/share/v/p' selectWithShiftClickEvents={jest.fn()} onRowCount={onRowCount}/>
        </ShareMock>)
      expect(onRowCount).not.toHaveBeenCalled()
    })
  })
})
