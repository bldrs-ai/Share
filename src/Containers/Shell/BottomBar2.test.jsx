import React from 'react'
import {createPortal} from 'react-dom'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {VIEW_CARD_CUT, VIEW_CARD_DISPLAY} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import BottomBar2 from './BottomBar2'
import {ViewHostsProvider} from './viewHosts'


const mockNoteUserDisplayChange = jest.fn()
jest.mock('../../Components/Share/viewLink', () => ({
  ...jest.requireActual('../../Components/Share/viewLink'),
  noteUserDisplayChange: () => mockNoteUserDisplayChange(),
}))
const mockIsMobile = jest.fn(() => false)
jest.mock('../../Components/Hooks', () => ({
  ...jest.requireActual('../../Components/Hooks'),
  useIsMobile: () => mockIsMobile(),
}))


const TOGETHER = {expressID: 396, type: 'IFCBUILDINGELEMENTPROXY', Name: {value: 'Together'}}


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
  act(() => useStore.setState({selectedElements: ['396'], selectedElement: TOGETHER, isModelReady: true}))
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
    viewer = {
      isolator: {toggleIsolationMode: jest.fn(), hideSelectedElements: jest.fn(), unHideAllElements: jest.fn()},
      clipper: {deleteAllPlanes: jest.fn()},
    }
    walkController = {mode: 'off', startPlacing: jest.fn(), exit: jest.fn()}
    useStore.setState({
      viewer,
      model: null,
      selectedElements: [],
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

    it('names an unnamed element by its type and id, the card\'s fallback', () => {
      renderBar()
      act(() => useStore.setState({
        selectedElements: ['7'], selectedElement: {expressID: 7, type: 'IFCWALL'}, isModelReady: true,
      }))
      const chip = screen.getByTestId('SelectionChip-Label')
      expect(chip.textContent).toMatch(/: 7$/)
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      expect(within(screen.getByTestId('SelectionMenu')).getByText(chip.textContent)).toBeInTheDocument()
    })

    it('names the element and offers Isolate, Hide, Mention in chat and Clear on a desktop', () => {
      renderBar()
      selectOne()
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      expect(within(screen.getByTestId('SelectionMenu')).getByText('Together')).toBeInTheDocument()
      const rows = within(screen.getByRole('menu', {name: 'The selection'})).getAllByRole(/menuitem/)
      expect(rows.map((row) => row.textContent)).toEqual(['Isolate', 'Hide', 'Mention in chat', 'Clear'])
    })

    it('isolates the selection through the isolator and notes the change', () => {
      renderBar()
      selectOne()
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      fireEvent.click(screen.getByTestId('SelectionMenu-Isolate'))
      expect(viewer.isolator.toggleIsolationMode).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    it('hides the selection, and offers no Hide during isolation', () => {
      renderBar()
      selectOne()
      fireEvent.click(screen.getByTestId('SelectionChip-Button'))
      fireEvent.click(screen.getByTestId('SelectionMenu-Hide'))
      expect(viewer.isolator.hideSelectedElements).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)

      act(() => useStore.setState({isTempIsolationModeOn: true}))
      const hide = screen.getByTestId('SelectionMenu-Hide')
      expect(hide).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(hide)
      expect(viewer.isolator.hideSelectedElements).toHaveBeenCalledTimes(1)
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
      expect(rows.map((row) => row.textContent)).toEqual(['Properties', 'Isolate', 'Hide', 'Mention in chat', 'Clear'])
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

    it('the isolation chip leaves isolation, noting the change', () => {
      useStore.setState({isTempIsolationModeOn: true})
      renderBar()
      fireEvent.click(screen.getByRole('button', {name: 'Leave isolation'}))
      expect(viewer.isolator.toggleIsolationMode).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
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

    it('Hide hides a selection, and once something is hidden is a ticked Show all', () => {
      renderBar()
      selectOne()
      openVision()
      fireEvent.click(screen.getByTestId('VisionMenu-Hide'))
      expect(viewer.isolator.hideSelectedElements).toHaveBeenCalledTimes(1)

      act(() => useStore.setState({selectedElements: [], hiddenElements: {396: true}}))
      const hide = screen.getByTestId('VisionMenu-Hide')
      expect(hide).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(hide)
      expect(viewer.isolator.unHideAllElements).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(2)
    })

    it('shows everything again from the ticked Hide even with a selection, and does not hide more', () => {
      renderBar()
      selectOne()
      act(() => useStore.setState({hiddenElements: {396: true}}))
      openVision()
      const hide = screen.getByTestId('VisionMenu-Hide')
      expect(hide).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(hide)
      expect(viewer.isolator.unHideAllElements).toHaveBeenCalledTimes(1)
      expect(viewer.isolator.hideSelectedElements).not.toHaveBeenCalled()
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
