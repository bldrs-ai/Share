import {
  AdditiveBlending,
  CircleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Plane,
  Raycaster,
  RingGeometry,
  Vector2,
  Vector3,
} from 'three'
import {robustBoundsFor} from '../../model/robustBounds'
import {noteUserCamera, requestPaint} from '../three/renderDemand'
import {WALKER, createWalkerState, forwardOf, settleOnGround, stepWalker} from './walkPhysics'
import {bottomYFor, groundYFor, walkScaleFor} from './walkScale'
import {createWalkWorld} from './walkWorld'


/**
 * WalkController — Street View mode (view-250, #2433): drop a person into
 * the model, walk it in first person, and go back to the orbit camera you
 * left. It also moves the orbit camera with WASD when not walking, since the
 * two share one set of keys.
 *
 * Modes: `off` (orbit; WASD flies camera-controls), `placing` (the cursor
 * carries the person and a spot of light follows the surface under it; a
 * click drops it, Esc cancels), `walking` (camera-controls are disabled and
 * this drives the camera; walkPhysics.js moves the walker).
 *
 * **The camera while walking.** The vendored camera component calls
 * `cameraControls.update()` only while the controls are enabled
 * (context/camera/camera.js#update), and that update sets the camera's pose
 * on every call. So walking disables the controls and sets the camera itself
 * each frame; leaving re-enables them and puts back the pose saved on entry.
 * The near plane is pulled in while walking (a wall at arm's length is
 * nearer than the orbit near plane sized to the whole model) and restored.
 *
 * **Motion.** MotionAO and MotionResidency watch camera-controls `update` to
 * drop AO and geometry while the camera moves. Walking deliberately sends
 * none: motion residency cuts instances while the camera moves, and a cut
 * wall vanishes from collision as well as from view (walkWorld.js skips what
 * isn't shown), so the walker walked through walls while moving. A walk is
 * slow and close, so a cut also shows as walls popping out beside you.
 * Walking paints with AO on and every resident instance drawn.
 *
 * **Keys** (owner, 2026-12-02): WASD and its neighbours belong to the camera
 * in both modes. Shift runs, Space jumps, E opens a door, Q/E move the orbit
 * camera down and up. Esc while walking releases the mouse (the browser does
 * that for pointer lock itself) and stays in walk mode.
 */
export default class WalkController {
  /**
   * @param {object} options
   * @param {object} options.context the viewer's ThreeContext
   * @param {function(): boolean} [options.isIfc] whether the model is IFC:
   *   decides where a drop lands (walkScale.js)
   * @param {function(object): number|null} [options.resolveElement] the
   *   element id a raycast hit is on (ShareViewer#getPickedItemId)
   * @param {function(number): boolean} [options.isDoor] whether an element
   *   is a door (an IfcDoor)
   * @param {function(number, boolean): void} [options.setDoorShown] hides an
   *   opened door and shows it again when closed (IfcIsolator's hide, so a
   *   hidden door is skipped by every raycast, the walker's included)
   * @param {function(object): void} [options.onChange] called with
   *   `{mode, doorHint}` when either changes
   * @param {function(): void} [options.onPoseChange] called after each frame
   *   the walker's pose changed
   * @param {function(boolean): void} [options.setHoverSuspended] stops the
   *   hover highlight while walking (ShareViewer#setHoverSuspended)
   */
  constructor({
    context,
    isIfc = () => false,
    resolveElement = () => null,
    isDoor = () => false,
    setDoorShown = () => undefined,
    onChange = () => undefined,
    onPoseChange = () => undefined,
    setHoverSuspended = () => undefined,
  }) {
    this.context = context
    this.isIfc = isIfc
    this.resolveElement = resolveElement
    this.isDoor = isDoor
    this.setDoorShown = setDoorShown
    this.onChange = onChange
    this.onPoseChange = onPoseChange
    this.setHoverSuspended = setHoverSuspended
    this.mode = 'off'
    this.doorHint = null
    this.walker = null
    this.scale = 1
    this.world = null
    this.savedOrbit = null
    this.savedNear = null
    this.keys = new Set()
    // -1..1 each, from the on-screen stick (WalkTouchControls.jsx).
    this.stickInput = {forward: 0, right: 0}
    this.isJumpQueued = false
    // Express ids of doors opened with E, and where each was opened from.
    this.openDoors = new Map()
    this.facedDoorId = null
    this.lastDoorProbeMs = 0
    this.lookDrag = null
    this.isLookDirty = false
    this.pressAt = null
    this.raycaster = new Raycaster()
    this.ndc = new Vector2()
    this.marker = createMarker()
    this.isMarkerInScene = false
    this.isDisposed = false

    this.onKeyDown_ = (event) => this.onKeyDown(event)
    this.onKeyUp_ = (event) => this.onKeyUp(event)
    this.onBlur_ = () => this.keys.clear()
    this.onPointerMove_ = (event) => this.onPointerMove(event)
    this.onPointerDown_ = (event) => this.onPointerDown(event)
    this.onPointerUp_ = (event) => this.onPointerUp(event)
    this.onMouseMove_ = (event) => this.onMouseMove(event)
    window.addEventListener('keydown', this.onKeyDown_)
    window.addEventListener('keyup', this.onKeyUp_)
    window.addEventListener('blur', this.onBlur_)
    const canvas = this.canvas()
    canvas?.addEventListener('pointermove', this.onPointerMove_)
    canvas?.addEventListener('pointerdown', this.onPointerDown_)
    canvas?.addEventListener('pointerup', this.onPointerUp_)
    document.addEventListener('mousemove', this.onMouseMove_)
    this.stopFrames = context.onFrame((delta) => this.update(delta))
  }


