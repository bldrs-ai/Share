import React from 'react'
import {createPortal} from 'react-dom'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {VIEW_CARD_CUT, VIEW_CARD_DISPLAY} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import * as refsModule from '../../tools/refs'
import BottomBar2 from './BottomBar2'
import {resetSelectionPins} from './selectionPins'
import {resetNoteMentionRequests, takeNoteMentionRequests} from '../../Components/Notes/noteMentions'
import {ViewHostsProvider} from './viewHosts'


const mockNoteUserDisplayChange = jest.fn()
jest.mock('../../Components/Share/viewLink', () => ({
  ...jest.requireActual('../../Components/Share/viewLink'),
  noteUserDisplayChange: () => mockNoteUserDisplayChange(),
}))
const mockSelectAndFrame = jest.fn()
jest.mock('../../tools/viewTools', () => ({
  ...jest.requireActual('../../tools/viewTools'),
  selectAndFrame: (refs) => mockSelectAndFrame(refs),
}))
const mockIsMobile = jest.fn(() => false)
jest.mock('../../Components/Hooks', () => ({
  ...jest.requireActual('../../Components/Hooks'),
  useIsMobile: () => mockIsMobile(),
}))


const TOGETHER = {expressID: 396, type: 'IFCBUILDINGELEMENTPROXY', Name: {value: 'Together'}}
// The model's tree, so pins resolve (selectionPins.js#pinResolves): the
// Together and a few more elements, two of them named.
const TREE = {
  expressID: 1,
  children: [
    {expressID: 396},
    {expressID: 7},
    {expressID: 8, Name: {value: 'Wall B'}},
    {expressID: 9, Name: {value: 'Wall C'}},
    {expressID: 10},
    {expressID: 11},
  ],
}
const TOGETHER_ID = 396
const LAST_ID = 11
const GLOBAL_ID_TAIL = 21
const MODEL_A = {filepath: '/a.ifc'}
const MODEL_B = {filepath: '/b.ifc'}


/**
 * @param {Function} [deselectItems]
 * @return {object} the render
 */
function renderBar(deselectItems = jest.fn()) {
  return render(
    <ShareMock>
      <ViewHostsProvider>
        <BottomBar2 deselectItems={deselectItems}/>
      </ViewHostsProvider>
    </ShareMock>)
}


/** Select TOGETHER, with the model ready. */
function selectOne() {
  act(() => useStore.setState({
    selectedElements: ['396'], selectedAnchorIds: ['396'], selectedElement: TOGETHER, isModelReady: true,
  }))
}


/**
 * Select elements as the funnel does: the last one's properties are
 * `selectedElement` (CadView's properties effect reads the last anchor's).
 *
 * @param {Array<number>} ids
 * @param {object} [last] the last one's properties; by default unnamed
 */
function selectIds(ids, last = {expressID: ids[ids.length - 1], type: 'IFCWALL'}) {
  act(() => useStore.setState({
    selectedElements: ids.map(String), selectedAnchorIds: ids.map(String), selectedElement: last,
  }))
}


/** Pin the selection on screen through its chip's menu. */
function pinIt() {
  fireEvent.click(screen.getByTestId('SelectionChip-Button'))
  fireEvent.click(screen.getByTestId('SelectionMenu-Pin'))
  fireEvent.keyDown(screen.getByRole('menu', {name: 'The selection'}), {key: 'Escape'})
}


/** Wait out ClickAwayListener's arming (BarDropdown.test.jsx says why). */
async function armClickAway() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}


/** @return {HTMLElement} the Vision menu, opened from the eye */
function openVision() {
  fireEvent.click(screen.getByTestId('BottomBar2-VisionButton'))
  return screen.getByRole('menu', {name: 'Vision'})
}


/**
 * A viewer with an Earth under the model (ShareViewer#earthState), shown.
 *
 * @param {object} [base] the rest of the viewer
 * @return {object}
 */
function earthViewer(base = {}) {
  const state = {available: true, shown: true, credits: [{text: '© OpenStreetMap contributors'}]}
  return {...base, earthState: () => state, onEarthChange: () => unsubscribeNothing, setEarthShown: jest.fn()}
}


/** The fake viewer's unsubscribe: its state never changes. */
function unsubscribeNothing() {
  // Nothing was subscribed.
}


