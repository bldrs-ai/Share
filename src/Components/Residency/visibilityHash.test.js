/* eslint-disable no-magic-numbers */
import {BufferGeometry, Group, Mesh, MeshBasicMaterial} from 'three'
import IfcIsolator from '../../viewer/three/IfcIsolator'
import {captureVisibility, restoreVisibility} from '../../viewer/three/visibilityState'
import {hasKeptVisibility} from '../../viewer/rootAttachment'
import {
  VISIBILITY_TERMS_MAX_CHARS,
  applyVisibilityHash,
  readVisibilityHash,
  visibilityRefs,
  writeVisibilityHash,
} from './visibilityHash'


jest.mock('../../viewer/ShareViewer', () => ({}))
jest.mock('postprocessing', () => ({
  BlendFunction: {SCREEN: 1},
}))
jest.mock('../../store/useStore', () => ({
  __esModule: true,
  default: {
    getState: jest.fn(() => ({elementTypesMap: [], selectedElements: []})),
    subscribe: jest.fn(),
    setState: jest.fn(),
  },
}))


/**
 * @param {string} [initial]
 * @return {object} a location double with a normalized `hash`
 */
function loc(initial = '') {
  let value = initial
  return {
    get hash() {
      return value
    },
    set hash(next) {
      value = next && !next.startsWith('#') ? `#${next}` : next
    },
  }
}


/**
 * A viewer around a real IfcIsolator, as IfcIsolator.test.js builds one.
 *
 * @return {object} viewer, with `.isolator`
 */
function makeViewer() {
  const context = {
    getScene: () => ({add: jest.fn(), remove: jest.fn()}),
    getPickableModels: () => [],
    getClippingPlanes: () => [],
    renderer: {update: jest.fn()},
    items: {pickableIfcModels: []},
  }
  const viewer = {
    postProcessor: {createOutlineEffect: jest.fn(() => ({setSelection: jest.fn()}))},
    setSelection: jest.fn(),
    setInstanceSelection: jest.fn(),
    getSelectedIds: jest.fn(() => []),
    highlighter: {setHighlighted: jest.fn()},
    _clearPreselectionForAllModels: jest.fn(),
    _clearConwaySelectionSubsets: jest.fn(),
  }
  viewer.isolator = new IfcIsolator(context, viewer)
  return viewer
}


/**
 * An ADF-shaped scene graph, named and tagged the way convertToShareModel
 * leaves one:
 *
 *   root 0 ─ Upper Jaw 1 ─┬─ facc 2 (loader-hidden)
 *                         └─ Tooth 3 ─ crown 4, Tooth 5 ─ crown 6
 *
 * @return {object} the root and its nodes by name
 */
function makeAdf() {
  const tag = (obj, id, name) => {
    obj.expressID = id
    obj.name = name
    if (id > 0) {
      obj.Name = {value: name}
    }
    return obj
  }
  const crown = (id) => tag(new Mesh(new BufferGeometry(), new MeshBasicMaterial()), id, 'crown')
  const root = tag(new Group(), 0, 'scene')
  const jaw = tag(new Group(), 1, 'Upper Jaw')
  const facc = tag(new Group(), 2, 'facc')
  facc.visible = false
  const tooth3 = tag(new Group(), 3, 'Tooth')
  const crown4 = crown(4)
  const tooth5 = tag(new Group(), 5, 'Tooth')
  const crown6 = crown(6)
  tooth3.add(crown4)
  tooth5.add(crown6)
  jaw.add(facc, tooth3, tooth5)
  root.add(jaw)
  const node = (obj) => ({expressID: obj.expressID, children: obj.children.map(node)})
  root.getSpatialStructure = () => Promise.resolve(node(root))
  return {root, facc, crown4, crown6}
}


/**
 * Load a fresh copy of the ADF into a fresh viewer, as a cold load does.
 *
 * @return {Promise<object>} `{viewer, ...makeAdf()}`
 */
async function loadAdf() {
  const viewer = makeViewer()
  const adf = makeAdf()
  await viewer.isolator.setModel(adf.root)
  return {viewer, ...adf}
}


