import useStore from '../store/useStore'
import {
  HINT_LEAVE_ISOLATION,
  HINT_MODEL_NOT_READY,
  HINT_SELECT_FIRST,
  toggleViewCube,
  viewToolsOffered,
} from './elementsActions'


const base = {
  selectedElements: [],
  isModelReady: true,
  isTempIsolationModeOn: false,
  isIsolationOff: false,
  hiddenElements: {},
  walkMode: 'off',
}


describe('Components/elementsActions#viewToolsOffered', () => {
  // [name, state overrides, expected fields]
  const table = [
    ['model ready, nothing selected', {}, {
      canIsolate: false, canHide: false, canShowAll: false, showCut: true, canCut: true,
      canWalk: true, canViewCube: true,
      hints: {isolate: HINT_SELECT_FIRST, hide: HINT_SELECT_FIRST, cut: null, walk: null},
    }],
    ['model ready, selection', {selectedElements: [1]}, {
      canIsolate: true, canHide: true, canShowAll: false, showCut: true, canCut: true,
      canWalk: true, canViewCube: true,
      hints: {isolate: null, hide: null, cut: null, walk: null},
    }],
    ['no model, nothing selected', {isModelReady: false}, {
      canIsolate: false, canHide: false, canShowAll: false, showCut: true, canCut: false,
      canWalk: false, canViewCube: true,
      hints: {isolate: HINT_SELECT_FIRST, hide: HINT_SELECT_FIRST, cut: HINT_MODEL_NOT_READY, walk: HINT_MODEL_NOT_READY},
    }],
    ['no model, a preview selection', {isModelReady: false, selectedElements: [1]}, {
      canIsolate: false, canHide: false, canShowAll: false, showCut: true, canCut: false,
      canWalk: false, canViewCube: true,
      hints: {isolate: HINT_MODEL_NOT_READY, hide: HINT_MODEL_NOT_READY, cut: HINT_MODEL_NOT_READY, walk: HINT_MODEL_NOT_READY},
    }],
    ['isolated with a selection', {isTempIsolationModeOn: true, selectedElements: [1], hiddenElements: {7: true}}, {
      canIsolate: true, canHide: true, canShowAll: true, showCut: false, canCut: false,
      canWalk: true, canViewCube: false,
      hints: {isolate: null, hide: null, cut: HINT_LEAVE_ISOLATION, walk: null},
    }],
    ['isolated, selection cleared: Isolate stays as the way out', {isTempIsolationModeOn: true}, {
      canIsolate: true, canHide: false, canShowAll: false, showCut: false, canCut: false,
      canWalk: true, canViewCube: false,
      hints: {isolate: null, hide: HINT_SELECT_FIRST, cut: HINT_LEAVE_ISOLATION, walk: null},
    }],
    ['isolation switched off but kept: drawn no more, so Cut and the cube return', {isIsolationOff: true}, {
      canIsolate: true, canHide: false, canShowAll: false, showCut: true, canCut: true,
      canWalk: true, canViewCube: true,
      hints: {isolate: null, hide: HINT_SELECT_FIRST, cut: null, walk: null},
    }],
    ['something hidden', {hiddenElements: {7: true, 8: false}}, {
      canIsolate: false, canHide: false, canShowAll: true, showCut: true, canCut: true,
      canWalk: true, canViewCube: true,
      hints: {isolate: HINT_SELECT_FIRST, hide: HINT_SELECT_FIRST, cut: null, walk: null},
    }],
    ['placing a walker', {walkMode: 'placing', selectedElements: [1]}, {
      canIsolate: true, canHide: true, canShowAll: false, showCut: true, canCut: true,
      canWalk: true, canViewCube: false,
      hints: {isolate: null, hide: null, cut: null, walk: null},
    }],
    ['walking with no model (a walk already begun can end)', {walkMode: 'walking', isModelReady: false}, {
      canIsolate: false, canHide: false, canShowAll: false, showCut: true, canCut: false,
      canWalk: true, canViewCube: false,
      hints: {isolate: HINT_SELECT_FIRST, hide: HINT_SELECT_FIRST, cut: HINT_MODEL_NOT_READY, walk: null},
    }],
  ]

  it.each(table)('%s', (name, overrides, expected) => {
    expect(viewToolsOffered({...base, ...overrides})).toMatchObject(expected)
  })

  it('reports whether anything is selected', () => {
    expect(viewToolsOffered({...base, selectedElements: [1]}).isSelected).toBe(true)
    expect(viewToolsOffered(base).isSelected).toBe(false)
  })
})


describe('Components/elementsActions#toggleViewCube', () => {
  it('flips the store\'s view cube visibility', () => {
    const before = useStore.getState().isViewCubeVisible
    toggleViewCube()
    expect(useStore.getState().isViewCubeVisible).toBe(!before)
    toggleViewCube()
    expect(useStore.getState().isViewCubeVisible).toBe(before)
  })
})
