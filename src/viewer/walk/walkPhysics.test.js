/* eslint-disable no-magic-numbers */
import {BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3} from 'three'
import {WALKER, createWalkerState, settleOnGround, stepWalker} from './walkPhysics'
import {createWalkWorld} from './walkWorld'


// A frame at 60 fps.
const DT = 1 / 60
const FRAMES_PER_SECOND = 60
const NEAR = 1e-3


/**
 * An axis-aligned box mesh from its min and max corners.
 *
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
  mesh.updateMatrixWorld(true)
  return mesh
}


/**
 * The test site, ground at y=0 (a plane, as the viewer gives every model):
 * a long wall across z=-3, a 0.3 m step, a 0.5 m block and a 1.2 m block.
 *
 * @param {object} [options] passed to createWalkWorld
 * @return {{world: object, group: Group}}
 */
function site(options = {}) {
  const group = new Group()
  group.add(box([-10, 0, -3.2], [10, 3, -3], 'wall'))
  group.add(box([3, 0, -1], [5, 0.3, 1], 'step'))
  group.add(box([-5, 0, -1], [-3, 0.5, 1], 'low'))
  group.add(box([-9, 0, -1], [-7, 1.2, 1], 'high'))
  group.updateMatrixWorld(true)
  const world = createWalkWorld({getObjects: () => [group], groundY: 0, ...options})
  return {world, group}
}


/**
 * Run `frames` steps with the same input.
 *
 * @param {object} state
 * @param {object} input
 * @param {number} frames
 * @param {object} world
 * @param {number} [scale]
 */
function run(state, input, frames, world, scale = 1) {
  for (let i = 0; i < frames; i++) {
    stepWalker(state, input, DT, world, scale)
  }
}


