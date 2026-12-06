/* eslint-disable no-magic-numbers */
// Express ids and occurrence paths are fixture data, named by the trees they build.
import {
  PATH_MODE_LIST,
  PATH_MODE_TREE,
  openingPathMode,
  pathDropdownMode,
  searchHits,
  setPathMode,
} from './pathDropdownState'


const ON = {isSearchEnabled: true, isNavTreeEnabled: true}


describe('Shell/pathDropdownState', () => {
  it('is open on the tree, the results or closed, from the two flags', () => {
    expect(pathDropdownMode({...ON, isNavTreeVisible: false, isSearchBarVisible: false})).toBeNull()
    expect(pathDropdownMode({...ON, isNavTreeVisible: false, isSearchBarVisible: true})).toBe(PATH_MODE_LIST)
    expect(pathDropdownMode({...ON, isNavTreeVisible: true, isSearchBarVisible: false})).toBe(PATH_MODE_TREE)
    // A link with both: the tree.
    expect(pathDropdownMode({...ON, isNavTreeVisible: true, isSearchBarVisible: true})).toBe(PATH_MODE_TREE)
  })

  it('counts a flag only where its feature is enabled', () => {
    const both = {isNavTreeVisible: true, isSearchBarVisible: true}
    expect(pathDropdownMode({...both, isSearchEnabled: true, isNavTreeEnabled: false})).toBe(PATH_MODE_LIST)
    expect(pathDropdownMode({...both, isSearchEnabled: false, isNavTreeEnabled: false})).toBeNull()
  })

  it('opens a desktop on the results and a phone on the tree, falling back to the other', () => {
    expect(openingPathMode(ON, false)).toBe(PATH_MODE_LIST)
    expect(openingPathMode(ON, true)).toBe(PATH_MODE_TREE)
    expect(openingPathMode({isSearchEnabled: false, isNavTreeEnabled: true}, false)).toBe(PATH_MODE_TREE)
    expect(openingPathMode({isSearchEnabled: true, isNavTreeEnabled: false}, true)).toBe(PATH_MODE_LIST)
    expect(openingPathMode({isSearchEnabled: false, isNavTreeEnabled: false}, true)).toBeNull()
  })

  it('sets one flag and clears the other, or both for null', () => {
    const state = {setIsNavTreeVisible: jest.fn(), setIsSearchBarVisible: jest.fn()}
    setPathMode(state, PATH_MODE_TREE)
    expect(state.setIsNavTreeVisible).toHaveBeenLastCalledWith(true)
    expect(state.setIsSearchBarVisible).toHaveBeenLastCalledWith(false)
    setPathMode(state, PATH_MODE_LIST)
    expect(state.setIsNavTreeVisible).toHaveBeenLastCalledWith(false)
    expect(state.setIsSearchBarVisible).toHaveBeenLastCalledWith(true)
    setPathMode(state, null)
    expect(state.setIsNavTreeVisible).toHaveBeenLastCalledWith(false)
    expect(state.setIsSearchBarVisible).toHaveBeenLastCalledWith(false)
  })

  describe('searchHits', () => {
    const together = {expressID: 396, type: 'IFCBUILDINGELEMENTPROXY', Name: {value: 'Together'}, children: []}
    const storey = {expressID: 154, type: 'IFCBUILDINGSTOREY', Name: {value: 'Level 1'}, children: [together]}
    const rootElement = {expressID: 89, type: 'IFCPROJECT', Name: {value: 'Project'}, children: [storey]}
    const elementTypesMap = [
      {name: 'IFCBUILDINGSTOREY', elements: [{expressID: 154}]},
      {name: 'IFCBUILDINGELEMENTPROXY', elements: [{expressID: 396}]},
    ]
    const model = {}

    it('lists what the index finds, named as the tree names it, with the type prettified', () => {
      const searchIndex = {search: jest.fn(() => [396, 154])}
      const hits = searchHits({searchIndex, query: ' together ', rootElement, elementTypesMap, model})
      // The same trimmed query CadView#applySearchQuery searches.
      expect(searchIndex.search).toHaveBeenCalledWith('together')
      expect(hits.map(({id, label, type}) => ({id, label, type}))).toEqual([
        {id: 396, label: 'Together', type: 'Element (generic proxy)'},
        {id: 154, label: 'Level 1', type: 'Building Storey'},
      ])
      expect(hits[0].node).toBe(together)
    })

    it('searches nothing without a query', () => {
      const searchIndex = {search: jest.fn(() => [396])}
      expect(searchHits({searchIndex, query: null, rootElement, elementTypesMap, model})).toEqual([])
      expect(searchHits({searchIndex, query: '  ', rootElement, elementTypesMap, model})).toEqual([])
      expect(searchIndex.search).not.toHaveBeenCalled()
    })

    it('still lists a hit the tree doesn\'t hold, by its id', () => {
      const searchIndex = {search: () => [7]}
      const [hit] = searchHits({searchIndex, query: 'x', rootElement, elementTypesMap: [], model})
      expect(hit).toEqual({id: 7, node: null, label: '#7', type: ''})
    })
  })
})
