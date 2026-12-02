import {BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene} from 'three'
import {OrbitControl} from './orbit-control'
import {createModelRoot, isModelRoot} from '../../../../../model/loadEvents'
import {isCollected} from '../../../../../utils/gc.fixture'


/** IfcCamera constructor defaults the fix has to displace. */
const DEFAULT_NEAR = 1
const DEFAULT_FAR = 2000
/** activateOrbitControls' defaults, likewise. */
const DEFAULT_MIN_DISTANCE = 1
const DEFAULT_MAX_DISTANCE = 300
/** Edge length of the stand-in model, in scene units. */
const MODEL_SIZE = 1000
/**
 * Edge length of a millimetre-scale STEP part, in scene units: the 50 mm
 * `data/create-a-tube.step` from #1742, at the true size conway#458 (PR
 * conway#460) gives it.
 */
const SMALL_MODEL_SIZE = 0.05
/**
 * Digits of agreement for the scale-invariance quotients. Bounded by float32,
 * not by the math: the bounds come off BoxGeometry's Float32Array positions,
 * so the two cubes aren't exactly 20000x apart to begin with.
 */
const PRECISION = 6


/**
 * Minimal stand-ins for IfcContext + IfcCamera: OrbitControl only reads
 * `context.modelRoot` (the session root the viewer shows, set by
 * ShareViewer#attach), `ifcCamera.perspectiveCamera` and
 * `ifcCamera.cameraControls` off them.
 *
 * @param {Scene} scene its session root, if any, is the viewer's
 * @return {object} {control, camera, controls}
 */
function makeControl(scene) {
  const camera = new PerspectiveCamera()
  camera.near = DEFAULT_NEAR
  camera.far = DEFAULT_FAR
  const controls = {
    minDistance: DEFAULT_MIN_DISTANCE,
    maxDistance: DEFAULT_MAX_DISTANCE,
    // camera-controls' `distance` getter — the current dolly radius.
    distance: 0,
    truckSpeed: 0,
    fitToSphere: jest.fn(),
  }
  const context = {
    addComponent: () => {},
    getScene: () => scene,
    modelRoot: scene.children.find(isModelRoot) ?? null,
  }
  const ifcCamera = {perspectiveCamera: camera, cameraControls: controls}
  return {control: new OrbitControl(context, ifcCamera), camera, controls}
}


/**
 * @param {number} size cube edge length
 * @return {Scene} scene holding a session root holding one centered cube
 */
function sceneWithCube(size) {
  const scene = new Scene()
  const root = createModelRoot()
  root.add(new Mesh(new BoxGeometry(size, size, size), new MeshBasicMaterial()))
  scene.add(root)
  return scene
}


/** @return {Mesh} a 1-unit cube, standing in for what is appended after the root */
function speck() {
  return new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial())
}


