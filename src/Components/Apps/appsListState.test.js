import {
  appsHashStep,
  appsHashValue,
  dockedApps,
  findApp,
  hasPinnedApps,
  isAppsInLink,
  liveModelApp,
  isAppsRailShown,
  listedApps,
} from './appsListState'


const A = {appName: 'Alpha', id: 'alpha', description: 'first'}
const B = {appName: 'Beta', id: 'beta', description: 'second'}
const C = {appName: 'Gamma', description: 'no id'}
const REGISTRY = [A, B, C]
const state = (over) => ({
  isAppsEnabled: true, isAppsVisible: false, appsQuery: '', pinnedAppNames: [], runningApps: [], selectedApp: null,
  appStates: {}, ...over,
})
const names = (rows) => rows.map((row) => row.app.appName)


describe('Apps/appsListState', () => {
  describe('findApp', () => {
    it('finds a listed app by its id, whatever the case', () => {
      expect(findApp('beta', REGISTRY)).toBe(B)
      expect(findApp('BETA', REGISTRY)).toBe(B)
    })

    it('accepts the appName too, for an app with no id', () => {
      expect(findApp('gamma', REGISTRY)).toBe(C)
      expect(findApp('Alpha', REGISTRY)).toBe(A)
    })

    it('is null for nothing, an unknown name and a repo path', () => {
      expect(findApp(undefined, REGISTRY)).toBeNull()
      expect(findApp('', REGISTRY)).toBeNull()
      expect(findApp('delta', REGISTRY)).toBeNull()
      expect(findApp('bldrs-ai/aec-tools/beta', REGISTRY)).toBeNull()
    })

    it('gives every app of the shipped registry an id of its own, with no slash', () => {
      const AppsRegistry = jest.requireActual('./AppsRegistry.json')
      const ids = AppsRegistry.map((app) => app.id)
      expect(new Set(ids).size).toBe(AppsRegistry.length)
      for (const app of AppsRegistry) {
        expect(app.id).toMatch(/^[a-z0-9-]+$/)
        expect(findApp(app.id)).toBe(app)
      }
    })
  })


  describe('listedApps', () => {
    it('lists the registry in order, with nothing pinned or running', () => {
      expect(listedApps(state(), REGISTRY)).toEqual([
        {app: A, isPinned: false, isRunning: false},
        {app: B, isPinned: false, isRunning: false},
        {app: C, isPinned: false, isRunning: false},
      ])
    })

    it('puts pinned apps first, in the order they were pinned', () => {
      const rows = listedApps(state({pinnedAppNames: ['Gamma', 'Beta']}), REGISTRY)
      expect(names(rows)).toEqual(['Gamma', 'Beta', 'Alpha'])
      expect(rows.map((row) => row.isPinned)).toEqual([true, true, false])
    })

    it('marks running apps and filters by the search', () => {
      const rows = listedApps(state({appsQuery: 'second', runningApps: [B]}), REGISTRY)
      expect(rows).toEqual([{app: B, isPinned: false, isRunning: true}])
    })

    it('ignores a pin for an app the registry no longer lists', () => {
      expect(names(listedApps(state({pinnedAppNames: ['Gone', 'Beta']}), REGISTRY))).toEqual(['Beta', 'Alpha', 'Gamma'])
    })
  })


  describe('dockedApps and hasPinnedApps', () => {
    it('docks pinned apps, then running ones that aren\'t pinned', () => {
      const docked = dockedApps(state({pinnedAppNames: ['Beta'], runningApps: [A, B]}), REGISTRY)
      expect(docked).toEqual([{app: B, isPinned: true}, {app: A, isPinned: false}])
    })

    it('has pinned apps only for pins the registry lists', () => {
      expect(hasPinnedApps(state(), REGISTRY)).toBe(false)
      expect(hasPinnedApps(state({pinnedAppNames: ['Gone']}), REGISTRY)).toBe(false)
      expect(hasPinnedApps(state({pinnedAppNames: ['Gone', 'Alpha']}), REGISTRY)).toBe(true)
    })
  })


  describe('isAppsRailShown', () => {
    const PINNED = {pinnedAppNames: ['Railing']}
    const RUNNING = {runningApps: [{appName: 'Railing'}]}
    const desktop = {isMobile: false, isWorkspace: false}
    const workspace = {isMobile: false, isWorkspace: true}

    it('in the plain shell, for a pinned app and not for a running one', () => {
      expect(isAppsRailShown(state(), desktop)).toBe(false)
      expect(isAppsRailShown(state(RUNNING), desktop)).toBe(false)
      expect(isAppsRailShown(state(PINNED), desktop)).toBe(true)
    })

    it('under the workspace flag, for anything docked', () => {
      expect(isAppsRailShown(state(), workspace)).toBe(false)
      expect(isAppsRailShown(state(RUNNING), workspace)).toBe(true)
      expect(isAppsRailShown(state(PINNED), workspace)).toBe(true)
    })

    it('never on a phone, with the drawer open, or with Apps disabled', () => {
      expect(isAppsRailShown(state(PINNED), {isMobile: true, isWorkspace: true})).toBe(false)
      expect(isAppsRailShown(state({...PINNED, isAppsVisible: true}), workspace)).toBe(false)
      expect(isAppsRailShown(state({...PINNED, isAppsEnabled: false}), workspace)).toBe(false)
    })
  })


  describe('appsHashValue', () => {
    it('is the open app\'s id, its appName without one, and empty for the listing', () => {
      expect(appsHashValue(state({selectedApp: B, runningApps: [B]}))).toBe('beta')
      expect(appsHashValue(state({selectedApp: C, runningApps: [C]}))).toBe('Gamma')
      expect(appsHashValue(state())).toBe('')
    })

    it('lists the open app first, then the others running, each with its state', () => {
      const appStates = {Alpha: 'x=1', Beta: 'b'}
      expect(appsHashValue(state({selectedApp: B, runningApps: [A, B, C], appStates})))
        .toBe('beta~b,alpha~x=1,Gamma')
      // The listing, with apps running behind it.
      expect(appsHashValue(state({runningApps: [A, C], appStates}))).toBe(',alpha~x=1,Gamma')
    })
  })


  describe('a stopped app whose live model shows (codex on #2667, round 3)', () => {
    // The registry's own Events Logger: the model's route names an app by id.
    const EVENTS = findApp('events')
    const modelPath = {kind: 'file', isAppModel: true, appId: 'events'}
    const appStates = {[EVENTS.appName]: 'kept-200'}

    it('stays in the link with its state, behind what is open', () => {
      expect(liveModelApp(state({modelPath}))).toBe(EVENTS)
      expect(appsHashValue(state({modelPath, appStates}))).toBe(',events~kept-200')
      expect(appsHashValue(state({modelPath, appStates, selectedApp: B, runningApps: [B]}))).toBe('beta,events~kept-200')
    })

    it('is named once while it runs, and not at all off its model', () => {
      expect(appsHashValue(state({modelPath, appStates, selectedApp: EVENTS, runningApps: [EVENTS]}))).toBe('events~kept-200')
      expect(appsHashValue(state({modelPath, appStates, runningApps: [EVENTS]}))).toBe(',events~kept-200')
      expect(liveModelApp(state({modelPath: {kind: 'file', filepath: 'index.ifc'}}))).toBeNull()
      expect(appsHashValue(state({appStates}))).toBe('')
    })
  })


  describe('isAppsInLink', () => {
    it('follows Apps, and stays on an app\'s live model with Apps closed', () => {
      expect(isAppsInLink(state({isAppsVisible: true}))).toBe(true)
      expect(isAppsInLink(state({modelPath: {kind: 'file', filepath: 'index.ifc'}}))).toBe(false)
      // The model is made from the app's state, which only the term holds.
      expect(isAppsInLink(state({modelPath: {kind: 'file', isAppModel: true, appId: 'alpha'}}))).toBe(true)
    })
  })

  describe('appsHashStep', () => {
    it('changes with the open app only, not with a state or what else runs', () => {
      const open = state({selectedApp: B, runningApps: [B]})
      expect(appsHashStep(open)).toBe('beta')
      expect(appsHashStep({...open, runningApps: [A, B], appStates: {Beta: 'typed'}})).toBe('beta')
      expect(appsHashStep(state({runningApps: [A]}))).toBe('')
    })
  })
})


