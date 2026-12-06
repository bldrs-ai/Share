/* eslint-disable no-magic-numbers */
// Express ids and occurrence paths are fixture data, named by the trees they build.
import React from 'react'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import {prettyType} from '../../utils/ifc'
import NavTreePanel, {NAV_MODE_SPATIAL, NAV_MODE_TYPES, TITLE} from './NavTreePanel'


// The new shell's options on NavTreePanel (design/new/interface-shell.md
// §2.2, Slice 5): `rootId`, `isHosted` and the host's `navigationMode`. The
// panel without them is the old shell's, unchanged; the first test pins
// that.

// jsdom lays nothing out: the panel measures its box with a ResizeObserver
// and the list's height with clientHeight, so both are given sizes here.
const WIDTH = 300
const HEIGHT = 600
let resizeCallbacks


/**
 * @param {number} expressID
 * @param {string} name
 * @param {Array} [children]
 * @return {object} An IFC-shaped spatial node
 */
function node(expressID, name, children = []) {
  return {expressID, type: 'IFCOBJECT', Name: {value: name}, children}
}


const TOGETHER = node(396, 'Together')
const STOREY = node(154, 'Level 1', [TOGETHER, node(400, 'Wall A')])
const ROOT = node(89, 'Project', [node(112, 'Site', [node(139, 'Building', [STOREY])])])


/** @return {Array<string>} The labels of the rows drawn, in order */
function rowLabels() {
  return screen.queryAllByTestId('NavTreeNode').map((row) => row.getAttribute('data-node-label'))
}


/**
 * @param {object} props NavTreePanel's props beyond the required ones
 * @return {object} the render
 */
function renderPanel(props = {}) {
  const result = render(
    <ShareMock>
      <NavTreePanel model={{}} pathPrefix='/share/v/p' selectWithShiftClickEvents={jest.fn()} {...props}/>
    </ShareMock>)
  // The ResizeObserver's first report, which draws the list.
  act(() => {
    resizeCallbacks.forEach((callback) => callback([{contentRect: {width: WIDTH, height: HEIGHT}}]))
  })
  return result
}