  /** @return {HTMLCanvasElement|null} */
  canvas() {
    try {
      return this.context?.getDomElement?.() ?? null
    } catch {
      return null
    }
  }


  // -- Modes -----------------------------------------------------------------


  /** Put the person on the cursor. */
  startPlacing() {
    if (this.mode !== 'off') {
      return
    }
    this.prepareWorld()
    this.setMode('placing')
    const canvas = this.canvas()
    if (canvas) {
      canvas.style.cursor = 'crosshair'
    }
  }


  /** Take the person off the cursor, leaving the camera as it was. */
  cancelPlacing() {
    if (this.mode !== 'placing') {
      return
    }
    this.hideMarker()
    this.resetCursor()
    this.setMode('off')
  }


  /**
   * Start walking at a pose: from a drop, or from a link.
   *
   * @param {object} pose
   * @param {number} pose.x feet
   * @param {number} pose.y feet
   * @param {number} pose.z feet
   * @param {number} [pose.yaw] radians; 0 looks down -Z
   * @param {number} [pose.pitch] radians
   * @param {object} [options]
   * @param {boolean} [options.isSettled] the pose is already on the floor
   *   (a link's): don't drop onto whatever is under it
   */
  enter({x, y, z, yaw = 0, pitch = 0}, {isSettled = false} = {}) {
    if (this.isDisposed) {
      return
    }
    const controls = this.context.getCameraControls()
    if (this.mode !== 'walking') {
      this.hideMarker()
      this.resetCursor()
      this.prepareWorld()
      this.savedOrbit = controls ? saveOrbit(controls) : null
      const camera = this.context.getCamera()
      this.savedNear = camera?.near ?? null
      if (controls) {
        controls.enabled = false
      }
      this.setHoverSuspended(true)
    }
    this.walker = createWalkerState(new Vector3(x, y, z), yaw, pitch)
    this.lastGround = null
    if (!isSettled) {
      settleOnGround(this.walker, this.world, this.scale)
    } else {
      this.walker.isGrounded = true
    }
    this.keys.clear()
    this.setMode('walking')
    this.applyCamera()
    this.onPoseChange()
  }


  /**
   * Stop walking: release the mouse, give the camera back to camera-controls
   * at the pose it had when walking started: before the drop, or for a walk
   * opened from a link, the page's own orbit camera (the link's `#c:`, or
   * the load's framing). Only without camera-controls is the model framed.
   */
  exit() {
    if (this.mode === 'placing') {
      this.cancelPlacing()
      return
    }
    if (this.mode !== 'walking') {
      return
    }
    this.releasePointer()
    this.setHoverSuspended(false)
    const controls = this.context.getCameraControls()
    const camera = this.context.getCamera()
    if (camera && this.savedNear !== null) {
      camera.near = this.savedNear
      camera.updateProjectionMatrix()
    }
    if (controls) {
      controls.enabled = true
      if (this.savedOrbit) {
        restoreOrbit(controls, this.savedOrbit)
      } else {
        try {
          this.context.fitModelToFrame()
        } catch {
          // No model to frame (it went away with the walk): leave the camera.
        }
      }
      noteUserCamera(controls)
    }
    this.closeAllDoors()
    this.walker = null
    this.savedOrbit = null
    this.savedNear = null
    this.facedDoorId = null
    this.keys.clear()
    this.stickInput = {forward: 0, right: 0}
    this.setDoorHint(null)
    this.setMode('off')
    requestPaint()
  }


