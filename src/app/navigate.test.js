import {
  navigateToInMemoryModel, navigateToModel, isTempModelPath, homeModelPath, navToDefault, navWithSearchParamRemoved,
  reloadAfterCacheClear,
} from './navigate'
import {flags} from '../FeatureFlags'
import {enablePageReloadApprovalCheck, handleBeforeUnload} from '../utils/event'


describe('navigateToModel', () => {
  let assignCalls
  let locationGetter

  beforeEach(() => {
    assignCalls = []
    const mockLocation = {
      assign: (url) => {
        assignCalls.push(url)
      },
    }
    locationGetter = jest.spyOn(window, 'location', 'get').mockReturnValue(mockLocation)
  })

  afterEach(() => {
    if (locationGetter) {
      locationGetter.mockRestore()
    }
  })

  it('calls window.location.assign in non-test env', () => {
    const prevEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'development'
    navigateToModel('/abc/model.ifc')
    expect(assignCalls).toEqual(['/abc/model.ifc'])
    process.env.NODE_ENV = prevEnv
  })

  it('uses navigate fallback in test env', () => {
    const prevEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'test'
    const navCalls = []
    const fakeNavigate = (p) => navCalls.push(p)
    navigateToModel({pathname: '/p/model.ifc', search: '?q=1', hash: '#h'}, fakeNavigate)
    expect(navCalls).toEqual(['/p/model.ifc?q=1#h'])
    expect(assignCalls).toHaveLength(0)
    process.env.NODE_ENV = prevEnv
  })

  it('throws for invalid target', () => {
    expect(() => navigateToModel(null)).toThrow(/invalid target/)
  })

  describe('carries the current query string forward (feature flags)', () => {
    const prevEnv = process.env.NODE_ENV

    beforeEach(() => {
      process.env.NODE_ENV = 'development'
      locationGetter.mockReturnValue({
        search: '?feature=workspace',
        assign: (url) => assignCalls.push(url),
      })
    })

    afterEach(() => {
      process.env.NODE_ENV = prevEnv
    })

    it('appends the current search to a bare path', () => {
      navigateToModel('/share/v/new/haus.ifc')
      expect(assignCalls).toEqual(['/share/v/new/haus.ifc?feature=workspace'])
    })

    it('inserts the search before an existing hash', () => {
      navigateToModel('/share/v/p/index.ifc#c:1,2,3')
      expect(assignCalls).toEqual(['/share/v/p/index.ifc?feature=workspace#c:1,2,3'])
    })

    it('leaves a target that carries its own search alone', () => {
      navigateToModel({pathname: '/share/v/new/haus.ifc', search: '?feature=bot'})
      expect(assignCalls).toEqual(['/share/v/new/haus.ifc?feature=bot'])
    })

    // #2453: the search is the model shown's, not the page's. Carried onto
    // the next model's bare route, the restore step read it as that model's
    // link term, so B opened with A's search.
    it('leaves the model shown\'s search behind, keeping the page\'s terms', () => {
      locationGetter.mockReturnValue({
        search: '?feature=workspace&q=Wall',
        assign: (url) => assignCalls.push(url),
      })
      navigateToModel('/share/v/p/box.ifc#c:1,2,3')
      expect(assignCalls).toEqual(['/share/v/p/box.ifc?feature=workspace#c:1,2,3'])
    })

    it('carries nothing when the search was the only term', () => {
      locationGetter.mockReturnValue({search: '?q=Wall', assign: (url) => assignCalls.push(url)})
      navigateToModel('/share/v/p/box.ifc')
      expect(assignCalls).toEqual(['/share/v/p/box.ifc'])
    })

    // A link that names its own search is that model's link term: it applies.
    it('keeps a search the target carries itself', () => {
      locationGetter.mockReturnValue({
        search: '?feature=workspace&q=Wall',
        assign: (url) => assignCalls.push(url),
      })
      navigateToModel('/share/v/p/box.ifc?feature=workspace&q=Door')
      expect(assignCalls).toEqual(['/share/v/p/box.ifc?feature=workspace&q=Door'])
    })
  })

  // open-205 #2021, on by default since step F: an open goes through
  // react-router instead of a page load. Outside the test env, so the
  // test-env fallback above can't be what navigates.
  describe('in-app by default', () => {
    const prevEnv = process.env.NODE_ENV

    beforeEach(() => {
      process.env.NODE_ENV = 'development'
      locationGetter.mockReturnValue({
        search: '?feature=workspace',
        assign: (url) => assignCalls.push(url),
      })
    })

    afterEach(() => {
      process.env.NODE_ENV = prevEnv
    })

    it('navigates in-app, carrying the query, and loads no page', () => {
      const navigate = jest.fn()
      navigateToModel('/share/v/p/index.ifc#c:1,2,3', navigate)
      expect(navigate).toHaveBeenCalledWith('/share/v/p/index.ifc?feature=workspace#c:1,2,3')
      expect(assignCalls).toHaveLength(0)
    })

    it('with the old opt-in, ?feature=spaModelNav, still navigates in-app', () => {
      locationGetter.mockReturnValue({search: '?feature=spaModelNav', assign: (url) => assignCalls.push(url)})
      const navigate = jest.fn()
      navigateToModel('/share/v/p/index.ifc', navigate)
      expect(navigate).toHaveBeenCalledWith('/share/v/p/index.ifc?feature=spaModelNav')
      expect(assignCalls).toHaveLength(0)
    })

    it('still loads the page when no navigate is given', () => {
      navigateToModel('/share/v/p/index.ifc')
      expect(assignCalls).toEqual(['/share/v/p/index.ifc?feature=workspace'])
    })

    // ShareViewer read `?view=` once, at module load, so a link asking for
    // another view used to load the page (open-205, #2022). Nothing reads
    // `view` since the rules were deleted (layering.md §7, slice V), so such
    // a link opens in-app like any other.
    it('opens a link that asks for another ?view= in-app', () => {
      const navigate = jest.fn()
      navigateToModel('/share/v/p/index.ifc?feature=spaModelNav&view=ch.sia380-1.heatmap#c:1', navigate)
      expect(navigate).toHaveBeenCalledWith('/share/v/p/index.ifc?feature=spaModelNav&view=ch.sia380-1.heatmap#c:1')
      expect(assignCalls).toHaveLength(0)
    })

    it('disarms the upload guard before navigating', () => {
      const remove = jest.spyOn(window, 'removeEventListener')
      const navigate = jest.fn(() => {
        expect(remove).toHaveBeenCalledWith('beforeunload', handleBeforeUnload)
      })
      navigateToModel('/share/v/p/index.ifc', navigate)
      expect(navigate).toHaveBeenCalled()
      remove.mockRestore()
    })
  })

  // The way back to a page load per open (utils/spaModelNavMode.js): the
  // per-session kill switch, and the prod rollback that no URL overrides.
  describe('page load with the kill switch or the rollback', () => {
    const prevEnv = process.env.NODE_ENV

    beforeEach(() => {
      process.env.NODE_ENV = 'development'
    })

    afterEach(() => {
      process.env.NODE_ENV = prevEnv
    })

    // codex on #2222: the destination's readers take the mode from its URL,
    // so an in-app open of a link naming the kill switch would be neither
    // mode. Such a link loads the page, from a page without the switch.
    it('a link whose own query names the kill switch loads the page', () => {
      locationGetter.mockReturnValue({search: '?feature=workspace', assign: (url) => assignCalls.push(url)})
      const navigate = jest.fn()
      navigateToModel('/share/v/p/index.ifc?feature=workspace,disableSpaModelNav#c:1', navigate)
      expect(navigate).not.toHaveBeenCalled()
      expect(assignCalls).toEqual(['/share/v/p/index.ifc?feature=workspace,disableSpaModelNav#c:1'])
      // A link with a query of its own that doesn't name it stays in-app.
      navigateToModel('/share/v/p/index.ifc?feature=workspace', navigate)
      expect(navigate).toHaveBeenCalledWith('/share/v/p/index.ifc?feature=workspace')
      expect(assignCalls).toHaveLength(1)
    })

    it('?feature=disableSpaModelNav: a navigate given does not stop the page load, which keeps the switch', () => {
      locationGetter.mockReturnValue({search: '?feature=disableSpaModelNav', assign: (url) => assignCalls.push(url)})
      const navigate = jest.fn()
      navigateToModel('/share/v/p/index.ifc', navigate)
      expect(navigate).not.toHaveBeenCalled()
      expect(assignCalls).toEqual(['/share/v/p/index.ifc?feature=disableSpaModelNav'])
    })

    it('the rollback (disableSpaModelNav on in FeatureFlags.js) loads the page even under ?feature=spaModelNav', () => {
      const flag = flags.find((f) => f.name === 'disableSpaModelNav')
      flag.isActive = true
      try {
        locationGetter.mockReturnValue({search: '?feature=spaModelNav', assign: (url) => assignCalls.push(url)})
        const navigate = jest.fn()
        navigateToModel('/share/v/p/index.ifc', navigate)
        expect(navigate).not.toHaveBeenCalled()
        expect(assignCalls).toEqual(['/share/v/p/index.ifc?feature=spaModelNav'])
      } finally {
        flag.isActive = false
      }
    })
  })
})


