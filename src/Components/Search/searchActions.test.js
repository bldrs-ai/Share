import useStore from '../../store/useStore'
import {
  applySearchQuery, clearSelection, followSearchParams, hasSearchQuery, isSearchFollowed,
} from './searchActions'


jest.mock('../../privacy/analytics', () => ({gtagEvent: jest.fn()}))
const {gtagEvent} = require('../../privacy/analytics')


/** @param {string} search */
function setSearch(search) {
  window.history.replaceState({}, '', `/share/v/p/x.ifc${search}`)
}


/** @return {object} deps for the actions, recording the funnel's calls */
function makeArgs() {
  return {
    searchIndex: {search: jest.fn(() => [5, 7])},
    selectItemsInScene: jest.fn(),
    selectedElements: ['1'],
    setDefaultExpandedElements: jest.fn(),
    setDefaultExpandedTypes: jest.fn(),
  }
}


describe('Search/searchActions', () => {
  beforeEach(() => {
    gtagEvent.mockClear()
    useStore.setState({
      rootElement: null,
      elementTypesMap: [{name: 'IfcWall', elements: [{expressID: 5}]}, {name: 'IfcDoor', elements: [{expressID: 99}]}],
    })
  })
  afterEach(() => setSearch(''))

  describe('applySearchQuery', () => {
    it('returns false and selects nothing without a query', () => {
      setSearch('')
      const args = makeArgs()
      expect(applySearchQuery(args)).toBe(false)
      expect(args.selectItemsInScene).not.toHaveBeenCalled()
    })

    it('throws on a blank query', () => {
      setSearch('?q=%20%20')
      expect(() => applySearchQuery(makeArgs())).toThrow('IllegalState: empty search query')
    })

    it('selects the hits, expands them and their types, and reports the search', () => {
      setSearch('?q=%20wall%20')
      const args = makeArgs()
      expect(applySearchQuery(args)).toBe(true)
      expect(args.searchIndex.search).toHaveBeenCalledWith('wall', {prefix: false})
      const [ids, , instances] = args.selectItemsInScene.mock.calls[0]
      expect(ids.map(Number)).toEqual([5, 7])
      expect(instances).toEqual([])
      expect(args.setDefaultExpandedElements).toHaveBeenCalledWith(['5', '7'])
      // Only the type holding a hit.
      expect(args.setDefaultExpandedTypes).toHaveBeenCalledWith(['IfcWall'])
      expect(gtagEvent).toHaveBeenCalledWith('search', {search_term: 'wall'})
    })

    it('leaves the expanded types alone when no type holds a hit', () => {
      setSearch('?q=wall')
      useStore.setState({elementTypesMap: [{name: 'IfcDoor', elements: [{expressID: 99}]}]})
      const args = makeArgs()
      applySearchQuery(args)
      expect(args.setDefaultExpandedTypes).not.toHaveBeenCalled()
    })
  })

  describe('clearSelection', () => {
    it('clears a held selection', () => {
      const selectItemsInScene = jest.fn()
      clearSelection({selectedElements: ['1'], selectItemsInScene})
      expect(selectItemsInScene).toHaveBeenCalledWith([])
    })

    it('does nothing when none is held', () => {
      const selectItemsInScene = jest.fn()
      clearSelection({selectedElements: [], selectItemsInScene})
      expect(selectItemsInScene).not.toHaveBeenCalled()
    })
  })

  describe('followSearchParams', () => {
    it('selects the query\'s matches when the URL has one', () => {
      setSearch('?q=wall')
      const args = makeArgs()
      followSearchParams(args)
      expect(args.selectItemsInScene).toHaveBeenCalledTimes(1)
      expect(args.selectItemsInScene.mock.calls[0][0].length).toBe(2)
    })

    it('clears the selection when the query is taken away', () => {
      setSearch('')
      const args = makeArgs()
      followSearchParams(args)
      expect(args.selectItemsInScene).toHaveBeenCalledWith([])
    })
  })

  describe('isSearchFollowed', () => {
    it('is followed within a model', () => {
      expect(isSearchFollowed({isSwitch: false, isQueryDropped: false, hasQuery: true})).toBe(true)
      expect(isSearchFollowed({isSwitch: false, isQueryDropped: false, hasQuery: false})).toBe(true)
    })

    it('is left to the restore step on a switch, even with the flag down and a query', () => {
      expect(isSearchFollowed({isSwitch: true, isQueryDropped: false, hasQuery: true})).toBe(false)
      expect(isSearchFollowed({isSwitch: true, isQueryDropped: false, hasQuery: false})).toBe(false)
    })

    // #2476: the funnel's own element link took the query away.
    it('is not followed when the funnel dropped the query', () => {
      expect(isSearchFollowed({isSwitch: false, isQueryDropped: true, hasQuery: false})).toBe(false)
    })

    it('is followed when the flag is up but the query is back', () => {
      expect(isSearchFollowed({isSwitch: false, isQueryDropped: true, hasQuery: true})).toBe(true)
    })
  })

  it('hasSearchQuery reads the query param', () => {
    expect(hasSearchQuery('?q=a')).toBe(true)
    expect(hasSearchQuery('?feature=x')).toBe(false)
  })
})
