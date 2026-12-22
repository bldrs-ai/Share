/**
 * Hold the 3D view's last frame over the canvas while the model under it is
 * made again in place (an app's live model following its inputs,
 * Components/Apps/appModels.js; design/new/app-packaging.md §"An app's live
 * model").
 *
 * Why: a run of a model's session starts from an empty root
 * (ModelSession#beginLoad), so between the old model going and the new one
 * landing the view is empty for a few hundred milliseconds. With the camera
 * held (routes/modelOpen.ts#isInPlaceUpdate) the new model's first frame is
 * the old one's with the edit applied, so covering the gap with the old frame
 * makes an edit read as a change to the model, not as a reload.
 *
 * How: a copy of the canvas, taken in a paint's own task (the renderer has
 * no `preserveDrawingBuffer`: frameCapture.js says why), laid over the
 * canvas with no pointer events, and taken away after the first paint that
 * follows the release. One hold per viewer: a second edit while one is held
 * keeps the frame that is up, since the canvas under it may be mid-load.
 */


/** How long to wait for the paint to copy before going on without a hold. */
export const HOLD_PAINT_TIMEOUT_MS = 300

/**
 * How long a hold stays up with no release: a load that fails, or is left,
 * places no model, and its alert or the next model must not sit under a
 * stale frame.
 */
export const HOLD_MAX_MS = 5000

export const HELD_FRAME_TEST_ID = 'held-frame'

/** @type {WeakMap<object, {overlay: Element, timer: number}>} */
const holds = new WeakMap()


/**
 * @param {object|null} viewer the store's ShareViewer
 * @return {{demand: object, canvas: HTMLCanvasElement}|null} null when there
 *   is no view to hold
 */
function viewOf(viewer) {
  const context = viewer?.context
  const demand = context?.getRenderDemand?.() ?? null
  const canvas = context?.getRenderer?.()?.domElement ?? null
  return demand?.observePaints && canvas?.parentElement ? {demand, canvas} : null
}


/**
 * @param {HTMLCanvasElement} canvas the renderer's, within a paint's task
 * @return {HTMLCanvasElement} its pixels, laid out over it
 */
function overlayOf(canvas) {
  const overlay = document.createElement('canvas')
  overlay.width = canvas.width
  overlay.height = canvas.height
  const ctx = overlay.getContext('2d')
  if (!ctx) {
    throw new Error('no 2d context')
  }
  ctx.drawImage(canvas, 0, 0)
  overlay.dataset.testid = HELD_FRAME_TEST_ID
  Object.assign(overlay.style, {
    position: 'absolute',
    left: `${canvas.offsetLeft}px`,
    top: `${canvas.offsetTop}px`,
    width: `${canvas.clientWidth}px`,
    height: `${canvas.clientHeight}px`,
    pointerEvents: 'none',
  })
  return overlay
}


/**
 * Cover the view with its next painted frame. Resolves once the frame is
 * up, or at once when one already is, and also when none can be taken (no
 * viewer, no paint in time): the caller goes on either way.
 *
 * @param {object|null} viewer the store's ShareViewer
 * @param {object} [options]
 * @param {number} [options.paintTimeoutMs]
 * @param {number} [options.maxMs]
 * @return {Promise<boolean>} whether a frame is held
 */
export function holdFrame(viewer, {paintTimeoutMs = HOLD_PAINT_TIMEOUT_MS, maxMs = HOLD_MAX_MS} = {}) {
  const view = viewOf(viewer)
  if (view === null) {
    return Promise.resolve(false)
  }
  const held = holds.get(viewer)
  if (held) {
    // Still covering an edit before this one: its limit starts over.
    clearTimeout(held.timer)
    held.timer = setTimeout(() => dropHold(viewer), maxMs)
    return Promise.resolve(true)
  }
  const {demand, canvas} = view
  return new Promise((resolve) => {
    let stop = null
    const giveUp = setTimeout(() => {
      stop?.()
      resolve(false)
    }, paintTimeoutMs)
    stop = demand.observePaints({
      afterPaint: () => {
        stop()
        clearTimeout(giveUp)
        try {
          const overlay = overlayOf(canvas)
          canvas.parentElement.appendChild(overlay)
          holds.set(viewer, {overlay, timer: setTimeout(() => dropHold(viewer), maxMs)})
          resolve(true)
        } catch (e) {
          console.warn('[heldFrame] no frame held:', e)
          resolve(false)
        }
      },
    })
    demand.invalidate()
  })
}


/**
 * The model the held frame stood in for is in the scene: take the frame
 * away after the next paint, which draws that model. A no-op with none held.
 *
 * @param {object|null} viewer the store's ShareViewer
 */
export function releaseHeldFrame(viewer) {
  if (!viewer || !holds.has(viewer)) {
    return
  }
  const view = viewOf(viewer)
  if (view === null) {
    dropHold(viewer)
    return
  }
  const stop = view.demand.observePaints({
    afterPaint: () => {
      stop()
      dropHold(viewer)
    },
  })
  view.demand.invalidate()
}


/** @param {object} viewer */
function dropHold(viewer) {
  const held = holds.get(viewer)
  if (!held) {
    return
  }
  clearTimeout(held.timer)
  held.overlay.remove()
  holds.delete(viewer)
}
