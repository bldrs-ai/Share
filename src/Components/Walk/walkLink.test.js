/* eslint-disable no-magic-numbers */
import {HASH_PREFIX_WALK, createWalkTerm, encodeWalkPose, getWalkPoseFromLocation, parseWalkTerm} from './walkLink'


describe('Components/Walk/walkLink', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('encodes feet to the millimetre and angles in degrees to a tenth', () => {
    expect(encodeWalkPose({x: 1.23456, y: -0.0001, z: 2, yaw: Math.PI / 2, pitch: -Math.PI / 12}))
      .toEqual([1.235, 0, 2, 90, -15])
  })

  it('keeps the heading in (-180, 180]', () => {
    expect(encodeWalkPose({x: 0, y: 0, z: 0, yaw: 3 * Math.PI / 2, pitch: 0})[3]).toBe(-90)
    expect(encodeWalkPose({x: 0, y: 0, z: 0, yaw: -Math.PI, pitch: 0})[3]).toBe(180)
  })

  it('parses its own term, with or without the prefix', () => {
    const pose = parseWalkTerm(`${HASH_PREFIX_WALK}:1,2,3,90,-15`)
    expect(pose.x).toBe(1)
    expect(pose.y).toBe(2)
    expect(pose.z).toBe(3)
    expect(pose.yaw).toBeCloseTo(Math.PI / 2, 6)
    expect(pose.pitch).toBeCloseTo(-Math.PI / 12, 6)
    expect(parseWalkTerm('4,5,6')).toEqual({x: 4, y: 5, z: 6, yaw: 0, pitch: 0})
  })

  it('clamps the pitch short of straight up or down', () => {
    expect(parseWalkTerm('w:0,0,0,0,400').pitch).toBeCloseTo(89 * Math.PI / 180, 6)
    expect(parseWalkTerm('w:0,0,0,0,-400').pitch).toBeCloseTo(-89 * Math.PI / 180, 6)
  })

  it('rejects a malformed term', () => {
    expect(parseWalkTerm(undefined)).toBeNull()
    expect(parseWalkTerm('w:1,2')).toBeNull()
    expect(parseWalkTerm('w:1,2,x')).toBeNull()
    expect(parseWalkTerm('w:1,2,3,4,5,6')).toBeNull()
  })

  it('reads the walk from the page\'s link', () => {
    window.history.replaceState(null, '', '/#c:1,2,3;w:7,0,-2,45,0')
    const pose = getWalkPoseFromLocation()
    expect([pose.x, pose.y, pose.z]).toEqual([7, 0, -2])
    expect(pose.yaw).toBeCloseTo(Math.PI / 4, 6)
  })

  it('writes the term on start, follows changes and removes it on stop', () => {
    jest.useFakeTimers()
    try {
      window.history.replaceState(null, '', '/#c:1,2,3')
      let pose = {x: 1, y: 0, z: 2, yaw: 0, pitch: 0}
      const term = createWalkTerm(() => pose, () => true, {waitMs: 10})
      term.start()
      expect(window.location.hash).toContain('w:1,0,2,0,0')
      pose = {x: 3, y: 0, z: 2, yaw: 0, pitch: 0}
      term.changed()
      jest.advanceTimersByTime(20)
      expect(window.location.hash).toContain('w:3,0,2,0,0')
      term.stop()
      expect(window.location.hash).not.toContain('w:')
      expect(window.location.hash).toContain('c:1,2,3')
    } finally {
      jest.useRealTimers()
    }
  })

  it('writes nothing while the camera switch is off', () => {
    window.history.replaceState(null, '', '/')
    const term = createWalkTerm(() => ({x: 1, y: 0, z: 2, yaw: 0, pitch: 0}), () => false, {waitMs: 10})
    term.start()
    expect(window.location.hash).not.toContain('w:')
    term.dispose()
  })

  it('leaves another entry\'s walk alone on stop', () => {
    window.history.replaceState(null, '', '/#w:1,0,2,0,0')
    let isOwn = true
    const term = createWalkTerm(() => ({x: 1, y: 0, z: 2, yaw: 0, pitch: 0}), () => true, {isOwnEntry: () => isOwn})
    term.start()
    // Another model's link, with its own walk, is the page's now.
    window.history.replaceState(null, '', '/other#w:9,0,9,0,0')
    isOwn = false
    term.stop()
    expect(window.location.hash).toContain('w:9,0,9,0,0')
  })

  it('syncs with the camera switch at once', () => {
    window.history.replaceState(null, '', '/#c:1,2,3')
    let isOn = true
    const term = createWalkTerm(() => ({x: 1, y: 0, z: 2, yaw: 0, pitch: 0}), () => isOn, {waitMs: 10})
    term.start()
    expect(window.location.hash).toContain('w:1,0,2,0,0')
    isOn = false
    term.sync()
    expect(window.location.hash).not.toContain('w:')
    isOn = true
    term.sync()
    expect(window.location.hash).toContain('w:1,0,2,0,0')
    term.dispose()
  })
})
