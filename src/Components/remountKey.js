// A React key per model object, for a component that must be remounted for
// each model: MUI keeps closures from the FIRST render of a mounted Popover
// or Menu for its whole life (useModal memoizes `handleClose` and friends over
// its first props), and those reach the render scope that read the store's
// `model`. So without a remount the first model shown stays reachable after
// an in-app switch: ResidencyControl's menu (#2019, found by heap snapshot),
// and the cut-plane menu's `Menu` once one viewer outlives every model
// (open-t200 slice 2d). Key the MUI element, not a component whose effects
// own state that a remount would drop (the cut-plane menu's permalink
// planes). A WeakMap, so a key never keeps its model, and any model object
// gets one (an Object3D's `uuid` would leave out the doubles and non-three
// models).
const modelKeys = new WeakMap()
let lastModelKey = 0


/**
 * @param {object|null} model
 * @return {number} 0 for no model, else one number per model object
 */
export function remountKeyOf(model) {
  if (!model) {
    return 0
  }
  let key = modelKeys.get(model)
  if (key === undefined) {
    key = ++lastModelKey
    modelKeys.set(model, key)
  }
  return key
}
