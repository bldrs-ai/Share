// IfcCamera — vendored from
// `web-ifc-viewer/dist/components/context/camera/camera.js` in slice
// 5d.3. Plan + FirstPerson nav modes are no-op stubs (we only use
// Orbit) — the constructor still slots them so the existing
// `setNavigationMode` API works, just silently.

import {Box3, MathUtils, Matrix4, MOUSE, OrthographicCamera, PerspectiveCamera, Quaternion, Raycaster, Sphere, Spherical, Vector2, Vector3, Vector4} from 'three'
import CameraControls from 'camera-controls'
import {CameraProjections, IfcComponent, NavigationModes} from '../base-types'
import {LiteEvent} from '../LiteEvent'
import {FirstPersonControl} from './controls/first-person-control'
import {OrbitControl} from './controls/orbit-control'
import {ProjectionManager} from './projection-manager'
import {PlanControl} from './controls/plan-control'


const subsetOfTHREE = {
  MOUSE,
  Vector2,
  Vector3,
  Vector4,
  Quaternion,
  Matrix4,
  Spherical,
  Box3,
  Sphere,
  Raycaster,
  MathUtils: {
    DEG2RAD: MathUtils.DEG2RAD,
    clamp: MathUtils.clamp,
  },
}
const frustumSize = 50
// The pose and clip planes a new viewer's camera starts with, which every
// open's framing begins from: OrbitControl#fitModelToFrame and the load's
// camera follow keep the camera's direction and only dolly and truck it, so
// this is what sets the view a model is framed from (a three-quarter view
// from above, along +x +y +z). `goHome` puts them back for an open into a
// viewer kept from an earlier one (viewer/rootAttachment.js).
const HOME_POSITION = Object.freeze([10, 10, 10])
const HOME_TARGET = Object.freeze([0, 0, 0])
const HOME_NEAR = 1
const HOME_FAR = 2000
export class IfcCamera extends IfcComponent {
  constructor(context) {
    super(context)
    this.onChange = new LiteEvent()
    this.onChangeProjection = new LiteEvent()
    this.previousUserInput = {}
    this.context = context
    const dims = this.context.getDimensions()
    const aspect = dims.x / dims.y
    this.perspectiveCamera = new PerspectiveCamera(45, aspect, HOME_NEAR, HOME_FAR)
    this.orthographicCamera = new OrthographicCamera((frustumSize * aspect) / -2, (frustumSize * aspect) / 2, frustumSize / 2, frustumSize / -2, 0.1, 1000)
    this.setupCameras()
    CameraControls.install({THREE: subsetOfTHREE})
    this.cameraControls = new CameraControls(this.perspectiveCamera, context.getDomElement())
    this.navMode = {
      [NavigationModes.Orbit]: new OrbitControl(this.context, this),
      [NavigationModes.FirstPerson]: new FirstPersonControl(this.context, this),
      [NavigationModes.Plan]: new PlanControl(this.context, this),
    }
    this.currentNavMode = this.navMode[NavigationModes.Orbit]
    this.currentNavMode.toggle(true, {preventTargetAdjustment: true})
    Object.values(this.navMode).forEach((mode) => {
      mode.onChange.on(this.onChange.trigger)
      mode.onChangeProjection.on(this.onChangeProjection.trigger)
    })
    this.projectionManager = new ProjectionManager(context, this)
    this.setupControls()
  }
  dispose() {
    this.perspectiveCamera.removeFromParent()
    this.perspectiveCamera = null
    this.orthographicCamera.removeFromParent()
    this.orthographicCamera = null
    // camera-controls' own `dispose()` removes only its DOM listeners. Its
    // event listeners stay, and among them the `rest` listener of any camera
    // transition still running: its promise can never settle once this
    // camera stops updating, and the async caller awaiting it
    // (OrbitControl#fitModelToFrame) keeps its arguments, the model, for as
    // long as the controls are reachable. Something can still reach them
    // after dispose (MotionAO keeps `controls`, and stale React render scopes
    // keep the disposed viewer), so after an in-app model switch that pinned
    // the model left (open-205, #2019). Dropping every listener lets the
    // never-settling chain be collected.
    this.cameraControls.dispose()
    this.cameraControls.removeAllEventListeners()
    this.cameraControls = null
    this.navMode = null
    this.context = null
    this.projectionManager = null
  }
  get projection() {
    return this.projectionManager.projection
  }
  set projection(projection) {
    this.projectionManager.projection = projection
  }
  /**
   * @deprecated Use cameraControls instead.
   */
  get controls() {
    return this.cameraControls
  }
  get activeCamera() {
    return this.projectionManager.activeCamera
  }
  update(_delta) {
    super.update(_delta)
    if (this.cameraControls.enabled) {
      this.cameraControls.update(_delta)
    }
  }
  updateAspect(dims) {
    if (!dims) {
      dims = this.context.getDimensions()
    }
    this.perspectiveCamera.aspect = dims.x / dims.y
    this.perspectiveCamera.updateProjectionMatrix()
    this.setOrthoCameraAspect(dims)
  }
  /**
   * @deprecated Use onChange.on() instead.
   */
  submitOnChange(action) {
    this.onChange.on(action)
  }
  setNavigationMode(mode) {
    if (this.currentNavMode.mode === mode) {
      return
    }
    this.currentNavMode.toggle(false)
    this.currentNavMode = this.navMode[mode]
    this.currentNavMode.toggle(true)
  }
  toggleCameraControls(active) {
    this.cameraControls.enabled = active
  }
  toggleProjection() {
    const isOrto = this.projection === CameraProjections.Orthographic
    this.projection = isOrto ? CameraProjections.Perspective : CameraProjections.Orthographic
    this.onChangeProjection.trigger(this.activeCamera)
  }
  async targetItem(mesh) {
    const center = this.context.getCenter(mesh)
    await this.cameraControls.moveTo(center.x, center.y, center.z, true)
  }
  toggleUserInput(active) {
    console.log(this.previousUserInput)
    if (active) {
      if (Object.keys(this.previousUserInput).length === 0) {
        return
      }
      this.cameraControls.mouseButtons.left = this.previousUserInput.left
      this.cameraControls.mouseButtons.right = this.previousUserInput.right
      this.cameraControls.mouseButtons.middle = this.previousUserInput.middle
      this.cameraControls.mouseButtons.wheel = this.previousUserInput.wheel
    } else {
      this.previousUserInput.left = this.cameraControls.mouseButtons.left
      this.previousUserInput.right = this.cameraControls.mouseButtons.right
      this.previousUserInput.middle = this.cameraControls.mouseButtons.middle
      this.previousUserInput.wheel = this.cameraControls.mouseButtons.wheel
      this.cameraControls.mouseButtons.left = 0
      this.cameraControls.mouseButtons.right = 0
      this.cameraControls.mouseButtons.middle = 0
      this.cameraControls.mouseButtons.wheel = 0
    }
  }
  setOrthoCameraAspect(dims) {
    const aspect = dims.x / dims.y
    this.orthographicCamera.left = (-frustumSize * aspect) / 2
    this.orthographicCamera.right = (frustumSize * aspect) / 2
    this.orthographicCamera.top = frustumSize / 2
    this.orthographicCamera.bottom = -frustumSize / 2
    this.orthographicCamera.updateProjectionMatrix()
  }
  // private setOrbitControls() {
  //   this.setNavigationMode(NavigationModes.Orbit);
  //   return this.currentNavMode as OrbitControl;
  // }
  setupCameras() {
    this.setCameraPositionAndTarget(this.perspectiveCamera)
  }
  setCameraPositionAndTarget(camera) {
    camera.position.fromArray(HOME_POSITION)
    camera.lookAt(new Vector3().fromArray(HOME_TARGET))
  }
  setupControls() {
    this.cameraControls.dampingFactor = 0.2
    this.cameraControls.dollyToCursor = true
    this.cameraControls.infinityDolly = true
    this.cameraControls.setTarget(...HOME_TARGET)
  }
  /**
   * Put the camera back where a new viewer's starts: the home pose, at once
   * (any transition in flight is replaced), zoom 1, and the orbit mode's
   * activation dolly range and the constructor's clip planes. Those limits
   * matter as much as the pose: the next fit sizes its range from where the
   * camera sits (OrbitControl#fitCameraLimitsToModel never pulls the range in
   * under it), and the load's follow only grows `maxDistance` and `far`
   * (cameraLimits.js#applyCameraLimits), so a range left by a larger model
   * would otherwise carry over too. The projection is left as it is.
   */
  goHome() {
    const controls = this.cameraControls
    controls.setLookAt(...HOME_POSITION, ...HOME_TARGET, false)
    controls.zoomTo(1, false)
    this.navMode[NavigationModes.Orbit].activateOrbitControls()
    this.perspectiveCamera.near = HOME_NEAR
    this.perspectiveCamera.far = HOME_FAR
    this.perspectiveCamera.updateProjectionMatrix()
  }
}
// # sourceMappingURL=camera.js.map
