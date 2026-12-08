/* eslint-disable no-magic-numbers */
import {buildPart, buildPartStep} from './buildPart'


/**
 * A stand-in for the smlibwasm module that records what was built as a
 * nested description, so a test reads the kernel calls a tree became. The
 * real kernel is exercised by the E2E (cadBuildPart.spec.ts), which opens
 * what it writes through conway.
 *
 * @return {object}
 */
function fakeKernel() {
  const part = (desc) => ({
    desc,
    fuse: (...others) => part(`fuse(${[desc, ...others.map((o) => o.desc)].join(', ')})`),
    cut: (...others) => part(`cut(${[desc, ...others.map((o) => o.desc)].join(', ')})`),
    intersect: (...others) => part(`intersect(${[desc, ...others.map((o) => o.desc)].join(', ')})`),
    edges: () => list(`${desc}.edges`),
    faces: () => list(`${desc}.faces`),
    fillet: (edges, r) => part(`fillet(${edges.desc}, ${r})`),
    chamfer: (edges, l) => part(`chamfer(${edges.desc}, ${l})`),
    shell: (t, open) => part(`shell(${desc}, ${t}, ${open ? open.desc : 'null'})`),
    bbox: () => ({min: {x: -1, y: -2, z: -3}, max: {x: 1, y: 2, z: 3}}),
    volume: 42,
    isValid: () => true,
    dispose: jest.fn(),
  })
  const list = (desc, length = 1) => {
    const sel = (name) => () => list(`${desc}.${name}()`)
    return {desc, length, top: sel('top'), bottom: sel('bottom'), left: sel('left'), right: sel('right'),
      front: sel('front'), back: sel('back'), circles: () => list(`${desc}.circles()`, 0),
      parallelTo: (axis) => list(`${desc}.parallelTo(${axis})`)}
  }
  const location = (desc) => ({mul: (p) => part(`${desc}*${p.desc}`)})
  return {
    X: 'X', Y: 'Y', Z: 'Z', Axis: {Y: 'AxisY'},
    Box: (x, y, z) => part(`Box(${x}, ${y}, ${z})`),
    Cylinder: (r, h) => part(`Cylinder(${r}, ${h})`),
    Cone: (a, b, h) => part(`Cone(${a}, ${b}, ${h})`),
    Sphere: (r) => part(`Sphere(${r})`),
    Torus: (a, b) => part(`Torus(${a}, ${b})`),
    Rectangle: (x, y) => ({desc: `Rectangle(${x}, ${y})`}),
    Circle: (r) => ({desc: `Circle(${r})`}),
    Polygon: (points) => ({desc: `Polygon(${JSON.stringify(points)})`}),
    extrude: (sketch, d) => part(`extrude(${sketch.desc}, ${d})`),
    revolve: (sketch, axis, angle) => part(`revolve(${sketch.desc}, ${axis}, ${angle})`),
    Pos: (x, y, z) => location(`Pos(${x}, ${y}, ${z})`),
    Rot: (x, y, z) => location(`Rot(${x}, ${y}, ${z})`),
    toStep: jest.fn(() => 'ISO-10303-21;'),
  }
}


describe('model/cad/buildPart', () => {
  it('builds bottom-up, booleans over their children and features over theirs', () => {
    const S = fakeKernel()
    const part = buildPart(S, {
      op: 'fillet', radius: 2, edges: 'parallelZ',
      child: {op: 'subtract', children: [
        {op: 'box', size: [60, 40, 8]},
        {op: 'cylinder', radius: 4, height: 20, translate: [-20, 0, 0]},
      ]},
    })
    expect(part.desc).toBe(
      'fillet(cut(Box(60, 40, 8), Pos(-20, 0, 0)*Cylinder(4, 20)).edges.parallelTo(Z), 2)')
  })

  it('rotates before it translates', () => {
    const part = buildPart(fakeKernel(), {op: 'sphere', radius: 1, rotate: [90, 0, 0], translate: [1, 2, 3]})
    expect(part.desc).toBe('Pos(1, 2, 3)*Rot(90, 0, 0)*Sphere(1)')
  })

  it('makes every polygon counter-clockwise, whichever way it was given', () => {
    const part = buildPart(fakeKernel(),
      {op: 'extrude', depth: 1, profile: {type: 'polygon', points: [[0, 0], [0, 1], [1, 0]]}})
    expect(part.desc).toBe('extrude(Polygon([[1,0],[0,1],[0,0]]), 1)')
  })

  it('revolves about the outline\'s height and stands the axis up as Z', () => {
    const part = buildPart(fakeKernel(), {op: 'revolve', points: [[0, 0], [2, 0], [2, 5], [0, 5]]})
    expect(part.desc).toBe('Rot(90, 0, 0)*revolve(Polygon([[0,0],[2,0],[2,5],[0,5]]), AxisY, 360)')
  })

  it('opens the face a shell names, and none when it names none', () => {
    const S = fakeKernel()
    expect(buildPart(S, {op: 'shell', thickness: 2, open: 'top', child: {op: 'box', size: [1, 1, 1]}}).desc)
      .toBe('shell(Box(1, 1, 1), 2, Box(1, 1, 1).faces.top())')
    expect(buildPart(S, {op: 'shell', thickness: 2, child: {op: 'box', size: [1, 1, 1]}}).desc)
      .toBe('shell(Box(1, 1, 1), 2, null)')
  })

  it('says so when a selection is empty, rather than handing the kernel nothing', () => {
    expect(() => buildPart(fakeKernel(), {op: 'chamfer', length: 1, edges: 'circles', child: {op: 'box', size: [1, 1, 1]}}))
      .toThrow('chamfer: no edges or faces match "circles" on this part')
  })

  it('refuses a tree partTree refuses, before any kernel call', () => {
    const S = fakeKernel()
    S.Box = jest.fn()
    expect(() => buildPart(S, {op: 'union', children: [{op: 'box', size: [1, 1, 1]}]})).toThrow(TypeError)
    expect(S.Box).not.toHaveBeenCalled()
  })

  it('writes STEP in mm under the part\'s name, reports the solid, and frees it', () => {
    const S = fakeKernel()
    const result = buildPartStep(S, {op: 'box', size: [2, 4, 6]}, 'Spacer')
    expect(S.toStep).toHaveBeenCalledWith(expect.anything(), {name: 'Spacer', unit: 'mm'})
    expect(result).toEqual({step: 'ISO-10303-21;', volume: 42, bboxMin: [-1, -2, -3], bboxMax: [1, 2, 3], valid: true})
  })
})
