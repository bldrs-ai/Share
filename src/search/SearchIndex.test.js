/* eslint-disable no-magic-numbers */
import SearchIndex from './SearchIndex'


jest.mock('@bldrs-ai/ifclib', () => ({
  getType: (model, elt) => (elt && elt.type) || null,
  getName: (elt) => (elt && elt.Name && elt.Name.value) || null,
  reifyName: (model, elt) => (elt && elt.LongName && elt.LongName.value) || null,
  getDescription: (elt) => (elt && elt.Description && elt.Description.value) || null,
}))


/**
 * Build an IFC-like element.
 *
 * @param {object} overrides
 * @return {object}
 */
function makeElt(overrides = {}) {
  return {
    children: [],
    ...overrides,
  }
}


describe('search/SearchIndex', () => {
  let index
  let model

  beforeEach(() => {
    index = new SearchIndex()
    model = {} // `model` is opaque to the index — just needs to exist.
  })


  describe('tokenize', () => {
    it('splits a string into a set of word tokens', () => {
      const tokens = index.tokenize('Exterior Concrete Wall')
      expect(tokens).toBeInstanceOf(Set)
      expect(Array.from(tokens).sort()).toEqual(['Concrete', 'Exterior', 'Wall'])
    })

    it('handles punctuation and multiple spaces', () => {
      const tokens = index.tokenize('Level-1: foo,  bar!')
      expect(Array.from(tokens).sort()).toEqual(['1', 'Level', 'bar', 'foo'])
    })
  })


  describe('indexElement + search', () => {
    it('finds an element by its exact IFC type', () => {
      const wall = makeElt({
        expressID: 42,
        type: 'IFCWALL',
        GlobalId: {value: 'gid-wall'},
      })
      index.indexElement(model, wall)

      expect(index.search('IFCWALL')).toEqual([42])
    })

    it('also indexes the type with the IFC prefix stripped', () => {
      const wall = makeElt({expressID: 7, type: 'IFCWALL'})
      index.indexElement(model, wall)

      expect(index.search('WALL')).toEqual([7])
    })

    it('is case-insensitive on types', () => {
      const door = makeElt({expressID: 9, type: 'IFCDOOR'})
      index.indexElement(model, door)

      expect(index.search('ifcdoor')).toEqual([9])
      expect(index.search('door')).toEqual([9])
    })

    it('finds an element by its exact Name', () => {
      const elt = makeElt({
        expressID: 1,
        type: 'IFCWALL',
        Name: {value: 'Exterior Wall'},
      })
      index.indexElement(model, elt)

      expect(index.search('Exterior Wall')).toEqual([1])
    })

    it('finds an element by a single token of its Name', () => {
      const elt = makeElt({
        expressID: 1,
        type: 'IFCWALL',
        Name: {value: 'Exterior Concrete Wall'},
      })
      index.indexElement(model, elt)

      expect(index.search('Concrete')).toEqual([1])
      expect(index.search('exterior')).toEqual([1])
    })

    it('finds an element by its GlobalId', () => {
      const elt = makeElt({
        expressID: 11,
        type: 'IFCDOOR',
        GlobalId: {value: '0aBcDeFgHiJkLmNoPqRsTu'},
      })
      index.indexElement(model, elt)

      expect(index.search('0aBcDeFgHiJkLmNoPqRsTu')).toEqual([11])
    })

    it('finds an element by its expressID string', () => {
      const elt = makeElt({expressID: 123, type: 'IFCWALL'})
      index.indexElement(model, elt)

      expect(index.search('123')).toEqual([123])
    })

    it('recurses into children', () => {
      const grandchild = makeElt({expressID: 3, type: 'IFCDOOR'})
      const child = makeElt({
        expressID: 2,
        type: 'IFCBUILDINGSTOREY',
        children: [grandchild],
      })
      const root = makeElt({
        expressID: 1,
        type: 'IFCPROJECT',
        children: [child],
      })

      index.indexElement(model, root)

      expect(index.search('IFCDOOR').sort()).toEqual([3])
      expect(index.search('IFCPROJECT').sort()).toEqual([1])
      expect(index.search('IFCBUILDINGSTOREY').sort()).toEqual([2])
    })

    it('returns every expressID that matches the type', () => {
      index.indexElement(model, makeElt({expressID: 1, type: 'IFCPROJECT', children: [
        makeElt({expressID: 10, type: 'IFCWALL'}),
        makeElt({expressID: 20, type: 'IFCWALL'}),
        makeElt({expressID: 30, type: 'IFCDOOR'}),
      ]}))

      expect(index.search('IFCWALL').sort((a, b) => a - b)).toEqual([10, 20])
    })

    it('filters out matches whose expressID is missing or not a number', () => {
      // Element with no expressID should not produce a result even though
      // its name is indexed.
      const noId = makeElt({type: 'IFCWALL', Name: {value: 'Ghost'}})
      const real = makeElt({expressID: 5, type: 'IFCWALL', Name: {value: 'Ghost'}})
      index.indexElement(model, noId)
      index.indexElement(model, real)

      expect(index.search('Ghost')).toEqual([5])
    })

    it('returns an empty array on a complete miss', () => {
      index.indexElement(model, makeElt({expressID: 1, type: 'IFCWALL'}))
      expect(index.search('NOTHING_MATCHES')).toEqual([])
    })
  })


  describe('clearIndex', () => {
    it('removes all previously-indexed entries', () => {
      index.indexElement(model, makeElt({expressID: 1, type: 'IFCWALL'}))
      expect(index.search('IFCWALL')).toEqual([1])

      index.clearIndex()

      expect(index.search('IFCWALL')).toEqual([])
      expect(index.search('WALL')).toEqual([])
    })
  })


  // The new shell's path search (#2532): `search(query, {prefix: true})`.
  describe('prefix option', () => {
    /** @return {object} a small model: two walls, a door, a storey */
    function buildModel() {
      return makeElt({expressID: 1, type: 'IFCBUILDINGSTOREY', Name: {value: 'Level 1'}, children: [
        makeElt({expressID: 10, type: 'IFCWALL', Name: {value: 'Exterior Concrete Wall'},
          GlobalId: {value: '2aBcDeFgHiJkLmNoPqRsTu'}}),
        makeElt({expressID: 12, type: 'IFCWALLSTANDARDCASE', Name: {value: 'Wall'},
          LongName: {value: 'Partition Wall'}}),
        makeElt({expressID: 123, type: 'IFCDOOR', Name: {value: 'Door'},
          Description: {value: 'Fire rated'}}),
      ]})
    }

    beforeEach(() => {
      index.indexElement(model, buildModel())
    })

    const sorted = (ids) => [...ids].sort((a, b) => a - b)

    it('is off by default: every old caller stays exact', () => {
      expect(index.search('Ext')).toEqual([])
      expect(index.search('Ext', {})).toEqual([])
      expect(index.search('Ext', {prefix: false})).toEqual([])
      expect(index.search('wall')).toEqual([10, 12])
    })

    it('matches the start of a full name and of each word of it, without regard to case', () => {
      expect(index.search('Ext', {prefix: true})).toEqual([10])
      expect(index.search('exterior conc', {prefix: true})).toEqual([10])
      expect(index.search('CONC', {prefix: true})).toEqual([10])
      expect(index.search('lev', {prefix: true})).toEqual([1])
    })

    it('matches the start of the reified name and its words', () => {
      expect(index.search('Parti', {prefix: true})).toEqual([12])
    })

    it('matches the start of a type, with and without its IFC prefix', () => {
      expect(index.search('IFCDO', {prefix: true})).toEqual([123])
      expect(index.search('do', {prefix: true})).toEqual([123])
      expect(sorted(index.search('ifc', {prefix: true}))).toEqual([1, 10, 12, 123])
      expect(sorted(index.search('wallst', {prefix: true}))).toEqual([12])
    })

    it('matches the start of a GlobalId and of a description word', () => {
      expect(index.search('2aBcD', {prefix: true})).toEqual([10])
      expect(index.search('2abcd', {prefix: true})).toEqual([10])
      expect(index.search('fir', {prefix: true})).toEqual([123])
    })

    it('keeps the element id exact: a number\'s start is noise', () => {
      expect(index.search('12', {prefix: true})).toEqual([12])
      expect(index.search('123', {prefix: true})).toEqual([123])
      expect(index.search('1', {prefix: true})).toEqual([1])
    })

    it('puts the exact matches first, then the prefix matches in key order, each once', () => {
      // 'wall' is a whole word of 10's and 12's names, and the type
      // IFCWALL's stem: exact. IFCWALLSTANDARDCASE's stem only starts with it.
      const ids = index.search('wall', {prefix: true})
      expect(ids).toEqual([10, 12])
      // 'w': nothing is exact; the keys in order are 'wall' (10, 12) then
      // 'wallstandardcase' (12 again, once).
      expect(index.search('w', {prefix: true})).toEqual([10, 12])
      // 'door' is exact for 123 and the start of nothing else; 'd' puts
      // 'door' (123) first by key order.
      expect(index.search('d', {prefix: true})).toEqual([123])
    })

    // Break-it: look the prefixes up before the exact keys, and the
    // wallpaper (a name that starts with 'wall') comes before the wall (a
    // type whose stem is 'wall').
    it('lists an exact match in one table before a prefix match in another', () => {
      const other = new SearchIndex()
      other.indexElement(model, makeElt({expressID: 1, type: 'IFCPROJECT', children: [
        makeElt({expressID: 61, type: 'IFCCOVERING', Name: {value: 'Wallpaper'}}),
        makeElt({expressID: 60, type: 'IFCWALL'}),
      ]}))
      expect(other.search('wall', {prefix: true})).toEqual([60, 61])
    })

    it('matches nothing on an empty query', () => {
      expect(index.search('', {prefix: true})).toEqual([])
    })

    it('answers from the index as it is now, after a clear and after more elements', () => {
      expect(index.search('Ext', {prefix: true})).toEqual([10])
      index.clearIndex()
      expect(index.search('Ext', {prefix: true})).toEqual([])
      index.indexElement(model, makeElt({expressID: 40, type: 'IFCSLAB', Name: {value: 'Extension'}}))
      expect(index.search('Ext', {prefix: true})).toEqual([40])
      index.indexElement(model, makeElt({expressID: 41, type: 'IFCSLAB', Name: {value: 'Extra'}}))
      expect(index.search('Ext', {prefix: true})).toEqual([40, 41])
    })
  })


  describe('getGlobalIdByExpressId / getExpressIdByGlobalId', () => {
    it('round-trips between GlobalId and expressID', () => {
      const elt = makeElt({
        expressID: 77,
        type: 'IFCDOOR',
        GlobalId: {value: 'GID-XYZ'},
      })
      index.indexElement(model, elt)

      expect(index.getGlobalIdByExpressId('77')).toBe('GID-XYZ')
      expect(index.getExpressIdByGlobalId('GID-XYZ')).toBe('77')
    })

    it('returns undefined for unknown ids', () => {
      expect(index.getGlobalIdByExpressId('9999')).toBeUndefined()
      expect(index.getExpressIdByGlobalId('no-such-gid')).toBeUndefined()
    })
  })
})
