import {
  addHashParams,
  getHashParams,
  removeHashParams,
  replaceHashParams,
  getEncodedParam,
  parseGitHubPath,
  setParamsToHash,
} from './location'


/**
 * @typedef {object} Location
 * @property {function(string | URL): void} assign fn
 * @property {function(string | URL): void} replace fn
 * @property {function(): void} reload fn
 * @property {DOMStringList} ancestorOrigins list
 * @property {string} href prop
 * @property {string} origin prop
 * @property {string} protocol prop
 * @property {string} host prop
 * @property {string} hostname prop
 * @property {string} port prop
 * @property {string} pathname prop
 * @property {string} search prop
 * @property {string} hash prop
 */


// Keep equal to location.js#FEATURE_SEP. Don't export or import
const FEATURE_SEP_TEST = ';'


/** @return {Location} */
const newTestLocation = () => ({
  host: 'localhost',
  protocol: 'http:',
  ancestorOrigins: /** @type {DOMStringList} */ {
    length: 0,
    contains: jest.fn(),
    item: jest.fn(),
  },
  hash: '',
  href: 'http://localhost/#',
  hostname: 'localhost',
  origin: 'http://localhost',
  pathname: '/',
  port: '',
  search: '',
  assign: jest.fn(),
  reload: jest.fn(),
  replace: jest.fn(),
})


test('addHashParams', () => {
  /** @type {Location} */
  const loc = newTestLocation()
  loc.hash = ''
  addHashParams(loc, 'test', {a: 1})
  expect(loc.hash).toBe('test:1')

  loc.hash = '#'
  addHashParams(loc, 'test', {a: 1})
  expect(loc.hash).toBe('test:1')

  loc.hash = '#'
  addHashParams(loc, 'test', {a: 1}, true) // true: includeNames
  expect(loc.hash).toBe('test:a=1')

  loc.hash = '#test:a=0'
  addHashParams(loc, 'test', {a: 1}, true)
  expect(loc.hash).toBe('test:a=1')

  loc.hash = '#test:b=0'
  addHashParams(loc, 'test', {a: 1}, true)
  expect(loc.hash).toBe('test:b=0,a=1')
})


test('addHashParamsMultiple', () => {
  const loc = newTestLocation()
  loc.hash = `#other:a=0${FEATURE_SEP_TEST}otter:b=3`
  addHashParams(loc, 'test', {a: 1}, true)
  expect(loc.hash).toBe(`other:a=0${FEATURE_SEP_TEST}otter:b=3${FEATURE_SEP_TEST}test:a=1`)

  loc.hash = `#other:a=0${FEATURE_SEP_TEST}test:a=0${FEATURE_SEP_TEST}otter:b=3`
  addHashParams(loc, 'test', {a: 1}, true)
  expect(loc.hash).toBe(`other:a=0${FEATURE_SEP_TEST}test:a=1${FEATURE_SEP_TEST}otter:b=3`)
})


test('addHashParams with tilde', () => {
  const loc = newTestLocation()
  loc.hash = `#other:a=0${FEATURE_SEP_TEST}otter:b=3`
  addHashParams(loc, 'test', {a: 1}, true)
  expect(loc.hash).toBe(`other:a=0${FEATURE_SEP_TEST}otter:b=3${FEATURE_SEP_TEST}test:a=1`)
})


test('getHashParams', () => {
  const loc = newTestLocation()

  expect(getHashParams(loc, 'a')).toBeUndefined()

  loc.hash = '#a:'

  expect(getHashParams(loc, 'a')).toBe('a:')

  loc.hash = '#a:1'
  expect(getHashParams(loc, 'a')).toBe('a:1')

  loc.hash = `#a:1${FEATURE_SEP_TEST}b:2`
  expect(getHashParams(loc, 'a')).toBe('a:1')
  expect(getHashParams(loc, 'b')).toBe('b:2')
  expect(getHashParams(loc, 'c')).toBe(undefined)
})


test('removeHashParams', () => {
  const loc = newTestLocation()

  loc.hash = '#'
  removeHashParams(loc, 'a')
  expect(loc.hash).toBe('')

  loc.hash = '#a:1'
  removeHashParams(loc, 'a')
  expect(loc.hash).toBe('')

  loc.hash = `#a:1${FEATURE_SEP_TEST}b:2`
  removeHashParams(loc, 'a')
  expect(loc.hash).toBe('b:2')

  loc.hash = `#a:1${FEATURE_SEP_TEST}b:2`
  removeHashParams(loc, 'b')
  expect(loc.hash).toBe('a:1')

  loc.hash = `#a:1${FEATURE_SEP_TEST}b:2${FEATURE_SEP_TEST}c:3`
  removeHashParams(loc, 'b')
  expect(loc.hash).toBe(`a:1${FEATURE_SEP_TEST}c:3`)

  loc.hash = '#p:x=1,y=1,z=1'
  removeHashParams(loc, 'p', ['y', 'z'])
  expect(loc.hash).toBe('p:x=1')
})


