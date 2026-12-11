import {createTheme, decomposeColor, getContrastRatio, hexToRgb} from '@mui/material/styles'
import useStore from '../../store/useStore'
import {day, night} from '../../theme/Palette'
import {loadFixture} from '../../tools/tools.fixture'
import {currentSelectedElement, selectionChipLabel, selectionMention, selectionWash} from './selectionChipState'
import {SELECTION_WASH_ALPHA} from './shellLayout'


jest.mock('../../viewer/ShareViewer', () => ({}))
jest.mock('postprocessing', () => ({BlendFunction: {SCREEN: 1}}))


// WCAG AA for the chip's caption-sized text.
const AA_CONTRAST = 4.5
// A canonical compressed GlobalId (model-edit.md §5), standing in for the
// one the fixture's element carries.
const CANONICAL = '2O2Fr$t4X7Zf8NOew3FLOH'
// The fixture's wall (tools.fixture.js makeTree).
const WALL_ID = 100
const FULL = 255
const RED = [FULL, 0, 0]


/**
 * @param {string} color `rgba(r, g, b, a)`
 * @return {Array<number>} its parts
 */
function rgba(color) {
  return color.match(/[\d.]+/g).map(Number)
}


/**
 * @param {string} under an opaque colour
 * @param {string} over any colour, its alpha honoured
 * @return {string} `over` painted on `under`, opaque
 */
function paint(under, over) {
  const base = decomposeColor(under.startsWith('#') ? hexToRgb(under) : under).values
  const top = decomposeColor(over.startsWith('#') ? hexToRgb(over) : over).values
  const a = top[3] ?? 1
  const mixed = [0, 1, 2].map((i) => Math.round((top[i] * a) + (base[i] * (1 - a))))
  return `rgb(${mixed.join(', ')})`
}


