import {__getShareViewerMockSingleton} from '../../../__mocks__/shareViewerTestHarness'
import {act, renderHook} from '@testing-library/react'
import useStore from '../../store/useStore'
import model from '../../__mocks__/MockModel.js'
import useClipperBinding from './useClipperBinding'


jest.mock('three')


describe('useClipperBinding', () => {
  let viewer

  beforeEach(() => {
    delete global.window.location
    global.window.location = {hash: ''}
    viewer = __getShareViewerMockSingleton()
    viewer.clipper.setModel = jest.fn((next) => {
      viewer.clipper.model = next
    })
    viewer.clipper.model = null
    viewer.clipper.onPlaneMoved = null
    act(() => useStore.setState({viewer, model: null, isTempIsolationModeOn: false}))
  })

  it('binds the clipper to the model, with no menu mounted, and follows a drag', () => {
    renderHook(() => useClipperBinding())
    expect(viewer.clipper.onPlaneMoved).toBeNull()
    act(() => useStore.setState({model}))
    expect(viewer.clipper.setModel).toHaveBeenCalledWith(model)
    expect(viewer.clipper.onPlaneMoved).toEqual(expect.any(Function))
  })

  // #2612: the menu's own effects went with it when isolation unmounted it,
  // taking the model (and so the planes) out of the clipper and leaving a
  // `#cp:` link's drag unfollowed. Red when the binding is tied to isolation.
  it('keeps the binding while an element is isolated', () => {
    act(() => useStore.setState({model}))
    renderHook(() => useClipperBinding())
    const onMoved = viewer.clipper.onPlaneMoved
    viewer.clipper.setModel.mockClear()
    act(() => useStore.setState({isTempIsolationModeOn: true}))
    act(() => useStore.setState({isTempIsolationModeOn: false}))
    expect(viewer.clipper.setModel).not.toHaveBeenCalled()
    expect(viewer.clipper.onPlaneMoved).toBe(onMoved)
  })

  it('lets go of the model, and the drag callback, when the model goes', () => {
    act(() => useStore.setState({model}))
    renderHook(() => useClipperBinding())
    act(() => useStore.setState({model: null}))
    expect(viewer.clipper.setModel).toHaveBeenLastCalledWith(null)
    expect(viewer.clipper.onPlaneMoved).toBeNull()
  })

  it('lets go of only the model it bound', () => {
    act(() => useStore.setState({model}))
    renderHook(() => useClipperBinding())
    viewer.clipper.setModel.mockClear()
    viewer.clipper.model = {other: true}
    act(() => useStore.setState({model: null}))
    expect(viewer.clipper.setModel).not.toHaveBeenCalled()
  })
})