describe('NavTreePanel, hosted and rooted', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
    // Shadows jsdom's Element.prototype.clientHeight (always 0).
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {configurable: true, get: () => HEIGHT})
  })

  afterAll(() => {
    delete HTMLElement.prototype.clientHeight
  })

  beforeEach(() => {
    resizeCallbacks = []
    // Records each observer's callback, for the test to report a size.
    window.ResizeObserver = jest.fn((callback) => {
      resizeCallbacks.push(callback)
      return {observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn()}
    })
    window.requestAnimationFrame = (callback) => setTimeout(callback, 0)
    useStore.setState({
      rootElement: ROOT,
      elementTypesMap: [
        {name: 'IFCBUILDINGSTOREY', elements: [STOREY]},
        {name: 'IFCWALL', elements: [node(400, 'Wall A')]},
      ],
      expandedElements: ['89', '112', '139', '154'],
      expandedTypes: [],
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


  it('without the new props, is the old panel: its title, its toggle, rooted at the model', () => {
    renderPanel()
    expect(screen.getByText(TITLE)).toBeInTheDocument()
    expect(screen.getByLabelText('spatial-tree')).toBeInTheDocument()
    expect(rowLabels()).toEqual(['Project', 'Site', 'Building', 'Level 1', 'Together', 'Wall A'])
    // No row index: that is only for the hosted tree's arrow keys.
    expect(document.querySelector('[data-row-index]')).toBeNull()
  })

  it('roots the tree at the node rootId names', () => {
    renderPanel({rootId: '154'})
    expect(rowLabels()).toEqual(['Level 1', 'Together', 'Wall A'])
  })

  it('falls back to the model\'s root for a rootId no node has', () => {
    renderPanel({rootId: '9999'})
    expect(rowLabels()[0]).toBe('Project')
  })

  it('hosted, draws only the tree and follows the host\'s mode, with the type names prettified', () => {
    const {rerender} = renderPanel({isHosted: true, navigationMode: NAV_MODE_SPATIAL, rootId: '154'})
    expect(screen.queryByText(TITLE)).toBeNull()
    expect(screen.queryByLabelText('spatial-tree')).toBeNull()
    expect(screen.getByRole('tree', {name: 'Model structure'})).toBeInTheDocument()
    rerender(
      <ShareMock>
        <NavTreePanel
          model={{}}
          pathPrefix='/share/v/p'
          selectWithShiftClickEvents={jest.fn()}
          isHosted
          navigationMode={NAV_MODE_TYPES}
          rootId='154'
        />
      </ShareMock>)
    // The types tree ignores the root.
    expect(rowLabels()).toEqual(['Building Storey', 'Wall'])
  })

  it('hosted, moves between rows with the arrow keys, opening and closing them', async () => {
    renderPanel({isHosted: true, rootId: '154'})
    const label = (name) => within(document.querySelector(`[data-node-label="${name}"]`))
      .getByTestId('NavTreeNodeLabel')
    label('Level 1').focus()
    fireEvent.keyDown(document.activeElement, {key: 'ArrowDown'})
    await act(async () => {})
    expect(document.activeElement).toBe(label('Together'))
    fireEvent.keyDown(document.activeElement, {key: 'ArrowDown'})
    await act(async () => {})
    expect(document.activeElement).toBe(label('Wall A'))
    fireEvent.keyDown(document.activeElement, {key: 'ArrowUp'})
    await act(async () => {})
    expect(document.activeElement).toBe(label('Together'))
    // Left on a leaf steps out to its parent.
    fireEvent.keyDown(document.activeElement, {key: 'ArrowLeft'})
    await act(async () => {})
    expect(document.activeElement).toBe(label('Level 1'))
    // Left on an open row closes it; Right opens it again, then steps in.
    fireEvent.keyDown(document.activeElement, {key: 'ArrowLeft'})
    expect(useStore.getState().expandedElements).not.toContain('154')
    expect(rowLabels()).toEqual(['Level 1'])
    fireEvent.keyDown(document.activeElement, {key: 'ArrowRight'})
    expect(useStore.getState().expandedElements).toContain('154')
    fireEvent.keyDown(document.activeElement, {key: 'ArrowRight'})
    await act(async () => {})
    expect(document.activeElement).toBe(label('Together'))
  })

  it('hosted, is an ARIA tree: levels, selection, and expansion only on rows with children', () => {
    useStore.setState({selectedAnchorIds: ['396'], selectedElements: ['396'], expandedElements: ['89', '112', '139']})
    renderPanel({isHosted: true, rootId: '139'})
    expect(screen.getByRole('tree', {name: 'Model structure'})).toBeInTheDocument()
    const item = (name) => document.querySelector(`[data-node-label="${name}"]`).closest('[role="treeitem"]')
    expect(screen.getAllByRole('treeitem')).toHaveLength(2)
    expect(item('Building')).toHaveAttribute('aria-level', '1')
    expect(item('Building')).toHaveAttribute('aria-expanded', 'true')
    expect(item('Level 1')).toHaveAttribute('aria-level', '2')
    expect(item('Level 1')).toHaveAttribute('aria-expanded', 'false')
    expect(item('Level 1')).toHaveAttribute('aria-selected', 'false')
    fireEvent.keyDown(within(item('Level 1')).getByTestId('NavTreeNodeLabel'), {key: 'ArrowRight'})
    expect(item('Level 1')).toHaveAttribute('aria-expanded', 'true')
    expect(item('Together')).toHaveAttribute('aria-level', '3')
    expect(item('Together')).toHaveAttribute('aria-selected', 'true')
    // A leaf is neither open nor closed.
    expect(item('Together')).not.toHaveAttribute('aria-expanded')
    expect(item('Wall A')).toHaveAttribute('aria-selected', 'false')
  })

  it('without isHosted, has no tree roles', () => {
    renderPanel({rootId: '154'})
    expect(screen.queryByRole('tree')).toBeNull()
    expect(screen.queryAllByRole('treeitem')).toHaveLength(0)
    expect(document.querySelector('[aria-level]')).toBeNull()
  })

  it('hosted with rowMinHeight, sizes every row to at least it, in the list and on the row', () => {
    renderPanel({isHosted: true, rootId: '154', rowMinHeight: 44})
    const items = screen.getAllByRole('treeitem')
    expect(items).toHaveLength(3)
    // react-window positions each row by the item size it was given.
    expect(items.map((item) => item.style.height)).toEqual(['44px', '44px', '44px'])
    expect(items.map((item) => item.style.top)).toEqual(['0px', '44px', '88px'])
    expect(screen.getAllByTestId('NavTreeNode').map((row) => row.style.minHeight)).toEqual(['44px', '44px', '44px'])
  })

  // Follow-up C (#2486): the new shell's rows, as the mocks draw them.
  it('hosted with rowLayout, indents by depth, keeps a caret column, and names each IFC element\'s kind', () => {
    renderPanel({isHosted: true, rootId: '154', rowMinHeight: 28, rowLayout: {indent: 14, caretWidth: 18, iconSize: 16}})
    const rows = screen.getAllByTestId('NavTreeNode')
    expect(rows.map((row) => row.style.paddingLeft)).toEqual(['0px', '14px', '14px'])
    // The storey has children: a caret, named for what it does. Its leaves
    // keep the column empty, so their names line up.
    expect(within(rows[0]).getByTestId('NavTreeNodeToggle')).toHaveAttribute('aria-label', 'Collapse Level 1')
    expect(within(rows[1]).queryByTestId('NavTreeNodeToggle')).toBeNull()
    expect(within(rows[0]).getByTestId('NavTreeNodeName')).toHaveTextContent('Level 1')
    expect(within(rows[0]).getByTestId('NavTreeNodeKind')).toHaveTextContent(prettyType('IFCOBJECT'))
    expect(within(rows[0]).getByTestId('NavTreeNodeLabel')).toHaveAttribute('title', `Level 1. ${prettyType('IFCOBJECT')}`)
    // Still one row per item, sized as before.
    expect(screen.getAllByRole('treeitem').map((item) => item.style.height)).toEqual(['28px', '28px', '28px'])
  })

  it('hosted with rowLayout, the Type tab names each type\'s element count', () => {
    renderPanel({isHosted: true, navigationMode: NAV_MODE_TYPES, rowLayout: {indent: 14, caretWidth: 18, iconSize: 16}})
    const kinds = screen.getAllByTestId('NavTreeNodeKind').map((kind) => kind.textContent)
    expect(kinds).toEqual(['1', '1'])
  })

  it('hosted without rowLayout, draws no kinds', () => {
    renderPanel({isHosted: true, rootId: '154'})
    expect(screen.queryByTestId('NavTreeNodeKind')).toBeNull()
    expect(screen.queryByTestId('NavTreeNodeName')).toBeNull()
  })

  it('without isHosted, ignores rowLayout', () => {
    renderPanel({rootId: '154', rowLayout: {indent: 14, caretWidth: 18, iconSize: 16}})
    expect(screen.queryByTestId('NavTreeNodeKind')).toBeNull()
    expect(screen.getAllByTestId('NavTreeNode').map((row) => row.style.paddingLeft)).toEqual(['0px', '20px', '20px'])
  })

  it('without isHosted, ignores rowMinHeight', () => {
    renderPanel({rootId: '154', rowMinHeight: 44})
    const rows = screen.getAllByTestId('NavTreeNode')
    expect(rows.map((row) => row.parentElement.style.height)).toEqual(['24px', '24px', '24px'])
    expect(rows.map((row) => row.style.minHeight)).toEqual(['', '', ''])
  })

  it('without isHosted, leaves the arrow keys alone', () => {
    renderPanel({rootId: '154'})
    const levelLabel = within(document.querySelector('[data-node-label="Level 1"]')).getByTestId('NavTreeNodeLabel')
    levelLabel.focus()
    fireEvent.keyDown(levelLabel, {key: 'ArrowLeft'})
    expect(useStore.getState().expandedElements).toContain('154')
    expect(document.activeElement).toBe(levelLabel)
  })
})