describe('viewer/three/context/camera/controls/orbit-control', () => {
  describe('fitCameraLimitsToModel', () => {
    // Share#2421: the grid overlay is a scene-root sibling added after the
    // session root, and a grid can reach far past the building; framing
    // takes the root, never it.
    it('never frames the grid overlay appended beside the session root', () => {
      const scene = sceneWithCube(1)
      const overlay = new Mesh(new BoxGeometry(MODEL_SIZE, MODEL_SIZE, MODEL_SIZE), new MeshBasicMaterial())
      overlay.userData.isGridOverlay = true
      scene.add(overlay)
      const {control} = makeControl(scene)

      const sphere = control.fitCameraLimitsToModel()

      // Sized to the unit cube (its padded sphere, ~1.3), not the
      // 1000-unit overlay's (~866 before padding).
      expect(sphere.radius).toBeLessThan(10)
    })

    // Regression for #1652: a permalink with a `#c:` camera hash skips
    // fitModelToFrame, and the un-sized far plane cut the model in half
    // while maxDistance = 300 yanked the camera in on first input.
    it('grows the clip planes and dolly range past the defaults', () => {
      const {control, camera, controls} = makeControl(sceneWithCube(MODEL_SIZE))

      const sphere = control.fitCameraLimitsToModel()

      expect(sphere).not.toBeNull()
      expect(controls.maxDistance).toBeGreaterThan(DEFAULT_MAX_DISTANCE)
      // minDistance scales with the model too — 1/1000 of the zoom-out
      // range — rather than staying at the 1-unit default.
      expect(controls.minDistance).not.toEqual(DEFAULT_MIN_DISTANCE)
      expect(controls.minDistance).toBeLessThan(controls.maxDistance)
      expect(camera.far).toBeGreaterThan(DEFAULT_FAR)
      // The whole zoom-out range has to stay inside the frustum, or the
      // model clips against the far plane at full zoom-out.
      expect(camera.far).toBeGreaterThan(controls.maxDistance + sphere.radius)
      expect(camera.near).toBeLessThan(controls.minDistance)
    })

    // Regression for #1742: the near plane used to be floored at an absolute
    // 0.1 scene units, which sits inside any part smaller than a couple of
    // metres — zooming in clipped it, and past 0.1 it vanished.
    it('keeps the near plane inside a millimetre-scale part', () => {
      const {control, camera, controls} = makeControl(sceneWithCube(SMALL_MODEL_SIZE))

      const sphere = control.fitCameraLimitsToModel()

      expect(sphere).not.toBeNull()
      // The closest the user can dolly still has to sit outside the near
      // plane, or the last bit of zoom eats the model.
      expect(camera.near).toBeGreaterThan(0)
      expect(camera.near).toBeLessThan(controls.minDistance)
      // And the near plane has to be small against the part itself, not
      // merely small against the old constant.
      expect(camera.near).toBeLessThan(SMALL_MODEL_SIZE)
    })

    // The other half of #1742: the frustum has to be scale-invariant, not just
    // "small enough" at one size. Guards the near/far ratio that drives depth
    // precision at both extremes the issue calls out.
    it('scales the whole frustum with the model rather than pinning a constant', () => {
      const big = makeControl(sceneWithCube(MODEL_SIZE))
      const small = makeControl(sceneWithCube(SMALL_MODEL_SIZE))

      big.control.fitCameraLimitsToModel()
      small.control.fitCameraLimitsToModel()

      // Same rig, same shape, 20000x apart in size — so each shape ratio
      // should agree. Compared as a quotient against 1 so the tolerance is
      // relative: these quantities are themselves 20000x apart in magnitude,
      // and toBeCloseTo's tolerance is absolute.
      const agree = (smallValue, bigValue) =>
        expect(smallValue / bigValue).toBeCloseTo(1, PRECISION)
      agree(small.camera.far / small.camera.near, big.camera.far / big.camera.near)
      agree(small.camera.near / small.controls.minDistance,
        big.camera.near / big.controls.minDistance)
      agree(small.camera.near / SMALL_MODEL_SIZE, big.camera.near / MODEL_SIZE)
    })

    it('does not move the camera', () => {
      const {control, controls} = makeControl(sceneWithCube(MODEL_SIZE))
      control.fitCameraLimitsToModel()
      expect(controls.fitToSphere).not.toHaveBeenCalled()
    })

    it('keeps a permalinked pose inside the dolly range', () => {
      const {control, controls} = makeControl(sceneWithCube(MODEL_SIZE))
      // A pose restored by `setPosition` isn't clamped, but the first
      // dolly after it is — so the range has to cover where we already are.
      const farOutDistance = 1e6
      controls.distance = farOutDistance
      control.fitCameraLimitsToModel()
      expect(controls.maxDistance).toBeGreaterThanOrEqual(farOutDistance)
    })

    it('frames an explicit object rather than the root', () => {
      const scene = sceneWithCube(MODEL_SIZE)
      const {control} = makeControl(scene)
      const small = speck()
      scene.add(small)

      const framed = control.fitCameraLimitsToModel(small)
      const root = control.fitCameraLimitsToModel()

      expect(framed.radius).toBeLessThan(root.radius)
    })

    // layering.md §7 "2a": the root is added at its load's start, and the
    // isolator's subsets, the clipper's arrows and the lights' helpers are
    // appended after it, so the last scene child is the wrong default
    // (#1561). The ViewCube is the production caller that passes nothing.
    it('frames the root with no argument, even with a subset appended after it', () => {
      const scene = sceneWithCube(MODEL_SIZE)
      const {control} = makeControl(scene)
      scene.add(speck())

      const sphere = control.fitCameraLimitsToModel()

      expect(sphere.radius).toBeGreaterThan(MODEL_SIZE / 2)
    })

    it('frames nothing before a root is shown, whatever the scene holds', () => {
      const scene = new Scene()
      scene.add(speck())
      const {control, camera, controls} = makeControl(scene)

      expect(control.fitCameraLimitsToModel()).toBeNull()

      expect(camera.far).toEqual(DEFAULT_FAR)
      expect(controls.maxDistance).toEqual(DEFAULT_MAX_DISTANCE)
    })

    it('returns null on an empty scene instead of poisoning the camera', () => {
      const {control, camera, controls} = makeControl(new Scene())

      expect(control.fitCameraLimitsToModel()).toBeNull()

      expect(camera.far).toEqual(DEFAULT_FAR)
      expect(controls.maxDistance).toEqual(DEFAULT_MAX_DISTANCE)
    })
  })


  describe('fitModelToFrame', () => {
    it('sizes the limits and then frames the model', async () => {
      const {control, camera, controls} = makeControl(sceneWithCube(MODEL_SIZE))

      await control.fitModelToFrame()

      expect(camera.far).toBeGreaterThan(DEFAULT_FAR)
      expect(controls.fitToSphere).toHaveBeenCalled()
    })

    it('frames the object it is handed, not the root', async () => {
      const scene = sceneWithCube(MODEL_SIZE)
      const {control, controls} = makeControl(scene)
      const small = speck()
      scene.add(small)

      await control.fitModelToFrame(small)

      const [fitted] = controls.fitToSphere.mock.calls[0]
      expect(fitted.radius).toBeLessThan(MODEL_SIZE / 2)
    })

    it('frames the root with no argument, even with a subset appended after it', async () => {
      const scene = sceneWithCube(MODEL_SIZE)
      const {control, controls} = makeControl(scene)
      scene.add(speck())

      await control.fitModelToFrame()

      const [fitted] = controls.fitToSphere.mock.calls[0]
      expect(fitted.radius).toBeGreaterThan(MODEL_SIZE / 2)
    })

    // open-t200 slice 2d: the controls outlive the model under one viewer, and
    // a transition that never rests never settles its promise.
    it('keeps nothing of the object it framed while the camera has not come to rest', async () => {
      const {control, controls} = makeControl(new Scene())
      controls.fitToSphere.mockImplementation(() => new Promise(() => {}))
      const ref = frameAndForget(control)
      expect(controls.fitToSphere).toHaveBeenCalledTimes(1)
      expect(await isCollected(ref)).toBe(true)
    })

    it('is a no-op while disabled', async () => {
      const {control, camera, controls} = makeControl(sceneWithCube(MODEL_SIZE))
      control.toggle(false)

      await control.fitModelToFrame()

      expect(camera.far).toEqual(DEFAULT_FAR)
      expect(controls.fitToSphere).not.toHaveBeenCalled()
    })
  })
})


/**
 * Frame a cube no one else holds, leaving the fit pending. Its own function so
 * the test's scope never holds the cube.
 *
 * @param {OrbitControl} control
 * @return {WeakRef} to the cube
 */
function frameAndForget(control) {
  const cube = new Mesh(new BoxGeometry(MODEL_SIZE, MODEL_SIZE, MODEL_SIZE), new MeshBasicMaterial())
  control.fitModelToFrame(cube)
  return new WeakRef(cube)
}
