/* eslint-disable no-magic-numbers */
import {BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Vector3} from 'three'
import WalkController from './WalkController'
import {WALKER} from './walkPhysics'


jest.mock('../three/renderDemand', () => ({
  noteUserCamera: jest.fn(),
  requestPaint: jest.fn(),
}))


/**
 * @param {Array<number>} min
 * @param {Array<number>} max
 * @param {string} name
 * @return {Mesh}
 */
function box(min, max, name) {
  const size = max.map((v, i) => v - min[i])
  const mesh = new Mesh(new BoxGeometry(...size), new MeshBasicMaterial())
  mesh.position.set(...max.map((v, i) => (v + min[i]) / 2))
  mesh.name = name
  return mesh
}


/**
 * A camera-controls stand-in: what WalkController calls.
 *
 * @param {PerspectiveCamera} camera
 * @return {object}
 */
function fakeControls(camera) {
  const position = new Vector3(0, 10, 10)
  const target = new Vector3(0, 0, 0)
  return {
    enabled: true,
    camera,
    getPosition: (v = new Vector3()) => v.copy(position),
    getTarget: (v = new Vector3()) => v.copy(target),
    setLookAt: jest.fn((px, py, pz, tx, ty, tz) => {
      position.set(px, py, pz)
      target.set(tx, ty, tz)
    }),
    zoomTo: jest.fn(),
    update: jest.fn(),
    forward: jest.fn(),
    truck: jest.fn(),
    moveTo: jest.fn(),
    dispatchEvent: jest.fn(),
  }
}


/**
 * A floor (top at y 0), a wall across z -3 (id 2000) and a door in it at
 * x -0.5..0.5 (id 3000), under a camera looking down at the floor.
 *
 * @return {object} the fake context and its parts
 */
function setup() {
  const scene = new Scene()
  const root = new Group()
  const floor = box([-10, -0.2, -10], [10, 0, 10], 'floor')
  const wall = box([-10, 0, -3.2], [-0.5, 3, -3], 'wall')
  const door = box([-0.5, 0, -3.1], [0.5, 2.1, -3.05], 'door')
  floor.userData.id = 1000
  wall.userData.id = 2000
  door.userData.id = 3000
  root.add(floor, wall, door)
  scene.add(root)
  root.updateMatrixWorld(true)
  const camera = new PerspectiveCamera(60, 1, 0.5, 1000)
  camera.position.set(0, 10, 10)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const controls = fakeControls(camera)
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => ({left: 0, top: 0, width: 100, height: 100})
  document.body.appendChild(canvas)
  let frame = null
  const context = {
    getScene: () => scene,
    getCamera: () => camera,
    getDomElement: () => canvas,
    getCameraControls: () => controls,
    getPickableModels: () => [root],
    getClippingPlanes: () => [],
    getModelRoot: () => root,
    fitModelToFrame: jest.fn(),
    onFrame: (fn) => {
      frame = fn
      return () => {
        frame = null
      }
    },
  }
  const onChange = jest.fn()
  const setHoverSuspended = jest.fn()
  const setDoorShown = jest.fn()
  const walk = new WalkController({
    context,
    isIfc: () => true,
    resolveElement: (hit) => hit.object.userData.id ?? null,
    isDoor: (id) => id === 3000,
    setDoorShown,
    onChange,
    setHoverSuspended,
  })
  return {walk, context, camera, controls, canvas, scene, onChange, setHoverSuspended, setDoorShown, frame: (dt) => frame?.(dt)}
}


/**
 * @param {HTMLElement} target
 * @param {string} type
 * @param {object} init
 */
function pointer(target, type, init) {
  const event = new MouseEvent(type, {bubbles: true, clientX: init.x, clientY: init.y})
  Object.defineProperty(event, 'pointerType', {value: init.pointerType ?? 'touch'})
  Object.defineProperty(event, 'pointerId', {value: 1})
  target.dispatchEvent(event)
}


/**
 * @param {HTMLElement} target
 * @param {string} type 'keydown' or 'keyup'
 * @param {string} code
 */
function key(target, type, code) {
  target.dispatchEvent(new KeyboardEvent(type, {code, bubbles: true}))
}


