import {
  blockSize,
  gentlestAlong,
  invalidReason,
  railProfile,
  solveWreath,
  stations,
  sweepMesh,
  toObj,
} from './wreathGeometry'


// The floor-3 turn as measured on site: 6-1/2" between rail centres, a 9"
// rise, steps of 7-3/4" by 9-3/4".
const SITE = {across: 6.5, along: 12, up: 9, rise: 7.75, run: 9.75}
const WIDTH = 3.5
const DEPTH = 2
const CLOSE = 6
const HALF_TURN_DEG = 180


/**
 * @param {object} mesh
 * @return {number} enclosed volume, positive when the triangles face outward
 */
function signedVolume({positions, triangles}) {
  let six = 0
  for (const [a, b, c] of triangles) {
    const [p, q, r] = [positions[a], positions[b], positions[c]]
    six += (p[0] * ((q[1] * r[2]) - (q[2] * r[1]))) -
      (p[1] * ((q[0] * r[2]) - (q[2] * r[0]))) +
      (p[2] * ((q[0] * r[1]) - (q[1] * r[0])))
  }
  const SIX = 6
  return six / SIX
}


describe('apps/railing/wreathGeometry', () => {
  describe('solveWreath', () => {
    it('starts on the level rail: at its height, flat, heading along it', () => {
      const start = solveWreath(SITE).at(0)
      expect(start).toEqual({x: 0, y: 0, z: 0, heading: 0, slope: 0})
    })

    it('ends on the rake rail: across, up, turned back, at the stair pitch', () => {
      const solved = solveWreath(SITE)
      const end = solved.at(solved.length)
      expect(end.x).toBeCloseTo(SITE.along, CLOSE)
      expect(end.y).toBeCloseTo(SITE.across, CLOSE)
      expect(end.z).toBeCloseTo(SITE.up, CLOSE)
      expect(end.heading).toBeCloseTo(Math.PI, CLOSE)
      expect(end.slope).toBeCloseTo(SITE.rise / SITE.run, CLOSE)
    })

    it('is no steeper than the stair at the gentlest along', () => {
      const solved = solveWreath({...SITE, along: gentlestAlong(SITE)})
      expect(solved.peakPitchDeg).toBeCloseTo(solved.pitchDeg, CLOSE)
      expect(solved.dips).toBe(false)
    })

    it('is steeper than the stair when the rise is squeezed into the turn', () => {
      const solved = solveWreath({...SITE, along: 0})
      expect(solved.peakPitchDeg).toBeGreaterThan(solved.pitchDeg + 1)
    })

    it('reports a dip when the piece is far longer than the rise needs', () => {
      expect(solveWreath({...SITE, along: 60}).dips).toBe(true)
    })

    it('refuses measurements it cannot solve', () => {
      expect(invalidReason(SITE)).toBeNull()
      expect(invalidReason({...SITE, up: 0})).toMatch(/more than zero/)
      expect(invalidReason({...SITE, along: -1})).toMatch(/negative/)
      expect(invalidReason({...SITE, run: NaN})).toMatch(/number/)
      expect(() => solveWreath({...SITE, across: 0})).toThrow(/more than zero/)
    })
  })

  describe('gentlestAlong', () => {
    it('is the constant-bend length less the half turn', () => {
      const slope = SITE.rise / SITE.run
      expect(gentlestAlong(SITE)).toBeCloseTo((2 * SITE.up / slope) - (Math.PI * SITE.across / 2), CLOSE)
    })

    it('is zero when the turn alone is long enough', () => {
      expect(gentlestAlong({...SITE, up: 1})).toBe(0)
    })
  })

  describe('stations', () => {
    it('steps at the spacing and always includes the far end', () => {
      const solved = solveWreath(SITE)
      const marks = stations(solved, 2)
      expect(marks[0].along).toBe(0)
      expect(marks[1].along).toBe(2)
      expect(marks[marks.length - 1].along).toBeCloseTo(solved.length, CLOSE)
      expect(marks[marks.length - 1].z).toBeCloseTo(SITE.up, CLOSE)
      expect(marks[marks.length - 1].headingDeg).toBeCloseTo(HALF_TURN_DEG, CLOSE)
    })

    it('refuses a spacing that would never end', () => {
      expect(() => stations(solveWreath(SITE), 0)).toThrow(/more than zero/)
    })
  })

  describe('sweepMesh', () => {
    it('is a closed solid facing outward, about section area times length', () => {
      const solved = solveWreath(SITE)
      const mesh = sweepMesh(solved, railProfile(WIDTH, DEPTH))
      const edges = new Map()
      for (const [a, b, c] of mesh.triangles) {
        for (const [from, to] of [[a, b], [b, c], [c, a]]) {
          edges.set(`${from}>${to}`, (edges.get(`${from}>${to}`) || 0) + 1)
        }
      }
      // Closed and consistently wound: every edge is used once each way.
      for (const key of edges.keys()) {
        const [from, to] = key.split('>')
        expect(edges.get(`${to}>${from}`)).toBe(1)
        expect(edges.get(key)).toBe(1)
      }
      const volume = signedVolume(mesh)
      expect(volume).toBeGreaterThan(0)
      // The placeholder section fills most of its width x depth box, and
      // the swept path is longer than its plan length.
      const boxVolume = WIDTH * DEPTH * solved.length
      const LOW = 0.6
      const HIGH = 1.3
      expect(volume).toBeGreaterThan(boxVolume * LOW)
      expect(volume).toBeLessThan(boxVolume * HIGH)
    })

    it('keeps the rail top on the centreline and the section below it', () => {
      const solved = solveWreath(SITE)
      const mesh = sweepMesh(solved, railProfile(WIDTH, DEPTH))
      const size = blockSize(mesh)
      // Level at the start, so the first ring hangs exactly `DEPTH` below 0.
      const firstRing = mesh.positions.slice(0, railProfile(WIDTH, DEPTH).length)
      expect(Math.max(...firstRing.map((p) => p[2]))).toBeCloseTo(0, CLOSE)
      expect(Math.min(...firstRing.map((p) => p[2]))).toBeCloseTo(-DEPTH, CLOSE)
      // Across the turn: both rails' full widths, plus a little where the
      // pitched section leans outward partway round.
      const LEAN = 0.2
      expect(size.y).toBeGreaterThanOrEqual(SITE.across + WIDTH)
      expect(size.y).toBeLessThan(SITE.across + WIDTH + LEAN)
      expect(size.z).toBeGreaterThan(SITE.up)
    })
  })

  describe('toObj', () => {
    it('writes millimetres, Y up, one-based faces', () => {
      const obj = toObj({positions: [[1, 2, 3], [0, 0, 0], [1, 0, 0]], triangles: [[0, 1, 2]]}, 'piece')
      expect(obj.split('\n')).toEqual([
        'o piece',
        'v 25.400 76.200 -50.800',
        'v 0.000 0.000 0.000',
        'v 25.400 0.000 0.000',
        'f 1 2 3',
        '',
      ])
    })
  })
})