  /** @return {object|null} `{x, y, z, yaw, pitch}` of the walker's feet */
  getPose() {
    if (!this.walker) {
      return null
    }
    const {position, yaw, pitch} = this.walker
    return {x: position.x, y: position.y, z: position.z, yaw, pitch}
  }


  /** @return {number} the walker's eye height in scene units */
  getEyeHeight() {
    return WALKER.eyeHeight * this.scale
  }


  /**
   * The on-screen stick's position (WalkTouchControls.jsx).
   *
   * @param {number} forward -1..1
   * @param {number} right -1..1
   */
  setStick(forward, right) {
    this.stickInput = {forward, right}
  }


  /** Jump on the next frame, if standing (the on-screen jump button). */
  jump() {
    this.isJumpQueued = true
  }


  /**
   * Open or close the door in front (E, or the on-screen door button). An
   * open door is hidden (owner, #2432: walking through a door still drawn
   * didn't read as possible), so once open it's no longer hit by the probe:
   * the open door nearest the walker is the one E closes.
   */
  toggleDoor() {
    if (this.mode !== 'walking' || this.facedDoorId === null) {
      return
    }
    const id = this.facedDoorId
    if (this.openDoors.has(id)) {
      this.closeDoor(id)
    } else {
      this.openDoors.set(id, this.walker.position.clone())
      this.safeSetDoorShown(id, false)
    }
    this.setDoorHint(this.openDoors.has(id) ? 'close' : 'open')
  }


  /** Stop listening and leave walk mode. */
  dispose() {
    if (this.isDisposed) {
      return
    }
    try {
      this.exit()
    } catch {
      // A viewer already torn down: nothing to restore.
    }
    this.hideMarker()
    this.isDisposed = true
    window.removeEventListener('keydown', this.onKeyDown_)
    window.removeEventListener('keyup', this.onKeyUp_)
    window.removeEventListener('blur', this.onBlur_)
    const canvas = this.canvas()
    canvas?.removeEventListener('pointermove', this.onPointerMove_)
    canvas?.removeEventListener('pointerdown', this.onPointerDown_)
    canvas?.removeEventListener('pointerup', this.onPointerUp_)
    document.removeEventListener('mousemove', this.onMouseMove_)
    this.stopFrames?.()
    this.marker.traverse((o) => {
      o.geometry?.dispose()
      o.material?.dispose()
    })
  }


  // -- Per frame -------------------------------------------------------------


  /** @param {number} delta seconds since the last frame */
  update(delta) {
    if (this.isDisposed) {
      return
    }
    if (this.mode === 'walking') {
      this.updateWalk(delta)
    } else if (this.mode === 'off') {
      this.updateOrbitKeys(delta)
    }
  }


  /** @param {number} delta */
  updateWalk(delta) {
    const input = {
      forward: axis(this.keys, 'KeyW', 'KeyS', 'ArrowUp', 'ArrowDown') + this.stickInput.forward,
      right: axis(this.keys, 'KeyD', 'KeyA', 'ArrowRight', 'ArrowLeft') + this.stickInput.right,
      run: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      jump: this.isJumpQueued || this.keys.has('Space'),
    }
    this.isJumpQueued = false
    const moved = stepWalker(this.walker, input, delta, this.world, this.scale)
    this.catchFall()
    this.closeDistantDoors()
    this.probeDoor()
    if (moved || this.isLookDirty) {
      this.isLookDirty = false
      this.applyCamera()
      this.onPoseChange()
    }
  }