describe('Containers/Shell/selectionChipState', () => {
  describe('selectionChipLabel', () => {
    it('is the element\'s name for one, on a desktop and a phone', () => {
      expect(selectionChipLabel({count: 1, name: 'Wand-036', isMobile: false}))
        .toEqual({text: 'Wand-036', isName: true, label: 'The selection: Wand-036'})
      expect(selectionChipLabel({count: 1, name: 'Wand-036', isMobile: true}).text).toBe('Wand-036')
    })

    it('is the count for several: "Selected N" on a desktop, N on a phone', () => {
      expect(selectionChipLabel({count: 3, name: null, isMobile: false}))
        .toEqual({text: 'Selected 3', isName: false, label: 'The selection: 3 elements'})
      expect(selectionChipLabel({count: 3, name: null, isMobile: true}).text).toBe('3')
    })

    // D17 (#2487): several are the first named element's name and +N.
    it('is the first name and +N for several, on both form factors', () => {
      expect(selectionChipLabel({count: 3, name: 'Wall A', isMobile: false}))
        .toEqual({text: 'Wall A +2', isName: true, label: 'The selection: Wall A +2 (3 elements)'})
      expect(selectionChipLabel({count: 3, name: 'Wall A', isMobile: true}).text).toBe('Wall A +2')
    })

    // #2487: a selection known to have no name is "Selection <serial>".
    it('is "Selection N" for an unnamed selection given its serial', () => {
      expect(selectionChipLabel({count: 1, name: null, serial: 4, isMobile: false}))
        .toEqual({text: 'Selection 4', isName: true, label: 'The selection: Selection 4'})
      expect(selectionChipLabel({count: 2, name: null, serial: 5, isMobile: true}))
        .toEqual({text: 'Selection 5', isName: true, label: 'The selection: Selection 5 (2 elements)'})
    })

    it('is the count for one whose name has not arrived yet', () => {
      expect(selectionChipLabel({count: 1, name: null, isMobile: false}))
        .toEqual({text: 'Selected 1', isName: false, label: 'The selection: 1 element'})
    })
  })

  describe('selectionWash', () => {
    it('is the scene\'s selection colour at the wash\'s alpha', () => {
      const theme = createTheme({palette: day})
      const [r, g, b, a] = rgba(selectionWash(theme))
      expect(`rgb(${r}, ${g}, ${b})`).toBe(hexToRgb(day.primary.sceneHighlight))
      expect(a).toBe(SELECTION_WASH_ALPHA)
    })

    // One source: change the scene's colour and the chip follows.
    it('follows the theme\'s sceneHighlight, not a literal of its own', () => {
      const theme = createTheme({palette: {...day, primary: {...day.primary, sceneHighlight: '#ff0000'}}})
      expect(rgba(selectionWash(theme)).slice(0, 3)).toEqual(RED)
      expect(rgba(selectionWash(theme, true))[3]).toBeGreaterThan(SELECTION_WASH_ALPHA)
    })

    it.each([['day', day], ['night', night]])('keeps the label readable on the capsule (%s)', (_, palette) => {
      const theme = createTheme({palette})
      // The hover and open wash, the stronger of the two.
      const under = paint(theme.palette.secondary.workspacePaper, selectionWash(theme, true))
      const ink = paint(under, theme.palette.text.primary)
      expect(getContrastRatio(ink, under)).toBeGreaterThanOrEqual(AA_CONTRAST)
    })
  })

  // Review of #2592: CadView keeps the selection before's properties until
  // the read for this one lands (its properties effect).
  describe('currentSelectedElement', () => {
    const props = (id) => ({expressID: id, Name: {value: `E${id}`}})

    it('is the properties when they are the last anchor\'s', () => {
      const state = {selectedElements: ['5', '6', '7'], selectedAnchorIds: ['5', '7'], selectedElement: props(7)}
      expect(currentSelectedElement(state)).toBe(state.selectedElement)
    })

    it('is null while they are another element\'s', () => {
      expect(currentSelectedElement({selectedAnchorIds: ['5', '7'], selectedElement: props(5)})).toBeNull()
      expect(currentSelectedElement({selectedAnchorIds: ['7'], selectedElement: props(3)})).toBeNull()
      expect(currentSelectedElement({selectedAnchorIds: [], selectedElement: props(3)})).toBeNull()
    })

    it('reads the last selected id without anchors', () => {
      expect(currentSelectedElement({selectedAnchorIds: [], selectedElements: ['4', '9'], selectedElement: props(9)}))
        .not.toBeNull()
      expect(currentSelectedElement({selectedAnchorIds: [], selectedElements: ['4', '9'], selectedElement: props(4)}))
        .toBeNull()
    })

    it('takes a STEP occurrence path\'s leaf as this selection\'s', () => {
      // The anchor is the shared shape; the properties are the part's.
      const leaf = 901
      const state = {selectedAnchorIds: ['900'], selectedOccurrencePath: [1, leaf], selectedElement: props(leaf)}
      expect(currentSelectedElement(state)).not.toBeNull()
      expect(currentSelectedElement({...state, selectedOccurrencePath: [1, leaf + 1]})).toBeNull()
    })

    it('takes properties it cannot check, a molecule\'s with no expressID, as before', () => {
      const atom = {id: 3, element: 'Carbon'}
      expect(currentSelectedElement({selectedAnchorIds: ['7'], selectedElement: atom})).toBe(atom)
    })

    it('is null with no properties', () => {
      expect(currentSelectedElement({selectedAnchorIds: ['7'], selectedElement: null})).toBeNull()
    })
  })

  describe('selectionMention', () => {
    beforeEach(async () => {
      await loadFixture()
    })

    /**
     * Select one element as the funnel does.
     *
     * @param {number} id
     * @param {object} selectedElement
     */
    function selectOne(id, selectedElement) {
      useStore.setState({selectedElements: [`${id}`], selectedAnchorIds: [`${id}`], selectedElement})
    }

    it('carries the element\'s GlobalId when it resolves to that element', () => {
      const {searchIndex} = useStore.getState()
      useStore.setState({
        searchIndex: {getExpressIdByGlobalId: (g) => (g === CANONICAL ? '100' : searchIndex.getExpressIdByGlobalId(g))},
      })
      selectOne(WALL_ID, {expressID: WALL_ID, GlobalId: {value: CANONICAL}})
      expect(selectionMention(useStore.getState(), 'Wall A')).toEqual({label: 'Wall A', ref: `g${CANONICAL}`})
    })

    // A GLB cache hit's index has no GlobalIds (model-edit.md §5.1): the
    // mention falls back to the ref the tools return, never a bare id.
    it('falls back to the tools\' ref when the GlobalId doesn\'t resolve', () => {
      useStore.setState({searchIndex: {getExpressIdByGlobalId: () => undefined}})
      selectOne(WALL_ID, {expressID: WALL_ID, GlobalId: {value: CANONICAL}})
      expect(selectionMention(useStore.getState(), 'Wall A')).toEqual({label: 'Wall A', ref: 'e100'})
    })

    it('does not take a GlobalId that names another element', () => {
      useStore.setState({searchIndex: {getExpressIdByGlobalId: () => '102'}})
      selectOne(WALL_ID, {expressID: WALL_ID, GlobalId: {value: CANONICAL}})
      expect(selectionMention(useStore.getState(), 'Wall A').ref).toBe('e100')
    })

    it('is null for several, or without a name', () => {
      useStore.setState({selectedElements: ['100', '102'], selectedAnchorIds: ['100', '102']})
      expect(selectionMention(useStore.getState(), 'Wall A')).toBeNull()
      selectOne(WALL_ID, {expressID: WALL_ID})
      expect(selectionMention(useStore.getState(), '')).toBeNull()
    })
  })
})
