import useStore from '../../store/useStore'
import * as refsModule from '../../tools/refs'
import {loadFixture} from '../../tools/tools.fixture'
import {selectionRefs} from '../../tools/viewTools'
import {
  addPin,
  chipRow,
  pinResolves,
  pinSelection,
  pinsOf,
  removePin,
  resolvingPinKeys,
  resetSelectionPins,
  selectionCount,
  selectionKey,
  selectionName,
  selectionPinKey,
  selectionPinRefs,
  serialFor,
  shownPins,
  subscribePins,
  unpinSelection,
} from './selectionPins'


jest.mock('../../viewer/ShareViewer', () => ({}))
jest.mock('postprocessing', () => ({BlendFunction: {SCREEN: 1}}))


// A canonical compressed GlobalId (model-edit.md §5), standing in for the
// one the fixture's wall carries (the fixture's own are not canonical).
const CANONICAL = '2O2Fr$t4X7Zf8NOew3FLOH'
// The fixture's walls (tools.fixture.js makeTree).
const WALL_A = 100
const WALL_B = 101
const WINDOW_1 = 102
const WINDOW_2 = 103
const WALL_C = 200
const WINDOW_3 = 201
const DOOR = 202
// A canonical GlobalId is 22 characters.
const GLOBAL_ID_TAIL = 21
const MAX_DESKTOP = 3
const MAX_PHONE = 1


/**
 * @param {string} key
 * @param {string} [label]
 * @return {object} a pin
 */
function pin(key, label = key) {
  return {key, refs: key.split(' '), label, count: key.split(' ').length}
}


/**
 * @param {object} row from chipRow
 * @return {Array<string>} each chip's key, '*' for the unpinned selection's,
 *   active ones marked with '!'
 */
function keysOf(row) {
  return row.chips.map(({pin: p, isActive}) => `${p ? p.key : '*'}${isActive ? '!' : ''}`)
}