  /**
   * A walker that has fallen past the model's lowest point has nothing left
   * to land on (stepped off an unmodelled ramp side, a link below ground
   * outside the footprint): put it back where it last stood, or on the
   * ground plane (review on #2435).
   */
  catchFall() {
    const walker = this.walker
    if (walker.isGrounded) {
      this.lastGround = walker.position.clone()
      return
    }
    const floor = (this.bottomY ?? this.groundY ?? 0) - (FALL_LIMIT * this.scale)
    if (walker.position.y >= floor) {
      return
    }
    walker.position.copy(this.lastGround ?? walker.position.clone().setY(this.groundY ?? 0))
    walker.velocityY = 0
    walker.isGrounded = true
  }


  /**
   * WASD in the orbit view: fly camera-controls along the ground (W/S), to
   * the side (A/D) and up and down (E/Q), at a speed that grows with the
   * distance to the orbit target, so it suits any model size and zoom.
   *
   * @param {number} delta
   */
  updateOrbitKeys(delta) {
    if (this.keys.size === 0) {
      return
    }
    const controls = this.context.getCameraControls()
    if (!controls?.enabled) {
      return
    }
    const forward = axis(this.keys, 'KeyW', 'KeyS', 'ArrowUp', 'ArrowDown')
    const right = axis(this.keys, 'KeyD', 'KeyA', 'ArrowRight', 'ArrowLeft')
    const up = axis(this.keys, 'KeyE', 'KeyQ')
    if (forward === 0 && right === 0 && up === 0) {
      return
    }
    const position = controls.getPosition(new Vector3())
    const target = controls.getTarget(new Vector3())
    const distance = Math.max(position.distanceTo(target), ORBIT_MIN_DISTANCE)
    const run = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? ORBIT_RUN_FACTOR : 1
    const step = distance * ORBIT_SPEED * run * Math.min(delta, MAX_ORBIT_DT)
    // A key move is the user's: the load's camera follow leaves the camera
    // alone and the live camera link starts (liveCameraLink.js).
    noteUserCamera(controls)
    controls.dispatchEvent?.({type: USER_CAMERA_MOVE_EVENT})
    if (forward !== 0) {
      controls.forward(forward * step, false)
    }
    if (right !== 0) {
      controls.truck(right * step, 0, false)
    }
    if (up !== 0) {
      // camera-controls 1.36 has no `elevate`: move the target straight up,
      // which carries the camera with it.
      const t = controls.getTarget(new Vector3())
      controls.moveTo(t.x, t.y + (up * step), t.z, false)
    }
    requestPaint()
  }


  // -- Input -----------------------------------------------------------------


  /** @param {KeyboardEvent} event */
  onKeyDown(event) {
    if (event.code === 'Escape') {
      if (this.mode === 'placing') {
        this.cancelPlacing()
      } else if (this.mode === 'walking') {
        // Release the mouse and walk on (owner, 2026-12-02). A browser
        // releases pointer lock on Esc itself (and may not deliver the key);
        // releasing here too covers one that hands the key to the page.
        this.releasePointer()
      }
      return
    }
    if (event.key === 'Meta') {
      // macOS sends no keyup for a key released while Cmd is down: forget
      // them all rather than walk on with W stuck (review on #2435).
      this.keys.clear()
      return
    }
    if (!this.isKeyForUs(event)) {
      return
    }
    if (!CAMERA_KEYS.has(event.code)) {
      return
    }
    if (this.mode === 'walking' && event.code === 'KeyE') {
      if (!event.repeat) {
        this.toggleDoor()
      }
      event.preventDefault()
      return
    }
    this.keys.add(event.code)
    if (this.mode === 'walking' && event.code === 'Space' && !event.repeat) {
      // A tap of Space can go down and up between two frames: keep it.
      this.isJumpQueued = true
    }
    if (event.code === 'Space' || event.code.startsWith('Arrow')) {
      // Don't scroll the page.
      event.preventDefault()
    }
  }


  /** @param {KeyboardEvent} event */
  onKeyUp(event) {
    if (event.key === 'Meta') {
      this.keys.clear()
      return
    }
    this.keys.delete(event.code)
  }


