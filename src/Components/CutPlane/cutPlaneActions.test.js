import {__getShareViewerMockSingleton} from '../../../__mocks__/shareViewerTestHarness'
import useStore from '../../store/useStore'
import model from '../../__mocks__/MockModel.js'
import {clearPlanes, removePlane, removePlaneAtCursor, togglePlane} from './cutPlaneActions'


jest.mock('three')


/**
 * The actions over the real store and the harness's mock viewer: what the
 * menu's rows, the new shell's Cut chip and the Delete key call. The link
 * (`#cp:`) is read off a fake location, as CutPlaneMenu.test.jsx does.
 */
describe('cutPlaneActions', () => {
  let viewer

  beforeEach(() => {
    delete global.window.location
    global.window.location = {hash: ''}
    viewer = __getShareViewerMockSingleton()
    Object.values(viewer.clipper).forEach((fn) => fn?.mockClear?.())
    viewer.clipper.planes = []
    useStore.setState({viewer, model, cutPlanes: [], isCutPlaneActive: false, isPlaneInUrl: true})
  })


  describe('togglePlane', () => {
    it('puts a plane in the scene, the store and the link', () => {
      togglePlane({direction: 'y', offset: 2})
      expect(viewer.clipper.createFromNormalAndCoplanarPoint.mock.calls.map((call) => call[2])).toEqual(['y'])
      expect(viewer.clipper.setInteractionEnabled).toHaveBeenLastCalledWith(true)
      expect(useStore.getState().cutPlanes).toEqual([{direction: 'y', offset: 2}])
      expect(useStore.getState().isCutPlaneActive).toBe(true)
    })

    it('takes it out again, keeping the other planes', () => {
      togglePlane({direction: 'y'})
      togglePlane({direction: 'x', offset: 1})
      viewer.clipper.createFromNormalAndCoplanarPoint.mockClear()
      togglePlane({direction: 'y'})
      expect(viewer.clipper.deleteAllPlanes).toHaveBeenCalledTimes(1)
      expect(viewer.clipper.createFromNormalAndCoplanarPoint.mock.calls.map((call) => call[2])).toEqual(['x'])
      expect(useStore.getState().cutPlanes).toEqual([{direction: 'x', offset: 1}])
      expect(useStore.getState().isCutPlaneActive).toBe(true)
      expect(viewer.clipper.setInteractionEnabled).toHaveBeenLastCalledWith(true)
    })

    it('goes inactive and stops the arrows when the last plane goes', () => {
      togglePlane({direction: 'z'})
      togglePlane({direction: 'z'})
      expect(useStore.getState().cutPlanes).toEqual([])
      expect(useStore.getState().isCutPlaneActive).toBe(false)
      expect(viewer.clipper.setInteractionEnabled).toHaveBeenLastCalledWith(false)
    })
  })


  describe('removePlane', () => {
    it('does nothing for a direction the store has no plane for', () => {
      removePlane({direction: 'x'})
      expect(viewer.clipper.deleteAllPlanes).not.toHaveBeenCalled()
    })
  })


  // #2612: the Delete key went to the clipper alone, so the menu kept the
  // plane checked and a click on that axis "removed" a plane that was gone.
  describe('removePlaneAtCursor', () => {
    it('takes the plane the clipper removed out of the store, and the last one deactivates', () => {
      togglePlane({direction: 'x', offset: 1})
      togglePlane({direction: 'y'})
      viewer.clipper.deletePlane = jest.fn(() => {
        viewer.clipper.planes = [{direction: 'y'}]
        return {direction: 'x'}
      })
      removePlaneAtCursor(viewer)
      expect(useStore.getState().cutPlanes).toEqual([{direction: 'y', offset: 0}])
      expect(useStore.getState().isCutPlaneActive).toBe(true)

      viewer.clipper.deletePlane = jest.fn(() => {
        viewer.clipper.planes = []
        return {direction: 'y'}
      })
      removePlaneAtCursor(viewer)
      expect(useStore.getState().cutPlanes).toEqual([])
      expect(useStore.getState().isCutPlaneActive).toBe(false)
      expect(viewer.clipper.setInteractionEnabled).toHaveBeenLastCalledWith(false)
    })

    it('leaves the store alone when no arrow was under the pointer', () => {
      togglePlane({direction: 'x'})
      viewer.clipper.deletePlane = jest.fn(() => null)
      removePlaneAtCursor(viewer)
      expect(useStore.getState().cutPlanes).toEqual([{direction: 'x', offset: 0}])
    })

    it('leaves the store alone for a plane the menu does not know (the Q shortcut\'s)', () => {
      togglePlane({direction: 'x'})
      viewer.clipper.planes = [{direction: 'x'}]
      viewer.clipper.deletePlane = jest.fn(() => ({direction: undefined}))
      removePlaneAtCursor(viewer)
      expect(useStore.getState().cutPlanes).toEqual([{direction: 'x', offset: 0}])
      expect(useStore.getState().isCutPlaneActive).toBe(true)
    })
  })


  describe('clearPlanes', () => {
    it('clears the scene and the store', () => {
      togglePlane({direction: 'x'})
      togglePlane({direction: 'z'})
      clearPlanes()
      expect(viewer.clipper.deleteAllPlanes).toHaveBeenCalled()
      expect(useStore.getState().cutPlanes).toEqual([])
      expect(useStore.getState().isCutPlaneActive).toBe(false)
    })
  })
})