// A file held only in this page's memory (#1906): a page load would end it,
// so this must be an in-app navigation even outside tests, where
// navigateToModel does a full load.
describe('navigateToInMemoryModel', () => {
  let locationGetter
  const assign = jest.fn()
  const prevEnv = process.env.NODE_ENV

  beforeEach(() => {
    process.env.NODE_ENV = 'development'
    locationGetter = jest.spyOn(window, 'location', 'get').mockReturnValue({search: '?feature=look', assign})
  })

  afterEach(() => {
    process.env.NODE_ENV = prevEnv
    locationGetter.mockRestore()
    assign.mockClear()
  })

  it('navigates in-app, carrying the query string, and never loads a page', () => {
    const navigate = jest.fn()
    navigateToInMemoryModel('/share/v/new/4be9c3dc-e138-47e9-962b-d0cf55cbbc26.ifc', navigate)
    expect(navigate).toHaveBeenCalledWith('/share/v/new/4be9c3dc-e138-47e9-962b-d0cf55cbbc26.ifc?feature=look')
    expect(assign).not.toHaveBeenCalled()
  })

  it('leaves the model shown\'s search behind (#2453)', () => {
    locationGetter.mockReturnValue({search: '?q=Wall&feature=look', assign})
    const navigate = jest.fn()
    navigateToInMemoryModel('/share/v/new/4be9c3dc-e138-47e9-962b-d0cf55cbbc26.ifc', navigate)
    expect(navigate).toHaveBeenCalledWith('/share/v/new/4be9c3dc-e138-47e9-962b-d0cf55cbbc26.ifc?feature=look')
  })

  // Loader#load arms the guard for every upload; leaving one in-app has to
  // take it down, as navigateToModel does (#2021).
  it('disarms the upload guard', () => {
    enablePageReloadApprovalCheck()
    const remove = jest.spyOn(window, 'removeEventListener')
    navigateToInMemoryModel('/share/v/new/4be9c3dc-e138-47e9-962b-d0cf55cbbc26.ifc', jest.fn())
    expect(remove).toHaveBeenCalledWith('beforeunload', handleBeforeUnload)
    remove.mockRestore()
  })
})