  /**
   * Keys reach the camera only from the canvas, as the other canvas
   * shortcuts do (app/shortcutKeys.js), or while the mouse is locked to it;
   * never while typing in a field.
   *
   * @param {KeyboardEvent} event
   * @return {boolean}
   */
  isKeyForUs(event) {
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return false
    }
    const canvas = this.canvas()
    if (canvas && document.pointerLockElement === canvas) {
      return true
    }
    return Boolean(event.target) && event.target === canvas
  }


  /** @param {PointerEvent} event */
  onPointerDown(event) {
    this.pressAt = {x: event.clientX, y: event.clientY, at: Date.now()}
    if (this.mode === 'walking' && !this.isPointerLocked()) {
      // Drag to look where the mouse isn't locked: touch, or before the lock.
      this.lookDrag = {x: event.clientX, y: event.clientY, id: event.pointerId}
    }
  }


  /** @param {PointerEvent} event */
  onPointerMove(event) {
    if (this.mode === 'placing') {
      const spot = this.dropPointAt(event)
      this.showMarker(spot)
      return
    }
    if (this.mode === 'walking' && this.lookDrag && this.lookDrag.id === event.pointerId) {
      const dx = event.clientX - this.lookDrag.x
      const dy = event.clientY - this.lookDrag.y
      this.lookDrag.x = event.clientX
      this.lookDrag.y = event.clientY
      this.look(dx * DRAG_LOOK_SPEED, dy * DRAG_LOOK_SPEED)
    }
  }


  /** @param {PointerEvent} event */
  onPointerUp(event) {
    const press = this.pressAt
    this.pressAt = null
    this.lookDrag = null
    const isClick = press &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) <= CLICK_SLOP_PX &&
      Date.now() - press.at <= CLICK_MAX_MS
    if (!isClick) {
      return
    }
    if (this.mode === 'placing') {
      const spot = this.dropPointAt(event)
      if (!spot) {
        return
      }
      const yaw = this.orbitYaw()
      this.enter({x: spot.x, y: spot.y, z: spot.z, yaw, pitch: 0})
      if (event.pointerType === 'mouse') {
        this.lockPointer()
      }
    } else if (this.mode === 'walking' && event.pointerType === 'mouse' && !this.isPointerLocked()) {
      // A click on the canvas takes the mouse back after Esc released it.
      this.lockPointer()
    }
  }


  /** @param {MouseEvent} event */
  onMouseMove(event) {
    if (this.mode !== 'walking' || !this.isPointerLocked()) {
      return
    }
    this.look(event.movementX * MOUSE_LOOK_SPEED, event.movementY * MOUSE_LOOK_SPEED)
  }


  /**
   * @param {number} dYaw radians; + turns right
   * @param {number} dPitch radians; + looks down
   */
  look(dYaw, dPitch) {
    if (!this.walker) {
      return
    }
    this.walker.yaw -= dYaw
    this.walker.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.walker.pitch - dPitch))
    this.isLookDirty = true
  }


  /** @return {boolean} */
  isPointerLocked() {
    const canvas = this.canvas()
    return Boolean(canvas) && document.pointerLockElement === canvas
  }


  /** Lock the mouse to the canvas for mouse look; a no-op where unsupported. */
  lockPointer() {
    const canvas = this.canvas()
    try {
      const pending = canvas?.requestPointerLock?.()
      // Chrome returns a promise that rejects when the lock is refused (no
      // user gesture, a lock just released): walking goes on with drag-look.
      pending?.catch?.(() => undefined)
    } catch {
      // Older browsers throw instead.
    }
  }


  /** Release the mouse, if this canvas has it. */
  releasePointer() {
    if (this.isPointerLocked()) {
      try {
        document.exitPointerLock()
      } catch {
        // Already released.
      }
    }
  }


  // -- Dropping --------------------------------------------------------------


  /** Measure the model and build the world the walker collides with. */
  prepareWorld() {
    const root = this.context.getModelRoot?.() ?? null
    const box = root ? robustBoundsFor(root)?.box ?? null : null
    this.scale = walkScaleFor(box, this.isIfc())
    this.groundY = groundYFor(box)
    this.bottomY = bottomYFor(box)
    this.world = createWalkWorld({
      getObjects: () => this.context.getPickableModels?.() ?? [],
      getClippingPlanes: () => this.context.getClippingPlanes?.() ?? [],
      groundY: this.groundY,
      planeSlack: WALKER.stepHeight * 2 * this.scale,
      isPassable: (hit) => this.isPassable(hit),
    })
    this.marker.scale.setScalar(this.scale)
  }


  /**
   * Where a drop at the pointer lands: on the model's surface for IFC, and
   * on the ground plane otherwise or off the model (owner, #2433).
   *
   * @param {PointerEvent} event
   * @return {Vector3|null}
   */
  dropPointAt(event) {
    const canvas = this.canvas()
    const camera = this.context.getCamera()
    if (!canvas || !camera) {
      return null
    }
    const rect = canvas.getBoundingClientRect()
    if (!(rect.width > 0 && rect.height > 0)) {
      return null
    }
    this.ndc.set(
      (((event.clientX - rect.left) / rect.width) * 2) - 1,
      -(((event.clientY - rect.top) / rect.height) * 2) + 1,
    )
    this.raycaster.setFromCamera(this.ndc, camera)
    const {origin, direction} = this.raycaster.ray
    if (this.isIfc() && this.world) {
      const hit = this.world.castRay(origin, direction, camera.far)
      if (hit) {
        return hit.point.clone()
      }
    }
    const plane = new Plane(new Vector3(0, 1, 0), -this.groundY)
    return this.raycaster.ray.intersectPlane(plane, new Vector3())
  }


  /** @param {Vector3|null} spot */
  showMarker(spot) {
    if (!spot) {
      this.hideMarker()
      return
    }
    const scene = this.context.getScene()
    if (!this.isMarkerInScene && scene) {
      scene.add(this.marker)
      this.isMarkerInScene = true
    }
    this.marker.position.copy(spot)
    // The spot keeps a size you can see from an orbit camera far out over a
    // big model; the column stays the walker's true height, for scale.
    const camera = this.context.getCamera()
    const distance = camera ? camera.position.distanceTo(spot) : 0
    const spotScale = Math.max(1, (distance * SPOT_SCREEN_FRACTION) / (SPOT_RADIUS * this.scale))
    for (const name of ['walkMarkerSpot', 'walkMarkerRing']) {
      this.marker.getObjectByName(name)?.scale.set(spotScale, spotScale, 1)
    }
    this.marker.visible = true
    this.marker.updateMatrixWorld(true)
    requestPaint()
  }


  /** Take the marker out of the scene. */
  hideMarker() {
    if (this.isMarkerInScene) {
      this.marker.removeFromParent()
      this.isMarkerInScene = false
      requestPaint()
    }
    this.marker.visible = false
  }


  /** Put the canvas cursor back. */
  resetCursor() {
    const canvas = this.canvas()
    if (canvas) {
      canvas.style.cursor = ''
    }
  }


  /** @return {number} the orbit camera's heading, so a drop faces the same way */
  orbitYaw() {
    const camera = this.context.getCamera()
    if (!camera) {
      return 0
    }
    const dir = camera.getWorldDirection(new Vector3())
    if (Math.abs(dir.x) < YAW_EPS && Math.abs(dir.z) < YAW_EPS) {
      return 0
    }
    return Math.atan2(-dir.x, -dir.z)
  }


  // -- Camera ----------------------------------------------------------------


  /** Put the camera at the walker's eyes. */
  applyCamera() {
    const camera = this.context.getCamera()
    if (!camera || !this.walker) {
      return
    }
    const {position, yaw, pitch} = this.walker
    camera.position.set(position.x, position.y + (WALKER.eyeHeight * this.scale), position.z)
    camera.rotation.set(pitch, yaw, 0, 'YXZ')
    const near = WALKER_NEAR * this.scale
    if (camera.near !== near) {
      camera.near = near
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
    requestPaint()
  }


  // -- Doors -----------------------------------------------------------------


  /**
   * @param {object} hit
   * @return {boolean} whether the hit is on an opened door
   */
  isPassable(hit) {
    if (this.openDoors.size === 0 || !hit?.object) {
      return false
    }
    const id = this.safeResolve(hit)
    return id !== null && this.openDoors.has(id)
  }


  /**
   * Look for a door within reach in front of the walker, at most every
   * DOOR_PROBE_MS.
   */
  probeDoor() {
    if (!this.isIfc()) {
      return
    }
    const now = Date.now()
    if (now - this.lastDoorProbeMs < DOOR_PROBE_MS) {
      return
    }
    this.lastDoorProbeMs = now
    const {position, yaw} = this.walker
    const origin = new Vector3(position.x, position.y + (WALKER.height * DOOR_PROBE_FRACTION * this.scale), position.z)
    const dir = forwardOf(yaw)
    const reach = DOOR_REACH * this.scale
    // Not through walkWorld: an open door is passable but still faced, so E
    // can close it again.
    const objects = this.context.getPickableModels?.() ?? []
    this.raycaster.set(origin, dir)
    this.raycaster.near = 0
    this.raycaster.far = reach
    const hit = objects.length > 0 ? this.raycaster.intersectObjects(objects, true)[0] : null
    const id = hit ? this.safeResolve(hit) : null
    let isDoor = false
    try {
      isDoor = id !== null && this.isDoor(id) === true
    } catch {
      isDoor = false
    }
    // A hidden (open) door isn't hit: offer to close the nearest one.
    this.setFacedDoor(isDoor ? id : this.nearestOpenDoor())
  }


  /** @param {number|null} id */
  setFacedDoor(id) {
    this.facedDoorId = id
    if (id === null) {
      this.setDoorHint(null)
    } else {
      this.setDoorHint(this.openDoors.has(id) ? 'close' : 'open')
    }
  }


  /** Close doors the walker has walked away from. */
  closeDistantDoors() {
    if (this.openDoors.size === 0) {
      return
    }
    const far = DOOR_CLOSE_DISTANCE * this.scale
    for (const [id, openedAt] of [...this.openDoors]) {
      if (openedAt.distanceTo(this.walker.position) > far && id !== this.facedDoorId) {
        this.closeDoor(id)
      }
    }
  }


  /** @param {number} id an open door: show it, and it blocks again */
  closeDoor(id) {
    this.openDoors.delete(id)
    this.safeSetDoorShown(id, true)
  }


  /** Close every open door: on leaving walk mode. */
  closeAllDoors() {
    for (const id of [...this.openDoors.keys()]) {
      this.closeDoor(id)
    }
    this.facedDoorId = null
  }


  /**
   * @return {number|null} the open door opened nearest where the walker
   *   stands now, within reach
   */
  nearestOpenDoor() {
    let best = null
    let bestDistance = DOOR_OPEN_NEAR * this.scale
    for (const [id, openedAt] of this.openDoors) {
      const d = openedAt.distanceTo(this.walker.position)
      if (d <= bestDistance) {
        best = id
        bestDistance = d
      }
    }
    return best
  }


  /**
   * @param {number} id
   * @param {boolean} isShown
   */
  safeSetDoorShown(id, isShown) {
    try {
      this.setDoorShown(id, isShown)
    } catch {
      // The door stays drawn; it is still passable while open (isPassable).
    }
  }


  /**
   * @param {object} hit
   * @return {number|null}
   */
  safeResolve(hit) {
    try {
      const id = this.resolveElement(hit)
      return Number.isFinite(id) ? id : null
    } catch {
      return null
    }
  }


  // -- State -----------------------------------------------------------------


  /** @param {string} mode */
  setMode(mode) {
    if (this.mode === mode) {
      return
    }
    this.mode = mode
    this.onChange({mode: this.mode, doorHint: this.doorHint})
  }


  /** @param {string|null} hint 'open', 'close' or null */
  setDoorHint(hint) {
    if (this.doorHint === hint) {
      return
    }
    this.doorHint = hint
    this.onChange({mode: this.mode, doorHint: this.doorHint})
  }
}


