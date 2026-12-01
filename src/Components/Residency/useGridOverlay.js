import {useEffect, useState} from 'react'
import {
  createGridOverlay,
  fetchGridAxes,
  modelCanFetchGrid,
  showGridOverlay,
} from '../../viewer/display/gridMode'


/**
 * The model's grid records, fetched from its engine the first time `wanted`
 * is true (the Display menu open, or the grid axis on) and kept after that.
 * `null` until then, and for a model that can't fetch a grid at all
 * (gridMode.js#modelCanFetchGrid: a GLB cache hit, a mesh format).
 *
 * The caller is remounted per model (ResidencyControl), so the state never
 * carries one model's records to the next.
 *
 * @param {object} model
 * @param {boolean} wanted
 * @return {Array<object>|null} validated conway `GridAxes` records
 */
export function useGridAxes(model, wanted) {
  const [records, setRecords] = useState(null)
  const canFetch = modelCanFetchGrid(model)
  useEffect(() => {
    if (!wanted || !canFetch || records !== null) {
      return undefined
    }
    let live = true
    fetchGridAxes(model).then((fetched) => {
      if (live) {
        setRecords(fetched)
      }
    })
    return () => {
      live = false
    }
  }, [model, wanted, canFetch, records])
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