describe('isTempModelPath', () => {
  it('is true for local-only models, and the legacy /v/new/ route', () => {
    expect(isTempModelPath('/share/v/local-only/AA77535-D1B6-49A9-915B.ifc')).toBe(true)
    expect(isTempModelPath('/Share/share/v/local-only/uuid.ifc')).toBe(true)
    expect(isTempModelPath('/share/v/new/AA77535-D1B6-49A9-915B.ifc')).toBe(true)
    expect(isTempModelPath('/Share/share/v/new/uuid.ifc')).toBe(true)
  })

  it('is false for hosted, github and other routes', () => {
    expect(isTempModelPath('/share/v/p/index.ifc')).toBe(false)
    expect(isTempModelPath('/share/v/gh/org/repo/main/model.ifc')).toBe(false)
    expect(isTempModelPath('')).toBe(false)
    expect(isTempModelPath(undefined)).toBe(false)
  })
})


describe('homeModelPath', () => {
  let locationGetter

  afterEach(() => {
    if (locationGetter) {
      locationGetter.mockRestore()
      locationGetter = null
    }
  })

  it('uses the given appPrefix', () => {
    expect(homeModelPath('/share')).toBe(
      '/share/v/p/index.ifc#c:-57.022,131.828,173.3,37.922,22.64,9.136')
  })

  it('derives the install prefix when appPrefix is omitted', () => {
    locationGetter = jest.spyOn(window, 'location', 'get')
      .mockReturnValue({pathname: '/Share/share/v/new/uuid.ifc'})
    expect(homeModelPath()).toBe(
      '/Share/share/v/p/index.ifc#c:-57.022,131.828,173.3,37.922,22.64,9.136')
  })

  it('carries the current query string forward (feature flags)', () => {
    locationGetter = jest.spyOn(window, 'location', 'get')
      .mockReturnValue({pathname: '/share/v/new/uuid.ifc', search: '?feature=bot'})
    expect(homeModelPath('/share')).toBe(
      '/share/v/p/index.ifc?feature=bot#c:-57.022,131.828,173.3,37.922,22.64,9.136')
  })

  it('leaves the model shown\'s search behind (#2453)', () => {
    locationGetter = jest.spyOn(window, 'location', 'get')
      .mockReturnValue({pathname: '/share/v/new/uuid.ifc', search: '?q=Wall&feature=bot'})
    expect(homeModelPath('/share')).toBe(
      '/share/v/p/index.ifc?feature=bot#c:-57.022,131.828,173.3,37.922,22.64,9.136')
  })
})


