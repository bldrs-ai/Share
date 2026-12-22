import createStore from 'zustand/vanilla'
import {APP_STATE_MAX_CHARS} from '../Components/Apps/appsLink'
import createAppsSlice from './AppsSlice'


/** @return {object} vanilla store containing only AppsSlice */
function makeStore() {
  return createStore((set, get) => createAppsSlice(set, get))
}


describe('store/AppsSlice', () => {
  describe('default state', () => {
    // TODO: isAppsEnabled is pulled directly from process.env.APPS_IS_ENABLED
    // at module load time without any parsing — strings like 'false' would
    // read as truthy. Refactor target: coerce to a real boolean (and do it
    // once, in a central env-var loader).
    it('exposes isAppsEnabled from process.env.APPS_IS_ENABLED', () => {
      expect(makeStore().getState()).toHaveProperty('isAppsEnabled')
    })

    it('starts with the apps panel hidden and no selected app', () => {
      const state = makeStore().getState()
      expect(state.isAppsVisible).toBe(false)
      expect(state.selectedApp).toBeNull()
    })
  })


  describe('a link to an app', () => {
    afterEach(() => {
      window.location.hash = ''
    })

    it('starts open on the app the link names, and running it', () => {
      window.location.hash = 'apps:railing'
      const state = makeStore().getState()
      expect(state.isAppsVisible).toBe(true)
      expect(state.selectedApp?.appName).toBe('Railing')
      expect(state.runningApps).toEqual([state.selectedApp])
    })

    it('starts with every app the link lists running, each in its state', () => {
      window.location.hash = 'c:1,2,3;apps:railing~a%3D6.5%2Cu%3D9,events~hello,nothing-by-this-name~x'
      const state = makeStore().getState()
      expect(state.selectedApp?.appName).toBe('Railing')
      expect(state.runningApps.map((app) => app.id)).toEqual(['railing', 'events'])
      expect(state.appStates).toEqual({Railing: 'a=6.5,u=9', [state.runningApps[1].appName]: 'hello'})
    })

    it('starts on the listing with the apps a link lists behind it', () => {
      window.location.hash = 'apps:,events'
      const state = makeStore().getState()
      expect(state.selectedApp).toBeNull()
      expect(state.runningApps.map((app) => app.id)).toEqual(['events'])
    })

    it('ignores a state longer than an app may report', () => {
      window.location.hash = `apps:railing~${'x'.repeat(APP_STATE_MAX_CHARS + 1)}`
      const state = makeStore().getState()
      expect(state.selectedApp?.appName).toBe('Railing')
      expect(state.appStates).toEqual({})
    })

    it.each(['apps:', 'apps:nothing-by-this-name', 'apps:bldrs-ai/aec-tools/railing'])(
      'starts on the listing for %s',
      (hash) => {
        window.location.hash = hash
        const state = makeStore().getState()
        expect(state.isAppsVisible).toBe(true)
        expect(state.selectedApp).toBeNull()
        expect(state.runningApps).toEqual([])
      })
  })


  // #1993: the workspace Apps bar docks apps opened this session and
  // apps the user pinned.
  describe('running and pinned apps', () => {
    beforeEach(() => localStorage.clear())

    it('marks a selected app running, once, and keeps it after deselecting', () => {
      const store = makeStore()
      const app = {appName: 'Calc'}
      store.getState().setSelectedApp(app)
      store.getState().setSelectedApp(app)
      store.getState().setSelectedApp(null)
      expect(store.getState().runningApps).toEqual([app])
    })

    it('closes a running app, returning the drawer to the listing if it was showing', () => {
      const store = makeStore()
      store.getState().setSelectedApp({appName: 'Calc'})
      store.getState().closeRunningApp('Calc')
      expect(store.getState().runningApps).toEqual([])
      expect(store.getState().selectedApp).toBeNull()
    })

    it('keeps an app\'s state until the app is stopped', () => {
      const store = makeStore()
      store.getState().setSelectedApp({appName: 'Calc'})
      store.getState().setAppState('Calc', 'x=1')
      expect(store.getState().appStates).toEqual({Calc: 'x=1'})
      // The same state again is not a change: no new object for a selector.
      const held = store.getState().appStates
      store.getState().setAppState('Calc', 'x=1')
      expect(store.getState().appStates).toBe(held)
      store.getState().setSelectedApp(null)
      expect(store.getState().appStates).toEqual({Calc: 'x=1'})
      store.getState().closeRunningApp('Calc')
      expect(store.getState().appStates).toEqual({})
    })

    // The model on screen is made from that state, and its link has to make
    // it again (codex on #2667, round 3).
    it('a stopped app keeps its state while its live model shows, and loses it off that model', () => {
      const store = makeStore()
      const railing = {appName: 'Railing', id: 'railing'}
      store.setState({modelPath: {kind: 'file', isAppModel: true, appId: 'railing'}})
      store.getState().setSelectedApp(railing)
      store.getState().setAppState('Railing', 'up=14')
      store.getState().closeRunningApp('Railing')
      expect(store.getState().runningApps).toEqual([])
      expect(store.getState().appStates).toEqual({Railing: 'up=14'})

      store.setState({modelPath: {kind: 'file', filepath: 'index.ifc'}})
      store.getState().closeRunningApp('Railing')
      expect(store.getState().appStates).toEqual({})
    })

    it('an empty state is no state', () => {
      const store = makeStore()
      store.getState().setAppState('Calc', 'x=1')
      store.getState().setAppState('Calc', '')
      expect(store.getState().appStates).toEqual({})
    })

    it('toggles a pin and persists it for the next load', () => {
      const store = makeStore()
      store.getState().togglePinnedApp('Calc')
      expect(store.getState().pinnedAppNames).toEqual(['Calc'])
      expect(makeStore().getState().pinnedAppNames).toEqual(['Calc'])
      store.getState().togglePinnedApp('Calc')
      expect(makeStore().getState().pinnedAppNames).toEqual([])
    })
  })


  describe('setters', () => {
    it('setIsAppsVisible sets visibility', () => {
      const store = makeStore()
      store.getState().setIsAppsVisible(true)
      expect(store.getState().isAppsVisible).toBe(true)
    })

    it('setSelectedApp stores the app descriptor', () => {
      const store = makeStore()
      const app = {id: 'app-1', name: 'Test App'}
      store.getState().setSelectedApp(app)
      expect(store.getState().selectedApp).toBe(app)
    })

    it('setSelectedApp can clear to null', () => {
      const store = makeStore()
      store.getState().setSelectedApp({id: 'app-1'})
      store.getState().setSelectedApp(null)
      expect(store.getState().selectedApp).toBeNull()
    })

    // TODO: there is no setIsAppsEnabled — the flag is immutable from
    // within the store. If feature-flag toggling is ever needed at runtime
    // (e.g. in tests), add a setter.
    it('does not expose a setIsAppsEnabled setter', () => {
      expect(makeStore().getState().setIsAppsEnabled).toBeUndefined()
    })
  })
})