/** Keys the camera takes, in both modes (owner, 2026-12-02). */
export const CAMERA_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'ShiftLeft', 'ShiftRight', 'Space',
])


// Components/Camera/liveCameraLink.js#USER_CAMERA_MOVE_EVENT, spelled out
// here because the viewer layer doesn't import the UI's.
const USER_CAMERA_MOVE_EVENT = 'bldrsusercameramove'
// Orbit WASD: the camera covers this fraction of its distance to the target
// a second, so a key move suits any model size and zoom.
const ORBIT_SPEED = 0.6
const ORBIT_RUN_FACTOR = 3
const ORBIT_MIN_DISTANCE = 0.01
const MAX_ORBIT_DT = 0.1
// Radians of turn per pixel of mouse movement under pointer lock, and per
// pixel of drag without it (a drag covers fewer pixels for the same turn).
const MOUSE_LOOK_SPEED = 0.0025
const DRAG_LOOK_SPEED = 0.005
// Just short of straight up or down, so yaw stays defined.
const PITCH_MARGIN = 0.01
const MAX_PITCH = (Math.PI / 2) - PITCH_MARGIN
// A press that moves no further than this, and lets go within this long, is
// a click: a drop, not a drag of the orbit camera.
const CLICK_SLOP_PX = 6
const CLICK_MAX_MS = 600
// Near plane while walking, in metres at scale 1.
const WALKER_NEAR = 0.05
const YAW_EPS = 1e-6
// Doors: how far ahead one can be opened, how often to look, and how far
// away an open one closes behind the walker.
const DOOR_REACH = 1.5
const DOOR_PROBE_MS = 150
const DOOR_PROBE_FRACTION = 0.6
const DOOR_CLOSE_DISTANCE = 4
// A fall this far past the model's lowest point is caught (catchFall).
const FALL_LIMIT = 2
// While an open door is within this of where it was opened from, E closes it.
const DOOR_OPEN_NEAR = 2.5