describe('viewer/walk/WalkController', () => {
  let t

  beforeEach(() => {
    t = setup()
  })

  afterEach(() => {
    t.walk.dispose()
    t.canvas.remove()
  })

  it('puts the person on the cursor, and Esc takes it off', () => {
    t.walk.startPlacing()
    expect(t.walk.mode).toBe('placing')
    expect(t.onChange).toHaveBeenLastCalledWith({mode: 'placing', doorHint: null})
    key(window, 'keydown', 'Escape')
    expect(t.walk.mode).toBe('off')
    expect(t.controls.enabled).toBe(true)
  })

  it('shows the light spot on the floor under the pointer', () => {
    t.walk.startPlacing()
    pointer(t.canvas, 'pointermove', {x: 50, y: 50})
    expect(t.walk.marker.visible).toBe(true)
    expect(t.walk.marker.parent).toBe(t.scene)
    expect(t.walk.marker.position.y).toBeCloseTo(0, 5)
  })

  it('a click drops the walker: first person at eye height, controls off, hover stopped', () => {
    t.walk.startPlacing()
    pointer(t.canvas, 'pointerdown', {x: 50, y: 50})
    pointer(t.canvas, 'pointerup', {x: 50, y: 50})
    expect(t.walk.mode).toBe('walking')
    expect(t.controls.enabled).toBe(false)
    expect(t.setHoverSuspended).toHaveBeenLastCalledWith(true)
    const pose = t.walk.getPose()
    expect(pose.y).toBeCloseTo(0, 5)
    expect(t.camera.position.y).toBeCloseTo(WALKER.eyeHeight, 5)
    expect(t.walk.marker.parent).toBeNull()
    // Facing as the orbit camera did: down -z.
    expect(pose.yaw).toBeCloseTo(0, 5)
  })

  it('a drag is not a drop', () => {
    t.walk.startPlacing()
    pointer(t.canvas, 'pointerdown', {x: 50, y: 50})
    pointer(t.canvas, 'pointerup', {x: 80, y: 50})
    expect(t.walk.mode).toBe('placing')
  })

  it('leaving puts back the orbit camera and near plane', () => {
    t.walk.startPlacing()
    pointer(t.canvas, 'pointerdown', {x: 50, y: 50})
    pointer(t.canvas, 'pointerup', {x: 50, y: 50})
    expect(t.camera.near).toBeLessThan(0.5)
    t.walk.exit()
    expect(t.walk.mode).toBe('off')
    expect(t.controls.enabled).toBe(true)
    expect(t.controls.setLookAt).toHaveBeenLastCalledWith(0, 10, 10, 0, 0, 0, false)
    expect(t.camera.near).toBe(0.5)
    expect(t.setHoverSuspended).toHaveBeenLastCalledWith(false)
  })

  it('a walk opened from a link frames the model on leaving', () => {
    t.walk.enter({x: 0, y: 0, z: 0, yaw: 0, pitch: 0}, {isSettled: true})
    t.controls.setLookAt.mockClear()
    t.walk.savedOrbit = null
    t.walk.exit()
    expect(t.context.fitModelToFrame).toHaveBeenCalled()
  })

  it('W walks forward and Space jumps, from keys on the canvas', () => {
    t.walk.enter({x: 3, y: 0, z: 0, yaw: 0, pitch: 0}, {isSettled: true})
    key(t.canvas, 'keydown', 'KeyW')
    for (let i = 0; i < 10; i++) {
      t.frame(0.05)
    }
    key(t.canvas, 'keyup', 'KeyW')
    expect(t.walk.getPose().z).toBeCloseTo(-WALKER.walkSpeed * 0.5, 2)
    key(t.canvas, 'keydown', 'Space')
    key(t.canvas, 'keyup', 'Space')
    t.frame(0.05)
    expect(t.walk.getPose().y).toBeGreaterThan(0)
  })

  it('ignores keys typed elsewhere', () => {
    t.walk.enter({x: 3, y: 0, z: 0, yaw: 0, pitch: 0}, {isSettled: true})
    const input = document.createElement('input')
    document.body.appendChild(input)
    key(input, 'keydown', 'KeyW')
    t.frame(0.1)
    input.remove()
    expect(t.walk.getPose().z).toBeCloseTo(0, 6)
  })

  it('a drag turns the walker where the mouse is not locked', () => {
    t.walk.enter({x: 3, y: 0, z: 0, yaw: 0, pitch: 0}, {isSettled: true})
    pointer(t.canvas, 'pointerdown', {x: 50, y: 50})
    pointer(t.canvas, 'pointermove', {x: 70, y: 50})
    pointer(t.canvas, 'pointerup', {x: 70, y: 50})
    t.frame(0.016)
    expect(t.walk.getPose().yaw).toBeLessThan(0)
  })

  it('WASD moves the orbit camera when not walking', () => {
    key(t.canvas, 'keydown', 'KeyW')
    key(t.canvas, 'keydown', 'KeyD')
    key(t.canvas, 'keydown', 'KeyE')
    t.frame(0.05)
    expect(t.controls.forward).toHaveBeenCalled()
    expect(t.controls.forward.mock.calls[0][0]).toBeGreaterThan(0)
    expect(t.controls.truck.mock.calls[0][0]).toBeGreaterThan(0)
    expect(t.controls.moveTo).toHaveBeenCalled()
    expect(t.controls.dispatchEvent).toHaveBeenCalledWith({type: 'bldrsusercameramove'})
  })

  it('E opens a door in reach, which the walker can then pass', () => {
    t.walk.enter({x: 0, y: 0, z: -1.8, yaw: 0, pitch: 0}, {isSettled: true})
    t.frame(0.016)
    expect(t.walk.doorHint).toBe('open')
    key(t.canvas, 'keydown', 'KeyW')
    for (let i = 0; i < 40; i++) {
      t.frame(0.05)
    }
    // Stopped by the closed door.
    expect(t.walk.getPose().z).toBeGreaterThan(-3.05)
    key(t.canvas, 'keyup', 'KeyW')
    key(t.canvas, 'keydown', 'KeyE')
    expect(t.walk.doorHint).toBe('close')
    expect(t.setDoorShown).toHaveBeenLastCalledWith(3000, false)
    key(t.canvas, 'keydown', 'KeyW')
    for (let i = 0; i < 40; i++) {
      t.frame(0.05)
    }
    expect(t.walk.getPose().z).toBeLessThan(-3.5)
    // Leaving walk mode shows it again.
    t.walk.exit()
    expect(t.setDoorShown).toHaveBeenLastCalledWith(3000, true)
  })

  it('E closes the nearest open door, which the probe no longer hits', () => {
    t.walk.enter({x: 0, y: 0, z: -1.8, yaw: 0, pitch: 0}, {isSettled: true})
    t.frame(0.016)
    key(t.canvas, 'keydown', 'KeyE')
    key(t.canvas, 'keyup', 'KeyE')
    // Hidden for real: the probe now passes through it.
    t.scene.getObjectByName('door').visible = false
    t.walk.lastDoorProbeMs = 0
    t.frame(0.016)
    expect(t.walk.doorHint).toBe('close')
    key(t.canvas, 'keydown', 'KeyE')
    expect(t.setDoorShown).toHaveBeenLastCalledWith(3000, true)
    expect(t.walk.doorHint).toBe('open')
  })

  it('catches a fall past the model\'s lowest point where it last stood', () => {
    t.walk.enter({x: 3, y: 0, z: 0, yaw: 0, pitch: 0}, {isSettled: true})
    t.frame(0.016)
    // Out over nothing, far below the floor: as if stepped off an unmodelled edge.
    t.walk.walker.position.set(30, -50, 30)
    t.walk.walker.isGrounded = false
    t.frame(0.016)
    const pose = t.walk.getPose()
    expect(pose.x).toBeCloseTo(3, 6)
    expect(pose.y).toBeCloseTo(0, 6)
    expect(pose.z).toBeCloseTo(0, 6)
  })

  it('forgets held keys when Cmd is pressed (macOS sends no keyup under it)', () => {
    t.walk.enter({x: 3, y: 0, z: 0, yaw: 0, pitch: 0}, {isSettled: true})
    key(t.canvas, 'keydown', 'KeyW')
    window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Meta', code: 'MetaLeft'}))
    t.frame(0.1)
    expect(t.walk.getPose().z).toBeCloseTo(0, 6)
  })

  it('stops listening once disposed', () => {
    t.walk.dispose()
    key(t.canvas, 'keydown', 'KeyW')
    t.frame(0.1)
    expect(t.controls.forward).not.toHaveBeenCalled()
  })
})
