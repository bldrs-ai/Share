/* eslint-disable no-magic-numbers */
import {Group, Mesh} from 'three'
import {
  SELECTION_MAX_CHARS,
  readSelectionHash,
  resolveSelection,
  selectionCount,
  selectionRefs,
  writeSelectionHash,
} from './selectionHash'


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
 * @param {object|null} sceneGraphModel a model for name paths, or null for IFC / STEP
 * @return {object} a viewer whose isolator has a model
 */
function viewerFor(sceneGraphModel = null) {
  return {isolator: {
    ifcModel: sceneGraphModel ?? {},
    _isSceneGraphModel: () => sceneGraphModel !== null,
  }}
}


describe('Containers/selectionHash', () => {
  it('writes a multi-selection\'s rows by id, and nothing for one row', () => {
    const location = loc('#c:1,2,3;n:')
    writeSelectionHash(location, viewerFor(), ['621', '396'])
    expect(location.hash).toBe('#c:1,2,3;n:;sel:e621,e396')
    expect(readSelectionHash(location)).toEqual(['e621', 'e396'])
    expect(resolveSelection(readSelectionHash(location), viewerFor(), null).anchors).toEqual([621, 396])
    // Down to one row: the path carries it, the token goes.
    writeSelectionHash(location, viewerFor(), ['621'])
    expect(location.hash).toBe('#c:1,2,3;n:')
    expect(readSelectionHash(location)).toBeNull()
  })

  it('keeps a single row the path doesn\'t name', () => {
    // A shift-click dropped the path's element from a multi-selection; the
    // survivor has to stay in the link, or the path restores the dropped one.
    const location = loc('#sel:e621,e396')
    writeSelectionHash(location, viewerFor(), ['396'], false)
    expect(readSelectionHash(location)).toEqual(['e396'])
    writeSelectionHash(location, viewerFor(), ['396'], true)
    expect(readSelectionHash(location)).toBeNull()
  })

  it('writes scene-graph rows by NavTree name path', () => {
    const root = new Group()
    root.expressID = 0
    const tag = (obj, id, name) => Object.assign(obj, {expressID: id, name, Name: {value: name}})
    const jaw = tag(new Group(), 1, 'Upper Jaw')
    jaw.add(tag(new Mesh(), 2, 'Tooth_07'), tag(new Mesh(), 3, 'Tooth_08'))
    root.add(jaw)
    const viewer = viewerFor(root)
    expect(selectionRefs([2, 3], viewer)).toEqual(['nUpper%20Jaw/Tooth_07', 'nUpper%20Jaw/Tooth_08'])
    const location = loc()
    writeSelectionHash(location, viewer, [2, 3])
    expect(resolveSelection(readSelectionHash(location), viewer, null).anchors).toEqual([2, 3])
  })

  it('does nothing before the model loads, and leaves out a list too long for a link', () => {
    const location = loc('#sel:e1,e2')
    writeSelectionHash(location, {isolator: {}}, [])
    expect(location.hash).toBe('#sel:e1,e2')
    const many = Array.from({length: SELECTION_MAX_CHARS}, (_, i) => 1000 + i)
    writeSelectionHash(location, viewerFor(), many)
    expect(readSelectionHash(location)).toBeNull()
  })

  it('drops refs it can\'t resolve', () => {
    expect(resolveSelection(['e5', 'bogus', 'nA', 'o1.2'], viewerFor(), null).anchors).toEqual([5])
  })

  // #2531: two copies (10, 11) of a sub-assembly holding part 20, which is a
  // body (30) in the second copy too.
  describe('STEP occurrences', () => {
    const tree = {expressID: 1, occurrencePath: [], children: [
      {expressID: 10, occurrencePath: [10], children: [{expressID: 20, occurrencePath: [10, 20], children: []}]},
      {expressID: 11, occurrencePath: [11], children: [
        {expressID: 20, occurrencePath: [11, 20], children: [
          {expressID: 30, occurrencePath: [11, 20, 30], ephemeral: true, children: []},
        ]},
      ]},
    ]}
    const under11 = {nodeId: 20, occurrencePath: [11, 20], solidExpressId: null}
    const body = {nodeId: 30, occurrencePath: [11, 20, 30], solidExpressId: 30}

    it('writes a row that carries its occurrence by path, in its anchor\'s place', () => {
      expect(selectionRefs(['1', '20', '30'], viewerFor(), [under11, body])).toEqual(['e1', 'o11.20', 'o11.20.30'])
      const location = loc('')
      writeSelectionHash(location, viewerFor(), ['20'], true, [under11, {...under11, occurrencePath: [10, 20]}])
      expect(location.hash).toBe('#sel:o11.20,o10.20')
    })

    it('counts occurrences, so one id under two parents is two', () => {
      expect(selectionCount(['20'], [under11, {...under11, occurrencePath: [10, 20]}])).toBe(2)
      expect(selectionCount(['1', '20'], [under11])).toBe(2)
      expect(selectionCount(['1', '20'])).toBe(2)
      expect(selectionCount(['20'], null)).toBe(1)
    })

    it('reads `o` refs back as those occurrences, dropping what the tree lacks', () => {
      expect(resolveSelection(['o11.20', 'e1', 'o11.20.30', 'o99'], viewerFor(), tree).occurrenceRows).toEqual([
        {nodeId: 20, occurrencePath: [11, 20], solidExpressId: null},
        {nodeId: 30, occurrencePath: [11, 20, 30], solidExpressId: 30},
      ])
      expect(resolveSelection(['o11.20'], viewerFor(), null)).toEqual({anchors: [], occurrenceRows: []})
    })

    // The last anchor is the active element (Properties, the element crumb,
    // search scope), so a link must reopen with the order it was written in.
    it('keeps a mixed token\'s anchors in the token\'s order, each once', () => {
      expect(resolveSelection(['e1', 'o11.20'], viewerFor(), tree).anchors).toEqual([1, 20])
      expect(resolveSelection(['o11.20', 'e1', 'o10.20', 'o11.20.30'], viewerFor(), tree)).toEqual({
        anchors: [20, 1, 30],
        occurrenceRows: [
          under11,
          {nodeId: 20, occurrencePath: [10, 20], solidExpressId: null},
          body,
        ],
      })
    })

    it('drops a ref whose row the tree lacks, and its occurrence with it', () => {
      const hasRow = (id) => id !== 20
      expect(resolveSelection(['e1', 'o11.20', 'o11.20.30'], viewerFor(), tree, hasRow)).toEqual({
        anchors: [1, 30],
        occurrenceRows: [body],
      })
    })
  })
})
