import {easeInOut, startLandingSweep, sweepPose} from './landingSweep'


const FRAMED = 100
const FOV = 45
const LONG_AFTER_MS = 60000
const HALF = 0.5


describe('landingSweep', () => {
  it('eases from 0 to 1 and clamps outside', () => {
    expect(easeInOut(-1)).toBe(0)
    expect(easeInOut(0)).toBe(0)
    expect(easeInOut(1)).toBe(1)
    expect(easeInOut(2)).toBe(1)
  })

  it('starts pulled back and lifted, and ends closer than the framing', () => {
    const start = sweepPose(0, FRAMED, FOV)
    const end = sweepPose(LONG_AFTER_MS, FRAMED, FOV)
    expect(start.distance).toBeGreaterThan(FRAMED)
    expect(end.distance).toBeLessThan(FRAMED)
    // Lifted is a positive focal offset, and more of it while pulled back.
    expect(start.offsetY).toBeGreaterThan(end.offsetY)
    expect(end.offsetY).toBeGreaterThan(0)
  })

  it('dives at the model once asked, well inside its framing', () => {
    const frames = []
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => frames.push(fn))
    jest.spyOn(performance, 'now').mockReturnValue(LONG_AFTER_MS)
    const controls = {
      camera: {fov: FOV},
      getPosition: (out) => out.set(0, 0, FRAMED),
      getTarget: (out) => out.set(0, 0, 0),
      dollyTo: jest.fn(),
      setFocalOffset: jest.fn(),
      rotate: jest.fn(),
      update: jest.fn(),
    }
    const sweep = startLandingSweep({context: {getCameraControls: () => controls}})
    frames.shift()(0)
    frames.shift()(LONG_AFTER_MS)
    const movedIn = controls.dollyTo.mock.calls[1][0]
    sweep.dive()
    frames.shift()(LONG_AFTER_MS * 2)
    expect(controls.dollyTo.mock.calls[2][0]).toBeLessThan(movedIn * HALF)
    jest.restoreAllMocks()
  })

  it('does nothing without camera controls', () => {
    expect(() => startLandingSweep(null).stop()).not.toThrow()
    expect(() => startLandingSweep({context: {getCameraControls: () => null}}).dive()).not.toThrow()
  })

  it('moves inside the follow seam, and puts the framing back when stopped', () => {
    const frames = []
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => frames.push(fn))
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)
    let isInFollow = false
    const controls = {
      camera: {fov: FOV},
      getPosition: (out) => out.set(0, 0, FRAMED),
      getTarget: (out) => out.set(0, 0, 0),
      dollyTo: jest.fn(),
      setFocalOffset: jest.fn(),
      rotate: jest.fn(),
      // Every camera `update` of the sweep must fall inside runFollowMove,
      // or motion residency takes it for a gesture.
      update: jest.fn(() => expect(isInFollow).toBe(true)),
    }
    const renderDemand = {
      runFollowMove: jest.fn((move) => {
        isInFollow = true
        move()
        isInFollow = false
      }),
    }
    const sweep = startLandingSweep({context: {getCameraControls: () => controls, getRenderDemand: () => renderDemand}})
    frames.shift()(0)
    frames.shift()(LONG_AFTER_MS)
    expect(renderDemand.runFollowMove).toHaveBeenCalledTimes(2)
    expect(controls.update).toHaveBeenCalledTimes(2)
    expect(controls.dollyTo.mock.calls[0][0]).toBeGreaterThan(FRAMED)
    sweep.stop()
    expect(controls.dollyTo).toHaveBeenLastCalledWith(FRAMED, true)
    expect(controls.setFocalOffset).toHaveBeenLastCalledWith(0, 0, 0, true)
    // Under the closed veil the camera is put back at once, not eased.
    sweep.stop(true)
    expect(controls.dollyTo).toHaveBeenLastCalledWith(FRAMED, false)
    expect(controls.setFocalOffset).toHaveBeenLastCalledWith(0, 0, 0, false)
    jest.restoreAllMocks()
  })
})
