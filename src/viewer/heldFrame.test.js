import {HELD_FRAME_TEST_ID, holdFrame, releaseHeldFrame} from './heldFrame'


const SHORT_MS = 20
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))


/** @return {object} a viewer with a canvas in the page and a paint to drive */
function makeViewer() {
  const parent = document.createElement('div')
  const canvas = document.createElement('canvas')
  parent.appendChild(canvas)
  document.body.appendChild(parent)
  const observers = new Set()
  const demand = {
    invalidate: jest.fn(),
    observePaints: (observer) => {
      observers.add(observer)
      return () => observers.delete(observer)
    },
  }
  const viewer = {context: {getRenderDemand: () => demand, getRenderer: () => ({domElement: canvas})}}
  const paint = () => [...observers].forEach((observer) => observer.afterPaint?.())
  const overlays = () => parent.querySelectorAll(`[data-testid="${HELD_FRAME_TEST_ID}"]`)
  return {viewer, demand, paint, overlays, canvas}
}


describe('viewer/heldFrame', () => {
  let drawImage
  beforeEach(() => {
    drawImage = jest.fn()
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({drawImage}))
  })
  afterEach(() => {
    jest.restoreAllMocks()
    document.body.replaceChildren()
  })

  it('covers the canvas with the next painted frame, and asks for that paint', async () => {
    const {viewer, demand, paint, overlays, canvas} = makeViewer()
    const holding = holdFrame(viewer)
    expect(demand.invalidate).toHaveBeenCalledTimes(1)
    // Copied in the paint's task: before it there is nothing to copy.
    expect(overlays()).toHaveLength(0)
    paint()
    expect(await holding).toBe(true)
    expect(overlays()).toHaveLength(1)
    expect(drawImage).toHaveBeenCalledWith(canvas, 0, 0)
    // The view under it still takes the pointer.
    expect(overlays()[0].style.pointerEvents).toBe('none')
  })

  it('stays up through the release until the new model has been painted', async () => {
    const {viewer, paint, overlays} = makeViewer()
    const holding = holdFrame(viewer)
    paint()
    await holding
    releaseHeldFrame(viewer)
    expect(overlays()).toHaveLength(1)
    paint()
    expect(overlays()).toHaveLength(0)
  })

  it('a second edit while one is held keeps the frame that is up', async () => {
    const {viewer, paint, overlays} = makeViewer()
    const first = holdFrame(viewer)
    paint()
    await first
    const frame = overlays()[0]
    expect(await holdFrame(viewer)).toBe(true)
    expect(overlays()).toHaveLength(1)
    expect(overlays()[0]).toBe(frame)
    expect(drawImage).toHaveBeenCalledTimes(1)
  })

  it('goes on without a hold when no paint comes, or there is no viewer', async () => {
    const {viewer, overlays} = makeViewer()
    expect(await holdFrame(viewer, {paintTimeoutMs: SHORT_MS})).toBe(false)
    expect(overlays()).toHaveLength(0)
    expect(await holdFrame(null)).toBe(false)
    // And a release with none held does nothing.
    expect(() => releaseHeldFrame(viewer)).not.toThrow()
    expect(() => releaseHeldFrame(null)).not.toThrow()
  })

  it('a hold nothing releases comes down by itself: a failed load places no model', async () => {
    const {viewer, paint, overlays} = makeViewer()
    const holding = holdFrame(viewer, {maxMs: SHORT_MS})
    paint()
    await holding
    expect(overlays()).toHaveLength(1)
    await wait(SHORT_MS * 2)
    expect(overlays()).toHaveLength(0)
  })
})