/**
 * @param {Set<string>} keys pressed key codes
 * @param {string} plus
 * @param {string} minus
 * @param {string} [plusAlt]
 * @param {string} [minusAlt]
 * @return {number} -1, 0 or 1
 */
function axis(keys, plus, minus, plusAlt, minusAlt) {
  const p = keys.has(plus) || (plusAlt && keys.has(plusAlt)) ? 1 : 0
  const m = keys.has(minus) || (minusAlt && keys.has(minusAlt)) ? 1 : 0
  return p - m
}


/**
 * @param {object} controls camera-controls
 * @return {object} the orbit pose to come back to
 */
function saveOrbit(controls) {
  return {
    position: controls.getPosition(new Vector3()),
    target: controls.getTarget(new Vector3()),
    zoom: controls.camera?.zoom ?? null,
  }
}


/**
 * @param {object} controls camera-controls
 * @param {object} saved from {@link saveOrbit}
 */
function restoreOrbit(controls, saved) {
  const {position: p, target: t} = saved
  controls.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, false)
  if (saved.zoom !== null && typeof controls.zoomTo === 'function') {
    controls.zoomTo(saved.zoom, false)
  }
  // Apply now: the loop's next update would, but a test or a screenshot
  // right after exit should see the restored pose.
  controls.update?.(0)
}


