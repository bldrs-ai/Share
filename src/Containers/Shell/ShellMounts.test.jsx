import React from 'react'
import {act, cleanup, render, screen} from '@testing-library/react'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import ShareMock from '../../ShareMock'
import PanelHashes from '../../app/PanelHashes'
import * as FirstTime from '../../privacy/firstTime'
import useStore from '../../store/useStore'
import ShellMounts from './ShellMounts'


// The refreshAuth listener is the real hook (a stub couldn't show the event
// reaching the token call); only the SDK behind it is faked.
jest.mock('../../Auth0/Auth0Proxy', () => ({useAuth0: jest.fn()}))

// Each must-mount piece as a stub that says it rendered, and with what, so
// a piece dropped from ShellMounts fails here rather than as a broken
// feature behind the flag (design/new/interface-shell.md Slice 1).
jest.mock('../../Components/DebugDock/DebugDock', () => ({
  __esModule: true, default: () => <div data-testid='MockDebugDock'/>,
}))
jest.mock('../../Components/Walk/WalkSession', () => ({
  __esModule: true, default: () => <div data-testid='MockWalkSession'/>,
}))
jest.mock('../AlertDialogAndSnackbar', () => ({
  __esModule: true, default: () => <div data-testid='MockAlertDialogAndSnackbar'/>,
}))
jest.mock('../../Components/LoadingBackdrop', () => ({
  __esModule: true, default: () => <div data-testid='MockLoadingBackdrop'/>,
}))
jest.mock('../../Components/Camera/CameraControl', () => ({
  __esModule: true, default: () => <div data-testid='MockCameraControl'/>,
}))
const mockMarkerControl = jest.fn(() => <div data-testid='MockMarkerControl'/>)
jest.mock('../../Components/Markers/MarkerControl', () => ({
  __esModule: true, default: (props) => mockMarkerControl(props),
}))
const mockUseNotesSync = jest.fn()
jest.mock('../../Components/Notes/useNotesSync', () => ({
  __esModule: true, default: (isBound) => mockUseNotesSync(isBound),
}))
const mockIsMobile = jest.fn(() => false)
jest.mock('../../Components/Hooks', () => ({
  ...jest.requireActual('../../Components/Hooks'),
  useIsMobile: () => mockIsMobile(),
}))
// The Cut and Display owners have tests of their own (ViewTools.test.jsx),
// which give them the view hosts ShellRoot provides.
jest.mock('./ViewTools', () => ({
  __esModule: true, default: () => <div data-testid='MockViewTools'/>,
}))
const mockAboutDialog = jest.fn(() => <div data-testid='MockAboutDialog'/>)
jest.mock('../../Components/About/AboutDialog', () => ({
  __esModule: true, default: (props) => mockAboutDialog(props),
}))


// The page mounts PanelHashes once (Share.jsx), beside whichever shell is
// drawn; the new shell's flags and their tokens are checked here together,
// the table's own cases in app/PanelHashes.test.jsx. `shell2` is faked on
// rather than put in the URL, which would also turn the assistant on
// (`shell2` implies `assist`) and mount the chat these cases don't host.
jest.mock('./useShell2', () => ({__esModule: true, default: () => true}))


/** @return {React.ReactElement} the page's connectors and the shell's mounts */
function PageAndMounts() {
  return (
    <>
      <PanelHashes/>
      <ShellMounts/>
    </>
  )
}