// #2479: removing the last set from the page's hash is one step back, not
// two (an entry ending in `#`, then another without it).
test('removeHashParams removing the last set makes one history entry, without a bare #', async () => {
  window.history.replaceState(null, '', '/share/v/p/index.ifc#n:')
  const lengthBefore = window.history.length
  removeHashParams(window.location, 'n')
  expect(window.location.href.endsWith('/share/v/p/index.ifc')).toBe(true)
  expect(window.history.length).toBe(lengthBefore + 1)
  // Let jsdom's queued hashchange run here, not in a later test's listener.
  await new Promise((resolve) => setTimeout(resolve, 0))
  window.history.replaceState(null, '', '/')
})

test('getEncodedParam', () => {
  const objectParams = {x: 1, y: 2, z: 3}
  const withNames = getEncodedParam(objectParams, true)
  expect(withNames).toBe('x=1,y=2,z=3')
  const withoutNames = getEncodedParam(objectParams)
  expect(withoutNames).toBe('1,2,3')
})

test('parseGithubPath', () => {
  const result = parseGitHubPath('/spaced owner/spaced repo/spaced ref/spaced ifc.ifc')

  // @ts-ignore
  expect(result.isPublic).toEqual(false)
  // @ts-ignore
  expect(result.owner).toEqual('spaced owner')
  // @ts-ignore
  expect(result.repo).toEqual('spaced repo')
  // @ts-ignore
  expect(result.branch).toEqual('spaced ref')
  // @ts-ignore
  expect(result.filePath).toEqual('spaced ifc.ifc')
})


// Regression: writing one set used to re-serialize the others through a
// name→value map, which turned a bare `i` into `i:undefined` (addHashParams)
// and an `n:` into a bare `n` (setParamsToHash) — and `getHashParams('n')`,
// matching `n:`, then lost the open NavTree on reload.
test('writing one set passes the others through as written', () => {
  expect(setParamsToHash('#n:;i;c:1,2,3', 'd', {color: 'src'}, true)).toBe('#n:;i;c:1,2,3;d:color=src')
  expect(setParamsToHash('#n:;d:wire=1;x:a:b', 'd', {color: 'src'}, true)).toBe('#n:;d:color=src;x:a:b')
  const loc = newTestLocation()
  loc.hash = '#n:;i;x:a:b'
  addHashParams(loc, 'c', {x: 1})
  expect(loc.hash).toBe('n:;i;x:a:b;c:1')
  // (This double doesn't add the '#' a browser does.)
  loc.hash = `#${loc.hash}`
  expect(getHashParams(loc, 'n')).toBe('n:')
})


describe('replaceHashParams', () => {
  /** @type {any} */
  let pushSpy
  /** @type {any} */
  let onHashChange
  /** @type {any} */
  let onPopState

  beforeEach(() => {
    window.history.replaceState({key: 'k1', idx: 3}, '', '/share/v/p/index.ifc?x=1#share:;c:1,2,3;cp:x=0.5,y;n')
    pushSpy = jest.spyOn(window.history, 'pushState')
    onHashChange = jest.fn()
    onPopState = jest.fn()
    window.addEventListener('hashchange', onHashChange)
    window.addEventListener('popstate', onPopState)
  })

  afterEach(() => {
    window.removeEventListener('hashchange', onHashChange)
    window.removeEventListener('popstate', onPopState)
    pushSpy.mockRestore()
    window.history.replaceState(null, '', '/')
  })

  it('rewrites only the named set, in place: no history entry, no hashchange or popstate', async () => {
    const lengthBefore = window.history.length
    replaceHashParams(window.location, 'c', [4, 5, 6, 7, 8, 9])
    // Every other set (a bare `n`, a key-only `y`) passes through byte-identical.
    expect(window.location.hash).toBe('#share:;c:4,5,6,7,8,9;cp:x=0.5,y;n')
    expect(window.location.pathname).toBe('/share/v/p/index.ifc')
    expect(window.location.search).toBe('?x=1')
    expect(window.history.length).toBe(lengthBefore)
    expect(pushSpy).not.toHaveBeenCalled()
    // react-router keeps its entry key and index in history.state.
    expect(window.history.state).toEqual({key: 'k1', idx: 3})
    // jsdom queues hashchange as a task: let it run before asserting none came.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onHashChange).not.toHaveBeenCalled()
    expect(onPopState).not.toHaveBeenCalled()
  })

  it('appends the set when absent and merges named params like addHashParams', () => {
    replaceHashParams(window.location, 'd', {color: 'src'}, true)
    expect(window.location.hash).toBe('#share:;c:1,2,3;cp:x=0.5,y;n;d:color=src')
    replaceHashParams(window.location, 'cp', {x: 0.75}, true)
    expect(window.location.hash).toBe('#share:;c:1,2,3;cp:x=0.75,y;n;d:color=src')
  })

  it('sets the hash of a location-shaped double, as addHashParams does', () => {
    const loc = newTestLocation()
    loc.hash = '#a:1'
    replaceHashParams(loc, 'c', [1, 2, 3])
    expect(loc.hash).toBe('a:1;c:1,2,3')
    const added = newTestLocation()
    added.hash = '#a:1'
    addHashParams(added, 'c', [1, 2, 3])
    expect(added.hash).toBe(loc.hash)
    expect(pushSpy).not.toHaveBeenCalled()
  })
})
