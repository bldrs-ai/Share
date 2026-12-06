/* eslint-disable no-magic-numbers */
// Express ids and occurrence paths are fixture data, named by the trees they build.
import React from 'react'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import TopBar2 from './TopBar2'


// The path dropdown (design/new/interface-shell.md §2.2, Slice 5), through
// the top bar that mounts it, so the path button, the anchor hand-off and
// the store flags behind the `s` and `n` hashes are the real ones.

const mockIsMobile = jest.fn(() => false)
jest.mock('../../Components/Hooks', () => ({
  ...jest.requireActual('../../Components/Hooks'),
  useIsMobile: () => mockIsMobile(),
}))


const HOME_ROUTE = '/share/v/p/index.ifc'
// jsdom lays nothing out; the tree's list measures its box (NavTreePanel).
const WIDTH = 300
const HEIGHT = 400


/**
 * @param {number} expressID
 * @param {string} name
 * @param {string} type
 * @param {Array} [children]
 * @return {object} An IFC-shaped spatial node
 */
function node(expressID, name, type, children = []) {
  return {expressID, type, Name: {value: name}, children}
}


const TOGETHER = node(396, 'Together', 'IFCBUILDINGELEMENTPROXY')
const WALL = node(400, 'Wall A', 'IFCWALL')
const STOREY = node(154, 'Level 1', 'IFCBUILDINGSTOREY', [TOGETHER, WALL])
const BUILDING = node(139, 'Building', 'IFCBUILDING', [STOREY])
const ROOT = node(89, 'Project', 'IFCPROJECT', [node(112, 'Site', 'IFCSITE', [BUILDING])])


let resizeCallbacks
let select


/**
 * @param {string} [route]
 * @return {object} the render
 */
async function renderBar(route = HOME_ROUTE) {
  const result = render(
    <ShareMock initialEntries={[route]}>
      <TopBar2 pathPrefix='/share/v/p' selectWithShiftClickEvents={select}/>
    </ShareMock>)
  await settle()
  return result
}


/**
 * Let the dropdown's portal mount, the tree measure itself and
 * ClickAwayListener arm (BarDropdown.test.jsx says why it needs a tick).
 */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  act(() => {
    resizeCallbacks.forEach((callback) => callback([{contentRect: {width: WIDTH, height: HEIGHT}}]))
  })
}


/** @return {Array<string>} The tree's rows, in order */
function treeRows() {
  return screen.queryAllByTestId('NavTreeNode').map((row) => row.getAttribute('data-node-label'))
}


/** @return {object} The two flags behind the dropdown */
function flags() {
  const {isSearchBarVisible, isNavTreeVisible} = useStore.getState()
  return {isSearchBarVisible, isNavTreeVisible}
}


/** @return {HTMLElement} The search field */
function searchField() {
  return within(screen.getByTestId('PathDropdown')).getByRole('combobox')
}