/**
 * The drop marker: a spot of light on the floor and a faint column the
 * height of the walker, so the drop's place and the walker's size read at a
 * glance. Lengths at scale 1; WalkController scales the group.
 *
 * @return {Group}
 */
function createMarker() {
  const group = new Group()
  group.name = 'walkMarker'
  const spotMaterial = new MeshBasicMaterial({
    color: MARKER_COLOR,
    transparent: true,
    opacity: SPOT_OPACITY,
    blending: AdditiveBlending,
    depthWrite: false,
  })
  const spot = new Mesh(new CircleGeometry(SPOT_RADIUS, MARKER_SEGMENTS), spotMaterial)
  spot.name = 'walkMarkerSpot'
  spot.rotation.x = -Math.PI / 2
  spot.position.y = MARKER_LIFT
  spot.renderOrder = 1
  const ring = new Mesh(
    new RingGeometry(SPOT_RADIUS * RING_INNER, SPOT_RADIUS, MARKER_SEGMENTS),
    new MeshBasicMaterial({color: MARKER_COLOR, transparent: true, opacity: RING_OPACITY, depthWrite: false}),
  )
  ring.name = 'walkMarkerRing'
  ring.rotation.x = -Math.PI / 2
  ring.position.y = MARKER_LIFT * 2
  ring.renderOrder = 1
  const body = new Mesh(
    new CylinderGeometry(WALKER.radius, WALKER.radius, WALKER.height, MARKER_SEGMENTS, 1, true),
    new MeshBasicMaterial({color: MARKER_COLOR, transparent: true, opacity: BODY_OPACITY, depthWrite: false}),
  )
  body.position.y = WALKER.height / 2
  group.add(spot, ring, body)
  group.visible = false
  // Not something to pick, select or frame.
  group.userData.isHelper = true
  return group
}


// The scene highlight cyan of the design system.
const MARKER_COLOR = 0x00f0ff
const SPOT_RADIUS = 0.5
// The spot's radius is at least this fraction of its distance from the camera.
const SPOT_SCREEN_FRACTION = 0.02
const RING_INNER = 0.85
const SPOT_OPACITY = 0.35
const RING_OPACITY = 0.8
const BODY_OPACITY = 0.18
const MARKER_SEGMENTS = 32
// Lift off the floor so the spot doesn't z-fight it.
const MARKER_LIFT = 0.01
