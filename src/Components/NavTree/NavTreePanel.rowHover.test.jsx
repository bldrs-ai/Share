import React from 'react'
import {act, cleanup, createEvent, fireEvent, render, screen} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import NavTreePanel from './NavTreePanel'


// NavTreePanel's hosted `rowHover` (#2555, interface-shell.md Follow-up Y):
// a mouse resting on a row asks the host to preview it, a touch doesn't, and
// a row that unmounts takes its preview with it. rowHoverPreview.test.js
// checks the delay and memo; these check the rows' wiring.

const WIDTH = 300
const HEIGHT = 280
const ROW = 28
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


const ROOT = node(1, 'Project', [node(2, 'Storey', [node(3, 'Wall A'), node(4, 'Wall B')])])


/**
 * @param {string} label
 * @return {HTMLElement} the row element that carries the hover handlers
 */
function rowOf(label) {
  return screen.getAllByTestId('NavTreeNode')
    .find((row) => row.getAttribute('data-node-label') === label)
    .closest('[role="treeitem"]')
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


/**
 * Fire a pointer event of `pointerType` (jsdom has no PointerEvent, so the
 * event's `pointerType` is set on it by hand). React makes its
 * onPointerEnter / onPointerLeave from pointerover / pointerout.
 *
 * @param {string} type 'pointerOver' or 'pointerOut'
 * @param {HTMLElement} element
 * @param {string} pointerType
 */
function firePointer(type, element, pointerType) {
  const event = createEvent[type](element)
  Object.defineProperty(event, 'pointerType', {value: pointerType})
  fireEvent(element, event)
}


/** @return {object} a rowHover that records its calls */
function makeRowHover() {
  const calls = []
  return {
    calls,
    enter: (key, row) => calls.push(['enter', key, row.node.expressID, row.raw?.expressID]),
    leave: (key) => calls.push(['leave', key]),
  }
}


describe('NavTreePanel, hosted: a row\'s scene preview on hover', () => {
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
    useStore.setState({
      rootElement: ROOT,
      elementTypesMap: [],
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

  it('asks for a preview when a mouse enters a row and takes it off when it leaves, with the tree node', () => {
    const rowHover = makeRowHover()
    renderPanel({rowHover})
    const storey = rowOf('Storey')
    firePointer('pointerOver', storey, 'mouse')
    firePointer('pointerOut', storey, 'mouse')
    const [enter, leave] = rowHover.calls
    // The storey's own row, and the tree node with its children (for IFC's
    // subtree), not just the paged row.
    expect(enter.slice(2)).toEqual([2, 2])
    expect(enter[0]).toBe('enter')
    expect(leave).toEqual(['leave', enter[1]])
  })

  it('asks nothing for a touch (a phone has no hover)', () => {
    const rowHover = makeRowHover()
    renderPanel({rowHover})
    firePointer('pointerOver', rowOf('Wall A'), 'touch')
    expect(rowHover.calls.filter(([kind]) => kind === 'enter')).toEqual([])
  })

  it('takes every row\'s preview off as the rows unmount (the dropdown closing)', () => {
    const rowHover = makeRowHover()
    const {unmount} = renderPanel({rowHover})
    firePointer('pointerOver', rowOf('Wall B'), 'mouse')
    const key = rowHover.calls[0][1]
    unmount()
    expect(rowHover.calls).toContainEqual(['leave', key])
  })

  it('does nothing on hover without a host\'s rowHover, or when not hosted (the old shell)', () => {
    const rowHover = makeRowHover()
    renderPanel({isHosted: false, isPaged: false, rowHover})
    firePointer('pointerOver', screen.getAllByTestId('NavTreeNode')[0], 'mouse')
    expect(rowHover.calls).toEqual([])
  })
})
