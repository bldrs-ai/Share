import {act, renderHook, waitFor} from '@testing-library/react'
import useStore from '../store/useStore'
import {linkParents} from '../utils/TreeUtils'
import {useSelectionProperties} from './useSelectionProperties'


const makeTestTree = () => ({
  expressID: 0,
  children: [{expressID: 1, children: [{expressID: 2, children: []}]}],
})


describe('useSelectionProperties', () => {
  let tree
  let viewer
  const pendingPreviewPickRef = {current: null}

  beforeEach(() => {
    tree = makeTestTree()
    linkParents(tree)
    viewer = {setSelection: jest.fn(() => Promise.resolve()),
      getProperties: jest.fn((_m, id) => Promise.resolve({expressID: id, from: 'viewer'}))}
    useStore.setState({
      rootElement: tree,
      elementTypesMap: [],
      indexedModel: null,
      model: {getItemProperties: jest.fn((id) => Promise.resolve({expressID: id, from: 'model'}))},
      selectedElements: [],
      selectedAnchorIds: [],
      selectedInstanceIds: [],
      selectedOccurrencePath: null,
      selectedElement: null,
      expandedElements: [],
      expandedTypes: [],
    })
  })

  it('reads the picked element into selectedElement and opens its path in the tree', async () => {
    renderHook(() => useSelectionProperties({viewer, pendingPreviewPickRef}))
    await act(() => {
      useStore.setState({selectedElements: ['2'], selectedAnchorIds: ['2']})
    })
    await waitFor(() => expect(useStore.getState().selectedElement).toEqual({expressID: 2, from: 'model'}))
    expect(viewer.setSelection).toHaveBeenCalledWith(0, [2])
    // the path comes from the derived lookup of the store's rootElement
    expect(useStore.getState().expandedElements).toEqual(['0', '1', '2'])
  })

  it('clears selectedElement when the selection empties', async () => {
    renderHook(() => useSelectionProperties({viewer, pendingPreviewPickRef}))
    await act(() => {
      useStore.setState({selectedElements: ['1'], selectedAnchorIds: ['1']})
    })
    await waitFor(() => expect(useStore.getState().selectedElement).not.toBeNull())
    await act(() => {
      useStore.setState({selectedElements: [], selectedAnchorIds: []})
    })
    await waitFor(() => expect(useStore.getState().selectedElement).toBeNull())
  })

  it('does not write properties for a selection that was replaced while it was reading', async () => {
    let release
    useStore.setState({
      model: {getItemProperties: jest.fn((id) => id === 1 ? new Promise((r) => {
        release = () => r({expressID: 1, from: 'slow'})
      }) : Promise.resolve({expressID: id, from: 'fast'}))},
    })
    renderHook(() => useSelectionProperties({viewer, pendingPreviewPickRef}))
    await act(() => {
      useStore.setState({selectedElements: ['1'], selectedAnchorIds: ['1']})
    })
    await act(() => {
      useStore.setState({selectedElements: ['2'], selectedAnchorIds: ['2']})
    })
    await waitFor(() => expect(useStore.getState().selectedElement.from).toBe('fast'))
    await act(() => {
      release()
    })
    expect(useStore.getState().selectedElement.from).toBe('fast')
  })
})
