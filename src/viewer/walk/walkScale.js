/**
 * Where the walker stands and how big it is, per model (view-250, #2433).
 *
 * IFC is in metres (Conway scales by the project's length unit), and a
 * building is walked at human size. Other formats carry no reliable unit and
 * are often a single part: a 30 mm STEP bolt walked at 1.6 m eye height is
 * looked down on from far above. So a model smaller than
 * `SMALL_MODEL_EXTENT` is walked by a walker scaled to it, as if it were that
 * many metres across: big enough to walk round, small enough to take in.
 */


// A non-IFC model smaller than this many scene units across is walked by a
// walker scaled down to fit it.
export const SMALL_MODEL_EXTENT = 10


/**
 * @param {object|null} box a three Box3 of the model's (robust) bounds
 * @param {boolean} isIfc
 * @return {number} what WALKER's lengths and speeds are multiplied by
 */
export function walkScaleFor(box, isIfc) {
  if (isIfc || !box || box.isEmpty()) {
    return 1
  }
  const extent = Math.max(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z)
  if (!(extent > 0) || extent >= SMALL_MODEL_EXTENT) {
    return 1
  }
  return extent / SMALL_MODEL_EXTENT
}


/**
 * The height of the floor under everything: y=0 where the model spans it, as
 * the owner asked (a building's ground floor is usually there), else the
 * model's lowest point, where the viewer draws its ground plane
 * (ShareViewer#groundModel), so a part floating above the origin isn't
 * walked under.
 *
 * @param {object|null} box a three Box3
 * @return {number}
 */
export function groundYFor(box) {
  if (!box || box.isEmpty()) {
    return 0
  }
  if (box.min.y <= 0 && box.max.y >= 0) {
    return 0
  }
  return box.min.y
}


/**
 * @param {object|null} box a three Box3
 * @return {number|null} the model's lowest point, or null without a model
 */
export function bottomYFor(box) {
  return box && !box.isEmpty() ? box.min.y : null
}