describe('Components/Residency/visibilityHash', () => {
  describe('scene-graph (ADF) round trip', () => {
    it('writes nothing for the loader\'s defaults', async () => {
      const {viewer} = await loadAdf()
      const location = loc('#c:1,2,3,4,5,6')
      writeVisibilityHash(location, viewer)
      expect(location.hash).toBe('#c:1,2,3,4,5,6')
      expect(readVisibilityHash(location)).toBeNull()
    })

    it('writes a tooth hidden from its eye as its name path, and opens it hidden', async () => {
      const sender = await loadAdf()
      sender.viewer.isolator.hideElementsById(sender.viewer.isolator.flattenChildren(5))
      const location = loc('#c:1,2,3,4,5,6')
      writeVisibilityHash(location, sender.viewer)
      // Tooth 5 is the second `Tooth`; its crown follows it.
      expect(location.hash).toBe('#c:1,2,3,4,5,6;d:hide=nUpper%20Jaw/Tooth~2')

      const receiver = await loadAdf()
      expect(applyVisibilityHash(location, receiver.viewer, null)).toEqual([])
      expect(receiver.viewer.isolator.hiddenIds.sort()).toEqual([2, 5, 6])
      expect([receiver.crown4.visible, receiver.crown6.visible, receiver.facc.visible])
        .toEqual([true, false, false])
    })

    it('writes Show All as the default-hidden overlay shown', async () => {
      const sender = await loadAdf()
      sender.viewer.isolator.unHideAllElements()
      const location = loc()
      writeVisibilityHash(location, sender.viewer)
      expect(location.hash).toBe('#d:show=nUpper%20Jaw/facc')

      const receiver = await loadAdf()
      applyVisibilityHash(location, receiver.viewer, null)
      expect(receiver.viewer.isolator.hiddenIds).toEqual([])
      expect(receiver.facc.visible).toBe(true)
    })

    it('writes isolation, and opens isolated', async () => {
      const sender = await loadAdf()
      sender.viewer.getSelectedIds.mockReturnValue([4])
      sender.viewer.isolator.isolateSelectedElements()
      const location = loc()
      writeVisibilityHash(location, sender.viewer)
      expect(location.hash).toBe('#d:iso=nUpper%20Jaw/Tooth/crown')

      const receiver = await loadAdf()
      applyVisibilityHash(location, receiver.viewer, null)
      expect(receiver.viewer.isolator.tempIsolationModeOn).toBe(true)
      expect(receiver.viewer.isolator.isolatedIds).toEqual([4])
      expect([receiver.crown4.visible, receiver.crown6.visible]).toEqual([true, false])
      // Ending isolation brings back the defaults, not an all-shown model.
      receiver.viewer.isolator.resetTempIsolation()
      expect([receiver.crown6.visible, receiver.facc.visible]).toEqual([true, false])
    })

    it('keeps the display terms, and they keep it', async () => {
      const sender = await loadAdf()
      sender.viewer.isolator.hideElementsById(sender.viewer.isolator.flattenChildren(3))
      const location = loc('#d:color=src,wire=1')
      writeVisibilityHash(location, sender.viewer)
      expect(location.hash).toBe('#d:color=src,wire=1,hide=nUpper%20Jaw/Tooth')
      sender.viewer.isolator.unHideElementsById(sender.viewer.isolator.flattenChildren(3))
      writeVisibilityHash(location, sender.viewer)
      expect(location.hash).toBe('#d:color=src,wire=1')
    })

    it('leaves the model alone for a link without visibility terms', async () => {
      const {viewer, crown4} = await loadAdf()
      viewer.isolator.hideElementsById(viewer.isolator.flattenChildren(3))
      expect(applyVisibilityHash(loc('#d:color=src'), viewer, null)).toEqual([])
      expect(crown4.visible).toBe(false)
    })

    it('applies what resolves and returns what doesn\'t', async () => {
      const {viewer, crown4} = await loadAdf()
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
      const unresolved = applyVisibilityHash(
        loc('#d:hide=nUpper%20Jaw/Tooth+nLower%20Jaw+bogus+o12.34'), viewer, null)
      expect(unresolved).toEqual(['nLower%20Jaw', 'bogus', 'o12.34'])
      expect(crown4.visible).toBe(false)
      expect(warn).toHaveBeenCalledTimes(1)
      warn.mockRestore()
    })

    // Review of #2604, round 4: a loader's hide the user took away (Show all)
    // was written to the link and kept in a view state as a `show`, which
    // drew the overlay under a hide the user made after it. Sender, cold
    // link and return to a kept model draw the same set.
    describe('the loader\'s hides, by link and by return', () => {
      /**
       * @param {object} adf from loadAdf
       * @return {object} what it draws: the overlay and crowns' flags, and
       *   the elements the rules leave out
       */
      function shown({viewer, facc, crown4, crown6}) {
        return {
          visible: [facc.visible, crown4.visible, crown6.visible],
          undrawn: [...viewer.isolator._undrawnIds].sort(),
        }
      }

      /**
       * @param {object} sender from loadAdf, its state built
       * @return {Promise<object>} `{linked, returned, location}`
       */
      async function bothWays(sender) {
        const location = loc()
        writeVisibilityHash(location, sender.viewer)
        const linked = await loadAdf()
        expect(applyVisibilityHash(location, linked.viewer, null)).toEqual([])
        const returned = await loadAdf()
        const kept = captureVisibility(sender.viewer.isolator)
        // A return puts back only a state that holds something.
        if (hasKeptVisibility(kept)) {
          restoreVisibility(returned.viewer.isolator, kept)
        }
        expect(shown(linked)).toEqual(shown(sender))
        expect(shown(returned)).toEqual(shown(sender))
        return {linked, returned, location}
      }

      it('(d) untouched: the overlay hidden', async () => {
        const sender = await loadAdf()
        await bothWays(sender)
        expect(sender.facc.visible).toBe(false)
      })

      it('(c) Show all: the overlay drawn', async () => {
        const sender = await loadAdf()
        sender.viewer.isolator.unHideAllElements()
        const {location} = await bothWays(sender)
        expect(sender.facc.visible).toBe(true)
        expect(location.hash).toBe('#d:show=nUpper%20Jaw/facc')
      })

      // Break-it: in visibilityRules#isDrawn, draw a show outside every
      // isolated node, and the linked overlay is drawn.
      it('(a) Show all, then isolate a tooth: the overlay not drawn, and drawn again at the end', async () => {
        const sender = await loadAdf()
        sender.viewer.isolator.unHideAllElements()
        sender.viewer.isolator.isolateElementsById([3, 4])
        expect(sender.facc.visible).toBe(false)
        const {linked, returned} = await bothWays(sender)
        for (const fixture of [sender, linked, returned]) {
          fixture.viewer.isolator.resetTempIsolation()
        }
        expect(shown(linked)).toEqual(shown(sender))
        expect(shown(returned)).toEqual(shown(sender))
        expect(sender.facc.visible).toBe(true)
      })

      // Break-it: write each loader's hide taken away as a `show` again
      // (drop `hasHideAbove` in ruleRefs), or kept it as a show rule in
      // captureVisibility, and the overlay is drawn under the hidden jaw.
      it('(b) Show all, then hide the jaw: the overlay hidden with it', async () => {
        const sender = await loadAdf()
        sender.viewer.isolator.unHideAllElements()
        sender.viewer.isolator.hideElementsById([1])
        const {location, returned} = await bothWays(sender)
        expect(sender.facc.visible).toBe(false)
        expect(location.hash).toBe('#d:hide=nUpper%20Jaw')
        // The return is exact: showing the jaw again shows the overlay, as on
        // the sender. (The link can't say the default hide went; its
        // recipient keeps the overlay hidden then, as on main.)
        for (const fixture of [sender, returned]) {
          fixture.viewer.isolator.unHideElementsById([1])
        }
        expect(shown(returned)).toEqual(shown(sender))
        expect(sender.facc.visible).toBe(true)
      })

      // Review of #2604, round 5. Break-it: leave the overlay's default hide
      // out of the link whenever a hide is above it (drop the drawn check in
      // ruleRefs), and the linked overlay, isolated under the hidden jaw,
      // opens with its default hide back and is not drawn.
      it('(e) Show all, hide the jaw, then isolate the overlay: the overlay drawn', async () => {
        const sender = await loadAdf()
        sender.viewer.isolator.unHideAllElements()
        sender.viewer.isolator.hideElementsById([1])
        sender.viewer.isolator.isolateElementsById([2])
        expect(sender.facc.visible).toBe(true)
        const {location, returned} = await bothWays(sender)
        expect(location.hash).toBe('#d:hide=nUpper%20Jaw,show=nUpper%20Jaw/facc,iso=nUpper%20Jaw/facc')
        // The return is exact past the isolation too: the overlay goes back
        // under the hidden jaw. (The link's recipient keeps it drawn then:
        // one `show` term can't say both "the default went" and "no rule".)
        for (const fixture of [sender, returned]) {
          fixture.viewer.isolator.resetTempIsolation()
        }
        expect(shown(returned)).toEqual(shown(sender))
        expect(sender.facc.visible).toBe(false)
      })

      // #2609: the loader's hides are rules too, so the hides switched off
      // draw the overlay, under the user's hidden jaw as well. Break-it: keep
      // only the `hasHideAbove` test in ruleRefs (drop the drawn check), and the
      // linked overlay stays hidden.
      it('(f) the hides switched off: the overlay drawn, and kept off on a return', async () => {
        for (const build of [() => {}, (isolator) => {
          isolator.unHideAllElements()
          isolator.hideElementsById([1])
        }]) {
          const sender = await loadAdf()
          build(sender.viewer.isolator)
          sender.viewer.isolator.setHidesOn(false)
          expect(sender.facc.visible).toBe(true)
          const {location, linked, returned} = await bothWays(sender)
          expect(location.hash).toBe('#d:show=nUpper%20Jaw/facc')
          expect(linked.viewer.isolator.areHidesOff()).toBe(false)
          expect(returned.viewer.isolator.areHidesOff()).toBe(true)
        }
      })

      // #2609. The isolation switched off is not in the link, and the rules
      // are written as the sender draws them: the overlay, back under the
      // hidden jaw, is not drawn, so no `show` is written for it. Break-it:
      // read `isElementDrawn` with the isolation on (as if never switched
      // off), and the recipient, who gets no isolation, draws the overlay
      // the sender doesn't.
      it('(g) Show all, hide the jaw, isolate the overlay, then switch the isolation off', async () => {
        const sender = await loadAdf()
        sender.viewer.isolator.unHideAllElements()
        sender.viewer.isolator.hideElementsById([1])
        sender.viewer.isolator.isolateElementsById([2])
        sender.viewer.isolator.setIsolationOn(false)
        expect(sender.facc.visible).toBe(false)
        const {location, linked, returned} = await bothWays(sender)
        expect(location.hash).toBe('#d:hide=nUpper%20Jaw')
        expect(linked.viewer.isolator.isIsolationOff()).toBe(false)
        // A return keeps it off, and back on it draws the overlay again.
        expect(returned.viewer.isolator.isIsolationOff()).toBe(true)
        returned.viewer.isolator.setIsolationOn(true)
        expect(returned.facc.visible).toBe(true)
      })

      it('a link written before #2546 opens the same', async () => {
        for (const [hash, expected] of [
          ['#d:show=nUpper%20Jaw/facc', [true, true, true]],
          ['#d:hide=nUpper%20Jaw', [false, false, false]],
          ['#d:show=nUpper%20Jaw/facc,iso=nUpper%20Jaw/Tooth', [false, true, false]],
        ]) {
          const receiver = await loadAdf()
          applyVisibilityHash(loc(hash), receiver.viewer, null)
          expect(shown(receiver).visible).toEqual(expected)
        }
      })
    })

    it('does nothing before the isolator has a model', () => {
      const viewer = makeViewer()
      const location = loc('#d:hide=e12')
      expect(writeVisibilityHash(location, viewer)).toBe(true)
      expect(location.hash).toBe('#d:hide=e12')
      expect(applyVisibilityHash(location, viewer, null)).toEqual([])
    })
  })


  describe('id-addressed models (IFC, STEP)', () => {
    /**
     * A stand-in isolator: `visibilityRefs` and `applyVisibilityHash` read
     * its state and call its methods, and the subset machinery a real one
     * drives for IFC is out of scope here.
     *
     * @param {object} [state]
     * @return {object} viewer
     */
    function stubViewer(state = {}) {
      const isolator = {
        ifcModel: {},
        _isSceneGraphModel: () => false,
        spatialStructure: {1: [2, 3], 2: [20, 21]},
        visualElementsIds: [20, 21, 3],
        defaultHiddenIds: [],
        hiddenIds: [],
        hiddenOccurrencePaths: new Map(),
        tempIsolationModeOn: false,
        isolatedIds: [],
        resetTempIsolation: jest.fn(),
        unHideAllElements: jest.fn(),
        hideElementsById: jest.fn(),
        hideOccurrences: jest.fn(),
        isolateElementsById: jest.fn(),
        isolateOccurrences: jest.fn(),
        ...state,
      }
      return {
        isolator,
        getInstanceIdsForOccurrencePath: jest.fn((modelId, path, {geometryExpressId}) =>
          (path.join('/') === '100/200' ? (geometryExpressId === 300 ? [7] : [7, 8]) : [])),
      }
    }

    it('writes element ids, hidden subtrees as their roots', () => {
      const viewer = stubViewer({hiddenIds: [2, 20, 21, 3], tempIsolationModeOn: true, isolatedIds: [20]})
      expect(visibilityRefs(viewer)).toEqual({hide: ['e2', 'e3'], show: [], iso: ['e20']})
      const location = loc()
      writeVisibilityHash(location, viewer)
      expect(location.hash).toBe('#d:hide=e2+e3,iso=e20')

      const receiver = stubViewer()
      applyVisibilityHash(location, receiver, null)
      expect(receiver.isolator.hideElementsById.mock.calls[0][0].sort()).toEqual([2, 20, 21, 3].sort())
      expect(receiver.isolator.isolateElementsById).toHaveBeenCalledWith([20])
    })

    it('skips element ids the model doesn\'t have, rather than isolating nothing', () => {
      const receiver = stubViewer()
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
      expect(applyVisibilityHash(loc('#d:hide=e3+e99,iso=e98'), receiver, null)).toEqual(['e99', 'e98'])
      expect(receiver.isolator.hideElementsById).toHaveBeenCalledWith([3])
      expect(receiver.isolator.isolateElementsById).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it('writes a STEP occurrence as its path, and hides it by that path', () => {
      const occurrence = {occurrencePath: [100, 200], solidExpressId: 300}
      const viewer = stubViewer({hiddenOccurrencePaths: new Map([['100/200#300', {nodeId: 300, ...occurrence}]])})
      expect(visibilityRefs(viewer).hide).toEqual(['o100.200.300'])
      const location = loc()
      writeVisibilityHash(location, viewer)

      const receiver = stubViewer()
      const rootElement = {
        expressID: 1,
        children: [{
          expressID: 100, occurrencePath: [100], children: [{
            expressID: 200, occurrencePath: [100, 200], children: [
              {expressID: 300, occurrencePath: [100, 200], ephemeral: true, children: []},
            ],
          }],
        }],
      }
      expect(applyVisibilityHash(location, receiver, rootElement)).toEqual([])
      expect(receiver.isolator.hideElementsById).not.toHaveBeenCalled()
      expect(receiver.isolator.hideOccurrences).toHaveBeenCalledWith(
        [{nodeId: 300, instanceIds: [7], ...occurrence}])
    })

    it('writes an isolated STEP occurrence as its path, and isolates it by that path', () => {
      const occurrence = {nodeId: 200, occurrencePath: [100, 200], solidExpressId: null}
      const viewer = stubViewer({tempIsolationModeOn: true, isolatedIds: [200], isolatedOccurrences: [occurrence]})
      // By id, the row's NAUO would be written, and isolate nothing on return.
      expect(visibilityRefs(viewer).iso).toEqual(['o100.200'])
      const location = loc()
      writeVisibilityHash(location, viewer)
      expect(location.hash).toBe('#d:iso=o100.200')

      const receiver = stubViewer()
      const rootElement = {expressID: 1, children: [{
        expressID: 100, occurrencePath: [100], children: [
          {expressID: 200, occurrencePath: [100, 200], children: []},
        ],
      }]}
      expect(applyVisibilityHash(location, receiver, rootElement)).toEqual([])
      expect(receiver.isolator.isolateElementsById).not.toHaveBeenCalled()
      expect(receiver.isolator.isolateOccurrences).toHaveBeenCalledWith(
        [expect.objectContaining({nodeId: 200, occurrencePath: [100, 200], solidExpressId: null})])
    })

    describe('a whole top-level STEP product (#1924)', () => {
      // Root 1 has geometry of its own (instances 7, 8, empty path) and a
      // child occurrence 100. A whole-product hide or isolate holds the
      // root's own geometry under its row id with an EMPTY path, and the
      // child by its path (`IfcIsolator#splitProductOccurrences`).
      const rootElement = {expressID: 1, occurrencePath: [], children: [
        {expressID: 100, occurrencePath: [100], children: []},
      ]}
      const product = {nodeId: 1, occurrencePath: [], solidExpressId: null}
      const child = {nodeId: 100, occurrencePath: [100], solidExpressId: null}

      /**
       * @return {object} a receiving viewer whose isolator names the root's own geometry
       */
      function productReceiver() {
        const receiver = stubViewer({
          productRootLevelOccurrence: jest.fn((id) => (id === 1 ? {...product, instanceIds: [7, 8]} : null)),
        })
        receiver.getInstanceIdsForOccurrencePath = jest.fn((modelId, path) => (path.join('/') === '100' ? [9] : []))
        return receiver
      }

      it('writes a whole-product hide as the root\'s row and its child\'s path, and hides both again', () => {
        const viewer = stubViewer({hiddenOccurrencePaths: new Map([['#1', product], ['100#', child]])})
        // As one pathless entry, nothing was written: the link reopened with the product shown.
        expect(visibilityRefs(viewer).hide).toEqual(['e1', 'o100'])
        const location = loc()
        writeVisibilityHash(location, viewer)
        expect(location.hash).toBe('#d:hide=e1+o100')

        const receiver = productReceiver()
        expect(applyVisibilityHash(location, receiver, rootElement)).toEqual([])
        // The root's id owns no geometry: hidden by id, the product stayed on screen.
        expect(receiver.isolator.hideElementsById).not.toHaveBeenCalled()
        expect(receiver.isolator.hideOccurrences).toHaveBeenCalledWith([
          {...product, instanceIds: [7, 8]},
          expect.objectContaining({nodeId: 100, occurrencePath: [100], instanceIds: [9]}),
        ])
      })

      it('writes a whole-product isolate the same way, and isolates both again', () => {
        const viewer = stubViewer({tempIsolationModeOn: true, isolatedIds: [1, 100], isolatedOccurrences: [product, child]})
        expect(visibilityRefs(viewer).iso).toEqual(['e1', 'o100'])
        const location = loc()
        writeVisibilityHash(location, viewer)
        expect(location.hash).toBe('#d:iso=e1+o100')

        const receiver = productReceiver()
        expect(applyVisibilityHash(location, receiver, rootElement)).toEqual([])
        expect(receiver.isolator.isolateElementsById).not.toHaveBeenCalled()
        expect(receiver.isolator.isolateOccurrences).toHaveBeenCalledWith([
          {...product, instanceIds: [7, 8]},
          expect.objectContaining({nodeId: 100, occurrencePath: [100]}),
        ])
      })

      it('reads an `e` ref to any other id as an element, as before', () => {
        const receiver = productReceiver()
        applyVisibilityHash(loc('#d:hide=e3'), receiver, rootElement)
        expect(receiver.isolator.productRootLevelOccurrence).toHaveBeenCalledWith(3, rootElement)
        expect(receiver.isolator.hideElementsById).toHaveBeenCalledWith([3])
        expect(receiver.isolator.hideOccurrences).not.toHaveBeenCalled()
      })
    })

    it('leaves the state out of the link past the size cap', () => {
      const many = Array.from({length: VISIBILITY_TERMS_MAX_CHARS}, (_, i) => 1000 + i)
      const viewer = stubViewer({hiddenIds: many, visualElementsIds: many})
      const location = loc('#d:color=src,hide=e1')
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
      expect(writeVisibilityHash(location, viewer)).toBe(false)
      expect(location.hash).toBe('#d:color=src')
      warn.mockRestore()
    })
  })
})
