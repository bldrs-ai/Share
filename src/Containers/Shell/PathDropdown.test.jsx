/* eslint-disable no-magic-numbers */
// Express ids and occurrence paths are fixture data, named by the trees they build.
import React from 'react'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import {treeBoxHeight} from './PathDropdown'
import {
  PATH_DROPDOWN_HEIGHT_PHONE,
  PATH_DROPDOWN_MAX_HEIGHT,
  PATH_ROW_HEIGHT,
  PATH_TREE_PAD,
  TOUCH_TARGET,
} from './shellLayout'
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
      collapsedElements: [],
      collapsedTypes: [],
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


  // Follow-up Q (#2522): structure by default on a desktop too, with the
  // field focused, since it is live in the tree.
  it('opens a desktop on the tree, the field focused, and closes from the path again', async () => {
    await renderBar()
    const pathButton = screen.getByTestId('TopBar2-PathButton-model')
    expect(pathButton).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(pathButton)
    await settle()
    expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: true})
    expect(screen.getByTestId('PathDropdown')).toBeVisible()
    expect(pathButton).toHaveAttribute('aria-expanded', 'true')
    expect(document.activeElement).toBe(searchField())
    expect(screen.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
    // Expanded by default (Follow-up T, #2533), past the opened ids.
    expect(treeRows()).toEqual(['Project', 'Site', 'Building', 'Level 1', 'Together', 'Wall A'])
    fireEvent.click(pathButton)
    await settle()
    expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: false})
    expect(screen.queryByTestId('PathDropdown')).toBeNull()
  })

  it('opens a phone on the tree, focusing nothing a keyboard would pop up for', async () => {
    mockIsMobile.mockReturnValue(true)
    await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton-model'))
    await settle()
    expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: true})
    expect(treeRows()).toEqual(['Project', 'Site', 'Building', 'Level 1', 'Together', 'Wall A'])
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
    fireEvent.click(screen.getByTestId('TopBar2-PathButton-model'))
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
    useStore.setState({selectedElement: TOGETHER, selectedAnchorIds: ['396'], selectedElements: ['396']})
    const {rerender} = await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton-element'))
    await settle()
    const field = searchField()
    fireEvent.change(field, {target: {value: 'together'}})
    await settle()
    expect(treeRows()).toEqual(['Together'])
    // A root the user chose, not the selection's, so a reset would show;
    // the typed text filters it (Wall A is no match).
    fireEvent.click(screen.getByTestId('PathDropdown-Up'))
    await settle()
    expect(treeRows()).toEqual(['Level 1', 'Together'])
    mockIsMobile.mockReturnValue(true)
    rerender(
      <ShareMock initialEntries={[HOME_ROUTE]}>
        <TopBar2 pathPrefix='/share/v/p' selectWithShiftClickEvents={select}/>
      </ShareMock>)
    await settle()
    // The phone's layout draws its own crumbs; the dropdown hangs from the open one.
    expect(screen.getByTestId('TopBar2-PathButton-element')).toHaveAttribute('aria-expanded', 'true')
    expect(searchField()).toBe(field)
    expect(field).toHaveValue('together')
    expect(treeRows()).toEqual(['Level 1', 'Together'])
    expect(screen.getByTestId('PathDropdown-Up')).toHaveAccessibleName('Up to parent: Building')
  })

  it('roots the tree at a selection made after it opened, until the user moves the root', async () => {
    // A cold `/<element>#n:` link: the tree opens before the selection lands.
    useStore.setState({isNavTreeVisible: true})
    await renderBar()
    expect(treeRows()[0]).toBe('Project')
    act(() => useStore.setState({selectedAnchorIds: ['396'], selectedElements: ['396']}))
    await settle()
    expect(treeRows()).toEqual(['Together'])
    fireEvent.click(screen.getByTestId('PathDropdown-Up'))
    await settle()
    expect(treeRows()[0]).toBe('Level 1')
    // Now the user's root holds while the selection moves.
    act(() => useStore.setState({selectedAnchorIds: ['400'], selectedElements: ['400']}))
    await settle()
    expect(treeRows()[0]).toBe('Level 1')
    // Another model follows the selection again.
    const otherRoot = node(89, 'Project', 'IFCPROJECT', [node(112, 'Site', 'IFCSITE', [BUILDING])])
    act(() => useStore.setState({rootElement: otherRoot}))
    await settle()
    expect(treeRows()).toEqual(['Wall A'])
  })

  it('keeps the root a shift-click was made on', async () => {
    useStore.setState({isNavTreeVisible: true, expandedElements: ['89', '112', '139', '154']})
    // The funnel selects what it is given, as CadView's does.
    select = jest.fn((isShift, id) => useStore.setState({selectedAnchorIds: [id], selectedElements: [id]}))
    await renderBar()
    expect(treeRows()[0]).toBe('Project')
    const wallLabel = within(document.querySelector('[data-node-label="Wall A"]')).getByTestId('NavTreeNodeLabel')
    fireEvent.click(wallLabel, {shiftKey: true})
    await settle()
    expect(useStore.getState().selectedAnchorIds).toEqual(['400'])
    expect(treeRows()[0]).toBe('Project')
  })

  // Follow-up Q (#2522): no Up at the model's root.
  it.each([false, true])('roots the tree at the selection and steps up to the model\'s root, where Up goes (phone %s)',
    async (isMobile) => {
      mockIsMobile.mockReturnValue(isMobile)
      useStore.setState({selectedElement: TOGETHER, selectedAnchorIds: ['396'], selectedElements: ['396']})
      await renderBar()
      fireEvent.click(screen.getByTestId('TopBar2-PathButton-element'))
      await settle()
      expect(treeRows()).toEqual(['Together'])
      const up = () => screen.getByTestId('PathDropdown-Up')
      expect(up()).toHaveAccessibleName('Up to parent: Level 1')
      fireEvent.click(up())
      await settle()
      // The parent is open (the tree opens expanded, Follow-up T), so the
      // element shows among its siblings, with nothing written for it.
      expect(treeRows()).toEqual(['Level 1', 'Together', 'Wall A'])
      expect(useStore.getState().expandedElements).not.toContain('154')
      fireEvent.click(up())
      fireEvent.click(up())
      act(() => up().focus())
      fireEvent.click(up())
      await settle()
      expect(treeRows()[0]).toBe('Project')
      expect(screen.queryByTestId('PathDropdown-Up')).toBeNull()
      // The row focus was on went with it: focus is back in the dropdown,
      // the field on a desktop, so Escape still closes.
      const dropdown = screen.getByTestId('PathDropdown')
      expect(dropdown.contains(document.activeElement)).toBe(true)
      expect(document.activeElement === searchField()).toBe(!isMobile)
    })

  it('has no Up at once at the model\'s root', async () => {
    useStore.setState({isNavTreeVisible: true})
    await renderBar()
    expect(treeRows()[0]).toBe('Project')
    expect(screen.queryByTestId('PathDropdown-Up')).toBeNull()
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

  // Follow-up M (#2515): each crumb opens the dropdown on its own scope.
  describe('scope', () => {
    beforeEach(() => {
      useStore.setState({
        selectedElement: STOREY,
        selectedAnchorIds: ['154'],
        selectedElements: ['154'],
        searchIndex: {search: () => [89, 154, 396]},
      })
    })

    it('opens the element crumb on the element: its tree, its hits and its placeholder', async () => {
      await renderBar(`${HOME_ROUTE}?q=x`)
      const element = screen.getByTestId('TopBar2-PathButton-element')
      const model = screen.getByTestId('TopBar2-PathButton-model')
      fireEvent.click(element)
      await settle()
      expect(element).toHaveAttribute('aria-expanded', 'true')
      expect(model).toHaveAttribute('aria-expanded', 'false')
      expect(searchField()).toHaveAttribute('placeholder', 'Search in this element')
      // The link's `x` is in the field, so the tree opens filtered to it.
      expect(treeRows()).toEqual(['Level 1', 'Together'])
      fireEvent.click(screen.getByTestId('PathDropdown-ShowList'))
      await settle()
      expect(screen.getAllByTestId('PathDropdown-Result').map((row) => row.getAttribute('data-express-id')))
        .toEqual(['154', '396'])
    })

    it('switches to the model on the model crumb, keeping the mode, and closes on it again', async () => {
      await renderBar(`${HOME_ROUTE}?q=x`)
      const element = screen.getByTestId('TopBar2-PathButton-element')
      const model = screen.getByTestId('TopBar2-PathButton-model')
      fireEvent.click(element)
      await settle()
      fireEvent.click(screen.getByTestId('PathDropdown-ShowTree'))
      await settle()
      // A pointer down first, as a real press: the other crumb is not a
      // click-away, so the dropdown stays open in its mode.
      fireEvent.pointerDown(model)
      fireEvent.click(model)
      await settle()
      expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: true})
      expect(model).toHaveAttribute('aria-expanded', 'true')
      expect(element).toHaveAttribute('aria-expanded', 'false')
      expect(searchField()).toHaveAttribute('placeholder', 'Search in this model')
      expect(treeRows()[0]).toBe('Project')
      fireEvent.click(screen.getByTestId('PathDropdown-ShowList'))
      await settle()
      expect(screen.getAllByTestId('PathDropdown-Result').map((row) => row.getAttribute('data-express-id')))
        .toEqual(['89', '154', '396'])
      fireEvent.click(model)
      await settle()
      expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: false})
      expect(useStore.getState().pathScope).toBeNull()
    })

    it('roots the element\'s scope at the element the crumb names after a shift-click', async () => {
      // Level 1, then Together with a shift-click: the crumb names Together.
      useStore.setState({
        selectedElement: TOGETHER,
        selectedAnchorIds: ['154', '396'],
        selectedElements: ['154', '396'],
        isNavTreeVisible: false,
      })
      await renderBar(`${HOME_ROUTE}?q=x`)
      fireEvent.click(screen.getByTestId('TopBar2-PathButton-element'))
      await settle()
      expect(treeRows()).toEqual(['Together'])
      fireEvent.click(screen.getByTestId('PathDropdown-ShowList'))
      await settle()
      expect(screen.getAllByTestId('PathDropdown-Result').map((row) => row.getAttribute('data-express-id')))
        .toEqual(['396'])
    })

    it.each([false, true])('takes focus into the dropdown on a switch of crumb, so Escape closes it (phone %s)',
      async (isMobile) => {
        mockIsMobile.mockReturnValue(isMobile)
        await renderBar()
        const element = screen.getByTestId('TopBar2-PathButton-element')
        const model = screen.getByTestId('TopBar2-PathButton-model')
        fireEvent.click(element)
        await settle()
        // The press focuses the other crumb, as a browser's does.
        act(() => model.focus())
        fireEvent.pointerDown(model)
        fireEvent.click(model)
        await settle()
        expect(model).toHaveAttribute('aria-expanded', 'true')
        const dropdown = screen.getByTestId('PathDropdown')
        expect(dropdown.contains(document.activeElement)).toBe(true)
        // Where a fresh open puts it: a desktop's field, a phone's dropdown.
        if (isMobile) {
          expect(document.activeElement?.tagName).not.toBe('INPUT')
        } else {
          expect(document.activeElement).toBe(searchField())
        }
        fireEvent.keyDown(document.activeElement, {key: 'Escape'})
        await settle()
        expect(screen.queryByTestId('PathDropdown')).toBeNull()
        expect(document.activeElement).toBe(screen.getByTestId('TopBar2-PathButton-model'))
      })

    it('says a search found nothing in the element', async () => {
      useStore.setState({searchIndex: {search: () => [89]}})
      await renderBar(`${HOME_ROUTE}?q=x`)
      fireEvent.click(screen.getByTestId('TopBar2-PathButton-element'))
      await settle()
      expect(screen.getByTestId('PathDropdown-Note')).toHaveTextContent('No matches for “x” in this element.')
    })
  })

  // Follow-up Q (#2522): results as the text is typed, without Enter.
  describe('live results', () => {
    it('lists the hits as the text is typed and none once it is cleared', async () => {
      useStore.setState({isSearchBarVisible: true})
      await renderBar()
      const field = searchField()
      fireEvent.change(field, {target: {value: 'together'}})
      await settle()
      expect(screen.getAllByTestId('PathDropdown-Result').map((row) => row.getAttribute('data-express-id')))
        .toEqual(['396'])
      expect(screen.getAllByTestId('PathDropdown-Note')[0]).toHaveTextContent('1 match. Enter selects it.')
      // Nothing was written: the URL's query is Enter's.
      expect(window.location.search).not.toContain('q=')
      fireEvent.change(field, {target: {value: ''}})
      await settle()
      expect(screen.queryAllByTestId('PathDropdown-Result')).toEqual([])
    })

    it('filters the tree to the hits and the nodes down to them, in both tabs', async () => {
      // The user closed the storey (Follow-up T: the tree opens expanded).
      useStore.setState({isNavTreeVisible: true, collapsedElements: ['154']})
      await renderBar()
      expect(treeRows()).toEqual(['Project', 'Site', 'Building', 'Level 1'])
      act(() => useStore.setState({collapsedElements: []}))
      await settle()
      expect(treeRows()).toEqual(['Project', 'Site', 'Building', 'Level 1', 'Together', 'Wall A'])
      act(() => useStore.setState({collapsedElements: ['154']}))
      await settle()
      fireEvent.change(searchField(), {target: {value: 'together'}})
      await settle()
      // The filtered tree opens whole: the closed storey's hit shows.
      expect(treeRows()).toEqual(['Project', 'Site', 'Building', 'Level 1', 'Together'])
      // Its carets are its own, and leave the tree's expansion alone.
      const building = within(document.querySelector('[data-node-label="Building"]'))
      fireEvent.click(building.getByTestId('NavTreeNodeToggle'))
      await settle()
      expect(treeRows()).toEqual(['Project', 'Site', 'Building'])
      expect(useStore.getState().collapsedElements).toEqual(['154'])
      fireEvent.click(building.getByTestId('NavTreeNodeToggle'))
      await settle()
      expect(treeRows()).toEqual(['Project', 'Site', 'Building', 'Level 1', 'Together'])
      fireEvent.click(screen.getByTestId('PathDropdown-Tab-Type'))
      await settle()
      expect(treeRows()).toEqual(['Element (generic proxy)', 'Together'])
      fireEvent.change(searchField(), {target: {value: 'nothing'}})
      await settle()
      expect(treeRows()).toEqual([])
      expect(screen.getByTestId('PathDropdown-Note')).toHaveTextContent('No matches for “nothing”.')
      fireEvent.change(searchField(), {target: {value: ''}})
      await settle()
      fireEvent.click(screen.getByTestId('PathDropdown-Tab-Structure'))
      await settle()
      // The tree's own expansion is back: the filter opened nothing of it.
      expect(treeRows()).toEqual(['Project', 'Site', 'Building', 'Level 1'])
      expect(useStore.getState().collapsedElements).toEqual(['154'])
    })
  })

  it('puts the tree first and the results second in the switch', async () => {
    await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton-model'))
    await settle()
    const group = screen.getByRole('group', {name: 'Show as'})
    expect(within(group).getAllByRole('button').map((button) => button.getAttribute('data-testid')))
      .toEqual(['PathDropdown-ShowTree', 'PathDropdown-ShowList'])
  })

  // Follow-up X (#2552): the tree pins on the left from its own Pin, on a
  // desktop and in tree mode only.
  it('pins the tree from tree mode on a desktop, closing the dropdown', async () => {
    await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton-model'))
    await settle()
    expect(screen.getByRole('button', {name: 'Pin Model tree'})).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('PathDropdown-ShowList'))
    await settle()
    expect(screen.queryByRole('button', {name: 'Pin Model tree'})).toBeNull()
    fireEvent.click(screen.getByTestId('PathDropdown-ShowTree'))
    await settle()
    fireEvent.click(screen.getByRole('button', {name: 'Pin Model tree'}))
    await settle()
    const {openPanels, pinnedPanels} = useStore.getState()
    expect(openPanels).toEqual(['tree'])
    expect(pinnedPanels).toEqual(['tree'])
    expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: false})
  })

  it('offers no Pin on a phone', async () => {
    mockIsMobile.mockReturnValue(true)
    await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton-model'))
    await settle()
    expect(screen.queryByRole('button', {name: 'Pin Model tree'})).toBeNull()
  })

  // Follow-up M (#2515): one X in the field row.
  it('has one X, which clears the text while there is some and closes when there is none', async () => {
    await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton-model'))
    await settle()
    const field = searchField()
    const header = screen.getByTestId('PathDropdown-FieldRow')
    expect(within(header).getAllByTestId('CloseIcon')).toHaveLength(1)
    expect(screen.getByTestId('PathDropdown-Close')).toHaveAccessibleName('Close')
    // Beside the field, not inside it (the owner, 2026-12-08): the field's
    // box holds the switch and the input only.
    const box = screen.getByTestId('PathDropdown-Field')
    expect(box).toContainElement(field)
    expect(box).toContainElement(screen.getByTestId('PathDropdown-ShowTree'))
    expect(box).not.toContainElement(screen.getByTestId('PathDropdown-Close'))
    fireEvent.change(field, {target: {value: 'wal'}})
    // SearchBar's own clear button is off here.
    expect(within(header).getAllByTestId('CloseIcon')).toHaveLength(1)
    expect(header.querySelector('.MuiAutocomplete-clearIndicator')).toBeNull()
    const x = screen.getByTestId('PathDropdown-Close')
    expect(x).toHaveAccessibleName('Clear search')
    fireEvent.click(x)
    await settle()
    expect(field).toHaveValue('')
    expect(document.activeElement).toBe(field)
    expect(flags().isNavTreeVisible).toBe(true)
    expect(x).toHaveAccessibleName('Close')
    fireEvent.click(x)
    await settle()
    expect(flags().isNavTreeVisible).toBe(false)
  })

  it('gives focus back to the path on Close', async () => {
    await renderBar()
    const pathButton = screen.getByTestId('TopBar2-PathButton-model')
    fireEvent.click(pathButton)
    await settle()
    expect(document.activeElement).toBe(searchField())
    fireEvent.click(screen.getByTestId('PathDropdown-Close'))
    await settle()
    expect(screen.queryByTestId('PathDropdown')).toBeNull()
    expect(document.activeElement).toBe(pathButton)
  })

  it('gives focus back to the path on Escape', async () => {
    await renderBar()
    const pathButton = screen.getByTestId('TopBar2-PathButton-model')
    fireEvent.click(pathButton)
    await settle()
    fireEvent.keyDown(screen.getByTestId('PathDropdown'), {key: 'Escape'})
    await settle()
    expect(screen.queryByTestId('PathDropdown')).toBeNull()
    expect(document.activeElement).toBe(pathButton)
  })

  it('gives focus back to the path when a row is accepted', async () => {
    useStore.setState({isNavTreeVisible: true, expandedElements: ['89', '112', '139', '154']})
    await renderBar()
    const label = within(document.querySelector('[data-node-label="Wall A"]')).getByTestId('NavTreeNodeLabel')
    // In act: the field had focus (a desktop's tree focuses it, Follow-up
    // Q), and its blur updates the field's Autocomplete.
    act(() => label.focus())
    fireEvent.click(label)
    await settle()
    expect(screen.queryByTestId('PathDropdown')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('TopBar2-PathButton-model'))
  })

  it('leaves focus alone on a pointer down outside', async () => {
    await renderBar()
    const pathButton = screen.getByTestId('TopBar2-PathButton-model')
    fireEvent.click(pathButton)
    await settle()
    // Outside on something that takes no focus, as the canvas: focus isn't
    // pulled back to the path.
    fireEvent.pointerDown(document.body)
    await settle()
    expect(screen.queryByTestId('PathDropdown')).toBeNull()
    expect(document.activeElement).not.toBe(pathButton)
  })

  it('lists each occurrence of a reused STEP part as its own hit, and selects that occurrence', async () => {
    const occurrence = (parent) => ({expressID: 30, type: 'PART', Name: {value: 'Nut'},
      occurrencePath: [parent, 30], children: []})
    const bracket = (id) => ({expressID: id, type: 'ASSEMBLY', Name: {value: 'Bracket'},
      occurrencePath: [id], children: [occurrence(id)]})
    useStore.setState({
      isSearchBarVisible: true,
      rootElement: {expressID: 1, type: 'ASSEMBLY', Name: {value: 'Board'}, children: [bracket(20), bracket(21)]},
      elementTypesMap: [],
      searchIndex: {search: () => [30]},
      selectedOccurrencePath: [21, 30],
      selectedAnchorIds: ['30'],
      selectedElements: ['30'],
    })
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await renderBar(`${HOME_ROUTE}?q=nut`)
      const hits = screen.getAllByTestId('PathDropdown-Result')
      expect(hits.map((hit) => hit.getAttribute('data-occurrence-path'))).toEqual(['20/30', '21/30'])
      expect(hits.map((hit) => hit.getAttribute('aria-selected'))).toEqual(['false', 'true'])
      // Distinct keys: React says nothing about duplicate children.
      expect(consoleError.mock.calls.filter(([msg]) => String(msg).includes('same key'))).toEqual([])
      fireEvent.click(hits[0])
      expect(select).toHaveBeenLastCalledWith(false, '30', [20, 30], false, false)
    } finally {
      consoleError.mockRestore()
    }
  })

  it('says what to do before a search and when nothing matches', async () => {
    useStore.setState({isSearchBarVisible: true})
    await renderBar()
    expect(screen.getByTestId('PathDropdown-Note')).toHaveTextContent('Type the start of a name or type, or an ID.')
    expect(screen.getByTestId('PathDropdown-Note')).not.toHaveTextContent('Enter')
    cleanup()
    useStore.setState({isSearchBarVisible: true})
    await renderBar(`${HOME_ROUTE}?q=nothing`)
    expect(screen.getByTestId('PathDropdown-Note')).toHaveTextContent('No matches for “nothing”.')
  })

  // Follow-up V (#2543): the field suggests nothing (SearchBar's fixed
  // list is gone), so typing opens no popup over the dropdown and one
  // Escape closes it. Until #2543 the first Escape closed the popup.
  it('opens no suggestion popup as you type, so one Escape closes it', async () => {
    useStore.setState({isSearchBarVisible: true})
    await renderBar()
    const field = searchField()
    fireEvent.change(field, {target: {value: 'Wa'}})
    expect(field).toHaveValue('Wa')
    expect(screen.queryByRole('option')).toBeNull()
    expect(document.querySelector('.MuiAutocomplete-popper')).toBeNull()
    fireEvent.keyDown(field, {key: 'Escape'})
    expect(flags().isSearchBarVisible).toBe(false)
  })

  it('leaves the crumbs as text where neither search nor the tree is enabled', async () => {
    useStore.setState({isSearchEnabled: false, isNavTreeEnabled: false, isNavTreeVisible: true})
    await renderBar()
    expect(screen.queryByTestId('TopBar2-PathButton-model')).toBeNull()
    expect(screen.getByTestId('TopBar2-Crumb-model')).toBeInTheDocument()
    expect(screen.queryByTestId('PathDropdown')).toBeNull()
  })

  it('offers only the tree, without a field or a switch, where search is off', async () => {
    useStore.setState({isSearchEnabled: false})
    await renderBar()
    fireEvent.click(screen.getByTestId('TopBar2-PathButton-model'))
    await settle()
    expect(flags()).toEqual({isSearchBarVisible: false, isNavTreeVisible: true})
    expect(within(screen.getByTestId('PathDropdown')).queryByRole('combobox')).toBeNull()
    expect(screen.queryByTestId('PathDropdown-ShowList')).toBeNull()
  })


  // Follow-up V (#2543): the tree's box is as tall as its rows
  // (treeBoxHeight), up to the dropdown's cap, which stays the maxHeight in
  // both modes. jsdom lays nothing out, so these check the sizes asked for;
  // PathDropdownFit.spec.ts checks the boxes drawn. Break-it: give the
  // paper the old fixed `height`, or the box `flex: 1 1 auto` without one.
  describe('fits its rows', () => {
    /** @return {HTMLElement} The tree's box */
    function treeBox() {
      return screen.getByTestId('PathDropdown-TreeBox')
    }

    it('sizes the tree\'s box from the rows, under the desktop cap, and follows a collapse', async () => {
      useStore.setState({isNavTreeVisible: true})
      await renderBar()
      expect(treeRows()).toHaveLength(6)
      expect(treeBox()).toHaveStyle({height: `${treeBoxHeight(6, PATH_ROW_HEIGHT)}px`})
      const paper = screen.getByTestId('PathDropdown')
      expect(paper).toHaveStyle({maxHeight: `${PATH_DROPDOWN_MAX_HEIGHT}px`})
      expect(paper.style.height).toBe('')
      expect(getComputedStyle(paper).height).not.toBe(`${PATH_DROPDOWN_MAX_HEIGHT}px`)
      fireEvent.click(within(document.querySelector('[data-node-label="Level 1"]')).getByTestId('NavTreeNodeToggle'))
      expect(treeRows()).toHaveLength(4)
      expect(treeBox()).toHaveStyle({height: `${treeBoxHeight(4, PATH_ROW_HEIGHT)}px`})
    })

    it('follows a filter, and lets the text size it when nothing matches', async () => {
      useStore.setState({isNavTreeVisible: true})
      await renderBar()
      fireEvent.change(searchField(), {target: {value: 'together'}})
      await settle()
      expect(treeRows()).toEqual(['Project', 'Site', 'Building', 'Level 1', 'Together'])
      expect(treeBox()).toHaveStyle({height: `${treeBoxHeight(5, PATH_ROW_HEIGHT)}px`})
      fireEvent.change(searchField(), {target: {value: 'nothing'}})
      await settle()
      expect(screen.getByTestId('PathDropdown-Note')).toHaveTextContent('No matches for “nothing”.')
      expect(getComputedStyle(treeBox()).height).toBe('')
    })

    it('lets the text size it before the model loads', async () => {
      useStore.setState({isNavTreeVisible: true, model: null})
      await renderBar()
      expect(screen.getByTestId('PathDropdown-TreeBox')).toHaveTextContent('The tree shows once the model loads.')
      expect(getComputedStyle(treeBox()).height).toBe('')
    })

    it('counts a rooted tree\'s rows only, \'Up to parent\' sizing itself above them', async () => {
      useStore.setState({
        selectedElement: TOGETHER,
        selectedAnchorIds: ['396'],
        selectedElements: ['396'],
      })
      await renderBar()
      fireEvent.click(screen.getByTestId('TopBar2-PathButton-element'))
      await settle()
      expect(screen.getByTestId('PathDropdown-Up')).toBeInTheDocument()
      expect(treeRows()).toEqual(['Together'])
      expect(treeBox()).toHaveStyle({height: `${treeBoxHeight(1, PATH_ROW_HEIGHT)}px`})
    })

    it('uses a phone\'s touch rows and its own cap', async () => {
      mockIsMobile.mockReturnValue(true)
      useStore.setState({isNavTreeVisible: true})
      await renderBar()
      expect(treeBox()).toHaveStyle({height: `${treeBoxHeight(6, TOUCH_TARGET)}px`})
      expect(screen.getByTestId('PathDropdown').style.height).toBe('')
      expect(getComputedStyle(screen.getByTestId('PathDropdown')).maxHeight).toBe(PATH_DROPDOWN_HEIGHT_PHONE)
    })

    it('asks more than the cap for a long tree, and the cap holds it', async () => {
      const walls = Array.from({length: 40}, (_, i) => node(1000 + i, `Wall ${i}`, 'IFCWALL'))
      useStore.setState({isNavTreeVisible: true, rootElement: node(89, 'Project', 'IFCPROJECT', walls)})
      await renderBar()
      expect(treeBox()).toHaveStyle({height: `${treeBoxHeight(41, PATH_ROW_HEIGHT)}px`})
      expect(treeBoxHeight(41, PATH_ROW_HEIGHT)).toBeGreaterThan(PATH_DROPDOWN_MAX_HEIGHT)
      expect(screen.getByTestId('PathDropdown')).toHaveStyle({maxHeight: `${PATH_DROPDOWN_MAX_HEIGHT}px`})
      expect(getComputedStyle(treeBox()).flexShrink).toBe('1')
      expect(getComputedStyle(treeBox()).minHeight).toBe('0')
    })

    it('treeBoxHeight is the rows and the inset under them', () => {
      expect(treeBoxHeight(3, 28)).toBe(88)
      expect(treeBoxHeight(3, 44)).toBe(136)
      expect(treeBoxHeight(0, 28)).toBe(PATH_TREE_PAD)
    })
  })


  // Follow-up V (#2543): the switch's results button is a text glyph.
  it('draws the search results button as a text glyph', async () => {
    useStore.setState({isNavTreeVisible: true})
    await renderBar()
    const button = screen.getByTestId('PathDropdown-ShowList')
    expect(button).toHaveAccessibleName('Search results')
    expect(within(button).getByTestId('PathDropdown-TextGlyph')).toHaveTextContent('A1')
    expect(within(button).queryByTestId('FormatListBulletedIcon')).toBeNull()
  })
})