describe('ShellMounts', () => {
  const context = {name: 'context'}
  const postProcessor = {name: 'postProcessor'}
  const model = {name: 'model'}
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockIsMobile.mockReturnValue(false)
    window.history.replaceState(null, '', '/')
    useStore.setState({
      viewer: {context, postProcessor},
      isModelReady: true,
      model,
      isNotesEnabled: true,
      isAboutVisible: false,
      workspaceCapture: null,
      ungroupedModels: [],
      accessToken: '',
    })
    useAuth0.mockReturnValue({getAccessTokenSilently: jest.fn(() => Promise.resolve('popup-token'))})
  })

  afterEach(() => {
    // Unmount first, so restoring the store re-renders nothing.
    cleanup()
    useStore.setState(initial, true)
  })


  it('mounts what RootLandscape mounted that features depend on', () => {
    const {getByTestId} = render(<ShareMock><PageAndMounts/></ShareMock>)
    for (const id of [
      'MockDebugDock', 'MockWalkSession', 'MockAlertDialogAndSnackbar', 'MockLoadingBackdrop', 'MockViewTools',
    ]) {
      expect(getByTestId(id)).toBeInTheDocument()
    }
  })

  // Follow-up X (#2552): Unpin hands the tree back to the dropdown, as an
  // unpinned Properties is its dropdown again.
  it('hands an unpinned tree back to the dropdown, open in tree mode, and never the pin itself in the URL', () => {
    useStore.setState({isNavTreeEnabled: true, isNavTreeVisible: false})
    render(<ShareMock><PageAndMounts/></ShareMock>)
    act(() => {
      useStore.getState().openPanel('tree')
      useStore.getState().pinPanel('tree')
    })
    expect(useStore.getState().openPanels).toEqual(['tree'])
    expect(useStore.getState().isNavTreeVisible).toBe(false)
    expect(window.location.hash).toBe('')
    act(() => useStore.getState().unpinPanel('tree'))
    expect(useStore.getState().openPanels).toEqual([])
    expect(useStore.getState().isNavTreeVisible).toBe(true)
  })

  it('leaves the tree\'s pin alone on a phone', () => {
    mockIsMobile.mockReturnValue(true)
    useStore.setState({isNavTreeEnabled: true, isNavTreeVisible: false, openPanels: ['tree'], pinnedPanels: []})
    render(<ShareMock><PageAndMounts/></ShareMock>)
    expect(useStore.getState().openPanels).toEqual(['tree'])
    expect(useStore.getState().isNavTreeVisible).toBe(false)
  })

  // Follow-up AG (#2595): the phone's load report sheet is for the report
  // on screen.
  describe('load report sheet', () => {
    beforeEach(() => {
      useStore.setState({loadReportLines: ['Total: 1s'], currentLoadLine: null, openPanels: [], pinnedPanels: []})
    })

    it('stays open on a phone while there is a report, and closes as a load starts', () => {
      mockIsMobile.mockReturnValue(true)
      render(<ShareMock><PageAndMounts/></ShareMock>)
      act(() => useStore.getState().openPanel('loadReport', true))
      expect(useStore.getState().openPanels).toEqual(['loadReport'])
      act(() => useStore.setState({currentLoadLine: 'Parsing...'}))
      expect(useStore.getState().openPanels).toEqual([])
    })

    it('is closed by a desktop, whose report is the format chip\'s card', () => {
      useStore.setState({openPanels: ['loadReport']})
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(useStore.getState().openPanels).toEqual([])
    })
  })

  it('mounts CameraControl, and MarkerControl with OperationsGroup\'s props once the model is ready', () => {
    const {getByTestId} = render(<ShareMock><PageAndMounts/></ShareMock>)
    expect(getByTestId('MockCameraControl')).toBeInTheDocument()
    expect(getByTestId('MockMarkerControl')).toBeInTheDocument()
    expect(mockMarkerControl).toHaveBeenLastCalledWith(expect.objectContaining({
      context,
      postProcessor,
      oppositeObjects: [model],
    }))
  })

  it('holds MarkerControl back while the model loads', () => {
    useStore.setState({isModelReady: false})
    const {getByTestId, queryByTestId} = render(<ShareMock><PageAndMounts/></ShareMock>)
    expect(queryByTestId('MockMarkerControl')).toBeNull()
    expect(getByTestId('MockCameraControl')).toBeInTheDocument()
  })

  it('runs the notes sync once, through the page\'s PanelHashes, only while Notes is enabled', () => {
    const first = render(<ShareMock><PageAndMounts/></ShareMock>)
    expect(mockUseNotesSync).toHaveBeenLastCalledWith(true)
    first.unmount()

    mockUseNotesSync.mockClear()
    useStore.setState({isNotesEnabled: false})
    render(<ShareMock><PageAndMounts/></ShareMock>)
    expect(mockUseNotesSync).toHaveBeenLastCalledWith(false)
  })

  it('does not run the notes sync itself: ShellMounts alone leaves it to the page', () => {
    render(<ShareMock><ShellMounts/></ShareMock>)
    expect(mockUseNotesSync).not.toHaveBeenCalled()
  })

  it('shows About while the store says so, and a first-timer\'s close marks the visit and opens Notes', () => {
    useStore.setState({isAboutVisible: true, isNotesVisible: false})
    const isFirstSpy = jest.spyOn(FirstTime, 'isFirst').mockReturnValue(true)
    const setVisitedSpy = jest.spyOn(FirstTime, 'setVisited').mockImplementation(() => {})
    try {
      render(<ShareMock><PageAndMounts/></ShareMock>)
      const {isDialogDisplayed, onClose} = mockAboutDialog.mock.calls.at(-1)[0]
      expect(isDialogDisplayed).toBe(true)
      act(() => onClose())
      expect(setVisitedSpy).toHaveBeenCalled()
      expect(useStore.getState().isAboutVisible).toBe(false)
      expect(useStore.getState().isNotesVisible).toBe(true)
    } finally {
      isFirstSpy.mockRestore()
      setVisitedSpy.mockRestore()
    }
  })

  it('keeps the `about` hash with About, as AboutControl did', () => {
    render(<ShareMock><PageAndMounts/></ShareMock>)
    expect(window.location.hash).not.toMatch(/about:/)
    act(() => useStore.getState().setIsAboutVisible(true))
    expect(mockAboutDialog.mock.calls.at(-1)[0].isDialogDisplayed).toBe(true)
    expect(window.location.hash).toMatch(/[#;]about:/)
    act(() => useStore.getState().setIsAboutVisible(false))
    expect(window.location.hash).not.toMatch(/about:/)
  })

  // Slice 6: the Bldrs menu's Help and Shortcuts (D7) only flip flags; the
  // dialogs are here, so they open with the Sessions drawer closed.
  it('shows Help while the store says so, and keeps the `help` hash with it', () => {
    useStore.setState({isHelpVisible: false})
    render(<ShareMock><PageAndMounts/></ShareMock>)
    expect(screen.queryByText('Multi-select')).toBeNull()
    act(() => useStore.getState().setIsHelpVisible(true))
    expect(screen.getByText('Multi-select')).toBeInTheDocument()
    expect(window.location.hash).toMatch(/[#;]help:/)
    act(() => useStore.getState().setIsHelpVisible(false))
    expect(window.location.hash).not.toMatch(/help:/)
  })

  it('leaves the help tooltips alone, which only TooltipIconButtons show', () => {
    useStore.setState({isHelpVisible: true, isHelpTooltipsVisible: false})
    render(<ShareMock><PageAndMounts/></ShareMock>)
    expect(useStore.getState().isHelpTooltipsVisible).toBe(false)
  })

  it('shows Shortcuts while the store says so', () => {
    useStore.setState({isShortcutsVisible: false})
    render(<ShareMock><PageAndMounts/></ShareMock>)
    expect(screen.queryByText('To move the camera:')).toBeNull()
    act(() => useStore.getState().setIsShortcutsVisible(true))
    expect(screen.getByText('To move the camera:')).toBeInTheDocument()
  })

  // Since slice 3 TopBar2 mounts ProfileControl, which runs the refreshAuth
  // listener itself; a second one here would take the token twice per
  // popup sign-in (TopBar2.test.jsx has the one that does take it).
  it('leaves a popup sign-in\'s `refreshAuth` to ProfileControl', async () => {
    const getAccessTokenSilently = jest.fn(() => Promise.resolve('popup-token'))
    useAuth0.mockReturnValue({getAccessTokenSilently})
    render(<ShareMock><PageAndMounts/></ShareMock>)
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {key: 'refreshAuth', newValue: 'true'}))
    })
    // A listener would have called the SDK synchronously, in the handler.
    await Promise.resolve()
    expect(getAccessTokenSilently).not.toHaveBeenCalled()
    expect(useStore.getState().accessToken).toBe('')
  })

  // Under shell2 ProjectsDrawer isn't mounted, and its effect is the only
  // thing that records an opened model. The Sessions drawer lists what it
  // records but is unmounted while closed, so the recorder stays here.
  it('records the opened model in the workspace', () => {
    render(<ShareMock initialEntries={['/share/v/gh/org/repo/main/a.ifc']}><ShellMounts/></ShareMock>)
    expect(useStore.getState().ungroupedModels).toEqual([
      expect.objectContaining({path: '/share/v/gh/org/repo/main/a.ifc'}),
    ])
  })

  // Slice 3: PropertiesControl's `p` hash, and where Properties shows.
  describe('Properties', () => {
    beforeEach(() => {
      useStore.setState({isPropertiesEnabled: true, isPropertiesVisible: false, openPanels: [], pinnedPanels: []})
    })


    it('keeps the `p` hash in step with Properties, as PropertiesControl did', () => {
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(window.location.hash).not.toMatch(/p:/)
      act(() => useStore.getState().setIsPropertiesVisible(true))
      expect(window.location.hash).toMatch(/[#;]p:/)
      act(() => useStore.getState().setIsPropertiesVisible(false))
      expect(window.location.hash).not.toMatch(/p:/)
    })

    it('on a desktop holds Properties in the host only while pinned, and the dropdown has it otherwise', () => {
      useStore.setState({isPropertiesVisible: true})
      render(<ShareMock><PageAndMounts/></ShareMock>)
      // Opening it does not put it in the host: the dropdown shows it.
      expect(useStore.getState().openPanels).toEqual([])

      act(() => {
        useStore.getState().openPanel('properties')
        useStore.getState().pinPanel('properties')
      })
      expect(useStore.getState().openPanels).toEqual(['properties'])

      // Unpinned, it leaves the host and Properties stays open: the
      // dropdown again.
      act(() => useStore.getState().unpinPanel('properties'))
      expect(useStore.getState().openPanels).toEqual([])
      expect(useStore.getState().isPropertiesVisible).toBe(true)

      // Closed while pinned, it leaves the host too.
      act(() => {
        useStore.getState().openPanel('properties')
        useStore.getState().pinPanel('properties')
      })
      act(() => useStore.getState().setIsPropertiesVisible(false))
      expect(useStore.getState().openPanels).toEqual([])
    })

    it('on a phone is a sheet, kept in step both ways', () => {
      mockIsMobile.mockReturnValue(true)
      render(<ShareMock><PageAndMounts/></ShareMock>)
      act(() => useStore.getState().setIsPropertiesVisible(true))
      expect(useStore.getState().openPanels).toEqual(['properties'])
      act(() => useStore.getState().closePanel('properties'))
      expect(useStore.getState().isPropertiesVisible).toBe(false)
    })

    it('is not synced while Properties is disabled', () => {
      useStore.setState({isPropertiesEnabled: false, isPropertiesVisible: true})
      mockIsMobile.mockReturnValue(true)
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(useStore.getState().openPanels).toEqual([])
      expect(window.location.hash).not.toMatch(/p:/)
    })
  })

  // The Open dialog's mount: ShareControl's and the alert's "Open" actions
  // set `isOpenModelVisible`, and only this renders the dialog.
  describe('Open dialog', () => {
    it('shows the Open dialog when the store says so, and keeps the `open` hash with it', () => {
      useStore.setState({isOpenEnabled: true, isOpenModelVisible: false})
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(screen.queryByTestId('dialog-open-model-tabs-stack')).toBeNull()
      act(() => useStore.getState().setIsOpenModelVisible(true))
      expect(screen.getByTestId('dialog-open-model-tabs-stack')).toBeInTheDocument()
      expect(window.location.hash).toMatch(/[#;]open:/)
      act(() => useStore.getState().setIsOpenModelVisible(false))
      expect(window.location.hash).not.toMatch(/open:/)
    })

    it('is not mounted where OpenModelControl would not be (isOpenEnabled off)', () => {
      useStore.setState({isOpenEnabled: false, isOpenModelVisible: true})
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(screen.queryByTestId('dialog-open-model-tabs-stack')).toBeNull()
    })
  })


  // Follow-up AJ (#2598): the old shell's Save dialog, without its button.
  // Its entry points only set the store.
  describe('Save dialog', () => {
    it('shows the Save dialog when the store says so, on the tab asked for', () => {
      useStore.setState({isOpenEnabled: true, isSaveModelVisible: false, saveModelTab: null})
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(screen.queryByTestId('button-close-dialog-save')).toBeNull()
      expect(screen.queryByTestId('control-button-save')).toBeNull()
      act(() => useStore.getState().openSaveModel('github'))
      expect(screen.getByTestId('button-close-dialog-save')).toBeInTheDocument()
      expect(screen.getByTestId('tab-github')).toHaveAttribute('aria-selected', 'true')
    })

    it('is not mounted where SaveModelControl would not be (isOpenEnabled off)', () => {
      useStore.setState({isOpenEnabled: false, isSaveModelVisible: true})
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(screen.queryByTestId('button-close-dialog-save')).toBeNull()
    })
  })


  // Slice 3: VersionsControl's `v` hash, and the Versions panel.
  describe('Versions', () => {
    beforeEach(() => {
      useStore.setState({
        isVersionsEnabled: true,
        isVersionsVisible: false,
        openPanels: [],
        modelPath: {kind: 'provider', provider: 'github', org: 'o', repo: 'r', branch: 'main', filepath: '/a.ifc'},
      })
    })


    it('opens the Versions panel and keeps the `v` hash with its flag, as VersionsControl did', () => {
      render(<ShareMock><PageAndMounts/></ShareMock>)
      act(() => useStore.getState().setIsVersionsVisible(true))
      expect(useStore.getState().openPanels).toEqual(['versions'])
      expect(window.location.hash).toMatch(/[#;]v:/)
      // The host's Close turns the flag off, and the hash follows.
      act(() => useStore.getState().closePanel('versions'))
      expect(useStore.getState().isVersionsVisible).toBe(false)
      expect(window.location.hash).not.toMatch(/v:/)
    })

    it('is not synced while Versions is disabled (not a GitHub model)', () => {
      useStore.setState({isVersionsEnabled: false, isVersionsVisible: true})
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(useStore.getState().openPanels).toEqual([])
    })

    it('leaves openPanels alone for a model with no Versions panel (no repo), but keeps the hash', () => {
      useStore.setState({
        isNotesEnabled: false,
        isVersionsVisible: true,
        openPanels: ['notes'],
        modelPath: {kind: 'file', filepath: '/index.ifc'},
      })
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(useStore.getState().openPanels).toEqual(['notes'])
      expect(window.location.hash).toMatch(/[#;]v:/)
    })

    it('opens the panel for a GitHub model', () => {
      useStore.setState({isVersionsVisible: true})
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(useStore.getState().openPanels).toEqual(['versions'])
    })
  })


  // Slice 5: SearchControl's `s` hash and NavTreeControl's `n` hash, kept
  // here because the path dropdown is drawn only while open.
  describe('the path dropdown\'s hashes', () => {
    beforeEach(() => {
      useStore.setState({
        isSearchEnabled: true, isNavTreeEnabled: true, isSearchBarVisible: false, isNavTreeVisible: false,
      })
    })


    it('keeps the `s` hash with the results and the `n` hash with the tree, as their controls did', () => {
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(window.location.hash).not.toMatch(/[#;][sn]:/)
      act(() => useStore.getState().setIsSearchBarVisible(true))
      expect(window.location.hash).toMatch(/[#;]s:/)
      act(() => {
        useStore.getState().setIsSearchBarVisible(false)
        useStore.getState().setIsNavTreeVisible(true)
      })
      expect(window.location.hash).not.toMatch(/[#;]s:/)
      expect(window.location.hash).toMatch(/[#;]n:/)
      act(() => useStore.getState().setIsNavTreeVisible(false))
      expect(window.location.hash).not.toMatch(/[#;][sn]:/)
    })

    it('writes neither while its feature is disabled, as the old shell mounts neither control then', () => {
      useStore.setState({
        isSearchEnabled: false, isNavTreeEnabled: false, isSearchBarVisible: true, isNavTreeVisible: true,
      })
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(window.location.hash).not.toMatch(/[#;][sn]:/)
    })
  })


  // Slice 8: Apps' always-mounted part, under the Apps kill switch.
  describe('Apps', () => {
    const app = {appName: 'ExampleApp', action: '/widgets/event-logger.html', icon: '/icons/LogoB.svg'}


    it('keeps the `apps` hash with Apps and every running app\'s frame, with no drawer drawn', () => {
      useStore.setState({isAppsEnabled: true, isAppsVisible: false, runningApps: [app], selectedApp: app})
      render(<ShareMock><PageAndMounts/></ShareMock>)
      // No view shows the app here, so its frame is mounted and hidden.
      expect(screen.getByTestId('AppFrame-ExampleApp')).toHaveAttribute('data-shown', 'false')
      expect(screen.getByTestId('AppFrame-ExampleApp').querySelector('iframe')).not.toBeNull()
      expect(window.location.hash).not.toMatch(/apps:/)
      act(() => useStore.getState().setIsAppsVisible(true))
      expect(window.location.hash).toMatch(/[#;]apps:/)
      act(() => useStore.getState().setIsAppsVisible(false))
      expect(window.location.hash).not.toMatch(/apps:/)
    })

    it('mounts none of it while Apps is disabled, a link\'s `#apps:` included', () => {
      useStore.setState({isAppsEnabled: false, isAppsVisible: true, runningApps: [app], selectedApp: app})
      render(<ShareMock><PageAndMounts/></ShareMock>)
      expect(screen.queryByTestId('AppFrames')).toBeNull()
      expect(window.location.hash).not.toMatch(/apps:/)
    })
  })
})
