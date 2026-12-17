/* eslint-disable no-magic-numbers */
// Express ids and occurrence paths are fixture data, named by the trees they build.
import {
  PATH_MODE_LIST,
  PATH_MODE_TREE,
  PATH_SCOPE_ELEMENT,
  PATH_SCOPE_MODEL,
  hitLabel,
  hitSelection,
  isPrefixSearch,
  openingPathMode,
  pathDropdownMode,
  pathScopeOf,
  pathTreeRoot,
  searchHits,
  searchSelection,
  searchSelectionIds,
  setPathMode,
  togglePathScope,
  treeFilter,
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

  // Break-it: put #2517's desktop list back (Follow-up Q, #2522).
  it('opens on the tree on a desktop and a phone, falling back to the list', () => {
    expect(openingPathMode(ON, false)).toBe(PATH_MODE_TREE)
    expect(openingPathMode(ON, true)).toBe(PATH_MODE_TREE)
    expect(openingPathMode({isSearchEnabled: false, isNavTreeEnabled: true}, false)).toBe(PATH_MODE_TREE)
    expect(openingPathMode({isSearchEnabled: true, isNavTreeEnabled: false}, false)).toBe(PATH_MODE_LIST)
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
      expect(pathDropdownMode(state)).toBe(PATH_MODE_TREE)
      expect(pathScopeOf(state)).toEqual({kind: PATH_SCOPE_MODEL, key: null})
      // The other crumb switches scope, keeping the mode.
      setPathMode(state, PATH_MODE_LIST)
      togglePathScope(state, PATH_SCOPE_ELEMENT, false)
      expect(pathDropdownMode(state)).toBe(PATH_MODE_LIST)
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
      // The same trimmed query Search/searchActions.js#applySearchQuery searches.
      expect(searchIndex.search).toHaveBeenCalledWith('together', {prefix: false})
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
      expect({key: hit.key, id: hit.id, node: hit.node, type: hit.type}).toEqual({key: '#7', id: 7, node: null, type: ''})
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

    // #2519: what Enter selects is what the list shows, from the same rule.
    describe('searchSelectionIds', () => {
      // Break-it: return searchIndex.search(query) in every scope (#2517's
      // Enter), and the element's selection holds 154 and 7.
      it('in an element\'s scope selects exactly the ids its list shows', () => {
        const searchIndex = {search: () => [154, 396, 7]}
        for (const scopeKey of ['396', '154', '999']) {
          const listed = searchHits({searchIndex, query: 'x', rootElement, elementTypesMap, scopeKey})
          expect(searchSelectionIds({searchIndex, query: 'x', rootElement, scopeKey}))
            .toEqual(listed.map((hit) => hit.id))
        }
        expect(searchSelectionIds({searchIndex, query: 'x', rootElement, scopeKey: '396'})).toEqual([396])
        expect(searchSelectionIds({searchIndex, query: 'x', rootElement, scopeKey: '999'})).toEqual([])
      })

      // Break-it: filter the model's scope through the tree too, and 7 (an
      // id the tree doesn't hold) drops out of a search that always had it.
      it('in the model\'s scope, the default, is the index\'s own result, unchanged', () => {
        const searchIndex = {search: jest.fn(() => [154, 396, 7])}
        expect(searchSelectionIds({searchIndex, query: 'x', rootElement})).toEqual([154, 396, 7])
        expect(searchSelectionIds({searchIndex, query: 'x', rootElement, scopeKey: null})).toEqual([154, 396, 7])
        expect(searchIndex.search).toHaveBeenCalledWith('x', {prefix: false})
      })

      it('selects a STEP id once when the scope holds several of its occurrences', () => {
        const nut = (parent) => ({expressID: 30, type: 'PART', occurrencePath: [10, parent, 30], children: []})
        const bracket = (id) => ({expressID: id, type: 'ASSEMBLY', occurrencePath: [10, id], children: [nut(id)]})
        const sub = {expressID: 10, type: 'ASSEMBLY', occurrencePath: [10], children: [bracket(20), bracket(21)]}
        const step = {expressID: 1, type: 'ASSEMBLY', children: [sub]}
        const searchIndex = {search: () => [30]}
        expect(searchHits({searchIndex, query: 'nut', rootElement: step, elementTypesMap: [], scopeKey: 'o:10'}))
          .toHaveLength(2)
        expect(searchSelectionIds({searchIndex, query: 'nut', rootElement: step, scopeKey: 'o:10'})).toEqual([30])
        expect(searchSelectionIds({searchIndex, query: 'nut', rootElement: step, scopeKey: 'o:10/20'})).toEqual([30])
      })

      // #2531: the ids can't say which occurrence a scoped hit is, so Enter
      // also hands the funnel the hits' own occurrences. Break-it: return
      // null rows in an element's scope, and the funnel resolves 30 over the
      // whole tree, selecting the nut under 21 the list never showed.
      it('in an element\'s scope carries exactly the listed hits\' occurrences', () => {
        const nut = (parent) => ({expressID: 30, type: 'PART', occurrencePath: [10, parent, 30], children: []})
        const bracket = (id) => ({expressID: id, type: 'ASSEMBLY', occurrencePath: [10, id], children: [nut(id)]})
        const sub = {expressID: 10, type: 'ASSEMBLY', occurrencePath: [10], children: [bracket(20), bracket(21)]}
        const step = {expressID: 1, type: 'ASSEMBLY', occurrencePath: [], children: [sub]}
        const searchIndex = {search: () => [30]}
        expect(searchSelection({searchIndex, query: 'nut', rootElement: step, scopeKey: 'o:10/20'})).toEqual({
          ids: [30],
          occurrenceRows: [{nodeId: 30, occurrencePath: [10, 20, 30], solidExpressId: null}],
        })
        const both = searchSelection({searchIndex, query: 'nut', rootElement: step, scopeKey: 'o:10'})
        expect(both.occurrenceRows.map((row) => row.occurrencePath)).toEqual([[10, 20, 30], [10, 21, 30]])
        // The list and the selection agree: each listed hit is selected, and
        // only those.
        const listed = searchHits({searchIndex, query: 'nut', rootElement: step, elementTypesMap: [], scopeKey: 'o:10/20'})
        const all = searchHits({searchIndex, query: 'nut', rootElement: step, elementTypesMap: []})
        const isSelected = hitSelection({selectedAnchorIds: ['30'],
          selectedOccurrenceRows: searchSelection({searchIndex, query: 'nut', rootElement: step, scopeKey: 'o:10/20'})
            .occurrenceRows})
        expect(listed.map(isSelected)).toEqual([true])
        expect(all.map(isSelected)).toEqual([true, false])
      })

      it('carries no occurrences in the model\'s scope, or on a tree without paths', () => {
        const searchIndex = {search: () => [154, 396, 7]}
        expect(searchSelection({searchIndex, query: 'x', rootElement}).occurrenceRows).toBeNull()
        expect(searchSelection({searchIndex, query: 'x', rootElement, scopeKey: '154'})).toEqual({
          ids: [154, 396], occurrenceRows: null,
        })
      })
    })

    // Follow-up S (#2532): the new shell matches by prefix, and the list,
    // Enter and a link all ask the index the same way.
    describe('prefix match', () => {
      // An index that matches whole names, or with `prefix` their start,
      // as SearchIndex#search does (its own tests hold the rule per field).
      const names = {154: 'Level 1', 396: 'Together', 7: 'Tower'}
      const searchIndex = {
        search: jest.fn((query, {prefix = false} = {}) => Object.keys(names)
          .filter((id) => (prefix ?
            names[id].toLowerCase().startsWith(query.toLowerCase()) :
            names[id].toLowerCase() === query.toLowerCase()))
          .map(Number)),
      }

      // Break-it: drop `isPrefix` from searchHits's or searchSelectionIds's
      // call to the index, and the list and Enter part.
      it('passes the option to the index from the list and from Enter', () => {
        searchIndex.search.mockClear()
        searchHits({searchIndex, query: 'to', rootElement, elementTypesMap, isPrefix: true})
        expect(searchIndex.search).toHaveBeenLastCalledWith('to', {prefix: true})
        searchSelectionIds({searchIndex, query: 'to', rootElement, isPrefix: true})
        expect(searchIndex.search).toHaveBeenLastCalledWith('to', {prefix: true})
        searchSelectionIds({searchIndex, query: 'to', rootElement, scopeKey: '154', isPrefix: true})
        expect(searchIndex.search).toHaveBeenLastCalledWith('to', {prefix: true})
      })

      it('selects on Enter what the list shows, with and without a scope', () => {
        for (const scopeKey of [null, '154', '396']) {
          const listed = searchHits({searchIndex, query: 'to', rootElement, elementTypesMap, scopeKey, isPrefix: true})
          const selected = searchSelectionIds({searchIndex, query: 'to', rootElement, scopeKey, isPrefix: true})
          if (scopeKey === null) {
            // The model's list holds 7, which the tree doesn't, by its id.
            expect(listed.map((hit) => hit.id)).toEqual([7, 396])
          } else {
            expect(listed.map((hit) => hit.id)).toEqual([396])
          }
          expect(selected).toEqual(listed.map((hit) => hit.id))
        }
      })

      it('is off unless asked: the old shell\'s callers stay exact', () => {
        expect(searchHits({searchIndex, query: 'to', rootElement, elementTypesMap})).toEqual([])
        expect(searchSelectionIds({searchIndex, query: 'to', rootElement})).toEqual([])
      })

      // Break-it: make isPrefixSearch true everywhere, and the old shell's
      // `?q=` stops being exact.
      it('is on in the new shell only', () => {
        expect(isPrefixSearch('?feature=shell2')).toBe(true)
        expect(isPrefixSearch('?feature=shell2,assist')).toBe(true)
        expect(isPrefixSearch('')).toBe(false)
        expect(isPrefixSearch('?feature=assist')).toBe(false)
        expect(isPrefixSearch('?feature=shell2,disableShell2')).toBe(false)
      })
    })

    // Follow-up Q (#2522): the tree as typing leaves it.
    describe('treeFilter', () => {
      const wall = {expressID: 400, type: 'IFCWALL', Name: {value: 'Wall'}, children: []}
      const level = {...storey, children: [together, wall]}
      const tree = {...rootElement, children: [level]}
      const types = [...elementTypesMap, {name: 'IFCWALL', elements: [{expressID: 400}]}]

      // Break-it: keep a node with no hit under it, and Wall stays.
      it('keeps the hits and the nodes down to them, opened, and leaves the tree as it was', () => {
        const hits = searchHits({searchIndex: {search: () => [396]}, query: 'x', rootElement: tree, elementTypesMap: types})
        const filtered = treeFilter({hits, treeRoot: tree, elementTypesMap: types})
        expect(filtered.root.expressID).toBe(89)
        expect(filtered.root.children.map((n) => n.expressID)).toEqual([154])
        expect(filtered.root.children[0].children).toEqual([{...together, children: []}])
        expect(filtered.expandedIds.sort()).toEqual(['154', '89', 'IFCBUILDINGELEMENTPROXY'])
        expect(filtered.types).toEqual([{name: 'IFCBUILDINGELEMENTPROXY', elements: [{expressID: 396}]}])
        expect(level.children).toEqual([together, wall])
      })

      it('keeps a container hit with only its hit children, and is null without hits', () => {
        const hits = searchHits({searchIndex: {search: () => [154]}, query: 'x', rootElement: tree, elementTypesMap: types})
        const filtered = treeFilter({hits, treeRoot: tree, elementTypesMap: types})
        expect(filtered.root.children[0].children).toEqual([])
        expect(treeFilter({hits: [], treeRoot: tree, elementTypesMap: types})).toBeNull()
      })

      it('keeps only what is under the tree\'s root', () => {
        const hits = searchHits({
          searchIndex: {search: () => [400, 396]}, query: 'x', rootElement: tree, elementTypesMap: types, scopeKey: '396'})
        const filtered = treeFilter({hits, treeRoot: together, elementTypesMap: types})
        expect(filtered.root.expressID).toBe(396)
        expect(filtered.types.map((t) => t.name)).toEqual(['IFCBUILDINGELEMENTPROXY'])
      })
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
