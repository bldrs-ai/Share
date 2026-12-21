import useStore from '../../store/useStore'
import AppsRegistry from './AppsRegistry.json'
import {backToApps, closeApps, openApp, openAppInNewTab, reloadApp, stopApp, toggleAppPin} from './appsActions'


const [APP, OTHER] = AppsRegistry


describe('Apps/appsActions', () => {
  let initial

  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    localStorage.clear()
    useStore.setState({isAppsVisible: false, selectedApp: null, runningApps: [], pinnedAppNames: [], appReloads: {}})
  })

  afterEach(() => {
    useStore.setState(initial, true)
  })


  it('openApp shows Apps on the app and starts it once', () => {
    openApp(APP)
    openApp(APP)
    const state = useStore.getState()
    expect(state.isAppsVisible).toBe(true)
    expect(state.selectedApp).toBe(APP)
    expect(state.runningApps).toEqual([APP])
  })

  it('backToApps returns to the listing and leaves the app running; closeApps keeps both', () => {
    openApp(APP)
    backToApps()
    expect(useStore.getState()).toMatchObject({selectedApp: null, isAppsVisible: true, runningApps: [APP]})
    openApp(OTHER)
    closeApps()
    expect(useStore.getState()).toMatchObject({selectedApp: OTHER, isAppsVisible: false, runningApps: [APP, OTHER]})
  })

  it('stopApp ends the app, and returns to the listing only if it was the one showing', () => {
    openApp(APP)
    openApp(OTHER)
    stopApp(APP.appName)
    expect(useStore.getState()).toMatchObject({selectedApp: OTHER, runningApps: [OTHER]})
    stopApp(OTHER.appName)
    expect(useStore.getState()).toMatchObject({selectedApp: null, runningApps: []})
  })

  it('toggleAppPin pins and unpins, and keeps the pins for the next page', () => {
    toggleAppPin(APP.appName)
    expect(useStore.getState().pinnedAppNames).toEqual([APP.appName])
    expect(JSON.parse(localStorage.getItem('bldrs:apps-pinned'))).toEqual([APP.appName])
    toggleAppPin(APP.appName)
    expect(useStore.getState().pinnedAppNames).toEqual([])
    expect(JSON.parse(localStorage.getItem('bldrs:apps-pinned'))).toEqual([])
  })

  it('reloadApp counts a reload for that app only', () => {
    reloadApp(APP.appName)
    reloadApp(APP.appName)
    expect(useStore.getState().appReloads).toEqual({[APP.appName]: 2})
  })

  it('openAppInNewTab opens the app\'s own page, resolved against the viewer\'s', () => {
    const open = jest.spyOn(window, 'open').mockImplementation(() => null)
    openAppInNewTab(APP)
    expect(open).toHaveBeenCalledWith(new URL(APP.action, window.location.href).href, '_blank', 'noopener')
    open.mockRestore()
  })
})
