import {appToOpenFromHash, hashedAppName, shouldLoadToolbenchApps} from './toolbenchTriggers'


const BASE = {isAppsEnabled: true, isAppsVisible: false, hashedAppName: null, pinnedAppNames: []}


describe('Apps/toolbenchTriggers', () => {
  describe('hashedAppName', () => {
    it('reads the name a link carries', () => {
      expect(hashedAppName('apps:Xenobot')).toBe('Xenobot')
      expect(hashedAppName('apps:My%20App')).toBe('My App')
    })

    it('is null for a bare apps: term or none', () => {
      expect(hashedAppName('apps:')).toBeNull()
      expect(hashedAppName(undefined)).toBeNull()
    })

    it('keeps a name that is not valid percent-encoding', () => {
      expect(hashedAppName('apps:100%')).toBe('100%')
    })
  })

  describe('shouldLoadToolbenchApps', () => {
    it('does not load on a plain page', () => {
      expect(shouldLoadToolbenchApps(BASE)).toBe(false)
    })

    it('loads when the Apps UI is open', () => {
      expect(shouldLoadToolbenchApps({...BASE, isAppsVisible: true})).toBe(true)
    })

    it('loads for a link naming an app that is not a built-in', () => {
      expect(shouldLoadToolbenchApps({...BASE, hashedAppName: 'Xenobot'})).toBe(true)
    })

    it('does not load for a link naming a built-in', () => {
      expect(shouldLoadToolbenchApps({...BASE, hashedAppName: 'ExampleApp'})).toBe(false)
    })

    it('loads when a toolbench app is pinned', () => {
      expect(shouldLoadToolbenchApps({...BASE, pinnedAppNames: ['ExampleApp', 'Xenobot']})).toBe(true)
    })

    it('does not load when only built-ins are pinned', () => {
      expect(shouldLoadToolbenchApps({...BASE, pinnedAppNames: ['ExampleApp']})).toBe(false)
    })

    it('never loads while Apps is disabled', () => {
      expect(shouldLoadToolbenchApps({...BASE, isAppsEnabled: false, isAppsVisible: true, pinnedAppNames: ['Xenobot']})).toBe(false)
    })
  })

  describe('appToOpenFromHash', () => {
    const apps = [{appName: 'ExampleApp'}, {appName: 'Xenobot'}]

    it('finds the named app once it is listed', () => {
      expect(appToOpenFromHash('Xenobot', apps)).toBe(apps[1])
    })

    it('waits (null) while the app is not listed yet, and without a name', () => {
      expect(appToOpenFromHash('Xenobot', [apps[0]])).toBeNull()
      expect(appToOpenFromHash(null, apps)).toBeNull()
    })
  })
})
