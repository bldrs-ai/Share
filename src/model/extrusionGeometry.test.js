/* eslint-disable no-magic-numbers */
import {Box3, Vector3} from 'three'
import {MAX_POLYGON_POINTS, extrusionError, extrusionGeometry} from './extrusionGeometry'


/**
 * The solid's volume by the divergence theorem over its triangles. Positive
 * only when every face winds outward, so it checks the winding and the
 * closure of the mesh at once.
 *
 * @param {object} geometry indexed BufferGeometry
 * @return {number}
 */
function volumeOf(geometry) {
  const position = geometry.getAttribute('position')
  const index = geometry.getIndex()
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  let sum = 0
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(position, index.getX(i))
    b.fromBufferAttribute(position, index.getX(i + 1))
    c.fromBufferAttribute(position, index.getX(i + 2))
    sum += a.dot(b.cross(c)) / 6
  }
  return sum
}


/**
 * @param {object} geometry
 * @return {number} how many triangles' stored normals disagree with their winding
 */
function normalsAgainstWinding(geometry) {
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const index = geometry.getIndex()
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  const n = new Vector3()
  let wrong = 0
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(position, index.getX(i))
    b.fromBufferAttribute(position, index.getX(i + 1))
    c.fromBufferAttribute(position, index.getX(i + 2))
    const face = b.sub(a).cross(c.sub(a)).normalize()
    for (let k = 0; k < 3; k++) {
      n.fromBufferAttribute(normal, index.getX(i + k))
      if (face.dot(n) < 0.999) {
        wrong++
      }
    }
  }
  return wrong
}


describe('model/extrusionGeometry', () => {
  it('builds a rectangle extrusion as a closed box centred on the profile, swept along +Z', () => {
    const geometry = extrusionGeometry({profile: {type: 'rectangle', xDim: 2, yDim: 4}, depth: 3})
    const box = new Box3().setFromBufferAttribute(geometry.getAttribute('position'))
    expect(box.min.toArray()).toEqual([-1, -2, 0])
    expect(box.max.toArray()).toEqual([1, 2, 3])
    // Flat-shaded: 4 vertices for each of 6 faces, 2 triangles each.
    expect(geometry.getAttribute('position').count).toBe(24)
    expect(geometry.getIndex().count).toBe(36)
    expect(volumeOf(geometry)).toBeCloseTo(2 * 4 * 3)
    expect(normalsAgainstWinding(geometry)).toBe(0)
  })

  it('gives a polygon the same solid whichever way its points wind', () => {
    // An L: area 3.
    const points = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]]
    const ccw = extrusionGeometry({profile: {type: 'polygon', points}, depth: 2})
    const cw = extrusionGeometry({profile: {type: 'polygon', points: [...points].reverse()}, depth: 2})
    expect(volumeOf(ccw)).toBeCloseTo(6)
    expect(volumeOf(cw)).toBeCloseTo(6)
    expect(normalsAgainstWinding(ccw)).toBe(0)
    expect(normalsAgainstWinding(cw)).toBe(0)
  })

  it('approximates a circle from inside', () => {
    const geometry = extrusionGeometry({profile: {type: 'circle', radius: 1}, depth: 1})
    const volume = volumeOf(geometry)
    expect(volume).toBeLessThan(Math.PI)
    expect(volume).toBeGreaterThan(Math.PI * 0.99)
    expect(normalsAgainstWinding(geometry)).toBe(0)
  })

  it.each([
    ['no profile', {depth: 1}, 'an extrusion needs a profile'],
    ['a zero depth', {profile: {type: 'circle', radius: 1}, depth: 0}, 'an extrusion needs a depth above zero'],
    ['a non-finite depth', {profile: {type: 'circle', radius: 1}, depth: Infinity}, 'an extrusion needs a depth above zero'],
    ['a negative side', {profile: {type: 'rectangle', xDim: -1, yDim: 1}, depth: 1},
      'a rectangle profile needs xDim and yDim above zero'],
    ['an unknown profile', {profile: {type: 'star'}, depth: 1}, 'unknown profile type "star"'],
    ['two points', {profile: {type: 'polygon', points: [[0, 0], [1, 1]]}, depth: 1},
      'a polygon profile needs at least 3 points'],
    ['a point that is not a pair', {profile: {type: 'polygon', points: [[0, 0], [1, 0], [1]]}, depth: 1},
      'a polygon profile\'s points are [x, y] pairs of finite numbers'],
    ['collinear points', {profile: {type: 'polygon', points: [[0, 0], [1, 0], [2, 0]]}, depth: 1},
      'a polygon profile needs a non-zero area'],
    ['too many points', {
      profile: {type: 'polygon', points: Array.from({length: MAX_POLYGON_POINTS + 1}, (_, i) => [i, i * i])},
      depth: 1,
    }, `a polygon profile may have at most ${MAX_POLYGON_POINTS} points`],
  ])('refuses %s, and says why', (_name, extrusion, reason) => {
    expect(extrusionError(extrusion)).toBe(reason)
    expect(() => extrusionGeometry(extrusion)).toThrow(reason)
  })
})