describe('Containers/Shell/selectionPins', () => {
  beforeEach(() => {
    resetSelectionPins()
  })


  describe('selectionKey', () => {
    it('is the refs sorted, so the same elements in another order are one key', () => {
      expect(selectionKey(['e8', 'e396'])).toBe(selectionKey(['e396', 'e8']))
      expect(selectionKey([])).toBe('')
    })
  })


  describe('addPin and removePin', () => {
    it('adds in pin order, and the same key twice is one pin', () => {
      const one = addPin([], pin('e1'))
      const two = addPin(one, pin('e2'))
      expect(two.map((p) => p.key)).toEqual(['e1', 'e2'])
      expect(addPin(two, pin('e1', 'renamed'))).toBe(two)
    })

    it('refuses a pin with no key or no refs', () => {
      const pins = [pin('e1')]
      expect(addPin(pins, {key: '', refs: []})).toBe(pins)
      expect(addPin(pins, {key: 'e2', refs: []})).toBe(pins)
      expect(addPin(pins, null)).toBe(pins)
    })

    it('removes by key, and leaves the list alone for another key', () => {
      const pins = [pin('e1'), pin('e2')]
      expect(removePin(pins, 'e1').map((p) => p.key)).toEqual(['e2'])
      expect(removePin(pins, 'e9')).toBe(pins)
    })
  })


  describe('shownPins', () => {
    it('leaves out pins that do not resolve, keeping their order', () => {
      const pins = [pin('e1'), pin('e2'), pin('e3')]
      expect(shownPins(pins, (p) => p.key !== 'e2').map((p) => p.key)).toEqual(['e1', 'e3'])
    })
  })


  describe('chipRow', () => {
    it('is the pins in pin order, then the unpinned selection, marked active', () => {
      const row = chipRow({pins: [pin('e1'), pin('e2')], activeKey: 'e3', max: MAX_DESKTOP})
      expect(keysOf(row)).toEqual(['e1', 'e2', '*!'])
      expect(row.overflow).toEqual([])
    })

    it('marks a pinned selection active in its place, with no second chip', () => {
      const row = chipRow({pins: [pin('e1'), pin('e2')], activeKey: 'e1', max: MAX_DESKTOP})
      expect(keysOf(row)).toEqual(['e1!', 'e2'])
    })

    it('has no active chip with nothing selected', () => {
      expect(keysOf(chipRow({pins: [pin('e1')], activeKey: '', max: MAX_DESKTOP}))).toEqual(['e1'])
      expect(keysOf(chipRow({pins: [], activeKey: '', max: MAX_DESKTOP}))).toEqual([])
    })

    it('draws a selection with no refs yet as the unpinned chip', () => {
      expect(keysOf(chipRow({pins: [pin('e1')], activeKey: '', hasActive: true, max: MAX_DESKTOP})))
        .toEqual(['e1', '*!'])
    })

    // D16: the selection's chip stays, the newest pins fill the rest, the
    // oldest overflow.
    it('overflows the oldest pins past the most, keeping the selection', () => {
      const pins = [pin('e1'), pin('e2'), pin('e3'), pin('e4')]
      const row = chipRow({pins, activeKey: 'e9', max: MAX_DESKTOP})
      expect(keysOf(row)).toEqual(['e3', 'e4', '*!'])
      expect(row.overflow.map((p) => p.key)).toEqual(['e1', 'e2'])
    })

    it('keeps an old pin that is the selection, and overflows another instead', () => {
      const pins = [pin('e1'), pin('e2'), pin('e3'), pin('e4')]
      const row = chipRow({pins, activeKey: 'e1', max: MAX_DESKTOP})
      expect(keysOf(row)).toEqual(['e1!', 'e3', 'e4'])
      expect(row.overflow.map((p) => p.key)).toEqual(['e2'])
    })

    it('on a phone shows one chip: the selection, else the newest pin', () => {
      const pins = [pin('e1'), pin('e2')]
      expect(keysOf(chipRow({pins, activeKey: 'e9', max: MAX_PHONE}))).toEqual(['*!'])
      const idle = chipRow({pins, activeKey: '', max: MAX_PHONE})
      expect(keysOf(idle)).toEqual(['e2'])
      expect(idle.overflow.map((p) => p.key)).toEqual(['e1'])
    })
  })


  describe('the page-memory store', () => {
    it('keeps pins per model', () => {
      pinSelection('a', pin('e1'))
      pinSelection('b', pin('e2'))
      expect(pinsOf('a').map((p) => p.key)).toEqual(['e1'])
      expect(pinsOf('b').map((p) => p.key)).toEqual(['e2'])
      expect(pinsOf('c')).toEqual([])
      expect(pinsOf(null)).toEqual([])
    })

    it('keeps the same array until a change, and tells subscribers of each', () => {
      const listener = jest.fn()
      const unsubscribe = subscribePins(listener)
      pinSelection('a', pin('e1'))
      const held = pinsOf('a')
      expect(pinsOf('a')).toBe(held)
      pinSelection('a', pin('e1'))
      expect(pinsOf('a')).toBe(held)
      expect(listener).toHaveBeenCalledTimes(1)
      unpinSelection('a', 'e1')
      expect(pinsOf('a')).toEqual([])
      expect(listener).toHaveBeenCalledTimes(2)
      unsubscribe()
      pinSelection('a', pin('e2'))
      expect(listener).toHaveBeenCalledTimes(2)
    })

    it('pins nothing without a model', () => {
      pinSelection(null, pin('e1'))
      expect(pinsOf(null)).toEqual([])
    })

    it('numbers unnamed selections per page, the same one keeping its number', () => {
      expect(serialFor('a', 'e1')).toBe(1)
      expect(serialFor('a', 'e2')).toBe(2)
      expect(serialFor('a', 'e1')).toBe(1)
      // Another model's selection is another selection.
      expect(serialFor('b', 'e1')).toBe(3)
    })
  })


  describe('against a loaded model', () => {
    beforeEach(async () => {
      await loadFixture()
    })

    /**
     * Select elements as the funnel does.
     *
     * @param {Array<number>} ids
     * @param {object|null} selectedElement the first one's properties
     */
    function select(ids, selectedElement) {
      useStore.setState({
        selectedElements: ids.map(String), selectedAnchorIds: ids.map(String), selectedElement,
        selectedOccurrencePath: null, selectedOccurrenceRows: null,
      })
    }

    it('keys the selection by the tools\' refs and stores the stable GlobalId ref', () => {
      const {searchIndex} = useStore.getState()
      useStore.setState({
        searchIndex: {
          getGlobalIdByExpressId: (id) => (String(id) === String(WALL_A) ? CANONICAL : undefined),
          getExpressIdByGlobalId: (g) => (g === CANONICAL ? String(WALL_A) : searchIndex.getExpressIdByGlobalId(g)),
        },
      })
      select([WALL_A, WALL_B], null)
      expect(selectionPinRefs(useStore.getState())).toEqual({key: 'e100 e101', refs: [`g${CANONICAL}`, 'e101']})
    })

    // A GLB cache hit's index has no GlobalIds (model-edit.md §5.1).
    it('keeps the tools\' ref where no GlobalId resolves back to the element', () => {
      useStore.setState({searchIndex: {getGlobalIdByExpressId: () => CANONICAL, getExpressIdByGlobalId: () => '102'}})
      select([WALL_A], {expressID: WALL_A})
      expect(selectionPinRefs(useStore.getState()).refs).toEqual(['e100'])
    })

    it('has no refs with nothing selected', () => {
      select([], null)
      expect(selectionPinRefs(useStore.getState())).toEqual({key: '', refs: []})
    })

    // Review of #2592: resolveRefs indexes the whole model on each call, so
    // a call per element cost the selection's size times the model's.
    describe('resolver work for many elements', () => {
      const MANY = [WALL_A, WALL_B, WINDOW_1, WINDOW_2, WALL_C, WINDOW_3, DOOR]
      // A canonical GlobalId per element, the index answering both ways.
      const gOf = (id) => `0${String(id).padStart(GLOBAL_ID_TAIL, 'A')}`
      let spy

      beforeEach(() => {
        useStore.setState({
          searchIndex: {
            getGlobalIdByExpressId: (id) => gOf(Number(id)),
            getExpressIdByGlobalId: (g) => {
              const id = MANY.find((each) => gOf(each) === g)
              return id === undefined ? undefined : String(id)
            },
          },
        })
        spy = jest.spyOn(refsModule, 'resolveRefs')
      })

      afterEach(() => {
        spy.mockRestore()
      })

      it('keys the selection without resolving anything', () => {
        select(MANY, null)
        expect(selectionPinKey(useStore.getState())).toBe(MANY.map((id) => `e${id}`).sort().join(' '))
        expect(spy).not.toHaveBeenCalled()
      })

      it('upgrades every element\'s ref in one resolver call', () => {
        select(MANY, null)
        const {refs} = selectionPinRefs(useStore.getState())
        expect(refs).toEqual(MANY.map((id) => `g${gOf(id)}`))
        expect(spy).toHaveBeenCalledTimes(1)
      })

      it('checks every pin in one resolver call', () => {
        const state = {...useStore.getState(), isModelReady: true}
        const pins = [pin('e100 e101'), pin('e102 e103 e200'), pin('e201 e999'), pin('e202')]
        expect([...resolvingPinKeys(pins, state)]).toEqual(['e100 e101', 'e102 e103 e200', 'e202'])
        expect(spy).toHaveBeenCalledTimes(1)
      })

      it('gives the same refs as a call each: some with GlobalIds, some without, one shared, a STEP row', () => {
        const shared = gOf(WALL_A)
        useStore.setState({
          searchIndex: {
            // 101 has none; 102 carries 100's GlobalId, which names 100.
            getGlobalIdByExpressId: (id) => ({[WALL_A]: shared, [WINDOW_1]: shared, [WALL_C]: gOf(WALL_C)})[Number(id)],
            getExpressIdByGlobalId: (g) => ({[shared]: String(WALL_A), [gOf(WALL_C)]: String(WALL_C)})[g],
          },
        })
        select([WALL_A, WALL_B, WINDOW_1, WALL_C, WINDOW_3], null)
        // 201 picked as one occurrence of a STEP row: its `o` ref stays.
        useStore.setState({selectedOccurrenceRows: [{nodeId: WINDOW_3, occurrencePath: [WINDOW_3], solidExpressId: null}]})
        const tools = selectionRefs(useStore.getState().viewer)
        expect(tools[4]).toMatch(/^o/)
        expect(selectionPinRefs(useStore.getState()).refs).toEqual([`g${shared}`, 'e101', 'e102', `g${gOf(WALL_C)}`, tools[4]])
        expect(spy).toHaveBeenCalledTimes(1)
      })

      it('keeps both elements\' `e` refs when their shared GlobalId names neither', () => {
        const shared = gOf(WALL_A)
        useStore.setState({
          searchIndex: {
            getGlobalIdByExpressId: (id) => ({[WALL_B]: shared, [WINDOW_1]: shared})[Number(id)],
            getExpressIdByGlobalId: (g) => (g === shared ? String(WALL_A) : undefined),
          },
        })
        select([WALL_B, WINDOW_1], null)
        expect(selectionPinRefs(useStore.getState()).refs).toEqual(['e101', 'e102'])
      })
    })

    it('resolves a pin while its elements are in the model, and not after', () => {
      const state = {...useStore.getState(), isModelReady: true}
      expect(pinResolves(pin('e100 e101'), state)).toBe(true)
      expect(pinResolves(pin('e100 e999'), state)).toBe(false)
      expect(pinResolves(pin('e100'), {...state, isModelReady: false})).toBe(false)
    })

    it('names one element by its own name, several by the first named, and waits for properties', () => {
      select([WALL_A], {expressID: WALL_A, Name: {value: 'Wall A'}})
      expect(selectionName(useStore.getState())).toEqual({name: 'Wall A', isKnown: true})
      // The last's properties (the ones CadView reads) unnamed: the tree's
      // first named one.
      select([WALL_A, WALL_B], {expressID: WALL_B})
      expect(selectionName(useStore.getState())).toEqual({name: 'Wall A', isKnown: true})
      expect(selectionCount(useStore.getState())).toBe(2)
      select([WALL_A], {expressID: WALL_A})
      expect(selectionName(useStore.getState())).toEqual({name: null, isKnown: true})
      select([WALL_A], null)
      expect(selectionName(useStore.getState())).toEqual({name: null, isKnown: false})
    })

    // Review of #2592: CadView keeps the selection before's properties until
    // the read for this one lands.
    it('does not take the selection before\'s name while this one\'s properties load', () => {
      select([WALL_B], {expressID: WALL_A, Name: {value: 'Wall A'}})
      expect(selectionName(useStore.getState())).toEqual({name: null, isKnown: false})
      select([WALL_B], {expressID: WALL_B, Name: {value: 'Wall B'}})
      expect(selectionName(useStore.getState())).toEqual({name: 'Wall B', isKnown: true})
      // Several: the properties are the last anchor's, so the first's are stale.
      select([WALL_A, WALL_B], {expressID: WALL_A, Name: {value: 'Wall A'}})
      expect(selectionName(useStore.getState())).toEqual({name: null, isKnown: false})
    })

    it('takes a STEP occurrence leaf\'s properties as this selection\'s', () => {
      // A scene pick on a cached GLB: the anchor is the shared shape, the
      // properties are the occurrence path's leaf (CadView reads it when the
      // shape misses).
      const shape = 900
      const leaf = 901
      useStore.setState({
        selectedElements: [String(shape)], selectedAnchorIds: [String(shape)],
        selectedOccurrencePath: [1, leaf], selectedElement: {expressID: leaf, Name: {value: 'Nut'}},
      })
      expect(selectionName(useStore.getState())).toEqual({name: 'Nut', isKnown: true})
      useStore.setState({selectedOccurrencePath: [1, leaf + 1]})
      expect(selectionName(useStore.getState())).toEqual({name: null, isKnown: false})
    })
  })
})
