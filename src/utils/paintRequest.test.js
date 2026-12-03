import {
  isPaintRequestQuiet,
  liveDemands,
  requestBackgroundPaint,
  requestOverlayPaint,
  requestPaint,
  runPaint,
  withoutPaintRequests,
} from './paintRequest'


/**
 * `withoutPaintRequests` (open-t200 slice 3b; layering.md §7 "3b"): a
 * synchronous scope with its own counter, which every one of the three asks
 * checks. Not `runPaint`'s `paintDepth`, which silences only the background
 * ask (what three mutates inside its own render): work on a background root
 * can ask with `requestPaint` too (ResidencyController, sceneGraphVisibility).
 */
describe('utils/paintRequest', () => {
  let demand

  beforeEach(() => {
    demand = {invalidate: jest.fn(), invalidateBackground: jest.fn(), invalidateOverlay: jest.fn()}
    liveDemands.add(demand)
  })

  afterEach(() => {
    liveDemands.delete(demand)
  })

  /** Make all three asks. */
  function askAll() {
    requestPaint()
    requestBackgroundPaint()
    requestOverlayPaint()
  }

  it('reaches every live viewer with each of the three asks outside a scope', () => {
    askAll()
    expect(demand.invalidate).toHaveBeenCalledTimes(1)
    expect(demand.invalidateBackground).toHaveBeenCalledTimes(1)
    expect(demand.invalidateOverlay).toHaveBeenCalledTimes(1)
  })

  it('silences all three asks inside withoutPaintRequests, nested, and only there', () => {
    const result = withoutPaintRequests(() => {
      askAll()
      withoutPaintRequests(askAll)
      // Still quiet after the inner scope closed: a counter, not a flag.
      askAll()
      return isPaintRequestQuiet()
    })
    expect(result).toBe(true)
    expect(demand.invalidate).not.toHaveBeenCalled()
    expect(demand.invalidateBackground).not.toHaveBeenCalled()
    expect(demand.invalidateOverlay).not.toHaveBeenCalled()
    expect(isPaintRequestQuiet()).toBe(false)
    askAll()
    expect(demand.invalidate).toHaveBeenCalledTimes(1)
  })

  it('closes the scope when its work throws', () => {
    expect(() => withoutPaintRequests(() => {
      throw new Error('work failed')
    })).toThrow('work failed')
    expect(isPaintRequestQuiet()).toBe(false)
    requestPaint()
    expect(demand.invalidate).toHaveBeenCalledTimes(1)
  })

  it('is not runPaint: a paint silences the background ask alone', () => {
    runPaint(askAll)
    expect(demand.invalidateBackground).not.toHaveBeenCalled()
    expect(demand.invalidate).toHaveBeenCalledTimes(1)
    expect(demand.invalidateOverlay).toHaveBeenCalledTimes(1)
  })
})
