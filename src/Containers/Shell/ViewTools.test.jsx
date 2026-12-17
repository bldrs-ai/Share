import React from 'react'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {VIEW_CARD_CUT, VIEW_CARD_DISPLAY} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import BottomBar2 from './BottomBar2'
import PanelHost from './PanelHost'
import PanelSheet from './PanelSheet'
import ViewTools from './ViewTools'
import {PANEL_NOTES} from './panels'
import {ViewHostsProvider} from './viewHosts'


// The two owners as stubs that count their mounts, keep a local count (as a
// slider's position or an open radio would be kept) and draw it into the
// host element they're given, as the real ones portal their rows. Their own
// hosted behaviour is tested beside them (CutPlaneMenu.hosted.test.jsx,
// ResidencyControl.hosted.test.jsx).
const mockMounts = {cut: 0, display: 0}
const mockProps = {cut: null, display: null}
/**
 * @param {string} kind
 * @return {Function} a stub owner
 */
function mockOwner(kind) {
  const mockReact = require('react')
  const {createPortal} = require('react-dom')
  return function Owner(props) {
    mockProps[kind] = props
    const [count, setCount] = mockReact.useState(0)
    mockReact.useEffect(() => {
      mockMounts[kind] += 1
    }, [])
    return props.hostEl ?
      createPortal(
        <button data-testid={`Mock-${kind}`} onClick={() => setCount(count + 1)}>{count}</button>,
        props.hostEl) :
      null
  }
}
jest.mock('../../Components/CutPlane/CutPlaneMenu', () => ({
  __esModule: true,
  default: mockOwner('cut'),
  resetState: () => {},
}))
jest.mock('../../Components/Residency/ResidencyControl', () => ({
  __esModule: true,
  default: mockOwner('display'),
}))
const mockIsMobile = jest.fn(() => false)
jest.mock('../../Components/Hooks', () => ({
  ...jest.requireActual('../../Components/Hooks'),
  useIsMobile: () => mockIsMobile(),
}))


/**
 * The parts of ShellRoot this needs: the bar (the desktop card), the
 * panel sheet on a phone or the panel host on a desktop, as ShellRoot swaps
 * them, and ViewTools, under the view hosts.
 *
 * @return {object} the render
 */
function shellTree() {
  return (
    <ShareMock>
      <ViewHostsProvider>
        <BottomBar2 deselectItems={() => {}}/>
        {mockIsMobile() ? <PanelSheet/> : <PanelHost/>}
        <ViewTools/>
      </ViewHostsProvider>
    </ShareMock>)
}


/** @return {object} the render */
function renderShell() {
  return render(shellTree())
}


