import {BufferGeometry, Float32BufferAttribute, LineBasicMaterial, LineSegments} from 'three'
import {
  APPLIED_COORDINATION_KEY,
  COORDINATION_OFFSET_KEY,
  validAppliedCoordination,
  validCoordinationOffset,
} from '../../model/appliedCoordination'
import {requestPaint} from '../three/renderDemand'


/**
 * gridMode — the `grid` axis of the display-override stack: the model's
 * IfcGrid axes drawn as lines (view-140, Share#2421). Model scope, a boolean,
 * OFF by default (the owner, on #2535; it was on from #2424's preview until
 * then), so only the user's turning it on is written: `#d:grid=1`
 * (Residency/displayHash.js). A `grid=0` from the on-by-default days still
 * reads, as off, and a link with no term opens with the grid off.
 *
 * **Where the lines come from.** Conway's `GetGridAxes`, through the model's
 * engine (`engine.gridAxes()`, `capabilities.gridAxes`), read once per model
 * and kept. Never in the load's stream: grids are not meshes, and Conway
 * keeps them out of every mesh output. Every IFC load still reads them, off
 * or on, since the read is what says whether the model has a grid and so
 * whether the Display menu offers its switch; it waits until the model is
 * ready and the page is idle (session/display/modelDisplay.js, #2613), so
 * it can never hold up the model, and a failed read only costs the grid.
 * The Display menu opening reads at once, so its switch doesn't wait for
 * idle time. The lines themselves are built only while the grid is on
 * (displayMachinery.js#showGrid), so an off grid costs the read alone.
 *
 * **Where they go.** Their own `LineSegments` at the scene root, beside the
 * model, never under it. Under the model they would be in everything that
 * walks it: framing (`robustBoundsFor`), the GLB export, residency, the look,
 * shading, hide and isolate. At the root they are in none of those, and two
 * more facts keep them out: `raycast` is a no-op (CadView's double-click
 * casts at every scene child), and the camera frames the viewer's session
 * root (orbit-control.js, `context.modelRoot`), which they are not in.
 *
 * **Frame.** Conway answers in the model's authored world space; the model's
 * own stamps say how that maps to what is rendered (model/appliedCoordination.js):
 *
 *     rendered = (A * world) - coordinationOffset
 *
 * composed here in float64 (a georeferenced file's millions of metres) before
 * the result goes to float32, then placed by the model's world matrix, which
 * is the identity for a loaded IFC.
 *
 * **When there are none.** A model offers no grid when it has no engine that
 * serves one (a GLB cache hit, which drops the engine; a mesh format; a
 * stale worker), when it has no frame stamp, or when its read came back with
 * no axis (a gridless IFC, any STEP). The Display menu then shows no switch,
 * nothing is drawn, and the axis resolves to its default whatever the stack
 * says (DisplayController.js#resolvedAppearance), so it neither lights the
 * Display button nor writes a term: a `#d:grid=1` link on such a model is
 * dropped at the next write. For a gridless file that is known only once
 * the read has answered ({@link modelOffersGrid}).
 */


/**
 * A raycast that hits nothing: what an overlay's `raycast` is set to.
 *
 * @return {undefined}
 */
function noRaycast() {
  return undefined
}


/** The axis' default: grids hidden (the owner, #2535); the switch turns them on. */
export const GRID_DEFAULT = false


/**
 * The neutral mid-grey the lines are drawn in when no color is given: MUI's
 * grey 500, the theme's `palette.grey[500]`, which the Display menu passes.
 */
export const GRID_COLOR = '#9e9e9e'


/**
 * @param {*} grid an axis value
 * @return {boolean} whether it shows the grid: only an explicit on
 */
export function gridOrDefault(grid) {
  return typeof grid === 'boolean' ? grid : GRID_DEFAULT
}


/**
 * The model's frame stamps, validated, or null when it has no usable `A`.
 *
 * @param {object} model
 * @return {{applied: Array<number>, offset: Array<number>}|null}
 */
export function gridFrameOf(model) {
  const applied = validAppliedCoordination(model?.userData?.[APPLIED_COORDINATION_KEY])
  if (applied === null) {
    return null
  }
  const offset = validCoordinationOffset(model.userData[COORDINATION_OFFSET_KEY]) ?? [0, 0, 0]
  return {applied, offset}
}


/**
 * Whether this model can draw a grid at all: an open engine that serves grid
 * axes, and the frame to place them in. Says nothing about whether the file
 * has a grid; {@link fetchGridAxes} answers that.
 *
 * @param {object} model
 * @return {boolean}
 */
export function modelCanFetchGrid(model) {
  const engine = model?.engine
  return engine?.capabilities?.gridAxes === true && engine.closed !== true &&
    typeof engine.gridAxes === 'function' && gridFrameOf(model) !== null
}


// Per model: one engine read, however many times the menu opens.
const fetched = new WeakMap()

// Models whose read answered with no axis to draw.
const gridless = new WeakSet()


/**
 * Whether this model offers a grid as far as is known now: it can fetch one
 * ({@link modelCanFetchGrid}) and its read, if it has answered, found at
 * least one axis. True for a model whose read is still to come.
 *
 * @param {object} model
 * @return {boolean}
 */
export function modelOffersGrid(model) {
  return modelCanFetchGrid(model) && !gridless.has(model)
}


