import {isSessionsToggleShown, isTopBarAppsButtonShown} from './topBarButtons'


// Follow-up J (#2507): a drawer's button is not drawn while its drawer is open.
describe('topBarButtons', () => {
  describe('isSessionsToggleShown', () => {
    it('on a desktop, only while the drawer is closed', () => {
      expect(isSessionsToggleShown({isSessionsDrawerOpen: false}, false)).toBe(true)
      expect(isSessionsToggleShown({isSessionsDrawerOpen: true}, false)).toBe(false)
    })

    it('on a phone, always: the open drawer covers the bar', () => {
      expect(isSessionsToggleShown({isSessionsDrawerOpen: false}, true)).toBe(true)
      expect(isSessionsToggleShown({isSessionsDrawerOpen: true}, true)).toBe(true)
    })
  })

  describe('isTopBarAppsButtonShown', () => {
    const apps = (isAppsVisible, isAppsPinned, isAppsEnabled = true, pinnedAppNames = []) => (
      {isAppsEnabled, isAppsVisible, isAppsPinned, pinnedAppNames})

    it('on a desktop, while Apps is closed and not pinned', () => {
      expect(isTopBarAppsButtonShown(apps(false, false), false)).toBe(true)
    })

    it('not while the drawer is open, floating or pinned', () => {
      expect(isTopBarAppsButtonShown(apps(true, false), false)).toBe(false)
      expect(isTopBarAppsButtonShown(apps(true, true), false)).toBe(false)
    })

    it('not while the pinned drawer is collapsed: the app bar holds it', () => {
      expect(isTopBarAppsButtonShown(apps(false, true), false)).toBe(false)
    })

    it('not while an app is pinned and Apps is closed: its app bar holds it', () => {
      expect(isTopBarAppsButtonShown(apps(false, false, true, ['Railing']), false)).toBe(false)
    })

    it('never while Apps is disabled, nor on a phone (More holds Apps)', () => {
      expect(isTopBarAppsButtonShown(apps(false, false, false), false)).toBe(false)
      expect(isTopBarAppsButtonShown(apps(false, false), true)).toBe(false)
    })
  })
})
