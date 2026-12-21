import React from 'react'
import {act, cleanup, render} from '@testing-library/react'
import ShareMock from '../ShareMock'
import {isVisibleInitially as isAboutInitially} from '../Components/About/hashState'
import {isVisibleInitially as isAppsInitially} from '../Components/Apps/hashState'
import {isVisibleInitially as isHelpInitially} from '../Components/Help/hashState'
import {isVisibleInitially as isNavTreeInitially} from '../Components/NavTree/hashState'
import {isVisibleInitially as isNotesInitially} from '../Components/Notes/hashState'
import {isVisibleInitially as isOpenInitially} from '../Components/Open/hashState'
import {isVisibleInitially as isPropertiesInitially} from '../Components/Properties/hashState'
import {isVisibleInitially as isSearchInitially} from '../Components/Search/hashState'
import {isVisibleInitially as isVersionsInitially} from '../Components/Versions/hashState'
import useStore from '../store/useStore'
import PanelHashes from './PanelHashes'
import {PANEL_HASHES} from './panelHashTable'


// The page's context, set per case. `useShell2` and `useExistInFeature` read
// the URL's `?feature=`, which would also bring in what a feature implies.
const mockPage = {isShell2: false, features: {}}
jest.mock('../Containers/Shell/useShell2', () => ({__esModule: true, default: () => mockPage.isShell2}))
jest.mock('../hooks/useExistInFeature', () => ({
  __esModule: true, default: (name) => Boolean(mockPage.features[name]),
}))
// The notes work has its own tests (Notes/useNotesSync.test.jsx).
const mockUseNotesSync = jest.fn()
jest.mock('../Components/Notes/useNotesSync', () => ({
  __esModule: true, default: (isBound) => mockUseNotesSync(isBound),
}))


// Written out, not read from the table: dropping an entry from PANEL_HASHES,
// or changing its token, fails here rather than as one panel's link breaking
// in one shell. `flag` is the store field the panel's buttons flip; `enable`
// is what switches the panel on for the page.
const PANELS = [
  {id: 'notes', prefix: 'i', flag: 'isNotesVisible', enable: {isNotesEnabled: true}},
  {id: 'properties', prefix: 'p', flag: 'isPropertiesVisible', enable: {isPropertiesEnabled: true}},
  {id: 'versions', prefix: 'v', flag: 'isVersionsVisible', enable: {isVersionsEnabled: true}},
  {id: 'search', prefix: 's', flag: 'isSearchBarVisible', enable: {isSearchEnabled: true}},
  {id: 'navTree', prefix: 'n', flag: 'isNavTreeVisible', enable: {isNavTreeEnabled: true}},
  {id: 'open', prefix: 'open', flag: 'isOpenModelVisible', enable: {isOpenEnabled: true}},
  {id: 'about', prefix: 'about', flag: 'isAboutVisible', enable: {}},
  {id: 'apps', prefix: 'apps', flag: 'isAppsVisible', enable: {isAppsEnabled: true}},
  {id: 'bot', prefix: 'bot', flag: 'isBotVisible', enable: {}},
  {id: 'share', prefix: 'share', flag: 'isShareVisible', enable: {isShareEnabled: true}},
  {id: 'help', prefix: 'help', flag: 'isHelpVisible', enable: {}},
]
const ALL_ENABLED = Object.assign({}, ...PANELS.map((panel) => panel.enable))
const ALL_CLOSED = Object.fromEntries(PANELS.map((panel) => [panel.flag, false]))


/**
 * @param {string} prefix a hash prefix
 * @return {boolean} whether the URL has its token
 */
const hasToken = (prefix) => new RegExp(`[#;]${prefix}:`).test(window.location.hash)


/** @return {object} the render */
function renderPage() {
  return render(<ShareMock><PanelHashes/></ShareMock>)
}


