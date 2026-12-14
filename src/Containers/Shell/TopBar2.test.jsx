import React from 'react'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import {CAPSULE_CONTROL_CLASS} from './Capsule'
import TopBar2 from './TopBar2'
import {SESSIONS_TOGGLE_ID} from './SessionsToggle'
import {BAR_INSET, TOP_BAR_HEIGHT_DESKTOP, TOUCH_TARGET} from './shellLayout'


// The real refreshAuth listener inside ProfileControl, over a faked SDK,
// so a test can count the token calls one popup sign-in makes.
jest.mock('../../Auth0/Auth0Proxy', () => ({useAuth0: jest.fn()}))
// Properties' content is PropertiesPanel's, tested there; here it only has
// to say it rendered.
jest.mock('../../Components/Properties/PropertiesPanel', () => ({
  __esModule: true,
  default: () => null,
  PropertiesBody: () => <div data-testid='MockPropertiesBody'/>,
}))
const mockIsMobile = jest.fn(() => false)
jest.mock('../../Components/Hooks', () => ({
  ...jest.requireActual('../../Components/Hooks'),
  useIsMobile: () => mockIsMobile(),
}))


const HOME_ROUTE = '/share/v/p/index.ifc'
const GITHUB_ROUTE = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/box.ifc'
const TOGETHER = {expressID: 396, type: 'IFCBUILDINGELEMENTPROXY', Name: {value: 'Together'}}


/**
 * @param {string} [route]
 * @return {object} the render
 */
function renderBar(route = HOME_ROUTE) {
  return render(<ShareMock initialEntries={[route]}><TopBar2/></ShareMock>)
}


/**
 * Wait out ClickAwayListener's arming (BarDropdown.test.jsx says why).
 */
async function armClickAway() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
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