describe('ViewTools', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    mockIsMobile.mockReturnValue(false)
    mockMounts.cut = 0
    mockMounts.display = 0
    useStore.setState({
      viewCard: null,
      openPanels: [],
      pinnedPanels: [],
      minimizedPanels: [],
      isTempIsolationModeOn: false,
      isNotesEnabled: true,
      walkMode: 'off',
    })
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  // #2613: the Display menu only renders and calls actions (the display is
  // the model session's), so it is mounted only while its card is open.
  // CutPlaneMenu still has effects that run with its card closed.
  it('mounts CutPlaneMenu hosted with nowhere to draw while no card is open, and the Display menu not at all', () => {
    renderShell()
    expect(mockMounts).toEqual({cut: 1, display: 0})
    expect(mockProps.cut).toEqual(expect.objectContaining({isHosted: true, hostEl: null}))
  })

  it('draws each owner into its open card, CutPlaneMenu kept mounted as cards open, switch and close', () => {
    renderShell()
    act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
    const cutBody = screen.getByTestId('ViewCard-CutBody')
    expect(mockProps.cut.hostEl).toBe(cutBody)
    // Local state in the owner, as a dragged offset or a slider would be.
    fireEvent.click(within(cutBody).getByTestId('Mock-cut'))
    expect(within(cutBody).getByTestId('Mock-cut')).toHaveTextContent('1')

    act(() => useStore.setState({viewCard: VIEW_CARD_DISPLAY}))
    expect(mockProps.cut.hostEl).toBeNull()
    expect(mockProps.display).toEqual(expect.objectContaining({isHosted: true}))
    expect(mockProps.display.hostEl).toBe(screen.getByTestId('ViewCard-DisplayBody'))

    act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
    expect(screen.getByTestId('Mock-cut')).toHaveTextContent('1')
    expect(screen.queryByTestId('Mock-display')).toBeNull()
    act(() => useStore.setState({viewCard: null}))
    expect(mockMounts).toEqual({cut: 1, display: 1})
  })

  it('closes the card on Escape pressed on a hosted row, giving focus to the eye', () => {
    renderShell()
    act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
    // The row is a React child of ViewTools, portalled into the card, so a
    // React handler on the card would never see the key.
    const row = screen.getByTestId('Mock-cut')
    row.focus()
    fireEvent.keyDown(row, {key: 'Escape'})
    expect(useStore.getState().viewCard).toBeNull()
    expect(screen.getByTestId('BottomBar2-VisionButton')).toHaveFocus()
  })

  it('unmounts CutPlaneMenu during isolation, as ElementsControl does, and isolating closes the Cut card', () => {
    renderShell()
    act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
    act(() => useStore.setState({isTempIsolationModeOn: true}))
    expect(screen.queryByTestId('Mock-cut')).toBeNull()
    expect(useStore.getState().viewCard).toBeNull()
    act(() => useStore.setState({isTempIsolationModeOn: false}))
    expect(mockMounts.cut).toBe(2)
  })

  // The condition is the store's (Residency/displayState.js), so the row is
  // decided with the Display menu unmounted. Break-it: ask the old
  // `onOfferChange`, which nothing calls now.
  it('decides the Vision menu\'s Display row from the store, with no Display menu mounted', () => {
    renderShell()
    // Isolated, there is no ViewCube switch, so only an offer enables it.
    act(() => useStore.setState({isTempIsolationModeOn: true}))
    fireEvent.click(screen.getByTestId('BottomBar2-VisionButton'))
    expect(screen.getByTestId('VisionMenu-Display')).toHaveAttribute('aria-disabled', 'true')
    // A model the session built a residency controller for.
    act(() => useStore.setState({model: {userData: {}}, residencyController: {instanceCount: 3}}))
    expect(screen.getByTestId('VisionMenu-Display')).not.toHaveAttribute('aria-disabled')
    expect(mockMounts.display).toBe(0)
  })

  // #2535: View cube first, then the Display menu's rows (Grid first there).
  it('puts the View cube switch above the Display menu\'s rows', () => {
    renderShell()
    act(() => useStore.setState({viewCard: VIEW_CARD_DISPLAY}))
    const viewCube = screen.getByTestId('ViewCard-ViewCube')
    const body = screen.getByTestId('ViewCard-DisplayBody')
    expect(viewCube.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('closes the card when the owner asks (Display\'s Render...)', () => {
    renderShell()
    act(() => useStore.setState({viewCard: VIEW_CARD_DISPLAY}))
    act(() => mockProps.display.onHostClose())
    expect(useStore.getState().viewCard).toBeNull()
  })

  it('never puts a card in the desktop host: a phone\'s card sheet carried over a resize leaves it', () => {
    useStore.setState({openPanels: [VIEW_CARD_CUT], viewCard: VIEW_CARD_CUT})
    renderShell()
    expect(useStore.getState().openPanels).toEqual([])
    expect(useStore.getState().viewCard).toBe(VIEW_CARD_CUT)
  })

  it.each([
    [VIEW_CARD_CUT, 'ViewCard-CutBody', 'Mock-cut'],
    [VIEW_CARD_DISPLAY, 'ViewCard-DisplayBody', 'Mock-display'],
  ])('draws %s into the desktop card after a phone\'s sheet is carried over a resize', (card, bodyId, mockId) => {
    mockIsMobile.mockReturnValue(true)
    const {rerender} = renderShell()
    act(() => useStore.setState({viewCard: card}))
    expect(useStore.getState().openPanels).toEqual([card])
    // The desktop host mounts a body for the carried-over panel while the
    // desktop card mounts its own; the host's leaving must not clear the
    // card's element.
    mockIsMobile.mockReturnValue(false)
    rerender(shellTree())
    expect(useStore.getState().openPanels).toEqual([])
    expect(within(screen.getByTestId(bodyId)).getByTestId(mockId)).toBeInTheDocument()
  })


  describe('on a phone', () => {
    beforeEach(() => {
      mockIsMobile.mockReturnValue(true)
    })

    it('shows the card as a titled sheet, its owner drawn into it', () => {
      renderShell()
      act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
      expect(useStore.getState().openPanels).toEqual([VIEW_CARD_CUT])
      const sheet = screen.getByTestId('PanelSheet')
      expect(within(sheet).getByRole('heading', {name: 'Cut planes'})).toBeInTheDocument()
      expect(within(sheet).getByTestId('Mock-cut')).toBeInTheDocument()
      // The sheet is the only one: no desktop card beside it.
      expect(screen.getAllByRole('region', {name: 'Cut planes'})).toEqual([sheet])
    })

    it('switches sheets with the card', () => {
      renderShell()
      act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
      act(() => useStore.setState({viewCard: VIEW_CARD_DISPLAY}))
      expect(useStore.getState().openPanels).toEqual([VIEW_CARD_DISPLAY])
      expect(within(screen.getByTestId('PanelSheet')).getByTestId('Mock-display')).toBeInTheDocument()
    })

    it('closes the card from the sheet\'s Close, or when another sheet replaces it', () => {
      renderShell()
      act(() => useStore.setState({viewCard: VIEW_CARD_CUT}))
      act(() => useStore.getState().closePanel(VIEW_CARD_CUT))
      expect(useStore.getState().viewCard).toBeNull()

      act(() => useStore.setState({viewCard: VIEW_CARD_DISPLAY}))
      act(() => useStore.getState().openPanel(PANEL_NOTES, true))
      expect(useStore.getState().viewCard).toBeNull()
    })
  })
})