describe('viewer/walk/walkPhysics', () => {
  it('stands on the ground plane', () => {
    const {world} = site()
    const state = createWalkerState(new Vector3(0, 0.2, 0))
    expect(settleOnGround(state, world)).toBe(true)
    expect(state.position.y).toBeCloseTo(0, 6)
    expect(state.isGrounded).toBe(true)
  })

  it('walks forward (-Z at yaw 0) at walking speed', () => {
    const {world} = site()
    const state = createWalkerState(new Vector3(0, 0, 0))
    settleOnGround(state, world)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND / 2, world)
    expect(state.position.z).toBeCloseTo(-WALKER.walkSpeed / 2, 2)
    expect(state.position.x).toBeCloseTo(0, 6)
    expect(state.position.y).toBeCloseTo(0, 6)
  })

  it('strafes right and runs faster', () => {
    const {world} = site()
    const state = createWalkerState(new Vector3(0, 0, 0))
    settleOnGround(state, world)
    run(state, {forward: 0, right: 1, run: true}, FRAMES_PER_SECOND / 4, world)
    expect(state.position.x).toBeCloseTo(WALKER.runSpeed / 4, 2)
  })

  it('stops at a wall, a radius short of it', () => {
    const {world} = site()
    const state = createWalkerState(new Vector3(0, 0, 0))
    settleOnGround(state, world)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND * 4, world)
    // The wall's face is at z=-3.
    expect(state.position.z).toBeGreaterThanOrEqual(-3 + WALKER.radius - NEAR)
    expect(state.position.z).toBeLessThan(-3 + WALKER.radius + 0.05)
  })

  it('slides along a wall walked into at an angle', () => {
    const {world} = site()
    const state = createWalkerState(new Vector3(0, 0, -2.5), -Math.PI / 4)
    settleOnGround(state, world)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND, world)
    // Yaw -45° faces -Z and +X: the -Z part is stopped, the +X part slides.
    expect(state.position.z).toBeGreaterThanOrEqual(-3 + WALKER.radius - NEAR)
    expect(state.position.x).toBeGreaterThan(0.5)
  })

  it('climbs a step without jumping', () => {
    const {world} = site()
    // Facing +X (yaw -90°), from x=2, toward the step at x 3..5.
    const state = createWalkerState(new Vector3(2, 0, 0), -Math.PI / 2)
    settleOnGround(state, world)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND, world)
    expect(state.position.x).toBeGreaterThan(3.2)
    expect(state.position.y).toBeCloseTo(0.3, 3)
  })

  it('is stopped by a block taller than a step', () => {
    const {world} = site()
    // Facing -X (yaw 90°), from x=-2, toward the 0.5 m block at x -5..-3.
    const state = createWalkerState(new Vector3(-2, 0, 0), Math.PI / 2)
    settleOnGround(state, world)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND, world)
    expect(state.position.x).toBeGreaterThanOrEqual(-3 - NEAR + WALKER.radius)
    expect(state.position.y).toBeCloseTo(0, 6)
  })

  it('jumps onto a 0.5 m block', () => {
    const {world} = site()
    const state = createWalkerState(new Vector3(-2.4, 0, 0), Math.PI / 2)
    settleOnGround(state, world)
    stepWalker(state, {forward: 1, right: 0, jump: true}, DT, world)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND, world)
    expect(state.position.x).toBeLessThan(-3.2)
    expect(state.position.y).toBeCloseTo(0.5, 3)
    expect(state.isGrounded).toBe(true)
  })

  it('cannot jump a 1.2 m block', () => {
    const {world} = site()
    const state = createWalkerState(new Vector3(-6.4, 0, 0), Math.PI / 2)
    settleOnGround(state, world)
    stepWalker(state, {forward: 1, right: 0, jump: true}, DT, world)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND * 2, world)
    expect(state.position.x).toBeGreaterThanOrEqual(-7 + WALKER.radius - NEAR)
    expect(state.position.y).toBeCloseTo(0, 6)
  })

  it('a jump rises about jumpHeight and lands back', () => {
    const {world} = site()
    const state = createWalkerState(new Vector3(0, 0, 0))
    settleOnGround(state, world)
    stepWalker(state, {forward: 0, right: 0, jump: true}, DT, world)
    let peak = 0
    for (let i = 0; i < FRAMES_PER_SECOND; i++) {
      stepWalker(state, {forward: 0, right: 0}, DT, world)
      peak = Math.max(peak, state.position.y)
    }
    expect(peak).toBeGreaterThan(WALKER.jumpHeight * 0.9)
    expect(peak).toBeLessThan(WALKER.jumpHeight * 1.1)
    expect(state.position.y).toBeCloseTo(0, 6)
    expect(state.isGrounded).toBe(true)
  })

  it('falls off a ledge to the floor below', () => {
    const {world} = site()
    // On the 0.5 m block, walking off its +X edge.
    const state = createWalkerState(new Vector3(-4, 0.5, 0), -Math.PI / 2)
    settleOnGround(state, world)
    expect(state.position.y).toBeCloseTo(0.5, 3)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND, world)
    expect(state.position.x).toBeGreaterThan(-3)
    expect(state.position.y).toBeCloseTo(0, 6)
  })

  it('scales lengths and speeds', () => {
    const {world} = site()
    const half = 0.5
    const state = createWalkerState(new Vector3(0, 0, 0))
    settleOnGround(state, world, half)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND / 2, world, half)
    expect(state.position.z).toBeCloseTo(-WALKER.walkSpeed * half / 2, 2)
  })

  it('walks down a ramp below the ground plane, with geometry under it', () => {
    // A ramp from y 0 at z 0 down to y -1.5 at z -6 (14°), then a basement
    // floor; the ground plane at y 0 above both (owner on #2435's preview).
    const group = new Group()
    const length = Math.hypot(6, 1.5)
    const ramp = new Mesh(new BoxGeometry(2, 0.2, length), new MeshBasicMaterial())
    ramp.rotation.x = -Math.atan2(1.5, 6)
    // Its top face's centre at (0, -0.75, -3).
    ramp.position.set(0, -0.75 - (0.1 * Math.cos(Math.atan2(1.5, 6))), -3)
    group.add(ramp)
    group.add(box([-1, -1.7, -12], [1, -1.5, -6], 'basement'))
    group.updateMatrixWorld(true)
    const world = createWalkWorld({getObjects: () => [group], groundY: 0, planeSlack: WALKER.stepHeight * 2})
    const state = createWalkerState(new Vector3(0, 0, -0.3))
    expect(settleOnGround(state, world)).toBe(true)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND * 5, world)
    expect(state.position.z).toBeLessThan(-6.5)
    expect(state.position.y).toBeCloseTo(-1.5, 2)
  })

  it('stands on the ground plane over a footing well below it, not in a trench', () => {
    const group = new Group()
    // A strip footing 1 m under the plane, reaching past a wall.
    group.add(box([-5, -1.5, -1], [5, -1, 1], 'footing'))
    group.updateMatrixWorld(true)
    const world = createWalkWorld({getObjects: () => [group], groundY: 0, planeSlack: WALKER.stepHeight * 2})
    const state = createWalkerState(new Vector3(0, 0, 0))
    expect(settleOnGround(state, world)).toBe(true)
    expect(state.position.y).toBeCloseTo(0, 6)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND, world)
    expect(state.position.y).toBeCloseTo(0, 6)
  })

  it('walks through what the world says is passable', () => {
    const {world} = site({isPassable: (hit) => hit.object.name === 'wall'})
    const state = createWalkerState(new Vector3(0, 0, 0))
    settleOnGround(state, world)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND * 3, world)
    expect(state.position.z).toBeLessThan(-3.2)
  })

  it('does not collide with a hidden mesh', () => {
    const {world, group} = site()
    group.getObjectByName('wall').visible = false
    const state = createWalkerState(new Vector3(0, 0, 0))
    settleOnGround(state, world)
    run(state, {forward: 1, right: 0}, FRAMES_PER_SECOND * 3, world)
    expect(state.position.z).toBeLessThan(-3.2)
  })
})
