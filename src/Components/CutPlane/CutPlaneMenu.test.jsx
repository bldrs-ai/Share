import React from 'react'
import {__getShareViewerMockSingleton} from '../../../__mocks__/shareViewerTestHarness'
import {act, fireEvent, render, renderHook} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import model from '../../__mocks__/MockModel.js'
import ShareControl from '../Share/ShareControl'
import CutPlaneMenu, {applyCutPlaneTerms} from './CutPlaneMenu'
import {HASH_PREFIX_CUT_PLANE, getPlanesFromHash} from './hashState'


jest.mock('three')


describe('CutPlaneMenu', () => {
  beforeEach(() => {
    delete global.window.location
    global.window.location = {
      hash: '',
    }
  })


  it('Section Button', () => {
    const {getByTitle} = render(<ShareMock><CutPlaneMenu/></ShareMock>)
    expect(getByTitle('Section')).toBeInTheDocument()
  })


  it('Section Menu', () => {
    const {getByTitle, getByText} = render(<ShareMock><CutPlaneMenu/></ShareMock>)
    const sectionButton = getByTitle('Section')
    fireEvent.click(sectionButton)
    expect(getByText('Section')).toBeInTheDocument()
    expect(getByText('Plan')).toBeInTheDocument()
    expect(getByText('Elevation')).toBeInTheDocument()
  })


  it('X Section', async () => {
    const {getByTitle, getByText} = render(<ShareMock><CutPlaneMenu/></ShareMock>)
    const sectionButton = getByTitle('Section')
    const {result} = renderHook(() => useStore((state) => state))
    const viewer = __getShareViewerMockSingleton()
    await act(() => {
      result.current.setViewer(viewer)
    })
    fireEvent.click(sectionButton)
    const xDirection = getByText('Section')
    fireEvent.click(xDirection)
    const callCreatePlanes = viewer.clipper.createFromNormalAndCoplanarPoint.mock.calls
    expect(callCreatePlanes.length).toBe(1)
    fireEvent.click(xDirection)
    const callDeletePlanes = viewer.clipper.deleteAllPlanes.mock.calls
    expect(callDeletePlanes.length).toBe(1)
  })


  it('Plane in the scene', async () => {
    const {getByTestId, getByText, getByTitle} = render(
      <ShareMock>
        <CutPlaneMenu/>
        <ShareControl/>
      </ShareMock>)
    const {result} = renderHook(() => useStore((state) => state))
    // mock contains one plane
    const viewer = __getShareViewerMockSingleton()
    await act(() => {
      result.current.setViewer(viewer)
    })
    const cutPlaneButton = getByTestId('control-button-cut-plane')
    fireEvent.click(cutPlaneButton)

    const planItem = getByTestId('menu-item-plan')
    fireEvent.click(planItem)

    const shareButton = getByTitle('Share')
    fireEvent.click(shareButton)
    expect(getByText('Cutplane position')).toBeInTheDocument()
  })


  // A link's `#cp:` planes went up in this menu's [model] effect until
  // codex's round 3 on #2445; CadView's view-terms step puts them up now, for
  // a load and a return alike, through applyCutPlaneTerms.
  describe('applyCutPlaneTerms', () => {
    const KEPT_X = {normal: [-1, 0, 0], point: [3, 0, 0], direction: 'x', offset: 3}
    // A Q-shortcut plane: no direction, never in the store.
    const KEPT_FREE = {normal: [0, 0, 1], point: [0, 0, 0], direction: undefined, offset: undefined}
    let viewer

    beforeEach(() => {
      viewer = __getShareViewerMockSingleton()
      // The harness's viewer is one for the file: its calls carry over.
      viewer.clipper.createFromNormalAndCoplanarPoint.mockClear()
      viewer.clipper.deleteAllPlanes.mockClear()
      act(() => useStore.setState({cutPlanes: [], isCutPlaneActive: false}))
    })

    it('puts a link\'s planes up in the scene and the store', () => {
      act(() => applyCutPlaneTerms(viewer, model, {location: {hash: `#${HASH_PREFIX_CUT_PLANE}:x`}}))
      expect(viewer.clipper.createFromNormalAndCoplanarPoint.mock.calls.map((call) => call[2])).toEqual(['x'])
      expect(useStore.getState().cutPlanes).toEqual([{direction: 'x', offset: 0}])
      expect(useStore.getState().isCutPlaneActive).toBe(true)
    })

    it('keeps a link\'s offset in the store', () => {
      const offset = 14
      act(() => applyCutPlaneTerms(viewer, model, {
        location: {hash: `#c:-136.31,37.98,62.86,-43.48,15.73,-4.34;${HASH_PREFIX_CUT_PLANE}:y=${offset}`},
      }))
      expect(useStore.getState().cutPlanes).toEqual([{direction: 'y', offset}])
    })

    // Codex on #2445, round 3: the attach put a return's kept planes back in
    // the clipper only, so the model showed cut while the Section menu showed
    // none, and a click on that axis added a second plane. Red without the
    // kept branch.
    it('says a return\'s kept planes in the store, the menu\'s only, and leaves the clipper', () => {
      act(() => applyCutPlaneTerms(viewer, model, {location: {hash: ''}, keptPlanes: [KEPT_X, KEPT_FREE]}))
      expect(useStore.getState().cutPlanes).toEqual([{direction: 'x', offset: 3}])
      expect(useStore.getState().isCutPlaneActive).toBe(true)
      expect(viewer.clipper.createFromNormalAndCoplanarPoint).not.toHaveBeenCalled()
      expect(viewer.clipper.deleteAllPlanes).not.toHaveBeenCalled()
    })

    // A return from rest (open-t200 slice 3b-ii) builds its model after the
    // attach, which put no planes back: the kept planes go in the scene too,
    // the menu's and a Q-shortcut plane alike, and the menu's in the store.
    // Red without the `isKeptInScene` branch (the store said x, the scene
    // was uncut).
    it('puts a return from rest\'s kept planes in the scene and the store', () => {
      viewer.clipper.setModel.mockClear()
      act(() => applyCutPlaneTerms(viewer, model, {
        location: {hash: ''}, keptPlanes: [KEPT_X, KEPT_FREE], isKeptInScene: false,
      }))
      expect(viewer.clipper.setModel).toHaveBeenCalledWith(model)
      expect(viewer.clipper.createFromNormalAndCoplanarPoint.mock.calls.map((call) => call[2])).toEqual(['x', undefined])
      expect(useStore.getState().cutPlanes).toEqual([{direction: 'x', offset: 3}])
      expect(useStore.getState().isCutPlaneActive).toBe(true)
    })

    // The round-2 rule (a return's link terms beat its kept state), for the
    // planes. Red with the kept branch first.
    it('shows a link\'s planes over a return\'s kept ones', () => {
      act(() => applyCutPlaneTerms(viewer, model, {
        location: {hash: `#${HASH_PREFIX_CUT_PLANE}:z=2`}, keptPlanes: [KEPT_X],
      }))
      expect(viewer.clipper.deleteAllPlanes).toHaveBeenCalledTimes(1)
      expect(viewer.clipper.createFromNormalAndCoplanarPoint.mock.calls.map((call) => call[2])).toEqual(['z'])
      expect(useStore.getState().cutPlanes).toEqual([{direction: 'z', offset: 2}])
    })

    it('leaves a load with no `#cp:` term alone', () => {
      act(() => applyCutPlaneTerms(viewer, model, {location: {hash: '#c:1,2,3,0,0,0'}}))
      expect(viewer.clipper.createFromNormalAndCoplanarPoint).not.toHaveBeenCalled()
      expect(useStore.getState().cutPlanes).toEqual([])
      expect(useStore.getState().isCutPlaneActive).toBe(false)
    })
  })


  it('getPlanesFromHash handles many combinations', () => {
    const check = (actualPlanes, expectPlanes) => {
      expect(actualPlanes.length).toBe(expectPlanes.length)
      for (let i = 0; i < expectPlanes.length; i++) {
        const actualPlane = actualPlanes[i]
        const expectPlane = expectPlanes[i]
        expect(actualPlane.direction).toBe(expectPlane[0])
        expect(actualPlane.offset).toBe(expectPlane[1])
      }
    }

    const pfx = HASH_PREFIX_CUT_PLANE
    /* eslint-disable no-magic-numbers */
    check(getPlanesFromHash(''), [])
    check(getPlanesFromHash(`${pfx}:x=1`), [['x', 1]])
    check(getPlanesFromHash(`${pfx}:y=2`), [['y', 2]])
    check(getPlanesFromHash(`${pfx}:z=3`), [['z', 3]])
    check(getPlanesFromHash(`${pfx}:x=1,y=4`), [['x', 1], ['y', 4]])
    check(getPlanesFromHash(`${pfx}:x=2,z=5`), [['x', 2], ['z', 5]])
    check(getPlanesFromHash(`${pfx}:y=3,z=6`), [['y', 3], ['z', 6]])
    // Offsets are no longer re-rounded on read; the hash value is the
    // value. 3 decimals here used to send a millimetre part's planes to
    // the model centre.
    check(getPlanesFromHash(`${pfx}:x=0,y=1.11111,z=2.22222`), [['x', 0], ['y', 1.11111], ['z', 2.22222]])
    check(
      getPlanesFromHash(`${pfx}:x=0.00042,y=-0.00013`),
      [['x', 0.00042], ['y', -0.00013]])
    /* eslint-enable no-magic-numbers */
  })
})