/**
 * The model's grid records (conway `GridAxes`), each axis's points checked,
 * fetched once per model. `[]` for a model that can't fetch them, and for a
 * failed read: a grid is a nicety, so a failure costs the switch, not the
 * model. Warned without anything from the file in it.
 *
 * @param {object} model
 * @return {Promise<Array<object>>}
 */
export function fetchGridAxes(model) {
  if (!modelCanFetchGrid(model)) {
    return Promise.resolve([])
  }
  let pending = fetched.get(model)
  if (pending === undefined) {
    pending = model.engine.gridAxes().then(validGridRecords, (error) => {
      console.warn('Grid axes could not be read:', error?.name ?? 'Error')
      return []
    }).then((records) => {
      if (gridAxisCount(records) === 0) {
        gridless.add(model)
      }
      return records
    })
    fetched.set(model, pending)
  }
  return pending
}


/**
 * The records with every axis that is not a usable polyline dropped, and
 * every grid left with no axis dropped. An engine reply is checked rather
 * than trusted, as the frame stamps are: a NaN here is a line to infinity.
 *
 * @param {*} records the engine's reply
 * @return {Array<object>}
 */
export function validGridRecords(records) {
  if (!Array.isArray(records)) {
    return []
  }
  const valid = []
  for (const grid of records) {
    const axes = Array.isArray(grid?.axes) ? grid.axes.filter(isValidAxis) : []
    if (axes.length > 0) {
      valid.push({...grid, axes})
    }
  }
  return valid
}


/**
 * @param {object} axis
 * @return {boolean} whether its points are at least two finite xyz triples
 */
function isValidAxis(axis) {
  const points = axis?.points
  return Array.isArray(points) && points.length >= 6 && points.length % 3 === 0 &&
    points.every((n) => typeof n === 'number' && Number.isFinite(n))
}


/**
 * @param {Array<object>} records validated grid records
 * @return {number} axes across every grid
 */
export function gridAxisCount(records) {
  return records.reduce((sum, grid) => sum + grid.axes.length, 0)
}


/**
 * Every axis as line-segment pairs in the model's rendered frame: each
 * polyline's consecutive points, mapped `(A * world) - offset` in float64 and
 * only then stored as float32.
 *
 * @param {Array<object>} records validated grid records
 * @param {{applied: Array<number>, offset: Array<number>}} frame
 * @return {Float32Array} `[x0, y0, z0, x1, y1, z1, …]`, two points a segment
 */
export function gridLinePositions(records, {applied: a, offset}) {
  const out = []
  const map = (points, i) => {
    const x = points[i]
    const y = points[i + 1]
    const z = points[i + 2]
    out.push(
      (a[0] * x) + (a[4] * y) + (a[8] * z) + a[12] - offset[0],
      (a[1] * x) + (a[5] * y) + (a[9] * z) + a[13] - offset[1],
      (a[2] * x) + (a[6] * y) + (a[10] * z) + a[14] - offset[2])
  }
  for (const grid of records) {
    for (const {points} of grid.axes) {
      for (let i = 0; i + 5 < points.length; i += 3) {
        map(points, i)
        map(points, i + 3)
      }
    }
  }
  return new Float32Array(out)
}


/**
 * The overlay for a model's grid: one `LineSegments`, unpickable and out of
 * framing (see the module header), or null when there is nothing to draw.
 *
 * @param {object} model the model it belongs to (its frame and matrix)
 * @param {Array<object>} records validated grid records
 * @param {object} [options]
 * @param {string} [options.color] a CSS color, {@link GRID_COLOR} by default
 * @return {object|null} a three.js LineSegments
 */
export function createGridOverlay(model, records, {color = GRID_COLOR} = {}) {
  const frame = gridFrameOf(model)
  if (frame === null || gridAxisCount(records) === 0) {
    return null
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(gridLinePositions(records, frame), 3))
  // Out of tone mapping, so the grey on screen is the grey asked for under
  // every look (§6e's tone mapping would otherwise darken it).
  const material = new LineBasicMaterial({color, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false})
  const overlay = new LineSegments(geometry, material)
  overlay.name = 'Grid'
  overlay.userData.isGridOverlay = true
  // Never a pick target: a grid axis is not an element, and CadView's
  // double-click casts at every scene child (Share#2421: "should a selected
  // grid axis show properties?" is a follow-up, not v1).
  overlay.raycast = noRaycast
  overlay.matrixAutoUpdate = false
  model.updateWorldMatrix?.(true, false)
  if (model.matrixWorld) {
    overlay.matrix.copy(model.matrixWorld)
  }
  overlay.matrixWorldNeedsUpdate = true
  return overlay
}


/**
 * Put an overlay in the scene and ask for a paint; the returned function
 * takes it out again and frees it.
 *
 * @param {object} scene a three.js Scene
 * @param {object} overlay from {@link createGridOverlay}
 * @return {Function} remove and dispose
 */
export function showGridOverlay(scene, overlay) {
  scene.add(overlay)
  requestPaint()
  return () => {
    scene.remove(overlay)
    overlay.geometry.dispose()
    overlay.material.dispose()
    requestPaint()
  }
}


/**
 * The grid overlay in a scene, if one is shown (for tests and tools).
 *
 * @param {object} scene a three.js Scene
 * @return {object|undefined}
 */
export function gridOverlayIn(scene) {
  return scene?.children?.find((child) => child.userData?.isGridOverlay === true)
}
