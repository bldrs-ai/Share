/* eslint-disable no-magic-numbers */
import React from 'react'
import {__getShareViewerMockSingleton} from '../../../__mocks__/shareViewerTestHarness'
import {act, render, renderHook} from '@testing-library/react'
import {useNavigate} from 'react-router-dom'
import useStore from '../../store/useStore'
import ShareMock from '../../ShareMock'
import {HASH_DEBOUNCE_WAIT_MS} from '../../utils/debounce'
import {
  addCameraUrlParams,
  onHash,
  onLocation,
  parseHashParams,
} from './cameraActions'
import useCameraLink from './useCameraLink'
import {HASH_PREFIX_CAMERA, removeCameraUrlParams} from './hashState'
import {noteUserCameraMove} from './liveCameraLink'


/**
 * The connector alone, as CadView mounts it (Containers/ViewerLinks.jsx).
 *
 * @return {null}
 */
function CameraLink() {
  useCameraLink()
  return null
}


describe('cameraActions and the camera link', () => {
  it('parseHashParams, 3 params', () => {
    expect(parseHashParams(`${HASH_PREFIX_CAMERA}:1,2,3`)).toStrictEqual([1, 2, 3])
  })

  it('parseHashParams, 6 params', () => {
    expect(parseHashParams(`${HASH_PREFIX_CAMERA}:1,2,3,4,5,6`)).toStrictEqual([1, 2, 3, 4, 5, 6])
  })

  it('parseHashParams keeps sub-millimetre precision', () => {
    // Read used to re-round to 3 decimals via floatStrTrim, which undid
    // the write-side precision and parsed a small part's camera back to
    // the origin however carefully it had been serialized.
    expect(parseHashParams(`${HASH_PREFIX_CAMERA}:0.00042,0.00013,0.00021`))
      .toStrictEqual([0.00042, 0.00013, 0.00021])
  })

  it('parseHashParams accepts exponential notation', () => {
    // String(1e-7) is '1e-7' -- reachable on a sub-millimetre part, and
    // rejected outright by the pre-fix grammar.
    expect(parseHashParams(`${HASH_PREFIX_CAMERA}:1e-7,-2.5e-8,3E+2`))
      .toStrictEqual([1e-7, -2.5e-8, 300])
  })

  it('the connector hands the viewer\'s camera controls to the store, and draws nothing', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    const viewer = __getShareViewerMockSingleton()
    const controls = new LiveControls()
    jest.spyOn(viewer.context, 'getCameraControls').mockReturnValue(controls)
    await act(() => {
      result.current.setViewer(viewer)
    })
    const {container} = render(<ShareMock><CameraLink/></ShareMock>)
    expect(container.textContent).toBe('')
    expect(useStore.getState().cameraControls).toBe(controls)
    jest.restoreAllMocks()
  })

  it('the connector waits for a viewer: no controls, no listeners', async () => {
    await act(() => useStore.setState({viewer: null, cameraControls: null}))
    render(<ShareMock><CameraLink/></ShareMock>)
    expect(useStore.getState().cameraControls).toBeNull()
  })

  it('onHash, position', () => {
    const cam = new MockCamera()
    const location = {hash: `#${HASH_PREFIX_CAMERA}:1,2,3`}
    onHash(location, cam)
    const expectCam = new MockCamera(1, 2, 3)
    expectCam.setDoTween(true)
    expect(cam).toStrictEqual(expectCam)
  })

  it('onHash, target', () => {
    const cam = new MockCamera()
    const location = {hash: `#${HASH_PREFIX_CAMERA}:1,2,3,4,5,6`}
    onHash(location, cam)
    const expectCam = new MockCamera(1, 2, 3, 4, 5, 6)
    expectCam.setDoTween(true)
    expect(cam).toStrictEqual(expectCam)
  })

  describe('the live camera link', () => {
    const MODEL_PATH = '/share/v/p/index.ifc'
    let controls
    let pushSpy
    let unmount

    beforeEach(() => {
      jest.useFakeTimers()
      window.history.replaceState(null, '', `${MODEL_PATH}#share:;n`)
      controls = new LiveControls()
      const viewer = __getShareViewerMockSingleton()
      jest.spyOn(viewer.context, 'getCameraControls').mockReturnValue(controls)
      useStore.setState({viewer, isCameraInUrl: true})
      pushSpy = jest.spyOn(window.history, 'pushState')
      ;({unmount} = render(<ShareMock><CameraLink/></ShareMock>))
    })

    afterEach(() => {
      unmount?.()
      pushSpy.mockRestore()
      jest.restoreAllMocks()
      jest.useRealTimers()
      window.history.replaceState(null, '', '/')
    })

    const update = () => act(() => controls.dispatchEvent({type: 'update'}))
    const settle = () => act(() => jest.advanceTimersByTime(HASH_DEBOUNCE_WAIT_MS))
    const cameraToken = () => window.location.hash.substring(1).split(';').find((set) => set.startsWith('c:'))

    it('writes no #c: for camera moves the page made (load framing)', () => {
      controls.move(10, 20, 30, 1, 2, 3)
      update()
      settle()
      expect(cameraToken()).toBeUndefined()
      expect(window.location.hash).toBe('#share:;n')
    })

    it('after the user\'s own move, keeps #c: on the live camera: debounced, in place, other tokens untouched', () => {
      const lengthBefore = window.history.length
      act(() => controls.dispatchEvent({type: 'controlstart'}))
      controls.move(10.12345, 20, 30, 1, 2, 3)
      update()
      controls.move(123.45678, 20, 30, 1, 2, 3)
      update()
      act(() => jest.advanceTimersByTime(HASH_DEBOUNCE_WAIT_MS - 1))
      expect(cameraToken()).toBeUndefined()
      act(() => jest.advanceTimersByTime(1))
      expect(cameraToken()).toBe('c:123.457,20,30,1,2,3')
      expect(window.location.hash).toBe('#share:;n;c:123.457,20,30,1,2,3')
      expect(window.location.pathname).toBe(MODEL_PATH)
      expect(pushSpy).not.toHaveBeenCalled()
      expect(window.history.length).toBe(lengthBefore)

      // It stays on, following later moves, whoever made them.
      controls.move(-4, 5, 6, 0.5, 0.5, 0.5)
      update()
      settle()
      expect(cameraToken()).toBe('c:-4,5,6,0.5,0.5,0.5')
      expect(window.history.length).toBe(lengthBefore)
    })

    it('starts on a ViewCube move too', () => {
      act(() => noteUserCameraMove(controls))
      controls.move(1, 2, 3, 4, 5, 6)
      update()
      settle()
      expect(cameraToken()).toBe('c:1,2,3,4,5,6')
    })

    it('stops while the Share dialog\'s camera switch is off and resumes when it\'s on', () => {
      act(() => controls.dispatchEvent({type: 'controlstart'}))
      controls.move(1, 2, 3, 4, 5, 6)
      update()
      act(() => useStore.getState().setIsCameraInUrl(false))
      settle()
      controls.move(7, 8, 9, 4, 5, 6)
      update()
      settle()
      expect(cameraToken()).toBeUndefined()
      act(() => useStore.getState().setIsCameraInUrl(true))
      update()
      settle()
      expect(cameraToken()).toBe('c:7,8,9,4,5,6')
    })

    // open-205 #2021: the URL becomes the next model's (and Share.jsx sets
    // its route result) a few renders before this viewer is disposed, and
    // the camera can go on moving meanwhile.
    it('writes nothing once the store has moved on to another model\'s open', () => {
      act(() => controls.dispatchEvent({type: 'controlstart'}))
      controls.move(1, 2, 3, 4, 5, 6)
      update()
      settle()
      expect(cameraToken()).toBe('c:1,2,3,4,5,6')
      act(() => useStore.setState({modelPath: {filepath: '/another.ifc'}}))
      controls.move(7, 8, 9, 4, 5, 6)
      update()
      settle()
      expect(cameraToken()).toBe('c:1,2,3,4,5,6')
    })

    // open-t200 slice 2e: with one viewer for the page the next open has the
    // same controls, so the link starts over per open, not per controls. Keyed
    // on the controls alone it stayed the first open's, and refused every
    // write once the store had moved on (spaModelHistory.spec.ts).
    it('starts over for the next open in the same viewer: waits for its first move, then writes it', () => {
      act(() => controls.dispatchEvent({type: 'controlstart'}))
      controls.move(1, 2, 3, 4, 5, 6)
      update()
      settle()
      act(() => controls.dispatchEvent({type: 'controlend'}))
      expect(cameraToken()).toBe('c:1,2,3,4,5,6')
      act(() => {
        window.history.replaceState(null, '', '/share/v/p/another.ifc#share:;n')
        useStore.setState({modelPath: {filepath: '/another.ifc'}})
      })
      // The next model's load framing: not the user's move.
      controls.move(7, 8, 9, 4, 5, 6)
      update()
      settle()
      expect(cameraToken()).toBeUndefined()
      // The user's own first move in it.
      act(() => controls.dispatchEvent({type: 'controlstart'}))
      controls.move(10, 11, 12, 4, 5, 6)
      update()
      settle()
      expect(cameraToken()).toBe('c:10,11,12,4,5,6')
      expect(controls._listeners.update, 'one link listening, the open\'s').toHaveLength(1)
    })

    it('unmounting drops a pending write and stops following', () => {
      act(() => controls.dispatchEvent({type: 'controlstart'}))
      update()
      unmount()
      unmount = null
      settle()
      controls.move(1, 2, 3, 4, 5, 6)
      update()
      settle()
      expect(cameraToken()).toBeUndefined()
      expect(controls._listeners.update).toHaveLength(0)
    })

    it('a location change that carries the token we wrote doesn\'t re-apply it; a different one does', () => {
      act(() => controls.dispatchEvent({type: 'controlstart'}))
      controls.move(1, 2, 3, 4, 5, 6)
      update()
      settle()
      // Selecting an element navigates with the current hash (navWith): the
      // camera is already there, and may be mid-move to a newer pose.
      controls.move(9, 9, 9, 4, 5, 6)
      const setPosition = jest.spyOn(controls, 'setPosition')
      expect(onLocation(window.location, controls)).toBe(false)
      expect(setPosition).not.toHaveBeenCalled()
      // Back to an entry left at another pose.
      expect(onLocation({hash: '#c:7,7,7,4,5,6'}, controls)).toBe(true)
      expect(setPosition).toHaveBeenCalledWith(7, 7, 7, true)
    })

    it('a token another writer pushed is the camera\'s too', () => {
      controls.move(1, 2, 3, 4, 5, 6)
      act(() => addCameraUrlParams(controls))
      const setPosition = jest.spyOn(controls, 'setPosition')
      expect(onLocation(window.location, controls)).toBe(false)
      expect(setPosition).not.toHaveBeenCalled()
    })

    // Sonnet review on #2175: the token left the URL, the camera moved with
    // nothing written, and Back returned to the entry with the old token.
    it.each([
      ['the Share switch or a note removed it', () => act(() => removeCameraUrlParams())],
      ['a location without it was seen', () => {
        expect(onLocation({hash: '#share:;n'}, controls)).toBe(false)
      }],
    ])('a token seen again after it left the URL (%s) is applied', (_how, leave) => {
      act(() => controls.dispatchEvent({type: 'controlstart'}))
      controls.move(1, 2, 3, 4, 5, 6)
      update()
      settle()
      const t1 = window.location.hash
      expect(cameraToken()).toBe('c:1,2,3,4,5,6')
      leave()
      act(() => useStore.getState().setIsCameraInUrl(false))
      controls.move(9, 9, 9, 4, 5, 6)
      update()
      settle()
      const setPosition = jest.spyOn(controls, 'setPosition')
      expect(onLocation({hash: t1}, controls)).toBe(true)
      expect(setPosition).toHaveBeenCalledWith(1, 2, 3, true)
    })
  })

  // Codex on #2445, round 6 (store/modelSwitch.js, "Effects across a model
  // switch"): the URL becomes the next model's a commit before the model
  // still attached is left, and its leave keeps the camera as its view
  // state. The next model's `#c:` is applied as its root is bound
  // (CadView#bindRoot), not here.
  describe('across a model switch', () => {
    const MODEL_A = '/share/v/p/a.ifc'
    const MODEL_B = '/share/v/p/b.ifc'
    let controls
    let navigate

    /** @return {null} hands the test the router's navigate */
    function Navigator() {
      navigate = useNavigate()
      return null
    }

    /** @param {string} url both the page's URL and the router's */
    function go(url) {
      act(() => {
        window.history.replaceState(null, '', url)
        navigate(url)
      })
    }

    beforeEach(() => {
      window.history.replaceState(null, '', MODEL_A)
      controls = new LiveControls()
      const viewer = __getShareViewerMockSingleton()
      jest.spyOn(viewer.context, 'getCameraControls').mockReturnValue(controls)
      useStore.setState({viewer, isCameraInUrl: true})
      render(<ShareMock initialEntries={[MODEL_A]}><Navigator/><CameraLink/></ShareMock>)
    })

    afterEach(() => {
      jest.restoreAllMocks()
      window.history.replaceState(null, '', '/')
    })

    it('applies a `#c:` within the model, and none in the commit the URL becomes another model\'s', () => {
      const setPosition = jest.spyOn(controls, 'setPosition')
      go(`${MODEL_A}/81/621#c:1,2,3,4,5,6`)
      expect(setPosition).toHaveBeenCalledWith(1, 2, 3, true)
      setPosition.mockClear()
      go(`${MODEL_B}#c:7,7,7,4,5,6`)
      expect(setPosition).not.toHaveBeenCalled()
      // Then B's `#c:` within B.
      go(`${MODEL_B}#c:8,8,8,4,5,6`)
      expect(setPosition).toHaveBeenCalledWith(8, 8, 8, true)
    })

    it('forgets the left model\'s synced token at a switch, so the bind applies the next one\'s', () => {
      go(`${MODEL_A}#c:1,2,3,4,5,6`)
      // Back to A's entry at the same token, from B.
      go(`${MODEL_B}`)
      go(`${MODEL_A}#c:1,2,3,4,5,6`)
      const setPosition = jest.spyOn(controls, 'setPosition')
      expect(onLocation(window.location, controls)).toBe(true)
      expect(setPosition).toHaveBeenCalledWith(1, 2, 3, true)
    })
  })
})