describe('BottomBar2', () => {
  let initial
  let viewer
  let walkController


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockIsMobile.mockReturnValue(false)
    resetSelectionPins()
    viewer = {
      isolator: {
        toggleIsolationMode: jest.fn(), hideSelectedElements: jest.fn(), unHideAllElements: jest.fn(),
        resetTempIsolation: jest.fn(), setIsolationOn: jest.fn(), setHidesOn: jest.fn(),
      },
      clipper: {deleteAllPlanes: jest.fn()},
    }
    walkController = {mode: 'off', startPlacing: jest.fn(), exit: jest.fn()}
    useStore.setState({
      viewer,
      model: null,
      modelPath: MODEL_A,
      rootElement: TREE,
      searchIndex: null,
      editContext: null,
      selectedElements: [],
      selectedAnchorIds: [],
      selectedElement: null,
      isModelReady: true,
      isTempIsolationModeOn: false,
      hiddenElements: {},
      cutPlanes: [],
      walkMode: 'off',
      walkController: null,
      isPropertiesEnabled: true,
      isPropertiesVisible: false,
      viewCard: null,
      openPanels: [],
    })
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  describe('selection chip', () => {
    it('is absent while nothing is selected', () => {
      renderBar()
      expect(screen.queryByTestId('SelectionChip')).toBeNull()
    })

    it('shows the count of several on a desktop, with "Selected"', () => {
      renderBar()
      act(() => useStore.setState({selectedElements: ['1', '2', '3']}))
      const chip = screen.getByRole('button', {name: 'The selection: 3 elements'})
      expect(chip).toHaveTextContent(/^Selected 3$/)
    })

    it('shows only the count of several on a phone', () => {
      mockIsMobile.mockReturnValue(true)
      renderBar()
      act(() => useStore.setState({selectedElements: ['1', '2', '3']}))
      const chip = screen.getByRole('button', {name: 'The selection: 3 elements'})
      expect(chip).toHaveTextContent(/^3$/)
    })

    // Follow-up G (#2498): one element's chip is named after it, on both
    // form factors, as its card's first line is.
    it.each([[false], [true]])('names one element after it (phone: %s), as its card does', (isPhone) => {
      mockIsMobile.mockReturnValue(isPhone)
      renderBar()
      selectOne()
      const chip = screen.getByRole('button', {name: 'The selection: Together'})
      expect(chip).toHaveTextContent(/^Together$/)
      expect(chip).toHaveAttribute('title', 'The selection: Together')
      fireEvent.click(chip)
      expect(within(screen.getByTestId('SelectionMenu')).getByText('Together')).toBeInTheDocument()
    })

    // #2487: an unnamed element is "Selection <serial>"; its card still
    // heads with the crumb, its type and id.
    it('names an unnamed element "Selection N", keeping the number for the same selection', () => {
      renderBar()
      selectIds([7])
      expect(screen.getByTestId('SelectionChip-Label')).toHaveTextContent(/^Selection 1$/)
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      expect(within(screen.getByTestId('SelectionMenu')).getByText(/: 7$/)).toBeInTheDocument()
      fireEvent.keyDown(screen.getByRole('menu', {name: 'The selection'}), {key: 'Escape'})
      selectIds([10])
      expect(screen.getByTestId('SelectionChip-Label')).toHaveTextContent(/^Selection 2$/)
      selectIds([7])
      expect(screen.getByTestId('SelectionChip-Label')).toHaveTextContent(/^Selection 1$/)
    })

    // D17: several are named after the first named one, and how many more.
    it.each([[false], [true]])('names several after the first named one and +N (phone: %s)', (isPhone) => {
      mockIsMobile.mockReturnValue(isPhone)
      renderBar()
      selectIds([7, 10, TOGETHER_ID], TOGETHER)
      expect(screen.getByTestId('SelectionChip-Label')).toHaveTextContent(/^Together \+2$/)
      expect(screen.getByRole('button', {name: 'The selection: Together +2 (3 elements)'})).toBeInTheDocument()
      // The first unnamed: the next named one, from the tree.
      selectIds([7, 8, 10])
      expect(screen.getByTestId('SelectionChip-Label')).toHaveTextContent(/^Wall B \+2$/)
    })

    it('names the element and offers Isolate, Hide, Mention in chat and Clear on a desktop', () => {
      renderBar()
      selectOne()
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      expect(within(screen.getByTestId('SelectionMenu')).getByText('Together')).toBeInTheDocument()
      const rows = within(screen.getByRole('menu', {name: 'The selection'})).getAllByRole(/menuitem/)
      expect(rows.map((row) => row.textContent)).toEqual(['Isolate', 'Hide', 'Mention in chat', 'Mention in a new issue', 'Pin', 'Clear'])
    })

    it('isolates the selection through the isolator and notes the change', () => {
      renderBar()
      selectOne()
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      fireEvent.click(screen.getByTestId('SelectionMenu-Isolate'))
      expect(viewer.isolator.toggleIsolationMode).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    it('hides the selection, inside an isolation too (#2546)', () => {
      renderBar()
      selectOne()
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      fireEvent.click(screen.getByTestId('SelectionMenu-Hide'))
      expect(viewer.isolator.hideSelectedElements).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)

      act(() => useStore.setState({isTempIsolationModeOn: true}))
      const hide = screen.getByTestId('SelectionMenu-Hide')
      expect(hide).not.toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(hide)
      expect(viewer.isolator.hideSelectedElements).toHaveBeenCalledTimes(2)
    })

    it('Clear leaves isolation first, then deselects', () => {
      const deselectItems = jest.fn()
      renderBar(deselectItems)
      selectOne()
      act(() => useStore.setState({isTempIsolationModeOn: true}))
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      fireEvent.click(screen.getByTestId('SelectionMenu-Clear'))
      expect(viewer.isolator.toggleIsolationMode).toHaveBeenCalledTimes(1)
      expect(deselectItems).toHaveBeenCalledTimes(1)
      expect(viewer.isolator.toggleIsolationMode.mock.invocationCallOrder[0])
        .toBeLessThan(deselectItems.mock.invocationCallOrder[0])
    })

    it('on a phone leads with Properties, which opens the Properties sheet', () => {
      mockIsMobile.mockReturnValue(true)
      renderBar()
      selectOne()
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      const rows = within(screen.getByRole('menu', {name: 'The selection'})).getAllByRole(/menuitem/)
      expect(rows.map((row) => row.textContent)).toEqual([
        'Properties', 'Isolate', 'Hide', 'Mention in chat', 'Mention in a new issue', 'Pin', 'Clear',
      ])
      fireEvent.click(screen.getByTestId('SelectionMenu-Properties'))
      expect(useStore.getState().isPropertiesVisible).toBe(true)
      expect(screen.queryByTestId('SelectionMenu')).toBeNull()
    })

    it('has no Properties row on a phone while Properties is disabled', () => {
      mockIsMobile.mockReturnValue(true)
      useStore.setState({isPropertiesEnabled: false})
      renderBar()
      selectOne()
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      expect(screen.queryByTestId('SelectionMenu-Properties')).toBeNull()
    })
  })


  // #2488 (interface-shell.md "Follow-up AD"): a chip into a note.
  describe('a selection chip into Notes', () => {
    beforeEach(() => {
      resetNoteMentionRequests()
      useStore.setState({isNotesEnabled: true, isNotesVisible: false, isCreateNoteVisible: false})
    })

    it.each([[false], [true]])('opens a new issue holding the element\'s mention (phone: %s)', (isPhone) => {
      mockIsMobile.mockReturnValue(isPhone)
      renderBar()
      selectOne()
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      fireEvent.click(screen.getByTestId('SelectionMenu-NewIssue'))
      expect(screen.queryByTestId('SelectionMenu')).toBeNull()
      expect(useStore.getState().isNotesVisible).toBe(true)
      expect(useStore.getState().isCreateNoteVisible).toBe(true)
      expect(takeNoteMentionRequests()).toEqual([{label: 'Together', ref: 'e396'}])
    })

    it('offers no new issue where Notes are off, or for several', () => {
      useStore.setState({isNotesEnabled: false})
      renderBar()
      selectOne()
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      expect(screen.queryByTestId('SelectionMenu-NewIssue')).toBeNull()
      fireEvent.keyDown(screen.getByRole('menu', {name: 'The selection'}), {key: 'Escape'})
      act(() => useStore.setState({isNotesEnabled: true}))
      selectIds([7, 8])
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      expect(screen.queryByTestId('SelectionMenu-NewIssue')).toBeNull()
    })

    it('drags a pinned chip of one element as its mention, on a desktop', () => {
      renderBar()
      selectOne()
      pinIt()
      selectIds([8], {expressID: 8, Name: {value: 'Wall B'}})
      const pinned = screen.getByTestId('SelectionChip-Pinned')
      expect(pinned).toHaveAttribute('draggable', 'true')
      const setData = jest.fn()
      fireEvent.dragStart(pinned, {dataTransfer: {setData, effectAllowed: 'none'}})
      expect(setData).toHaveBeenCalledWith('application/x-bldrs-element', JSON.stringify({label: 'Together', ref: 'e396'}))
    })
  })


  // #2487 (interface-shell.md "Follow-up AC"): pinned selection chips.
  describe('pinned selection chips', () => {
    // Review of #2592: the refs a pin keeps are resolved when the user pins,
    // not at each render, and every pin is checked in one call.
    it('resolves nothing at render for a selection, and once when it is pinned', () => {
      const ids = [7, 8, 9, 10, LAST_ID]
      // A canonical GlobalId per element: 22 characters.
      const gOf = (id) => `0${String(id).padStart(GLOBAL_ID_TAIL, 'A')}`
      act(() => useStore.setState({
        searchIndex: {
          getGlobalIdByExpressId: (id) => gOf(Number(id)),
          getExpressIdByGlobalId: (g) => String(ids.find((id) => gOf(id) === g)),
        },
      }))
      const spy = jest.spyOn(refsModule, 'resolveRefs')
      try {
        renderBar()
        selectIds(ids, {expressID: LAST_ID, Name: {value: 'E11'}})
        expect(screen.getByTestId('SelectionChip-Label')).toHaveTextContent(/^Wall B \+4$/)
        expect(spy).not.toHaveBeenCalled()
        fireEvent.click(screen.getByTestId('SelectionChip-Button'))
        spy.mockClear()
        fireEvent.click(screen.getByTestId('SelectionMenu-Pin'))
        // The pin's refs in one call, every element upgraded; after it, each
        // render checks the pin in one call of all its refs, never one per
        // element.
        expect(spy.mock.calls[0][0]).toEqual(ids.map((id) => `g${gOf(id)}`))
        expect(spy.mock.calls.map(([refs]) => refs.length)).toEqual(spy.mock.calls.map(() => ids.length))
      } finally {
        spy.mockRestore()
      }
    })

    it('keeps a pinned chip after the selection moves on, its name alone, and selects it again', () => {
      renderBar()
      selectOne()
      pinIt()
      selectIds([8], {expressID: 8, Name: {value: 'Wall B'}})
      const pinned = screen.getByTestId('SelectionChip-Pinned')
      expect(pinned).toHaveTextContent(/^Together$/)
      expect(pinned).toHaveAttribute('aria-label', 'Select Together, pinned')
      // Only the active chip carries the mark.
      expect(within(pinned).queryByTestId('SelectionChip-ActiveMark')).toBeNull()
      expect(screen.getByTestId('SelectionChip-Label')).toHaveTextContent(/^Wall B$/)
      expect(screen.getAllByTestId('SelectionChip-ActiveMark')).toHaveLength(1)
      // Pinned first, the selection's own chip after it.
      const chips = within(screen.getByTestId('SelectionChips')).getAllByRole('button')
      expect(chips.map((chip) => chip.textContent)).toEqual(['Together', 'Wall B'])

      fireEvent.click(pinned)
      expect(mockSelectAndFrame).toHaveBeenCalledWith(['e396'])
    })

    it('draws a pinned selection once, as the active chip, when it is the selection again', () => {
      renderBar()
      selectOne()
      pinIt()
      selectIds([8], {expressID: 8, Name: {value: 'Wall B'}})
      selectOne()
      expect(screen.queryByTestId('SelectionChip-Pinned')).toBeNull()
      const chip = screen.getByTestId('SelectionChip-Button')
      expect(chip).toHaveTextContent(/^Together$/)
      expect(chip).toHaveAttribute('aria-current', 'true')
      expect(chip).toHaveAttribute('data-pin-key', 'e396')
      expect(within(chip).getByTestId('SelectionChip-ActiveMark')).toBeInTheDocument()
      // Its Pin row is ticked; a second press unpins it.
      fireEvent.click(chip)
      expect(screen.getByTestId('SelectionMenu-Pin')).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(screen.getByTestId('SelectionMenu-Pin'))
      expect(screen.getByTestId('SelectionMenu-Pin')).toHaveAttribute('aria-checked', 'false')
      selectIds([8], {expressID: 8, Name: {value: 'Wall B'}})
      expect(screen.queryByTestId('SelectionChip-Pinned')).toBeNull()
    })

    it('stays when nothing is selected, and Pin waits for a name', () => {
      renderBar()
      // Properties not arrived yet: the count, and nothing to pin by.
      act(() => useStore.setState({selectedElements: ['396'], selectedAnchorIds: ['396'], selectedElement: null}))
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      expect(screen.getByTestId('SelectionMenu-Pin')).toHaveAttribute('aria-disabled', 'true')
      expect(screen.getByTestId('SelectionMenu-Pin')).toHaveTextContent('Once its name has loaded')
      fireEvent.keyDown(screen.getByRole('menu', {name: 'The selection'}), {key: 'Escape'})
      selectOne()
      pinIt()
      act(() => useStore.setState({selectedElements: [], selectedAnchorIds: [], selectedElement: null}))
      expect(screen.queryByTestId('SelectionChip')).toBeNull()
      expect(screen.getByTestId('SelectionChip-Pinned')).toHaveTextContent(/^Together$/)
    })

    // Review of #2592: CadView keeps the selection before's properties until
    // the read for the new one lands.
    it.each([[false], [true]])('names and pins nothing while the properties are the selection before\'s (phone: %s)',
      (isPhone) => {
        mockIsMobile.mockReturnValue(isPhone)
        renderBar()
        selectOne()
        selectIds([8], TOGETHER)
        expect(screen.getByTestId('SelectionChip-Label')).toHaveTextContent(isPhone ? /^1$/ : /^Selected 1$/)
        fireEvent.click(screen.getByTestId('SelectionChip-Button'))
        const pinRow = screen.getByTestId('SelectionMenu-Pin')
        expect(pinRow).toHaveAttribute('aria-disabled', 'true')
        expect(pinRow).toHaveTextContent('Once its name has loaded')
        expect(screen.queryByTestId('SelectionMenu-NewIssue')).toBeNull()
        expect(within(screen.getByTestId('SelectionMenu')).queryByText('Together')).toBeNull()
        fireEvent.keyDown(screen.getByRole('menu', {name: 'The selection'}), {key: 'Escape'})
        selectIds([8], {expressID: 8, Name: {value: 'Wall B'}})
        expect(screen.getByTestId('SelectionChip-Label')).toHaveTextContent(/^Wall B$/)
        pinIt()
        selectOne()
        expect(screen.getByTestId(isPhone ? 'SelectionChip-Overflow' : 'SelectionChip-Pinned'))
          .toHaveTextContent(isPhone ? /^\+1$/ : /^Wall B$/)
      })

    it('pins an unnamed selection under its serial, and keeps that label', () => {
      renderBar()
      selectIds([7])
      pinIt()
      selectIds([10])
      expect(screen.getByTestId('SelectionChip-Pinned')).toHaveTextContent(/^Selection 1$/)
      expect(screen.getByTestId('SelectionChip-Label')).toHaveTextContent(/^Selection 2$/)
    })

    it('overflows past three on a desktop into a +N menu whose rows select', () => {
      renderBar()
      for (const id of [7, 8, 9, 10]) {
        selectIds([id], {expressID: id, Name: {value: `E${id}`}})
        pinIt()
      }
      selectIds([LAST_ID], {expressID: LAST_ID, Name: {value: 'E11'}})
      const chips = within(screen.getByTestId('SelectionChips')).getAllByRole('button')
      // The two oldest pins overflow; the newest two and the selection stay.
      expect(chips.map((chip) => chip.textContent)).toEqual(['+2', 'E9', 'E10', 'E11'])
      fireEvent.click(screen.getByTestId('SelectionChip-Overflow'))
      const rows = within(screen.getByRole('menu', {name: 'Pinned selections'})).getAllByRole('menuitem')
      expect(rows.map((row) => row.textContent)).toEqual(['E7', 'E8'])
      fireEvent.click(rows[1])
      expect(mockSelectAndFrame).toHaveBeenCalledWith(['e8'])
      expect(screen.queryByTestId('SelectionChip-OverflowMenu')).toBeNull()
    })

    it('shows one chip on a phone, the rest in the +N menu', () => {
      mockIsMobile.mockReturnValue(true)
      renderBar()
      selectOne()
      pinIt()
      selectIds([8], {expressID: 8, Name: {value: 'Wall B'}})
      const chips = within(screen.getByTestId('SelectionChips')).getAllByRole('button')
      expect(chips.map((chip) => chip.textContent)).toEqual(['+1', 'Wall B'])
      act(() => useStore.setState({selectedElements: [], selectedAnchorIds: [], selectedElement: null}))
      expect(within(screen.getByTestId('SelectionChips')).getAllByRole('button').map((c) => c.textContent))
        .toEqual(['Together'])
    })

    it('takes the same elements selected in another order as the same pin', () => {
      renderBar()
      selectIds([TOGETHER_ID, 8], {expressID: 8, Name: {value: 'Wall B'}})
      pinIt()
      selectOne()
      expect(screen.getByTestId('SelectionChip-Pinned')).toHaveTextContent(/^Wall B \+1$/)
      selectIds([8, TOGETHER_ID], TOGETHER)
      // One chip, the pinned one, now active; its Pin row ticked.
      expect(screen.queryByTestId('SelectionChip-Pinned')).toBeNull()
      const chip = screen.getByTestId('SelectionChip-Button')
      expect(chip).toHaveAttribute('data-pin-key', 'e396 e8')
      expect(chip).toHaveTextContent(/^Wall B \+1$/)
      fireEvent.click(chip)
      expect(screen.getByTestId('SelectionMenu-Pin')).toHaveAttribute('aria-checked', 'true')
    })

    it('keeps pins per model: another model has none, and they come back on return', () => {
      renderBar()
      selectOne()
      pinIt()
      act(() => useStore.setState({modelPath: MODEL_B, selectedElements: [], selectedAnchorIds: [], selectedElement: null}))
      expect(screen.queryByTestId('SelectionChips')).toBeNull()
      act(() => useStore.setState({modelPath: MODEL_A}))
      expect(screen.getByTestId('SelectionChip-Pinned')).toHaveTextContent(/^Together$/)
    })

    it('leaves out a pin whose element no longer resolves, and shows it again when it does', () => {
      renderBar()
      selectOne()
      pinIt()
      act(() => useStore.setState({selectedElements: [], selectedAnchorIds: [], selectedElement: null}))
      expect(screen.getByTestId('SelectionChip-Pinned')).toBeInTheDocument()
      // The element gone from the tree (an edit deleted it).
      act(() => useStore.setState({rootElement: {...TREE, children: TREE.children.slice(1)}}))
      expect(screen.queryByTestId('SelectionChip-Pinned')).toBeNull()
      act(() => useStore.setState({rootElement: TREE}))
      expect(screen.getByTestId('SelectionChip-Pinned')).toBeInTheDocument()
      // And none while the model isn't ready.
      act(() => useStore.setState({isModelReady: false}))
      expect(screen.queryByTestId('SelectionChip-Pinned')).toBeNull()
    })
  })


  describe('tool chips', () => {
    it('shows none while no tool is on', () => {
      renderBar()
      expect(screen.queryByTestId(/^ToolChip-/)).toBeNull()
    })

    it('shows one per tool that is on, and the Cut chip counts the planes', () => {
      useStore.setState({
        hiddenElements: {12: true},
        cutPlanes: [{direction: 'x', offset: 0}, {direction: 'y', offset: 0}],
        walkMode: 'walking',
      })
      renderBar()
      expect(screen.getByTestId('ToolChip-hide')).toBeInTheDocument()
      expect(screen.getByTestId('ToolChip-cut')).toHaveTextContent('Cut2')
      expect(screen.getByTestId('ToolChip-walk')).toBeInTheDocument()
      expect(screen.queryByTestId('ToolChip-isolate')).toBeNull()
    })

    it('the isolation chip\'s remove leaves isolation, noting the change', () => {
      useStore.setState({isTempIsolationModeOn: true})
      renderBar()
      fireEvent.click(screen.getByRole('button', {name: 'Leave isolation'}))
      expect(viewer.isolator.resetTempIsolation).toHaveBeenCalledTimes(1)
      expect(viewer.isolator.toggleIsolationMode).not.toHaveBeenCalled()
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    // #2609 (Follow-up AM). Break-it: give the body turnToolOff, and the
    // press removes the isolation instead of switching it off.
    it('the isolation chip is a toggle and a remove, two sibling buttons', () => {
      useStore.setState({isTempIsolationModeOn: true})
      renderBar()
      const chip = screen.getByTestId('ToolChip-isolate')
      const buttons = within(chip).getAllByRole('button')
      expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Turn isolation off', 'Leave isolation'])
      expect(buttons[0].contains(buttons[1])).toBe(false)
      expect(buttons[0]).toHaveAttribute('aria-pressed', 'true')
      expect(chip).toHaveAttribute('data-off', 'false')
      fireEvent.click(buttons[0])
      expect(viewer.isolator.setIsolationOn).toHaveBeenLastCalledWith(false)
      expect(viewer.isolator.resetTempIsolation).not.toHaveBeenCalled()
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    it('a chip whose tool is off stays, reads as off, and its press switches it on', () => {
      useStore.setState({isIsolationOff: true, isHidingOff: true})
      renderBar()
      for (const [tool, name] of [['isolate', 'Turn isolation on'], ['hide', 'Turn hiding on']]) {
        const chip = screen.getByTestId(`ToolChip-${tool}`)
        expect(chip).toHaveAttribute('data-off', 'true')
        expect(chip).toHaveAttribute('aria-label', expect.stringMatching(/, off$/))
        const body = screen.getByTestId(`ToolChip-${tool}-toggle`)
        expect(body).toHaveAttribute('aria-pressed', 'false')
        expect(body).toHaveAccessibleName(name)
      }
      fireEvent.click(screen.getByTestId('ToolChip-isolate-toggle'))
      expect(viewer.isolator.setIsolationOn).toHaveBeenLastCalledWith(true)
      fireEvent.click(screen.getByTestId('ToolChip-hide-toggle'))
      expect(viewer.isolator.setHidesOn).toHaveBeenLastCalledWith(true)
      // The remove ends an isolation that is off too.
      fireEvent.click(screen.getByRole('button', {name: 'Leave isolation'}))
      expect(viewer.isolator.resetTempIsolation).toHaveBeenCalledTimes(1)
    })

    it('Walk and Cut have one named control: the body stops, the × repeats it out of the tab order', () => {
      walkController.mode = 'walking'
      useStore.setState({walkMode: 'walking', walkController})
      renderBar()
      const chip = screen.getByTestId('ToolChip-walk')
      expect(within(chip).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Stop walking'])
      expect(screen.getByTestId('ToolChip-walk-toggle')).not.toHaveAttribute('aria-pressed')
      expect(screen.getByTestId('ToolChip-walk-remove')).toHaveAttribute('tabindex', '-1')
      fireEvent.click(screen.getByTestId('ToolChip-walk-toggle'))
      expect(walkController.exit).toHaveBeenCalledTimes(1)
    })

    it('the hidden chip shows everything again, noting the change', () => {
      useStore.setState({hiddenElements: {12: true}})
      renderBar()
      fireEvent.click(screen.getByRole('button', {name: 'Show hidden elements'}))
      expect(viewer.isolator.unHideAllElements).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    it('appear and go with the store\'s state', () => {
      renderBar()
      act(() => useStore.setState({isTempIsolationModeOn: true}))
      expect(screen.getByTestId('ToolChip-isolate')).toBeInTheDocument()
      act(() => useStore.setState({isTempIsolationModeOn: false}))
      expect(screen.queryByTestId('ToolChip-isolate')).toBeNull()
    })

    it('a phone counts a tool that is off in the badge, and its name says how many are off', () => {
      mockIsMobile.mockReturnValue(true)
      useStore.setState({isIsolationOff: true, walkMode: 'walking'})
      renderBar()
      expect(screen.getByTestId('BottomBar2-VisionBadge')).toHaveTextContent('2')
      expect(screen.getByRole('button', {name: 'Vision, 1 on, 1 off'})).toBeInTheDocument()
    })

    it('a phone has no chips; the eye\'s badge counts the tools and its name says so', () => {
      mockIsMobile.mockReturnValue(true)
      useStore.setState({isTempIsolationModeOn: true, walkMode: 'walking'})
      renderBar()
      expect(screen.queryByTestId(/^ToolChip-/)).toBeNull()
      expect(screen.getByTestId('BottomBar2-VisionBadge')).toHaveTextContent('2')
      expect(screen.getByRole('button', {name: 'Vision, 2 on'})).toBeInTheDocument()
    })
  })


  describe('Vision menu', () => {
    it('opens on a click, not on hover, with its rows in order', () => {
      useStore.setState({walkController})
      renderBar()
      fireEvent.mouseOver(screen.getByTestId('BottomBar2-VisionButton'))
      expect(screen.queryByRole('menu', {name: 'Vision'})).toBeNull()
      const menu = openVision()
      const rows = within(menu).getAllByRole(/menuitem/)
      expect(rows.map((row) => row.firstChild.nextSibling.firstChild.textContent))
        // Present mode joined after a divider in slice 9 (#2469).
        .toEqual(['Isolate', 'Hide', 'Cut', 'Walk', 'Display', 'Present mode'])
    })

    it('has Isolate and Hide in the Disabled stage while nothing is selected', () => {
      renderBar()
      openVision()
      for (const id of ['VisionMenu-Isolate', 'VisionMenu-Hide']) {
        const row = screen.getByTestId(id)
        expect(row).toHaveAttribute('aria-disabled', 'true')
        expect(row).toHaveTextContent('Select an element first')
        fireEvent.click(row)
      }
      expect(viewer.isolator.toggleIsolationMode).not.toHaveBeenCalled()
      expect(viewer.isolator.hideSelectedElements).not.toHaveBeenCalled()
    })

    it('waits for the model: Isolate, Hide, Cut and Walk are disabled while it loads', () => {
      useStore.setState({walkController})
      renderBar()
      act(() => useStore.setState({selectedElements: ['396'], isModelReady: false}))
      openVision()
      for (const id of ['VisionMenu-Isolate', 'VisionMenu-Hide', 'VisionMenu-Cut', 'VisionMenu-Walk']) {
        expect(screen.getByTestId(id)).toHaveAttribute('aria-disabled', 'true')
      }
      act(() => useStore.setState({isModelReady: true}))
      for (const id of ['VisionMenu-Isolate', 'VisionMenu-Hide', 'VisionMenu-Cut', 'VisionMenu-Walk']) {
        expect(screen.getByTestId(id)).not.toHaveAttribute('aria-disabled')
      }
    })

    it('isolates the selection, ticks Isolate and stays open', () => {
      renderBar()
      selectOne()
      openVision()
      const isolate = screen.getByTestId('VisionMenu-Isolate')
      expect(isolate).toHaveAttribute('role', 'menuitemcheckbox')
      expect(isolate).toHaveAttribute('aria-checked', 'false')
      fireEvent.click(isolate)
      expect(viewer.isolator.toggleIsolationMode).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
      act(() => useStore.setState({isTempIsolationModeOn: true}))
      expect(screen.getByTestId('VisionMenu-Isolate')).toHaveAttribute('aria-checked', 'true')
    })

    // #2609: the ticked Hide switches the hides off (it was Show all), and
    // the row under it removes them, as the chip's × does.
    it('Hide hides a selection; once something is hidden it switches the hides off, and its remove row is Show all', () => {
      renderBar()
      selectOne()
      openVision()
      expect(screen.queryByTestId('VisionMenu-Hide-remove')).toBeNull()
      fireEvent.click(screen.getByTestId('VisionMenu-Hide'))
      expect(viewer.isolator.hideSelectedElements).toHaveBeenCalledTimes(1)

      act(() => useStore.setState({selectedElements: [], hiddenElements: {396: true}}))
      const hide = screen.getByTestId('VisionMenu-Hide')
      expect(hide).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(hide)
      expect(viewer.isolator.setHidesOn).toHaveBeenLastCalledWith(false)
      expect(viewer.isolator.unHideAllElements).not.toHaveBeenCalled()
      fireEvent.click(screen.getByTestId('VisionMenu-Hide-remove'))
      expect(viewer.isolator.unHideAllElements).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(3)
    })

    it('switches the hides off from the ticked Hide even with a selection, and does not hide more', () => {
      renderBar()
      selectOne()
      act(() => useStore.setState({hiddenElements: {396: true}}))
      openVision()
      const hide = screen.getByTestId('VisionMenu-Hide')
      expect(hide).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(hide)
      expect(viewer.isolator.setHidesOn).toHaveBeenLastCalledWith(false)
      expect(viewer.isolator.hideSelectedElements).not.toHaveBeenCalled()
    })

    // Break-it: drop the Off line, or the isolation's remove row, and a
    // phone can't tell or end an isolation that is off.
    it('an isolation switched off: its row is unticked, says Off, switches it on, and the row under it ends it', () => {
      renderBar()
      act(() => useStore.setState({isIsolationOff: true}))
      openVision()
      const isolate = screen.getByTestId('VisionMenu-Isolate')
      expect(isolate).toHaveAttribute('aria-checked', 'false')
      expect(isolate).not.toHaveAttribute('aria-disabled')
      expect(isolate).toHaveTextContent('Off')
      fireEvent.click(isolate)
      expect(viewer.isolator.setIsolationOn).toHaveBeenLastCalledWith(true)
      expect(viewer.isolator.toggleIsolationMode).not.toHaveBeenCalled()
      fireEvent.click(screen.getByTestId('VisionMenu-Isolate-remove'))
      expect(viewer.isolator.resetTempIsolation).toHaveBeenCalledTimes(1)
    })

    it('Cut and Display open their card and close the menu', () => {
      renderBar()
      openVision()
      fireEvent.click(screen.getByTestId('VisionMenu-Cut'))
      expect(useStore.getState().viewCard).toBe(VIEW_CARD_CUT)
      expect(screen.queryByRole('menu', {name: 'Vision'})).toBeNull()
      openVision()
      fireEvent.click(screen.getByTestId('VisionMenu-Display'))
      expect(useStore.getState().viewCard).toBe(VIEW_CARD_DISPLAY)
    })

    it('has no Cut during isolation, and Display only while it has something', () => {
      renderBar()
      act(() => useStore.setState({isTempIsolationModeOn: true}))
      openVision()
      expect(screen.getByTestId('VisionMenu-Cut')).toHaveAttribute('aria-disabled', 'true')
      // Isolated, there is no ViewCube switch, and nothing offered Display.
      expect(screen.getByTestId('VisionMenu-Display')).toHaveAttribute('aria-disabled', 'true')
      act(() => useStore.setState({isTempIsolationModeOn: false}))
      expect(screen.getByTestId('VisionMenu-Display')).not.toHaveAttribute('aria-disabled')
    })

    it('Walk is there only with a walk controller, and starts placing', () => {
      renderBar()
      openVision()
      expect(screen.queryByTestId('VisionMenu-Walk')).toBeNull()
      act(() => useStore.setState({walkController}))
      fireEvent.click(screen.getByTestId('VisionMenu-Walk'))
      expect(walkController.startPlacing).toHaveBeenCalledTimes(1)
    })

    it('moves between rows with the arrow keys, Disabled ones included', () => {
      renderBar()
      openVision()
      expect(screen.getByTestId('VisionMenu-Isolate')).toHaveFocus()
      fireEvent.keyDown(screen.getByTestId('VisionMenu-Isolate'), {key: 'ArrowDown'})
      expect(screen.getByTestId('VisionMenu-Hide')).toHaveFocus()
    })

    it('closes on Escape, giving focus back to the eye, and on a pointer down outside', async () => {
      renderBar()
      openVision()
      fireEvent.keyDown(screen.getByTestId('VisionMenu-Isolate'), {key: 'Escape'})
      expect(screen.queryByRole('menu', {name: 'Vision'})).toBeNull()
      expect(screen.getByTestId('BottomBar2-VisionButton')).toHaveFocus()

      openVision()
      await armClickAway()
      fireEvent.pointerDown(document.body)
      expect(screen.queryByRole('menu', {name: 'Vision'})).toBeNull()
    })
  })


  describe('view card', () => {
    it('shows the open card above the bar, titled, with its body', () => {
      renderBar()
      act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
      const card = screen.getByRole('region', {name: 'Cut planes'})
      expect(within(card).getByTestId('ViewCard-CutBody')).toBeInTheDocument()
      act(() => useStore.setState({viewCard: VIEW_CARD_DISPLAY}))
      expect(screen.getByRole('region', {name: 'Display'})).toBeInTheDocument()
      expect(screen.queryByRole('region', {name: 'Cut planes'})).toBeNull()
    })

    it('stays open on a pointer down outside, and closes from Close', async () => {
      renderBar()
      act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
      await armClickAway()
      fireEvent.pointerDown(document.body)
      expect(useStore.getState().viewCard).toBe(VIEW_CARD_CUT)
      fireEvent.click(screen.getByRole('button', {name: 'Close Cut planes'}))
      expect(useStore.getState().viewCard).toBeNull()
      expect(screen.queryByRole('region', {name: 'Cut planes'})).toBeNull()
    })

    it('takes focus as it opens, and Escape closes it and gives focus to the eye', () => {
      renderBar()
      act(() => useStore.setState({viewCard: VIEW_CARD_DISPLAY}))
      const card = screen.getByRole('region', {name: 'Display'})
      expect(card).toHaveFocus()
      fireEvent.keyDown(card, {key: 'Escape'})
      expect(useStore.getState().viewCard).toBeNull()
      expect(screen.getByTestId('BottomBar2-VisionButton')).toHaveFocus()
    })

    it('leaves Escape to a control inside that already used it', () => {
      renderBar()
      act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
      render(createPortal(
        <button data-testid='HostedRow' onKeyDown={(event) => event.preventDefault()}>Row</button>,
        screen.getByTestId('ViewCard-CutBody')))
      fireEvent.keyDown(screen.getByTestId('HostedRow'), {key: 'Escape'})
      expect(useStore.getState().viewCard).toBe(VIEW_CARD_CUT)
    })

    it('has the ViewCube switch in Display (D7), off during isolation and walks', () => {
      useStore.setState({isViewCubeVisible: false})
      renderBar()
      act(() => useStore.setState({viewCard: VIEW_CARD_DISPLAY}))
      fireEvent.click(screen.getByRole('checkbox', {name: 'View cube'}))
      expect(useStore.getState().isViewCubeVisible).toBe(true)
      act(() => useStore.setState({walkMode: 'walking'}))
      expect(screen.queryByRole('checkbox', {name: 'View cube'})).toBeNull()
    })

    it('is not drawn on a phone, where the card is a sheet', () => {
      mockIsMobile.mockReturnValue(true)
      renderBar()
      act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
      expect(screen.queryByRole('region', {name: 'Cut planes'})).toBeNull()
    })
  })

  // view-310 (#2528): the providers' attribution on the map under the new
  // shell too.
  describe('Earth credits', () => {
    it('are drawn above the bar only while the model has an Earth', () => {
      const {unmount} = renderBar()
      expect(screen.queryByTestId('earth-credits')).toBeNull()
      unmount()
      act(() => useStore.setState({viewer: earthViewer(viewer)}))
      renderBar()
      const credits = screen.getByTestId('earth-credits')
      expect(credits).toHaveTextContent('© OpenStreetMap contributors')
      expect(screen.getByTestId('BottomBar2')).toContainElement(credits)
    })
  })
})
