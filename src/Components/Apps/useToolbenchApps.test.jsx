import {act, cleanup, renderHook, waitFor} from '@testing-library/react'
import useStore from '../../store/useStore'
import useToolbenchApps from './useToolbenchApps'


const HTTP_OK = 200
const XENOBOT = {id: 'xenobot', name: 'Xenobot', description: 'd', entry: 'index.html', bridge: 1, permissions: []}
const APPS_URL = 'https://bldrs-ai.github.io/bio-tools/apps.json'


describe('Apps/useToolbenchApps (lazy fetch)', () => {
  let fetchMock

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ok: true, status: HTTP_OK, json: () => Promise.resolve([XENOBOT])})
    global.fetch = fetchMock
    window.history.replaceState(null, '', '/')
    useStore.setState({
      isAppsEnabled: true, isAppsVisible: false, pinnedAppNames: [], selectedApp: null, runningApps: [],
      toolbenchApps: [], toolbenchStatus: 'idle', pendingAppLinks: [],
    })
  })

  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
  })

  it('makes no request on a plain page load', async () => {
    renderHook(() => useToolbenchApps())
    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('makes one request when Apps opens, and one in total across reopens', async () => {
    renderHook(() => useToolbenchApps())
    for (let i = 0; i < 3; i++) {
      act(() => useStore.getState().setIsAppsVisible(true))
      await waitFor(() => expect(useStore.getState().toolbenchStatus).toBe('loaded'))
      act(() => useStore.getState().setIsAppsVisible(false))
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(APPS_URL)
    expect(useStore.getState().toolbenchApps.map((a) => a.appName)).toEqual(['Xenobot'])
  })

  it('makes one request for a cold link to a toolbench app, and opens the app', async () => {
    // What AppsSlice keeps of `#apps:Xenobot~zoom` at the page's start.
    useStore.setState({pendingAppLinks: [{name: 'xenobot', state: 'zoom=2', isOpen: true}], appStates: {}})
    renderHook(() => useToolbenchApps())
    await waitFor(() => expect(useStore.getState().selectedApp?.appName).toBe('Xenobot'))
    expect(useStore.getState().appStates).toEqual({Xenobot: 'zoom=2'})
    expect(useStore.getState().pendingAppLinks).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not open a link\'s app over one the user picked while the list loaded', () => {
    useStore.setState({pendingAppLinks: [{name: 'xenobot', state: '', isOpen: true}]})
    const picked = {appName: 'ExampleApp', id: 'events'}
    useStore.getState().setSelectedApp(picked)
    useStore.getState().setToolbenchApps([{appName: 'Xenobot', id: 'xenobot'}])
    expect(useStore.getState().selectedApp).toBe(picked)
    expect(useStore.getState().runningApps.map((app) => app.appName)).toEqual(['ExampleApp', 'Xenobot'])
  })

  it('makes one request when a toolbench app is pinned', async () => {
    useStore.setState({pinnedAppNames: ['Xenobot']})
    renderHook(() => useToolbenchApps())
    await waitFor(() => expect(useStore.getState().toolbenchStatus).toBe('loaded'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('makes no request when only built-ins are pinned', async () => {
    useStore.setState({pinnedAppNames: ['ExampleApp']})
    renderHook(() => useToolbenchApps())
    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('drops a link\'s waiting app when no toolbench answers', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    fetchMock.mockRejectedValue(new Error('offline'))
    useStore.setState({pendingAppLinks: [{name: 'not-an-app', state: '', isOpen: true}]})
    renderHook(() => useToolbenchApps())
    await waitFor(() => expect(useStore.getState().toolbenchStatus).toBe('failed'))
    expect(useStore.getState().pendingAppLinks).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('drops an unreachable toolbench quietly and retries on the next open', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    renderHook(() => useToolbenchApps())
    act(() => useStore.getState().setIsAppsVisible(true))
    await waitFor(() => expect(useStore.getState().toolbenchStatus).toBe('failed'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    act(() => useStore.getState().setIsAppsVisible(false))
    act(() => useStore.getState().setIsAppsVisible(true))
    await waitFor(() => expect(useStore.getState().toolbenchStatus).toBe('loaded'))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })
})