/**
 * camera-controls' events and pose, as the live link uses them. Not three's
 * EventDispatcher / Vector3: the viewer harness automocks three.
 */
class LiveControls {
  /** */
  constructor() {
    this._listeners = {}
    this.move(0, 0, 0, 0, 0, 0)
  }

  /**
   * @param {string} type
   * @param {Function} fn
   */
  addEventListener(type, fn) {
    (this._listeners[type] ??= []).push(fn)
  }

  /**
   * @param {string} type
   * @param {Function} fn
   */
  removeEventListener(type, fn) {
    this._listeners[type] = (this._listeners[type] ?? []).filter((f) => f !== fn)
  }

  /** @param {object} event */
  dispatchEvent(event) {
    [...(this._listeners[event.type] ?? [])].forEach((fn) => fn(event))
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} tx
   * @param {number} ty
   * @param {number} tz
   */
  move(x, y, z, tx, ty, tz) {
    this.position = vec3(x, y, z)
    this.target = vec3(tx, ty, tz)
  }

  /** @return {object} */
  getPosition() {
    return this.position
  }

  /** @return {object} */
  getTarget() {
    return this.target
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {number} z
   */
  setPosition(x, y, z) {
    this.position = vec3(x, y, z)
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {number} z
   */
  setTarget(x, y, z) {
    this.target = vec3(x, y, z)
  }
}


/**
 * A Vector3 as the camera code reads one: `.x/.y/.z`, and spreadable.
 *
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @return {object}
 */
function vec3(x, y, z) {
  return {x, y, z, * [Symbol.iterator]() {
    yield x
    yield y
    yield z
  }}
}


/** Mocks the IFCjs camera. */
class MockCamera {
  /**
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} tx
   * @param {number} ty
   * @param {number} tz
   * @param {boolean} doTween
   */
  constructor(x = 0, y = 0, z = 0, tx = 0, ty = 0, tz = 0, doTween = false) {
    this.x = x
    this.y = y
    this.z = z
    this.tx = tx
    this.ty = ty
    this.tz = tz
    this.doTween = doTween
  }


  /**
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {boolean} doTween
   */
  setPosition(x, y, z, doTween) {
    this.x = x
    this.y = y
    this.z = z
    this.doTween = doTween
  }


  /**
   * @return {Array} camera position
   */
  getPosition() {
    return [this.x, this.y, this.z]
  }


  /**
   * @return {Array} camera target
   */
  getTarget() {
    return [this.x, this.y, this.z]
  }


  /**
   * @param {number} tx
   * @param {number} ty
   * @param {number} tz
   * @param {boolean} doTween
   */
  setTarget(tx, ty, tz, doTween) {
    this.tx = tx
    this.ty = ty
    this.tz = tz
    this.doTween = doTween
  }


  /**
   * @param {boolean} doTween
   */
  setDoTween(doTween) {
    this.doTween = doTween
  }
}
