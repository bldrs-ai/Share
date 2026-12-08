import {StrictMode} from 'react'
import {act, cleanup, renderHook} from '@testing-library/react'
import {useIsMobile} from '../../Components/Hooks'
import {ROW_HOVER_DELAY_MS} from '../../Components/NavTree/rowHoverPreview'
import useStore from '../../store/useStore'
import useShell2 from './useShell2'
import useTreeRowHover from './useTreeRowHover'


jest.mock('../../Components/Hooks', () => ({useIsMobile: jest.fn(() => false)}))
jest.mock('./useShell2', () => jest.fn(() => true))


/* eslint-disable no-magic-numbers */


/** @return {object} a viewer with the preview's methods, recorded */
function makeViewer() {
  return {
    previewTreeRow: jest.fn(() => true),
    clearTreeRowPreview: jest.fn(),
    treeRowPreviewGeneration: () => ['model', 0],
    treeRowPreviewModel: () => 'model',
    getInstanceIdsForOccurrencePath: () => [5],
  }
}


const STEP_ROW = {node: {nodeId: '12', expressID: 12, occurrencePath: [3, 12], hasChildren: false}, isNavTree: true}


describe('Shell/useTreeRowHover', () => {
  let initial

  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    jest.useFakeTimers()
    useIsMobile.mockReturnValue(false)
    useShell2.mockReturnValue(true)
  })

  afterEach(() => {
    // Unmount first, so resetting the store re-renders no mounted hook.
    cleanup()
    jest.useRealTimers()
    useStore.setState(initial, true)
  })

  it('previews a rested-on row in the x-ray outline by default', () => {
    const viewer = makeViewer()
    useStore.setState({viewer, rootElement: {expressID: 1}})
    const {result} = renderHook(() => useTreeRowHover())
    result.current.enter('k', STEP_ROW)
    act(() => jest.advanceTimersByTime(ROW_HOVER_DELAY_MS))
    // The model the row was entered on rides along (rowHoverPreview.js).
    expect(viewer.previewTreeRow).toHaveBeenCalledWith({ids: [5], byOccurrence: true, model: 'model'}, 'outline')
  })

  // The dev and test builds run under StrictMode (index.jsx), which runs the
  // dispose cleanup and the effect again on the same controller.
  it('still previews under StrictMode', () => {
    const viewer = makeViewer()
    useStore.setState({viewer, rootElement: {expressID: 1}})
    const {result} = renderHook(() => useTreeRowHover(), {wrapper: StrictMode})
    result.current.enter('k', STEP_ROW)
    act(() => jest.advanceTimersByTime(ROW_HOVER_DELAY_MS))
    expect(viewer.previewTreeRow).toHaveBeenCalledTimes(1)
  })

  it('has no preview on a phone, or without the new shell', () => {
    useStore.setState({viewer: makeViewer(), rootElement: {expressID: 1}})
    useIsMobile.mockReturnValue(true)
    expect(renderHook(() => useTreeRowHover()).result.current).toBe(null)
    useIsMobile.mockReturnValue(false)
    useShell2.mockReturnValue(false)
    expect(renderHook(() => useTreeRowHover()).result.current).toBe(null)
  })

  it('takes the preview off when its host unmounts or the model switches', () => {
    const viewer = makeViewer()
    useStore.setState({viewer, rootElement: {expressID: 1}})
    const {result, unmount} = renderHook(() => useTreeRowHover())
    result.current.enter('k', STEP_ROW)
    act(() => jest.advanceTimersByTime(ROW_HOVER_DELAY_MS))
    act(() => useStore.setState({rootElement: {expressID: 2}}))
    expect(viewer.clearTreeRowPreview).toHaveBeenCalledTimes(1)
    result.current.enter('k', STEP_ROW)
    act(() => jest.advanceTimersByTime(ROW_HOVER_DELAY_MS))
    unmount()
    expect(viewer.clearTreeRowPreview).toHaveBeenCalledTimes(2)
  })
})
