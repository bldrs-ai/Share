/* eslint-disable no-magic-numbers */
// Express ids and occurrence paths are fixture data, named by the trees they build.
import {
  PATH_MODE_LIST,
  PATH_MODE_TREE,
  hitLabel,
  hitSelection,
  openingPathMode,
  pathDropdownMode,
  pathTreeRoot,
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
      const hits = searchHits({searchIndex, query: ' together ', rootElement, elementTypesMap})
      // The same trimmed query CadView#applySearchQuery searches.
      expect(searchIndex.search).toHaveBeenCalledWith('together')
      expect(hits.map((hit) => ({id: hit.id, label: hitLabel(hit, model), type: hit.type}))).toEqual([
        {id: 396, label: 'Together', type: 'Element (generic proxy)'},
        {id: 154, label: 'Level 1', type: 'Building Storey'},
      ])
      expect(hits[0].node).toBe(together)
      expect(new Set(hits.map((hit) => hit.key)).size).toBe(2)
    })

    it('lists each occurrence of a reused STEP part, keyed by its path', () => {
      // One part (NAUO 30) under two occurrences of a sub-assembly (20, 21).
      const occurrence = (parent) => ({expressID: 30, type: 'PART', Name: {value: 'Nut'},
        occurrencePath: [parent, 30], children: []})
      const first = occurrence(20)
      const second = occurrence(21)
      const step = {expressID: 1, type: 'ASSEMBLY', Name: {value: 'Board'}, children: [
        {expressID: 20, type: 'ASSEMBLY', Name: {value: 'Bracket'}, occurrencePath: [20], children: [first]},
        {expressID: 21, type: 'ASSEMBLY', Name: {value: 'Bracket'}, occurrencePath: [21], children: [second]},
      ]}
      const hits = searchHits({searchIndex: {search: () => [30]}, query: 'nut', rootElement: step, elementTypesMap: []})
      expect(hits.map((hit) => hit.node)).toEqual([first, second])
      expect(hits.map((hit) => hit.id)).toEqual([30, 30])
      expect(new Set(hits.map((hit) => hit.key)).size).toBe(2)
      // A selected occurrence selects its own hit only; picked ids select both.
      expect(hits.map(hitSelection({selectedOccurrencePath: [21, 30], selectedAnchorIds: ['30']})))
        .toEqual([false, true])
      expect(hits.map(hitSelection({selectedOccurrencePath: null, selectedAnchorIds: ['30']})))
        .toEqual([true, true])
    })

    it('searches nothing without a query', () => {
      const searchIndex = {search: jest.fn(() => [396])}
      expect(searchHits({searchIndex, query: null, rootElement, elementTypesMap})).toEqual([])
      expect(searchHits({searchIndex, query: '  ', rootElement, elementTypesMap})).toEqual([])
      expect(searchIndex.search).not.toHaveBeenCalled()
    })

    it('still lists a hit the tree doesn\'t hold, by its id', () => {
      const searchIndex = {search: () => [7]}
      const [hit] = searchHits({searchIndex, query: 'x', rootElement, elementTypesMap: [], model})
      expect(hit).toEqual({key: '#7', id: 7, node: null, type: ''})
      expect(hitLabel(hit, model)).toBe('#7')
    })

    it('selects hits by the picked anchors, else the selected elements', () => {
      const hit = {id: 396, node: together}
      expect(hitSelection({selectedAnchorIds: ['396'], selectedElements: []})(hit)).toBe(true)
      expect(hitSelection({selectedAnchorIds: [], selectedElements: ['396']})(hit)).toBe(true)
      expect(hitSelection({selectedAnchorIds: ['154'], selectedElements: ['154', '396']})(hit)).toBe(false)
    })
  })

  describe('pathTreeRoot', () => {
    const tree = {expressID: 1}

    it('follows the selection until the user chooses a root', () => {
      expect(pathTreeRoot({userRoot: null, rootElement: tree, selectionKey: null})).toBeNull()
      // A cold link's selection lands after the tree opened.
      expect(pathTreeRoot({userRoot: null, rootElement: tree, selectionKey: '396'})).toBe('396')
      expect(pathTreeRoot({userRoot: {key: '154', tree}, rootElement: tree, selectionKey: '396'})).toBe('154')
      // Up to the model's root is a choice too.
      expect(pathTreeRoot({userRoot: {key: null, tree}, rootElement: tree, selectionKey: '396'})).toBeNull()
    })

    it('follows the selection again on another model', () => {
      expect(pathTreeRoot({userRoot: {key: '154', tree}, rootElement: {expressID: 2}, selectionKey: '7'})).toBe('7')
    })
  })
})
