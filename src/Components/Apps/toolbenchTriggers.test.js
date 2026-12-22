import {shouldLoadToolbenchApps} from './toolbenchTriggers'


const BASE = {isAppsEnabled: true, isAppsVisible: false, pendingAppLinks: [], pinnedAppNames: []}


describe('Apps/toolbenchTriggers', () => {
  describe('shouldLoadToolbenchApps', () => {
    it('does not load on a plain page', () => {
      expect(shouldLoadToolbenchApps(BASE)).toBe(false)
    })

    it('loads when the Apps UI is open', () => {
      expect(shouldLoadToolbenchApps({...BASE, isAppsVisible: true})).toBe(true)
    })

    it('loads for a link naming an app that is not a built-in', () => {
      const pendingAppLinks = [{name: 'Xenobot', state: '', isOpen: true}]
      expect(shouldLoadToolbenchApps({...BASE, pendingAppLinks})).toBe(true)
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
})