describe('PathDropdown', () => {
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
    mockIsMobile.mockReturnValue(false)
    select = jest.fn()
    resizeCallbacks = []
    // Records each observer's callback, for the test to report a size.
    window.ResizeObserver = jest.fn((callback) => {
      resizeCallbacks.push(callback)
      return {observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn()}
    })
    useStore.setState({
      isNotesEnabled: false,
      isPropertiesEnabled: false,
      isShareEnabled: false,
      isLoginEnabled: false,
      isSearchEnabled: true,
      isNavTreeEnabled: true,
      isSearchBarVisible: false,
      isNavTreeVisible: false,
      model: {},
      modelPath: {kind: 'file', isUploadedFile: false, filepath: '/index.ifc'},
      rootElement: ROOT,
      elementTypesMap: [
        {name: 'IFCBUILDINGELEMENTPROXY', elements: [TOGETHER]},
        {name: 'IFCWALL', elements: [WALL]},
      ],
      searchIndex: {search: (query) => (query === 'together' ? [396] : [])},
      isModelReady: true,
      expandedElements: ['89', '112', '139'],
      expandedTypes: [],
      selectedElement: null,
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


  it('opens a desktop on the search field, focused, and closes from the path again', async () => {
    await renderBar()
    const pathButton = screen.getByTestId('TopBar2-PathButton')
    expect(pathButton).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(pathButton)
    await settle()
    expect(flags()).toEqual({isSearchBarVisible: true, isNavTreeVisible: false})
    expect(screen.getByTestId('PathDropdown')).toBeVisible()
    expect(pathButton).toHaveAttribute('aria-expanded', 'true')
    expect(document.activeElement).toBe(searchField())
    expect(screen.getByTestId('PathDropdown-ShowList')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(pathButton)
    await settle()
    expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: false})
    expect(screen.queryByTestId('PathDropdown')).toBeNull()
  })

  it('opens a phone on the tree, focusing nothing a keyboard would pop up for', async () => {
    mockIsMobile.mockReturnValue(true)
    await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton'))
    await settle()
    expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: true})
    expect(treeRows()).toEqual(['Project', 'Site', 'Building', 'Level 1'])
    expect(document.activeElement).not.toBe(searchField())
    expect(document.activeElement?.tagName).not.toBe('INPUT')
  })

  it('opens on the tree for a cold `#n:` link, and on the results for a cold `#s:`', async () => {
    useStore.setState({isNavTreeVisible: true})
    await renderBar()
    expect(screen.getByTestId('PathDropdown')).toBeVisible()
    expect(screen.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
    cleanup()
    useStore.setState({isNavTreeVisible: false, isSearchBarVisible: true})
    await renderBar(`${HOME_ROUTE}?q=together`)
    expect(screen.getByTestId('PathDropdown-ShowList')).toHaveAttribute('aria-pressed', 'true')
    expect(searchField()).toHaveValue('together')
    expect(screen.getAllByTestId('PathDropdown-Result').map((row) => row.textContent))
      .toEqual(['TogetherElement (generic proxy)'])
  })

  it('keeps the typed text and the same field across the list/tree switch', async () => {
    await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton'))
    await settle()
    const field = searchField()
    fireEvent.change(field, {target: {value: 'wal'}})
    fireEvent.click(screen.getByTestId('PathDropdown-ShowTree'))
    await settle()
    expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: true})
    expect(searchField()).toBe(field)
    expect(field).toHaveValue('wal')
    fireEvent.click(screen.getByTestId('PathDropdown-ShowList'))
    await settle()
    expect(searchField()).toBe(field)
    expect(field).toHaveValue('wal')
  })

  it('keeps the typed text, the tree\'s root and its expansion across the phone breakpoint', async () => {
    useStore.setState({selectedAnchorIds: ['154'], selectedElements: ['154', '396', '400']})
    const {rerender} = await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton'))
    await settle()
    fireEvent.click(screen.getByTestId('PathDropdown-ShowTree'))
    await settle()
    const field = searchField()
    fireEvent.change(field, {target: {value: 'wal'}})
    expect(treeRows()).toEqual(['Level 1', 'Together', 'Wall A'])
    mockIsMobile.mockReturnValue(true)
    rerender(
      <ShareMock initialEntries={[HOME_ROUTE]}>
        <TopBar2 pathPrefix='/share/v/p' selectWithShiftClickEvents={select}/>
      </ShareMock>)
    await settle()
    // The phone's layout draws its own path button; the dropdown hangs from it.
    expect(screen.getByTestId('TopBar2-PathButton')).toHaveAttribute('aria-expanded', 'true')
    expect(searchField()).toBe(field)
    expect(field).toHaveValue('wal')
    expect(treeRows()).toEqual(['Level 1', 'Together', 'Wall A'])
  })

  it('roots the tree at the selection and steps up to the model\'s root, where Up is disabled', async () => {
    useStore.setState({selectedAnchorIds: ['396'], selectedElements: ['396']})
    await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton'))
    await settle()
    fireEvent.click(screen.getByTestId('PathDropdown-ShowTree'))
    await settle()
    expect(treeRows()).toEqual(['Together'])
    const up = screen.getByTestId('PathDropdown-Up')
    expect(up).toHaveAccessibleName('Up to parent: Level 1')
    expect(up).toHaveAttribute('aria-disabled', 'false')
    fireEvent.click(up)
    await settle()
    // The parent is opened, so the element shows among its siblings.
    expect(treeRows()).toEqual(['Level 1', 'Together', 'Wall A'])
    expect(useStore.getState().expandedElements).toContain('154')
    fireEvent.click(up)
    fireEvent.click(up)
    fireEvent.click(up)
    await settle()
    expect(treeRows()[0]).toBe('Project')
    expect(up).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(up)
    await settle()
    expect(treeRows()[0]).toBe('Project')
  })

  it('has Up disabled at once without a selection', async () => {
    useStore.setState({isNavTreeVisible: true})
    await renderBar()
    expect(screen.getByTestId('PathDropdown-Up')).toHaveAttribute('aria-disabled', 'true')
    expect(treeRows()[0]).toBe('Project')
  })

  it('selects a tree row and closes; a shift-click adds and stays open', async () => {
    useStore.setState({isNavTreeVisible: true, expandedElements: ['89', '112', '139', '154']})
    await renderBar()
    const wallLabel = () => within(document.querySelector('[data-node-label="Wall A"]')).getByTestId('NavTreeNodeLabel')
    fireEvent.click(wallLabel(), {shiftKey: true})
    expect(select).toHaveBeenLastCalledWith(true, '400', undefined, false, false)
    expect(flags().isNavTreeVisible).toBe(true)
    fireEvent.click(wallLabel())
    expect(select).toHaveBeenLastCalledWith(false, '400', undefined, false, false)
    expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: false})
  })

  it('selects a search hit as the tree would, and closes', async () => {
    useStore.setState({isSearchBarVisible: true})
    await renderBar(`${HOME_ROUTE}?q=together`)
    fireEvent.click(screen.getByTestId('PathDropdown-Result'))
    expect(select).toHaveBeenLastCalledWith(false, '396', null, false, false)
    expect(flags().isSearchBarVisible).toBe(false)
  })

  it('says what to do before a search and when nothing matches', async () => {
    useStore.setState({isSearchBarVisible: true})
    await renderBar()
    expect(screen.getByTestId('PathDropdown-Note')).toHaveTextContent('Search by name, type or ID')
    cleanup()
    useStore.setState({isSearchBarVisible: true})
    await renderBar(`${HOME_ROUTE}?q=nothing`)
    expect(screen.getByTestId('PathDropdown-Note')).toHaveTextContent('No matches for “nothing”.')
  })

  it('closes the search field\'s own popup first on Escape, then itself', async () => {
    useStore.setState({isSearchBarVisible: true})
    await renderBar()
    const field = searchField()
    fireEvent.change(field, {target: {value: 'Wa'}})
    expect(screen.getByRole('option', {name: 'Wand'})).toBeInTheDocument()
    fireEvent.keyDown(field, {key: 'Escape'})
    expect(screen.queryByRole('option', {name: 'Wand'})).toBeNull()
    expect(flags().isSearchBarVisible).toBe(true)
    fireEvent.keyDown(field, {key: 'Escape'})
    expect(flags().isSearchBarVisible).toBe(false)
  })

  it('stays open when an option of the field\'s popup, portalled out of it, is picked', async () => {
    useStore.setState({isSearchBarVisible: true})
    await renderBar()
    const field = searchField()
    fireEvent.change(field, {target: {value: 'Wa'}})
    const option = screen.getByRole('option', {name: 'Wand'})
    expect(screen.getByTestId('PathDropdown').contains(option)).toBe(false)
    fireEvent.pointerDown(option)
    fireEvent.click(option)
    expect(flags().isSearchBarVisible).toBe(true)
    expect(field).toHaveValue('Wand')
    // A pointer down truly outside still closes it.
    fireEvent.pointerDown(document.body)
    expect(flags().isSearchBarVisible).toBe(false)
  })

  it('leaves the crumbs as text where neither search nor the tree is enabled', async () => {
    useStore.setState({isSearchEnabled: false, isNavTreeEnabled: false, isNavTreeVisible: true})
    await renderBar()
    expect(screen.queryByTestId('TopBar2-PathButton')).toBeNull()
    expect(screen.getByTestId('TopBar2-Crumb-model')).toBeInTheDocument()
    expect(screen.queryByTestId('PathDropdown')).toBeNull()
  })

  it('offers only the tree, without a field or a switch, where search is off', async () => {
    useStore.setState({isSearchEnabled: false})
    await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton'))
    await settle()
    expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: true})
    expect(within(screen.getByTestId('PathDropdown')).queryByRole('combobox')).toBeNull()
    expect(screen.queryByTestId('PathDropdown-ShowList')).toBeNull()
  })
})
