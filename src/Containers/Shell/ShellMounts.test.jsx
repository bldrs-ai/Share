import React from 'react'
import {act, cleanup, render, waitFor} from '@testing-library/react'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import ShareMock from '../../ShareMock'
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
const mockUseNotesSync = jest.fn(() => ({isNotesVisible: false, setIsNotesVisible: () => {}}))
jest.mock('../../Components/Notes/useNotesSync', () => ({
  __esModule: true, default: () => mockUseNotesSync(),
}))
const mockAboutDialog = jest.fn(() => <div data-testid='MockAboutDialog'/>)
jest.mock('../../Components/About/AboutDialog', () => ({
  __esModule: true, default: (props) => mockAboutDialog(props),
}))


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
    const {getByTestId} = render(<ShareMock><ShellMounts/></ShareMock>)
    for (const id of ['MockDebugDock', 'MockWalkSession', 'MockAlertDialogAndSnackbar', 'MockLoadingBackdrop']) {
      expect(getByTestId(id)).toBeInTheDocument()
    }
  })

  it('mounts CameraControl, and MarkerControl with OperationsGroup\'s props once the model is ready', () => {
    const {getByTestId} = render(<ShareMock><ShellMounts/></ShareMock>)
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
    const {getByTestId, queryByTestId} = render(<ShareMock><ShellMounts/></ShareMock>)
    expect(queryByTestId('MockMarkerControl')).toBeNull()
    expect(getByTestId('MockCameraControl')).toBeInTheDocument()
  })

  it('runs the notes sync only while Notes is enabled, as OperationsGroup mounts NotesControl', () => {
    const first = render(<ShareMock><ShellMounts/></ShareMock>)
    expect(mockUseNotesSync).toHaveBeenCalled()
    first.unmount()

    mockUseNotesSync.mockClear()
    useStore.setState({isNotesEnabled: false})
    render(<ShareMock><ShellMounts/></ShareMock>)
    expect(mockUseNotesSync).not.toHaveBeenCalled()
  })

  it('shows About while the store says so, and a first-timer\'s close marks the visit and opens Notes', () => {
    useStore.setState({isAboutVisible: true, isNotesVisible: false})
    const isFirstSpy = jest.spyOn(FirstTime, 'isFirst').mockReturnValue(true)
    const setVisitedSpy = jest.spyOn(FirstTime, 'setVisited').mockImplementation(() => {})
    try {
      render(<ShareMock><ShellMounts/></ShareMock>)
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

  // Under shell2 ProfileControl isn't mounted, and its listener is the
  // only thing that finishes a popup sign-in.
  it('takes a popup sign-in\'s token when `refreshAuth` is set', async () => {
    const getAccessTokenSilently = jest.fn(() => Promise.resolve('popup-token'))
    useAuth0.mockReturnValue({getAccessTokenSilently})
    render(<ShareMock><ShellMounts/></ShareMock>)
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {key: 'refreshAuth', newValue: 'true'}))
    })
    await waitFor(() => expect(useStore.getState().accessToken).toBe('popup-token'))
    expect(getAccessTokenSilently).toHaveBeenCalled()
  })

  // Under shell2 ProjectsDrawer isn't mounted, and its effect is the only
  // thing that records an opened model.
  it('records the opened model in the workspace', () => {
    render(<ShareMock initialEntries={['/share/v/gh/org/repo/main/a.ifc']}><ShellMounts/></ShareMock>)
    expect(useStore.getState().ungroupedModels).toEqual([
      expect.objectContaining({path: '/share/v/gh/org/repo/main/a.ifc'}),
    ])
  })
})