describe('PanelHashes', () => {
  let initial

  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    mockPage.isShell2 = true
    mockPage.features = {workspace: true, assist: true}
    mockUseNotesSync.mockClear()
    window.history.replaceState(null, '', '/')
    useStore.setState({
      ...ALL_ENABLED,
      ...ALL_CLOSED,
      viewer: {},
      selectedElement: null,
      modelPath: null,
    })
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  it('has an entry for each panel with a token, and no other', () => {
    expect(PANEL_HASHES.map(({id, prefix}) => ({id, prefix})))
      .toEqual(PANELS.map(({id, prefix}) => ({id, prefix})))
  })

  describe.each(PANELS)('$id (`$prefix`)', ({prefix, flag}) => {
    it('writes its token when the flag opens and drops only its own when it closes', () => {
      // Another panel's token must survive this one's close.
      window.history.replaceState(null, '', `/#m:1,2,3${flag === 'isAppsVisible' ? '' : ';apps:'}`)
      renderPage()
      expect(hasToken(prefix)).toBe(false)
      act(() => useStore.setState({[flag]: true}))
      expect(hasToken(prefix)).toBe(true)
      act(() => useStore.setState({[flag]: false}))
      expect(hasToken(prefix)).toBe(false)
      expect(window.location.hash).toContain('m:1,2,3')
    })

    it('opens with the page when the token is already in the link', () => {
      window.history.replaceState(null, '', `/#${prefix}:`)
      useStore.setState({[flag]: true})
      renderPage()
      expect(hasToken(prefix)).toBe(true)
    })

    it('leaves the link\'s token alone before the page has a viewer', () => {
      useStore.setState({viewer: null, [flag]: true})
      renderPage()
      expect(hasToken(prefix)).toBe(false)
    })
  })

  // Each panel's own slice reads its token when the page starts, which is
  // the other direction of the binding.
  it.each([
    ['notes', isNotesInitially, 'i'],
    ['properties', isPropertiesInitially, 'p'],
    ['versions', isVersionsInitially, 'v'],
    ['search', isSearchInitially, 's'],
    ['navTree', isNavTreeInitially, 'n'],
    ['open', isOpenInitially, 'open'],
    ['about', isAboutInitially, 'about'],
    ['apps', isAppsInitially, 'apps'],
    ['help', isHelpInitially, 'help'],
  ])('a link with the %s token opens it', (id, isVisibleInitially, prefix) => {
    window.history.replaceState(null, '', `/#${prefix}:`)
    expect(isVisibleInitially()).toBe(true)
    expect(PANEL_HASHES.find((entry) => entry.id === id).prefix).toBe(prefix)
  })

  describe('the open app in the apps token', () => {
    const RAILING = {appName: 'Railing', id: 'railing'}

    it('follows the open app: its id while one is open, bare for the listing', () => {
      window.history.replaceState(null, '', '/#m:1,2,3')
      renderPage()
      act(() => useStore.setState({isAppsVisible: true}))
      expect(window.location.hash).toBe('#m:1,2,3;apps:')
      act(() => useStore.setState({selectedApp: RAILING}))
      expect(window.location.hash).toBe('#m:1,2,3;apps:railing')
      act(() => useStore.setState({selectedApp: null}))
      expect(window.location.hash).toBe('#m:1,2,3;apps:')
      act(() => useStore.setState({selectedApp: RAILING, isAppsVisible: false}))
      expect(window.location.hash).toBe('#m:1,2,3')
    })

    it('keeps a link\'s app when the page starts on it', () => {
      window.history.replaceState(null, '', '/#apps:railing')
      useStore.setState({isAppsVisible: true, selectedApp: RAILING})
      renderPage()
      expect(window.location.hash).toBe('#apps:railing')
    })
  })


  describe('which panels a page owns', () => {
    /**
     * @param {string} id a panel
     * @return {boolean} whether, with its flag open, its token is written
     */
    function writesToken(id) {
      const {prefix, flag} = PANELS.find((panel) => panel.id === id)
      useStore.setState({[flag]: true})
      const {unmount} = renderPage()
      const has = hasToken(prefix)
      unmount()
      window.history.replaceState(null, '', '/')
      return has
    }

    it.each(PANELS.filter(({enable}) => Object.keys(enable).length > 0))(
      'leaves $id\'s token to the link while the panel is switched off', ({id, enable}) => {
        // Properties is bound only with a selection in the old shell; the
        // new shell isn't, so this is the new shell's case.
        useStore.setState(Object.fromEntries(Object.keys(enable).map((key) => [key, false])))
        expect(writesToken(id)).toBe(false)
      })

    it('writes the assistant\'s token only where the assistant is on', () => {
      mockPage.features = {workspace: true}
      expect(writesToken('bot')).toBe(false)
      mockPage.features = {workspace: true, assist: true}
      expect(writesToken('bot')).toBe(true)
    })

    it('writes Help\'s token only in the new shell, which is where it is opened from a menu', () => {
      mockPage.isShell2 = false
      mockPage.features = {assist: true}
      expect(writesToken('help')).toBe(false)
      mockPage.isShell2 = true
      expect(writesToken('help')).toBe(true)
    })

    it('writes Properties\' token with a selection in the old shell, and always in the new one', () => {
      mockPage.isShell2 = false
      mockPage.features = {assist: true}
      expect(writesToken('properties')).toBe(false)
      useStore.setState({selectedElement: {id: 1}})
      expect(writesToken('properties')).toBe(true)
      useStore.setState({selectedElement: null})
      mockPage.isShell2 = true
      expect(writesToken('properties')).toBe(true)
    })

    it('leaves Search and About to the workspace shell\'s own search and logo menu', () => {
      mockPage.isShell2 = false
      mockPage.features = {workspace: true}
      expect(writesToken('search')).toBe(false)
      expect(writesToken('about')).toBe(false)
      mockPage.features = {}
      expect(writesToken('search')).toBe(true)
      expect(writesToken('about')).toBe(true)
      mockPage.isShell2 = true
      mockPage.features = {workspace: true}
      expect(writesToken('search')).toBe(true)
      expect(writesToken('about')).toBe(true)
    })

    it('does not write Share\'s token for a local file, whose button is a gate with no dialog', () => {
      useStore.setState({modelPath: {isUploadedFile: true}})
      expect(writesToken('share')).toBe(false)
      useStore.setState({modelPath: {isUploadedFile: false}})
      expect(writesToken('share')).toBe(true)
    })
  })

  describe('the notes work', () => {
    it('runs once Notes is enabled and there is a viewer', () => {
      renderPage()
      expect(mockUseNotesSync).toHaveBeenLastCalledWith(true)
    })

    it.each([
      ['Notes is switched off', {isNotesEnabled: false}],
      ['there is no viewer yet', {viewer: null}],
    ])('is held back while %s', (name, state) => {
      useStore.setState(state)
      renderPage()
      expect(mockUseNotesSync).toHaveBeenLastCalledWith(false)
    })
  })
})
