/* eslint-disable no-magic-numbers */
// Express ids and occurrence paths are fixture data, named by the trees they build.
import {
  PATH_MODE_LIST,
  PATH_MODE_TREE,
  PATH_SCOPE_ELEMENT,
  PATH_SCOPE_MODEL,
  hitLabel,
  hitSelection,
  openingPathMode,
  pathDropdownMode,
  pathScopeOf,
  pathTreeRoot,
  searchHits,
  setPathMode,
  togglePathScope,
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

  it('forgets the scope as it closes', () => {
    const state = {setIsNavTreeVisible: jest.fn(), setIsSearchBarVisible: jest.fn(), setPathScope: jest.fn()}
    setPathMode(state, PATH_MODE_LIST)
    expect(state.setPathScope).not.toHaveBeenCalled()
    setPathMode(state, null)
    expect(state.setPathScope).toHaveBeenLastCalledWith(null)
  })

  // Follow-up M (#2515): each crumb opens the dropdown on its own scope.
  describe('scope', () => {
    const tree = {expressID: 1}

    /**
     * A store-shaped object whose setters write to it, so the rules run
     * against what they set.
     *
     * @param {object} fields
     * @return {object}
     */
    function store(fields) {
      const state = {
        ...ON,
        isNavTreeVisible: false,
        isSearchBarVisible: false,
        rootElement: tree,
        pathScope: null,
        selectedOccurrencePath: null,
        selectedAnchorIds: [],
        selectedElements: [],
        ...fields,
      }
      state.setIsNavTreeVisible = (is) => {
        state.isNavTreeVisible = is
      }
      state.setIsSearchBarVisible = (is) => {
        state.isSearchBarVisible = is
      }
      state.setPathScope = (scope) => {
        state.pathScope = scope
      }
      return state
    }

    it('is the model\'s without a crumb\'s choice, its tree starting at the selection', () => {
      expect(pathScopeOf(store({}))).toEqual({kind: PATH_SCOPE_MODEL, key: null})
      expect(pathScopeOf(store({selectedAnchorIds: ['396']}))).toEqual({kind: PATH_SCOPE_MODEL, key: '396'})
    })

    it('opens on the crumb used, switches on the other, and closes on the same again', () => {
      const state = store({selectedAnchorIds: ['396']})
      togglePathScope(state, PATH_SCOPE_MODEL, false)
      expect(pathDropdownMode(state)).toBe(PATH_MODE_LIST)
      expect(pathScopeOf(state)).toEqual({kind: PATH_SCOPE_MODEL, key: null})
      // The other crumb switches scope, keeping the mode.
      setPathMode(state, PATH_MODE_TREE)
      togglePathScope(state, PATH_SCOPE_ELEMENT, false)
      expect(pathDropdownMode(state)).toBe(PATH_MODE_TREE)
      expect(pathScopeOf(state)).toEqual({kind: PATH_SCOPE_ELEMENT, key: '396'})
      togglePathScope(state, PATH_SCOPE_ELEMENT, false)
      expect(pathDropdownMode(state)).toBeNull()
      expect(state.pathScope).toBeNull()
    })

    it('opens a phone on the tree', () => {
      const state = store({})
      togglePathScope(state, PATH_SCOPE_MODEL, true)
      expect(pathDropdownMode(state)).toBe(PATH_MODE_TREE)
    })

    it('roots the element\'s scope at the element the crumb names: the last pick', () => {
      // A, then B with a shift-click: the crumb, like Properties, names B.
      const state = store({selectedAnchorIds: ['154', '396'], selectedElements: ['154', '396']})
      togglePathScope(state, PATH_SCOPE_ELEMENT, false)
      expect(pathScopeOf(state)).toEqual({kind: PATH_SCOPE_ELEMENT, key: '396'})
      // A link's tree follows the same element.
      const link = store({selectedAnchorIds: ['154', '396'], isNavTreeVisible: true})
      expect(pathScopeOf(link)).toEqual({kind: PATH_SCOPE_MODEL, key: '396'})
      // A STEP occurrence still wins.
      const step = store({selectedOccurrencePath: [11, 20], selectedAnchorIds: ['5', '20']})
      togglePathScope(step, PATH_SCOPE_ELEMENT, false)
      expect(pathScopeOf(step)).toEqual({kind: PATH_SCOPE_ELEMENT, key: 'o:11/20'})
    })

    it('keeps the element it was opened on while the selection moves', () => {
      const state = store({selectedAnchorIds: ['396']})
      togglePathScope(state, PATH_SCOPE_ELEMENT, false)
      // A search's Enter selects its matches.
      state.selectedAnchorIds = ['400', '401']
      expect(pathScopeOf(state)).toEqual({kind: PATH_SCOPE_ELEMENT, key: '396'})
    })

    it('takes a link\'s dropdown as the model crumb\'s', () => {
      const state = store({selectedAnchorIds: ['396'], isNavTreeVisible: true})
      togglePathScope(state, PATH_SCOPE_ELEMENT, false)
      expect(pathScopeOf(state)).toEqual({kind: PATH_SCOPE_ELEMENT, key: '396'})
      const other = store({selectedAnchorIds: ['396'], isNavTreeVisible: true})
      togglePathScope(other, PATH_SCOPE_MODEL, false)
      expect(pathDropdownMode(other)).toBeNull()
    })

    it('drops a scope from another tree, or one left set while closed', () => {
      const state = store({selectedAnchorIds: ['7'], isSearchBarVisible: true,
        pathScope: {kind: PATH_SCOPE_ELEMENT, key: '396', tree: {expressID: 2}}})
      expect(pathScopeOf(state)).toEqual({kind: PATH_SCOPE_MODEL, key: '7'})
      const closed = store({pathScope: {kind: PATH_SCOPE_ELEMENT, key: '396', tree}})
      expect(pathScopeOf(closed)).toEqual({kind: PATH_SCOPE_MODEL, key: null})
    })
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

    it('keeps only the hits under the element in its scope, dropping ids the tree doesn\'t hold', () => {
      const searchIndex = {search: () => [154, 396, 7]}
      const inElement = searchHits({searchIndex, query: 'x', rootElement, elementTypesMap, scopeKey: '396'})
      expect(inElement.map((hit) => hit.id)).toEqual([396])
      const inStorey = searchHits({searchIndex, query: 'x', rootElement, elementTypesMap, scopeKey: '154'})
      expect(inStorey.map((hit) => hit.id)).toEqual([154, 396])
      expect(searchHits({searchIndex, query: 'x', rootElement, elementTypesMap, scopeKey: '999'})).toEqual([])
      expect(searchHits({searchIndex, query: 'x', rootElement, elementTypesMap}).map((hit) => hit.id))
        .toEqual([154, 396, 7])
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

    it('is the scope\'s root until the user chooses a root', () => {
      expect(pathTreeRoot({userRoot: null, rootElement: tree, scopeKey: null})).toBeNull()
      // A cold link's selection lands after the tree opened.
      expect(pathTreeRoot({userRoot: null, rootElement: tree, scopeKey: '396'})).toBe('396')
      expect(pathTreeRoot({userRoot: {key: '154', tree}, rootElement: tree, scopeKey: '396'})).toBe('154')
      // Up to the model's root is a choice too.
      expect(pathTreeRoot({userRoot: {key: null, tree}, rootElement: tree, scopeKey: '396'})).toBeNull()
    })

    it('is the scope\'s root again on another model', () => {
      expect(pathTreeRoot({userRoot: {key: '154', tree}, rootElement: {expressID: 2}, scopeKey: '7'})).toBe('7')
    })
  })
})