describe('navToDefault', () => {
  const CAMERA_HASH = '#c:-57.022,131.828,173.3,37.922,22.64,9.136'
  let locationGetter

  afterEach(() => {
    if (locationGetter) {
      locationGetter.mockRestore()
      locationGetter = null
    }
  })

  /**
   * Point `window.location` at a stub for one test.
   *
   * @param {string} search e.g. '?feature=bot'
   * @return {Array<string>} Collector the fake navigate pushes into
   */
  function navCallsWithSearch(search) {
    locationGetter = jest.spyOn(window, 'location', 'get')
      .mockReturnValue({pathname: '/share', search})
    const navCalls = []
    navToDefault((path) => navCalls.push(path), '/share')
    return navCalls
  }

  it('navigates to the home model with the default camera', () => {
    expect(navCallsWithSearch('')).toEqual([`/share/v/p/index.ifc${CAMERA_HASH}`])
  })

  // The landing query (`utm_*`, `gclid`, any param) must survive the
  // redirect chain so GA attributes the visit to its campaign source;
  // #1784 (found through Ads attribution) was it going missing. This is
  // the last hop in that chain, and feature flags (`?feature=…`) ride the
  // same query.
  it('carries the current query string forward', () => {
    expect(navCallsWithSearch('?gclid=TEST123&feature=bot')).toEqual([
      `/share/v/p/index.ifc?gclid=TEST123&feature=bot${CAMERA_HASH}`,
    ])
  })

  // Guards the removal of `location.query` — not a DOM property, so always
  // ''. Had it ever resolved, it would have appended a second query here.
  it('appends exactly one query string', () => {
    const [path] = navCallsWithSearch('?feature=bot')
    expect(path.match(/\?/g)).toHaveLength(1)
  })

  // The camera hash was a ternary on window.innerWidth with two identical
  // branches. Both form factors must keep producing the same framing.
  it('uses the same camera on mobile and desktop widths', () => {
    // jsdom exposes innerWidth as a writable data property, not an
    // accessor, so jest.spyOn(..., 'get') can't wrap it — assign directly.
    const realWidth = window.innerWidth
    try {
      window.innerWidth = 1280
      const desktop = navCallsWithSearch('')
      locationGetter.mockRestore()
      window.innerWidth = 390
      const mobile = navCallsWithSearch('')
      expect(mobile).toEqual(desktop)
      expect(mobile).toEqual([`/share/v/p/index.ifc${CAMERA_HASH}`])
    } finally {
      window.innerWidth = realWidth
    }
  })
})


describe('reloadAfterCacheClear', () => {
  let assignCalls
  let reloadCalls
  let locationGetter

  const mockLocation = (pathname, search = '') => {
    assignCalls = []
    reloadCalls = 0
    locationGetter = jest.spyOn(window, 'location', 'get').mockReturnValue({
      pathname,
      search,
      assign: (url) => assignCalls.push(url),
      reload: () => {
        reloadCalls += 1
      },
    })
  }

  afterEach(() => {
    if (locationGetter) {
      locationGetter.mockRestore()
      locationGetter = null
    }
  })

  it('navigates to the home model for a temporary model', () => {
    mockLocation('/share/v/new/uuid.ifc')
    reloadAfterCacheClear('/share')
    expect(assignCalls).toEqual([
      '/share/v/p/index.ifc#c:-57.022,131.828,173.3,37.922,22.64,9.136'])
    expect(reloadCalls).toBe(0)
  })

  it('preserves the query string when navigating home', () => {
    mockLocation('/share/v/new/uuid.ifc', '?feature=bot')
    reloadAfterCacheClear('/share')
    expect(assignCalls).toEqual([
      '/share/v/p/index.ifc?feature=bot#c:-57.022,131.828,173.3,37.922,22.64,9.136'])
    expect(reloadCalls).toBe(0)
  })

  it('reloads in place for a normal model', () => {
    mockLocation('/share/v/p/index.ifc')
    reloadAfterCacheClear('/share')
    expect(assignCalls).toEqual([])
    expect(reloadCalls).toBe(1)
  })
})


describe('navWithSearchParamRemoved', () => {
  let locationGetter

  afterEach(() => {
    locationGetter.mockRestore()
  })

  it('removes the parameter, keeping the rest of the query and the hash', () => {
    locationGetter = jest.spyOn(window, 'location', 'get')
      .mockReturnValue({search: '?q=Wall&feature=look', hash: '#c:1,2,3'})
    const navigate = jest.fn()
    navWithSearchParamRemoved(navigate, '/share/v/p/index.ifc', 'q')
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/share/v/p/index.ifc?feature=look#c:1,2,3')
  })

  // Re-serializing a query with nothing to remove wrote `,` as `%2C` and
  // navigated, which closed the TopBar's search while an element was
  // selected (Share#2451).
  it('does not navigate when the query has no such parameter', () => {
    locationGetter = jest.spyOn(window, 'location', 'get')
      .mockReturnValue({search: '?feature=workspace,disableSwapKeep', hash: ''})
    const navigate = jest.fn()
    navWithSearchParamRemoved(navigate, '/share/v/p/index.ifc', 'q')
    expect(navigate).not.toHaveBeenCalled()
  })
})