describe('Apps/appsListState with toolbench apps and a waiting link', () => {
  const XENOBOT = {appName: 'Xenobot', id: 'xenobot'}
  const base = {selectedApp: null, runningApps: [], appStates: {}, pendingAppLinks: []}

  it('lists, docks and pins a fetched toolbench app like a built-in', () => {
    const pinned = {toolbenchApps: [XENOBOT], appsQuery: '', pinnedAppNames: ['Xenobot'], runningApps: []}
    expect(listedApps(pinned)[0]).toEqual({app: XENOBOT, isPinned: true, isRunning: false})
    expect(dockedApps(pinned)).toEqual([{app: XENOBOT, isPinned: true}])
    expect(hasPinnedApps(pinned)).toBe(true)
    expect(hasPinnedApps({...pinned, toolbenchApps: []})).toBe(false)
  })

  // Or the page would rewrite `#apps:xenobot~z` to `#apps:` before the list
  // had a chance to arrive.
  it('keeps a waiting link in the value, and its resolution is no new step', () => {
    const waiting = {...base, pendingAppLinks: [{name: 'Xenobot', state: 'z=2', isOpen: true}]}
    expect(appsHashValue(waiting)).toBe('Xenobot~z=2')
    expect(appsHashStep(waiting)).toBe('xenobot')
    expect(appsHashStep({...base, selectedApp: XENOBOT})).toBe('xenobot')
    const behind = {...base, pendingAppLinks: [{name: 'xenobot', state: '', isOpen: false}]}
    expect(appsHashValue(behind)).toBe(',xenobot')
    expect(appsHashStep(behind)).toBe('')
  })
})
