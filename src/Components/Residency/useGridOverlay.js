import {useEffect, useState} from 'react'
import {
  createGridOverlay,
  fetchGridAxes,
  modelCanFetchGrid,
  showGridOverlay,
} from '../../viewer/display/gridMode'


// How long an idle read may wait for idle time before it runs anyway.
const IDLE_TIMEOUT_MS = 2000


/**
 * Run `fn` when the page is idle, or after {@link IDLE_TIMEOUT_MS} at the
 * latest; returns a cancel. A plain timeout where there is no
 * `requestIdleCallback` (Safari before 18).
 *
 * @param {Function} fn
 * @return {Function} cancel
 */
function whenIdle(fn) {
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(fn, {timeout: IDLE_TIMEOUT_MS})
    return () => window.cancelIdleCallback(handle)
  }
  const handle = setTimeout(fn, 0)
  return () => clearTimeout(handle)
}


/**
 * The model's grid records, read from its engine once and kept. `null`
 * until then, and for a model that can't fetch a grid at all
 * (gridMode.js#modelCanFetchGrid: a GLB cache hit, a mesh format).
 *
 * When: at once when `now` (the Display menu is open, so its switch doesn't
 * wait); otherwise, while `wanted` (always, from ResidencyControl: off by
 * default since #2535, the read is still what says whether the model has a
 * grid and so whether its switch is offered), once
 * `ready` (the model is in the scene and its link applied: CadView's
 * `isModelReady`) and the page is idle. So the read every IFC load now makes
 * is never on the load's path. It can't delay the model, and a slow or failed
 * read only means the grid comes later or not at all (fetchGridAxes turns a
 * failure into no grid).
 *
 * The caller is remounted per model (ResidencyControl), so the state never
 * carries one model's records to the next.
 *
 * @param {object} model
 * @param {object} when
 * @param {boolean} when.now read at once
 * @param {boolean} when.wanted read once ready and idle
 * @param {boolean} when.ready the model is ready
 * @return {Array<object>|null} validated conway `GridAxes` records
 */
export function useGridAxes(model, {now, wanted, ready}) {
  const [records, setRecords] = useState(null)
  const canFetch = modelCanFetchGrid(model)
  const due = now || (wanted && ready)
  useEffect(() => {
    if (!due || !canFetch || records !== null) {
      return undefined
    }
    let live = true
    const read = () => fetchGridAxes(model).then((fetched) => {
      if (live) {
        setRecords(fetched)
      }
    })
    const cancel = now ? (read(), null) : whenIdle(read)
    return () => {
      live = false
      cancel?.()
    }
  }, [model, due, now, canFetch, records])
  return records
}


/**
 * Show the model's grid lines in the viewer's scene while `shown`, and take
 * them out when it turns off, the records or the viewer change (a theme
 * change builds a new viewer), or the caller unmounts (a model switch).
 *
 * @param {object} model
 * @param {object} viewer the ShareViewer, whose scene the lines go in
 * @param {Array<object>|null} records from {@link useGridAxes}
 * @param {boolean} shown the grid axis' resolved value
 * @param {string} [color] the lines' CSS color (the theme's mid-grey)
 */
export function useGridOverlay(model, viewer, records, shown, color) {
  useEffect(() => {
    if (!shown || !records || !model) {
      return undefined
    }
    let scene = null
    try {
      scene = viewer?.context?.getScene?.() ?? null
    } catch {
      // A disposed viewer can still be in the store until the next
      // `setViewer`, and its context throws once disposed (as in
      // ResidencyControl's `getCamera`): no scene to draw in.
      scene = null
    }
    if (!scene) {
      return undefined
    }
    const overlay = createGridOverlay(model, records, color ? {color} : undefined)
    return overlay ? showGridOverlay(scene, overlay) : undefined
  }, [model, viewer, records, shown, color])
}