describe('TopBar2', () => {
  let initial
  let auth


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    mockIsMobile.mockReturnValue(false)
    auth = {
      isAuthenticated: false,
      user: null,
      getAccessTokenSilently: jest.fn(() => Promise.resolve('popup-token')),
      loginWithRedirect: jest.fn(),
      logout: jest.fn(),
    }
    useAuth0.mockImplementation(() => auth)
    useStore.setState({
      isNotesEnabled: false,
      isPropertiesEnabled: true,
      isPropertiesVisible: false,
      isShareEnabled: true,
      isLoginEnabled: true,
      isVersionsEnabled: false,
      isVersionsVisible: false,
      isLoginVisible: false,
      selectedElement: null,
      model: null,
      modelPath: {kind: 'file', isUploadedFile: false, filepath: '/index.ifc'},
      loadReportLines: [],
      currentLoadLine: null,
      openPanels: [],
      pinnedPanels: [],
      minimizedPanels: [],
    })
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  // Slice 6: the Sessions capsule holds the drawer's toggle, sized to the
  // capsule (the 44px target on a phone).
  describe('Sessions toggle', () => {
    const desktopSize = TOP_BAR_HEIGHT_DESKTOP - (2 * BAR_INSET)
    it.each([[false, desktopSize], [true, TOUCH_TARGET]])('is in the Sessions capsule (phone %s, %ipx), opening the drawer',
      (isMobile, size) => {
        mockIsMobile.mockReturnValue(isMobile)
        useStore.setState({isSessionsDrawerOpen: false})
        const {getByRole, getByTestId} = renderBar()
        const toggle = getByRole('button', {name: 'Sessions'})
        expect(getByTestId('TopBar2-Sessions').contains(toggle)).toBe(true)
        expect(getComputedStyle(toggle).height).toBe(`${size}px`)
        fireEvent.click(toggle)
        expect(useStore.getState().isSessionsDrawerOpen).toBe(true)
      })

    // Follow-up J (#2507): the drawer's header has its own collapse, so a
    // desktop draws neither the toggle nor its capsule while it is open. A
    // phone's drawer covers the bar, and the toggle stays mounted under it.
    it('is gone with its capsule on a desktop while the drawer is open, and back with focus as it closes', () => {
      useStore.setState({isSessionsDrawerOpen: false})
      renderBar()
      fireEvent.click(screen.getByRole('button', {name: 'Sessions'}))
      expect(screen.queryByRole('button', {name: 'Sessions'})).toBeNull()
      expect(screen.queryByTestId('TopBar2-Sessions')).toBeNull()
      // Focus was in the drawer, which took it along as it closed.
      act(() => document.body.focus())
      act(() => useStore.setState({isSessionsDrawerOpen: false}))
      const toggle = screen.getByRole('button', {name: 'Sessions'})
      expect(toggle.id).toBe(SESSIONS_TOGGLE_ID)
      expect(toggle).toHaveFocus()
    })

    it('leaves focus where it is as it comes back, when the drawer did not take it', () => {
      useStore.setState({isSessionsDrawerOpen: true})
      renderBar()
      const path = screen.getByTestId('TopBar2-PathButton-model')
      act(() => path.focus())
      act(() => useStore.setState({isSessionsDrawerOpen: false}))
      expect(screen.getByRole('button', {name: 'Sessions'})).not.toHaveFocus()
      expect(path).toHaveFocus()
    })

    it('takes no focus on the page\'s first render', () => {
      useStore.setState({isSessionsDrawerOpen: false})
      renderBar()
      expect(screen.getByRole('button', {name: 'Sessions'})).not.toHaveFocus()
    })

    it('stays under a phone\'s drawer, which covers the bar', () => {
      mockIsMobile.mockReturnValue(true)
      useStore.setState({isSessionsDrawerOpen: true})
      renderBar()
      expect(screen.getByRole('button', {name: 'Sessions'})).toHaveAttribute('aria-expanded', 'true')
    })
  })


  describe('Notes button', () => {
    // Follow-up J (#2507): a capsule of its own, before Profile and Share's,
    // with the placemark icon.
    it('is a capsule of its own before the actions, only while Notes is enabled (a GitHub model)', () => {
      const first = renderBar()
      expect(first.queryByRole('button', {name: 'Notes'})).toBeNull()
      expect(first.queryByTestId('TopBar2-NotesCapsule')).toBeNull()
      first.unmount()

      useStore.setState({isNotesEnabled: true})
      const {getByRole, getByTestId} = renderBar()
      const notes = getByRole('button', {name: 'Notes'})
      const capsule = getByTestId('TopBar2-NotesCapsule')
      expect(capsule.children).toHaveLength(1)
      expect(capsule.firstElementChild).toBe(notes)
      expect(getByTestId('TopBar2-Actions').contains(notes)).toBe(false)
      expect(capsule.nextElementSibling).toBe(getByTestId('TopBar2-Actions'))
      expect(within(notes).getByTestId('PlaceIcon')).toBeInTheDocument()
    })

    it('toggles Notes\' own flag and says whether it is on', () => {
      useStore.setState({isNotesEnabled: true, isNotesVisible: false})
      const {getByRole} = renderBar()
      const button = getByRole('button', {name: 'Notes'})
      expect(button).toHaveAttribute('aria-pressed', 'false')
      fireEvent.click(button)
      expect(useStore.getState().isNotesVisible).toBe(true)
      expect(button).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(button)
      expect(useStore.getState().isNotesVisible).toBe(false)
    })
  })


  describe('path', () => {
    it('names the model, then the selected element, as the workspace TopBar does', () => {
      useStore.setState({model: {name: 'Bldrs'}})
      renderBar(`${HOME_ROUTE}/89/112/139/154/396`)
      expect(screen.getByTestId('TopBar2-Crumb-model')).toHaveTextContent('Bldrs')
      expect(screen.queryByTestId('TopBar2-Crumb-element')).toBeNull()
      act(() => useStore.setState({selectedElement: TOGETHER}))
      expect(screen.getByTestId('TopBar2-Crumb-element')).toHaveTextContent('Together')
      expect(screen.getByTestId('TopBar2-PathButton-element')).toHaveAttribute('aria-current', 'location')
    })

    // Follow-up M (#2515): the mocks' `model / element`, each crumb a
    // control of its own, the element's magnifier always shown.
    it('draws two crumbs as two controls with a slash between, the last one\'s magnifier shown', () => {
      useStore.setState({model: {name: 'Bldrs'}, isSearchEnabled: true, isNavTreeEnabled: true})
      renderBar(`${HOME_ROUTE}/89/112/139/154/396`)
      const model = screen.getByTestId('TopBar2-PathButton-model')
      expect(model).toHaveAccessibleName('Search in Bldrs')
      expect(screen.queryByTestId('TopBar2-CrumbSeparator')).toBeNull()
      // Alone, the model's crumb is the last and shows its magnifier.
      expect(getComputedStyle(screen.getByTestId('TopBar2-CrumbSearch-model')).opacity).toBe('1')
      act(() => useStore.setState({selectedElement: TOGETHER}))
      const element = screen.getByTestId('TopBar2-PathButton-element')
      expect(element).toHaveAccessibleName('Search in Together')
      expect(element.tagName).toBe('BUTTON')
      expect(model.contains(element)).toBe(false)
      expect(screen.getByTestId('TopBar2-CrumbSeparator')).toHaveTextContent('/')
      expect(model.nextElementSibling).toBe(screen.getByTestId('TopBar2-CrumbSeparator'))
      expect(getComputedStyle(screen.getByTestId('TopBar2-CrumbSearch-model')).opacity).toBe('0')
      expect(getComputedStyle(screen.getByTestId('TopBar2-CrumbSearch-element')).opacity).toBe('1')
      expect(model).toHaveClass(CAPSULE_CONTROL_CLASS)
      expect(element).toHaveClass(CAPSULE_CONTROL_CLASS)
    })

    it('keeps a phone\'s chevron and draws no magnifiers', () => {
      mockIsMobile.mockReturnValue(true)
      useStore.setState({model: {name: 'Bldrs'}, isSearchEnabled: true, isNavTreeEnabled: true, selectedElement: TOGETHER})
      renderBar(`${HOME_ROUTE}/89/112/139/154/396`)
      expect(screen.getByTestId('TopBar2-PathButton-model')).toBeInTheDocument()
      expect(screen.getByTestId('TopBar2-PathButton-element')).toBeInTheDocument()
      expect(screen.queryByTestId('TopBar2-CrumbSeparator')).toBeNull()
      expect(within(screen.getByTestId('TopBar2-Path')).getByTestId('ChevronRightIcon')).toBeInTheDocument()
      expect(screen.queryByTestId('TopBar2-CrumbSearch-model')).toBeNull()
      expect(screen.queryByTestId('TopBar2-CrumbSearch-element')).toBeNull()
    })

    it('opens Versions from a GitHub model\'s source chip', () => {
      useStore.setState({
        isVersionsEnabled: true,
        modelPath: {kind: 'provider', provider: 'github', org: 'bldrs-ai', repo: 'test-models', branch: 'main'},
      })
      renderBar(GITHUB_ROUTE)
      const chip = screen.getByTestId('TopBar2-Source')
      expect(chip).toHaveTextContent('github')
      expect(chip.tagName).toBe('BUTTON')
      fireEvent.click(chip)
      expect(useStore.getState().isVersionsVisible).toBe(true)
      expect(chip).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(chip)
      expect(useStore.getState().isVersionsVisible).toBe(false)
    })

    // Follow-up AJ (#2598): the chip opens the Save dialog on its GitHub tab
    // (the dialog is ShellMounts'), while Open is enabled, as the old shell
    // shows Save only then.
    it('opens Save to GitHub from a local file\'s source chip', () => {
      useStore.setState({
        modelPath: {kind: 'file', isUploadedFile: true, filepath: '/x.ifc'},
        isOpenEnabled: true,
        isSaveModelVisible: false,
        saveModelTab: null,
      })
      renderBar('/share/v/local-only/x.ifc')
      const chip = screen.getByTestId('TopBar2-Source')
      expect(chip).toHaveTextContent('local')
      expect(chip.tagName).toBe('BUTTON')
      expect(chip).toHaveAttribute('title', expect.stringContaining('Save to GitHub to keep versions'))
      fireEvent.click(chip)
      expect(useStore.getState().isSaveModelVisible).toBe(true)
      expect(useStore.getState().saveModelTab).toBe('github')
      act(() => {
        useStore.setState({isSaveModelVisible: false, saveModelTab: null})
      })
    })

    it('names a local file\'s source without a control while Open is disabled', () => {
      useStore.setState({modelPath: {kind: 'file', isUploadedFile: true, filepath: '/x.ifc'}, isOpenEnabled: false})
      renderBar('/share/v/local-only/x.ifc')
      const chip = screen.getByTestId('TopBar2-Source')
      expect(chip.tagName).not.toBe('BUTTON')
      act(() => {
        useStore.setState({isOpenEnabled: true})
      })
    })

    it('opens the load report from the format chip once there is one', () => {
      useStore.setState({currentLoadLine: 'Parsing...'})
      renderBar()
      const chip = screen.getByTestId('TopBar2-Format')
      expect(chip).toHaveTextContent('IFC')
      expect(chip).toBeDisabled()

      act(() => useStore.setState({currentLoadLine: null, loadReportLines: ['Model: index.ifc', 'Total: 1s']}))
      expect(chip).toBeEnabled()
      fireEvent.click(chip)
      // The card (Follow-up C) shows the full report one expand away.
      fireEvent.click(screen.getByTestId('LoadReportCard-FullToggle'))
      expect(screen.getByTestId('LoadReportText')).toHaveTextContent('Total: 1s')
    })

    it('puts no chips in the phone\'s path, only the tree icon, the crumbs and Properties', () => {
      mockIsMobile.mockReturnValue(true)
      useStore.setState({model: {name: 'Bldrs'}, selectedElement: TOGETHER})
      renderBar(`${HOME_ROUTE}/89/112/139/154/396`)
      const path = screen.getByTestId('TopBar2-Path')
      expect(screen.queryByTestId('TopBar2-Source')).toBeNull()
      expect(screen.queryByTestId('TopBar2-Format')).toBeNull()
      expect(within(path).getByTestId('TopBar2-Crumb-element')).toHaveTextContent('Together')
      expect(within(path).getByRole('button', {name: 'Properties'})).toBeInTheDocument()
    })
  })


  // Follow-up AF (#2594): a tree icon at the start of the path, after the
  // format chip, doing what the model crumb does.
  describe('tree icon', () => {
    beforeEach(() => {
      useStore.setState({model: {name: 'Bldrs'}, isSearchEnabled: true, isNavTreeEnabled: true})
    })


    /** @return {Array<string>} the path's controls and chips, in order, by test id */
    function pathOrder() {
      return [...screen.getByTestId('TopBar2-Path').querySelectorAll('[data-testid^="TopBar2-"]')]
        .map((el) => el.getAttribute('data-testid'))
        .filter((id) => ['TopBar2-Source', 'TopBar2-Format', 'TopBar2-TreeButton', 'TopBar2-PathButton-model']
          .includes(id))
    }


    it('sits after the format chip and before the model crumb on a desktop', () => {
      renderBar()
      expect(pathOrder()).toEqual(['TopBar2-Source', 'TopBar2-Format', 'TopBar2-TreeButton', 'TopBar2-PathButton-model'])
    })

    it('is the first thing in a phone\'s path, a full touch target', () => {
      mockIsMobile.mockReturnValue(true)
      renderBar()
      const path = screen.getByTestId('TopBar2-Path')
      const button = screen.getByTestId('TopBar2-TreeButton')
      expect(path.querySelector('button')).toBe(button)
      expect(button).toHaveStyle({width: `${TOUCH_TARGET}px`, height: `${TOUCH_TARGET}px`})
    })

    it.each([false, true])('opens the model\'s tree as the model crumb does, and closes it again (phone %s)', (isMobile) => {
      mockIsMobile.mockReturnValue(isMobile)
      renderBar()
      const button = screen.getByRole('button', {name: 'Browse the model tree'})
      expect(button).toHaveAttribute('title', 'Browse the model tree')
      expect(button).toHaveAttribute('aria-expanded', 'false')
      fireEvent.click(button)
      const state = useStore.getState()
      expect(state.isNavTreeVisible).toBe(true)
      expect(state.isSearchBarVisible).toBe(false)
      expect(state.pathScope).toMatchObject({kind: 'model', key: null})
      expect(button).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByTestId('TopBar2-PathButton-model')).toHaveAttribute('aria-expanded', 'true')
      fireEvent.click(button)
      expect(useStore.getState().isNavTreeVisible).toBe(false)
      expect(button).toHaveAttribute('aria-expanded', 'false')
    })

    it('gets focus back on Escape when it opened the dropdown, and the crumb does when the crumb did', () => {
      renderBar()
      const button = screen.getByTestId('TopBar2-TreeButton')
      const crumb = screen.getByTestId('TopBar2-PathButton-model')
      fireEvent.click(button)
      fireEvent.keyDown(screen.getByTestId('PathDropdown'), {key: 'Escape'})
      expect(useStore.getState().isNavTreeVisible).toBe(false)
      expect(button).toHaveFocus()
      fireEvent.click(crumb)
      fireEvent.keyDown(screen.getByTestId('PathDropdown'), {key: 'Escape'})
      expect(crumb).toHaveFocus()
    })

    it('is not drawn where neither the tree nor search is enabled', () => {
      useStore.setState({isSearchEnabled: false, isNavTreeEnabled: false})
      renderBar()
      expect(screen.queryByTestId('TopBar2-TreeButton')).toBeNull()
    })
  })


  // Follow-up AG (#2595): a phone's path dropdown starts with the desktop
  // path's chips, each opening its sheet.
  describe('phone path chips', () => {
    beforeEach(() => {
      mockIsMobile.mockReturnValue(true)
      useStore.setState({
        model: {name: 'Bldrs'},
        isSearchEnabled: true,
        isNavTreeEnabled: true,
        loadReportLines: ['Model: index.ifc', 'Total: 1s'],
      })
    })


    it('opens the load report sheet from the format chip, closing the dropdown', () => {
      renderBar()
      fireEvent.click(screen.getByTestId('TopBar2-TreeButton'))
      const chip = within(screen.getByTestId('PathDropdown')).getByTestId('PathDropdown-Format')
      expect(chip).toHaveAccessibleName('IFC. Load report')
      expect(chip).toHaveStyle({height: `${TOUCH_TARGET}px`})
      fireEvent.click(chip)
      expect(useStore.getState().isNavTreeVisible).toBe(false)
      expect(useStore.getState().openPanels).toEqual(['loadReport'])
    })

    it('disables the format chip while a load runs', () => {
      useStore.setState({currentLoadLine: 'Parsing...'})
      renderBar()
      fireEvent.click(screen.getByTestId('TopBar2-TreeButton'))
      expect(screen.getByTestId('PathDropdown-Format')).toBeDisabled()
    })

    it('opens Versions from a GitHub model\'s source chip, closing the dropdown', () => {
      useStore.setState({
        isVersionsEnabled: true,
        modelPath: {kind: 'provider', provider: 'github', org: 'bldrs-ai', repo: 'test-models', branch: 'main'},
      })
      renderBar(GITHUB_ROUTE)
      fireEvent.click(screen.getByTestId('TopBar2-TreeButton'))
      const chip = screen.getByTestId('PathDropdown-Source')
      expect(chip.tagName).toBe('BUTTON')
      expect(chip).toHaveAccessibleName(expect.stringMatching(/^Versions\. /))
      expect(chip).toHaveStyle({height: `${TOUCH_TARGET}px`})
      fireEvent.click(chip)
      expect(useStore.getState().isNavTreeVisible).toBe(false)
      expect(useStore.getState().isVersionsVisible).toBe(true)
    })

    it('names a source without Versions, and opens nothing from it', () => {
      renderBar()
      fireEvent.click(screen.getByTestId('TopBar2-TreeButton'))
      expect(screen.getByTestId('PathDropdown-Source').tagName).not.toBe('BUTTON')
    })

    // Follow-up AJ (#2598): a local file's chip is the phone's second way to
    // Save to GitHub, beside Share's gate.
    it('opens Save to GitHub from a local file\'s source chip, closing the dropdown', () => {
      useStore.setState({
        modelPath: {kind: 'file', isUploadedFile: true, filepath: '/x.ifc'},
        isOpenEnabled: true,
        isSaveModelVisible: false,
        saveModelTab: null,
      })
      renderBar('/share/v/local-only/x.ifc')
      fireEvent.click(screen.getByTestId('TopBar2-TreeButton'))
      const chip = screen.getByTestId('PathDropdown-Source')
      expect(chip.tagName).toBe('BUTTON')
      expect(chip).toHaveStyle({height: `${TOUCH_TARGET}px`})
      fireEvent.click(chip)
      expect(useStore.getState().isNavTreeVisible).toBe(false)
      expect(useStore.getState().isSaveModelVisible).toBe(true)
      expect(useStore.getState().saveModelTab).toBe('github')
      act(() => {
        useStore.setState({isSaveModelVisible: false, saveModelTab: null})
      })
    })

    it('names a local file\'s source without a control while Open is disabled', () => {
      useStore.setState({modelPath: {kind: 'file', isUploadedFile: true, filepath: '/x.ifc'}, isOpenEnabled: false})
      renderBar('/share/v/local-only/x.ifc')
      fireEvent.click(screen.getByTestId('TopBar2-TreeButton'))
      expect(screen.getByTestId('PathDropdown-Source').tagName).not.toBe('BUTTON')
      act(() => {
        useStore.setState({isOpenEnabled: true})
      })
    })

    it('are a phone\'s only: a desktop\'s dropdown has none', () => {
      mockIsMobile.mockReturnValue(false)
      renderBar()
      fireEvent.click(screen.getByTestId('TopBar2-TreeButton'))
      expect(screen.getByTestId('PathDropdown')).toBeInTheDocument()
      expect(screen.queryByTestId('PathDropdown-ModelChips')).toBeNull()
    })
  })


  describe('Properties', () => {
    // Follow-up M (#2515): shown only while an element is selected, and
    // its capsule with it.
    it.each([false, true])('is there only while an element is selected (phone %s)', (isMobile) => {
      mockIsMobile.mockReturnValue(isMobile)
      renderBar()
      expect(screen.queryByTestId('TopBar2-Properties')).toBeNull()
      expect(screen.queryByTestId('TopBar2-PropertiesCapsule')).toBeNull()
      act(() => useStore.setState({selectedElement: TOGETHER}))
      expect(screen.getByRole('button', {name: 'Properties'})).not.toHaveAttribute('aria-disabled')
      expect(screen.queryAllByTestId('TopBar2-PropertiesCapsule')).toHaveLength(isMobile ? 0 : 1)
      act(() => useStore.setState({selectedElement: null}))
      expect(screen.queryByTestId('TopBar2-Properties')).toBeNull()
      expect(screen.queryByTestId('TopBar2-PropertiesCapsule')).toBeNull()
    })

    it('leaves Properties open as the selection clears, and draws its dropdown again with the next one', () => {
      useStore.setState({selectedElement: TOGETHER, isPropertiesVisible: true})
      renderBar()
      expect(screen.getByRole('dialog', {name: 'Properties'})).toBeInTheDocument()
      act(() => useStore.setState({selectedElement: null}))
      expect(screen.queryByRole('dialog', {name: 'Properties'})).toBeNull()
      expect(useStore.getState().isPropertiesVisible).toBe(true)
      act(() => useStore.setState({selectedElement: TOGETHER}))
      expect(screen.getByRole('dialog', {name: 'Properties'})).toBeInTheDocument()
    })

    it('opens a 320px dropdown under its button, and Pin moves it into the host', () => {
      useStore.setState({selectedElement: TOGETHER})
      renderBar()
      const button = screen.getByRole('button', {name: 'Properties'})
      fireEvent.click(button)
      expect(useStore.getState().isPropertiesVisible).toBe(true)
      const dropdown = screen.getByRole('dialog', {name: 'Properties'})
      expect(button).toHaveAttribute('aria-expanded', 'true')
      expect(button).toHaveAttribute('aria-controls', dropdown.id)
      expect(dropdown.id).not.toBe('')
      expect(within(dropdown).getByTestId('MockPropertiesBody')).toBeInTheDocument()
      expect(getComputedStyle(dropdown).width).toBe('320px')
      expect(getComputedStyle(dropdown).maxHeight).toBe('420px')

      fireEvent.click(within(dropdown).getByRole('button', {name: 'Pin Properties'}))
      expect(useStore.getState()).toMatchObject({openPanels: ['properties'], pinnedPanels: ['properties']})
      expect(screen.queryByRole('dialog', {name: 'Properties'})).toBeNull()
      expect(useStore.getState().isPropertiesVisible).toBe(true)

      // Pinned, its button minimizes and restores the pinned panel.
      fireEvent.click(button)
      expect(useStore.getState().minimizedPanels).toEqual(['properties'])
      fireEvent.click(button)
      expect(useStore.getState().minimizedPanels).toEqual([])
    })

    it('closes its dropdown on Escape, and with it Properties', () => {
      useStore.setState({selectedElement: TOGETHER, isPropertiesVisible: true})
      renderBar()
      const dropdown = screen.getByRole('dialog', {name: 'Properties'})
      fireEvent.keyDown(dropdown, {key: 'Escape'})
      expect(useStore.getState().isPropertiesVisible).toBe(false)
      expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Properties'}))
    })

    it('closes its dropdown on a pointer down outside it', async () => {
      useStore.setState({selectedElement: TOGETHER})
      renderBar()
      fireEvent.click(screen.getByRole('button', {name: 'Properties'}))
      await armClickAway()
      fireEvent.pointerDown(document.body)
      expect(useStore.getState().isPropertiesVisible).toBe(false)
    })

    it('on a phone flips Properties without a dropdown (the sheet shows it)', () => {
      mockIsMobile.mockReturnValue(true)
      useStore.setState({selectedElement: TOGETHER})
      renderBar()
      fireEvent.click(screen.getByRole('button', {name: 'Properties'}))
      expect(useStore.getState().isPropertiesVisible).toBe(true)
      expect(screen.queryByRole('dialog', {name: 'Properties'})).toBeNull()
    })
  })


  describe('the right capsule', () => {
    it('holds Profile and Share on a desktop, each as today\'s control', () => {
      renderBar()
      const actions = screen.getByTestId('TopBar2-Actions')
      expect(within(actions).getByTestId('control-button-profile')).toBeInTheDocument()
      expect(within(actions).getByTestId('control-button-share')).toBeInTheDocument()
      expect(screen.queryByTestId('TopBar2-More')).toBeNull()
    })

    it('opens the full Profile menu, Count my visits included', () => {
      renderBar()
      fireEvent.click(screen.getByTestId('control-button-profile'))
      expect(screen.getByTestId('menu-visit-counting')).toBeInTheDocument()
      expect(screen.getByTestId('menu-open-login-dialog')).toBeInTheDocument()
    })

    it('respects each control\'s enabled flag', () => {
      useStore.setState({isPropertiesEnabled: false, isShareEnabled: false, isLoginEnabled: false})
      renderBar()
      expect(screen.queryByTestId('TopBar2-Properties')).toBeNull()
      expect(screen.queryByTestId('control-button-share')).toBeNull()
      expect(screen.queryByTestId('control-button-profile')).toBeNull()
    })

    // Follow-up J (#2507): Notes left this capsule, so it can be empty.
    it('is not drawn empty on a desktop', () => {
      useStore.setState({isNotesEnabled: true, isShareEnabled: false, isLoginEnabled: false, isAppsEnabled: false})
      renderBar()
      expect(screen.queryByTestId('TopBar2-Actions')).toBeNull()
      expect(screen.getByTestId('TopBar2-NotesCapsule')).toBeInTheDocument()
    })

    it('takes a popup sign-in\'s token once, through ProfileControl, on either form factor', async () => {
      for (const isMobile of [false, true]) {
        mockIsMobile.mockReturnValue(isMobile)
        auth.getAccessTokenSilently.mockClear()
        useStore.setState({accessToken: ''})
        const {unmount} = renderBar()
        await act(async () => {
          window.dispatchEvent(new StorageEvent('storage', {key: 'refreshAuth', newValue: 'true'}))
          // Let the token call's promise settle inside act.
          await Promise.resolve()
        })
        expect(auth.getAccessTokenSilently).toHaveBeenCalledTimes(1)
        expect(useStore.getState().accessToken).toBe('popup-token')
        unmount()
      }
    })
  })


  describe('phone More menu', () => {
    beforeEach(() => {
      mockIsMobile.mockReturnValue(true)
    })


    it('holds Share, Profile and More; Notes moves into More', () => {
      useStore.setState({isNotesEnabled: true})
      renderBar()
      const actions = screen.getByTestId('TopBar2-Actions')
      expect(within(actions).getByTestId('control-button-share')).toBeInTheDocument()
      expect(within(actions).getByTestId('control-button-profile')).toBeInTheDocument()
      expect(screen.queryByTestId('TopBar2-Notes')).toBeNull()

      const more = screen.getByRole('button', {name: 'More'})
      expect(more).not.toHaveAttribute('aria-controls')
      fireEvent.click(more)
      const menu = screen.getByRole('menu', {name: 'More'})
      expect(document.getElementById(more.getAttribute('aria-controls')).contains(menu)).toBe(true)
      fireEvent.click(within(menu).getByRole('menuitem', {name: 'Notes'}))
      expect(useStore.getState().isNotesVisible).toBe(true)
      expect(screen.queryByRole('menu', {name: 'More'})).toBeNull()
    })

    it('has no Notes for a model without them', () => {
      renderBar()
      fireEvent.click(screen.getByRole('button', {name: 'More'}))
      expect(within(screen.getByRole('menu', {name: 'More'})).queryByRole('menuitem', {name: 'Notes'})).toBeNull()
    })

    it('signs in through the login dialog while signed out', () => {
      renderBar()
      fireEvent.click(screen.getByRole('button', {name: 'More'}))
      fireEvent.click(screen.getByRole('menuitem', {name: 'Sign in'}))
      expect(useStore.getState().isLoginVisible).toBe(true)
      expect(screen.queryByRole('menuitem', {name: 'Sign out'})).toBeNull()
    })

    it('signs out while signed in, ending the Auth0 session', () => {
      auth.isAuthenticated = true
      auth.user = {name: 'Pat'}
      renderBar()
      fireEvent.click(screen.getByRole('button', {name: 'More'}))
      expect(screen.queryByRole('menuitem', {name: 'Sign in'})).toBeNull()
      fireEvent.click(screen.getByRole('menuitem', {name: 'Sign out'}))
      expect(auth.logout).toHaveBeenCalledTimes(1)
    })

    // Apps joined the menu in slice 8 (#2468), so "empty" also needs Apps off.
    it('is not offered when it would be empty', () => {
      useStore.setState({isNotesEnabled: false, isLoginEnabled: false, isAppsEnabled: false})
      renderBar()
      expect(screen.queryByRole('button', {name: 'More'})).toBeNull()
    })
  })

  // view-310 (#2528): Codex found the new shell drew no Layers button.
  describe('Layers', () => {
    it('is absent while the model has no Earth', () => {
      renderBar()
      expect(screen.queryByTestId('control-button-layers')).toBeNull()
      expect(screen.queryByTestId('TopBar2-LayersCapsule')).toBeNull()
    })

    it('is a capsule after the path on a desktop', () => {
      act(() => useStore.setState({viewer: earthViewer()}))
      renderBar()
      const capsule = screen.getByTestId('TopBar2-LayersCapsule')
      expect(within(screen.getByTestId('TopBar2-PathGroup')).getByTestId('TopBar2-LayersCapsule')).toBe(capsule)
      expect(within(capsule).getByTestId('control-button-layers')).toBeInTheDocument()
    })

    it('is in the actions on a phone', () => {
      mockIsMobile.mockReturnValue(true)
      act(() => useStore.setState({viewer: earthViewer()}))
      renderBar()
      expect(within(screen.getByTestId('TopBar2-Actions')).getByTestId('control-button-layers')).toBeInTheDocument()
      expect(screen.queryByTestId('TopBar2-LayersCapsule')).toBeNull()
    })
  })
})
