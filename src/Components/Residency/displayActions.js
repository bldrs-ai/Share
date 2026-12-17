import {getModelSessionHost} from '../../session/modelSession'
import useStore from '../../store/useStore'
import {applyDisplayOverrides, resolvedAppearance} from '../../viewer/display/DisplayController'
import {MotionResidencyMode} from '../../viewer/residency/MotionResidency'
import {VOLUME_DEFAULT} from '../../viewer/display/volumeMode'
import {setAntialiasing} from '../../viewer/display/antialiasMode'
import {noteUserDisplayChange} from '../Share/viewLink'
import {readModelDisplayHash} from './displayHash'


/**
 * The Display menu's actions (#2613; DESIGN.md §"Controllers are not
 * components"): what a click, a drag or the restore step does to the model's
 * display, with no React. Both shells' menus (ResidencyControl.jsx, as the
 * old shell's popover and hosted in the new shell's Display card) only call
 * these.
 *
 * The truth is the override stack, a per-model field of the model's session
 * (store/DisplaySlice.js is its projection). The scene follows it two ways:
 * colour, shading and volume are applied here at once, since the store set
 * is async to the caller; residency, while moving and the grid follow the
 * stack through the session's display upkeep (session/display/modelDisplay.js).
 * The `#d:` link follows it through the live view link (LiveDisplayLink.jsx),
 * once the user has made a change of their own (`noteUserDisplayChange`).
 */


const MODEL_SCOPE = Object.freeze({kind: 'model'})


/**
 * `#d:`'s model axes (colour, shading, residency, while moving, volume, the
 * grid) onto the shown model: a term of the one restore step (CadView's
 * `applyViewTerms`; design/new/model-display-controls.md §6.5), so a cold
 * link, a load and a return to a kept model read them the same way, with
 * no Display menu mounted. The link's axes go over the state's: a kept
 * model's other axes stay (§6.5, "Precedence"). Not the user's change, so
 * the live link stays as it is.
 *
 * Before the step raises `isModelReady`, which is what the Share dialog
 * waits for before it writes `#d:` from the stack (ShareDialog.jsx): written
 * earlier, an empty stack would strip the link's token before it was read.
 *
 * @param {Location} location the page's
 * @param {object|null} model the shown model
 */
export function applyDisplayTerms(location, model) {
  if (!model) {
    return
  }
  const appearance = readModelDisplayHash(location)
  if (Object.keys(appearance).length > 0) {
    useStore.getState().setDisplayOverride(MODEL_SCOPE, appearance)
    applyDisplayOverrides(model, [{scope: MODEL_SCOPE, appearance}])
  }
}


/**
 * @return {object} the shown model's resolved appearance, every axis
 *   (DisplayController.js#resolvedAppearance)
 */
function appearanceNow() {
  const {model, displayOverrides} = useStore.getState()
  return resolvedAppearance(model, Object.values(displayOverrides))
}


/**
 * Move one or more axes as the user's own change: the stack, the scene, and
 * the live link from here on. `setDisplayOverride` merges axes but not
 * within one, so a patch carries each axis it names whole.
 *
 * @param {object} patch appearance axes to change
 */
export function setModelAppearance(patch) {
  useStore.getState().setDisplayOverride(MODEL_SCOPE, patch)
  applyDisplayOverrides(useStore.getState().model, [{scope: MODEL_SCOPE, appearance: patch}])
  noteUserDisplayChange()
}


/**
 * A slider's release (or a keyboard step's commit): the user's change made
 * while it dragged, which the live link follows from now on.
 */
export function commitDisplayChange() {
  noteUserDisplayChange()
}


/** @param {string} mode a colorMode.js ColorMode */
export function setColorMode(mode) {
  setModelAppearance({color: mode})
}


/** @param {string} mode a shadingMode.js ShadingMode */
export function setShadingMode(mode) {
  setModelAppearance({shading: mode})
}


/** @param {boolean} isShown whether the model's grid is drawn */
export function setGridShown(isShown) {
  setModelAppearance({grid: isShown})
}


/**
 * The at-rest residency slider, while it drags: the stack only. The
 * session's display applies it to the controller; the change is the user's
 * on release (`commitDisplayChange`).
 *
 * @param {number} percent
 */
export function dragResidency(percent) {
  const {metric} = appearanceNow().residency
  useStore.getState().setDisplayOverride(MODEL_SCOPE, {residency: {percent, metric}})
}


/** @param {string} metric a ResidencyMetric */
export function setResidencyMetric(metric) {
  const {percent} = appearanceNow().residency
  setModelAppearance({residency: {percent, metric}})
}


/**
 * The while-moving slider, while it drags: a manual percent, the stack only.
 *
 * @param {number} percent
 */
export function dragMotionResidency(percent) {
  const motion = appearanceNow().motionResidency
  useStore.getState().setDisplayOverride(MODEL_SCOPE,
    {motionResidency: {...motion, mode: MotionResidencyMode.MANUAL, percent}})
}


/** @param {boolean} isAuto Auto (frame budget) or manual */
export function setMotionAuto(isAuto) {
  const motion = appearanceNow().motionResidency
  setModelAppearance({motionResidency: {...motion, mode: isAuto ? MotionResidencyMode.AUTO : MotionResidencyMode.MANUAL}})
}


/** @param {string} metric a ResidencyMetric */
export function setMotionMetric(metric) {
  const motion = appearanceNow().motionResidency
  setModelAppearance({motionResidency: {...motion, metric}})
}


/**
 * A volume slider, while it drags: the stack and the shader on every tick (a
 * uniform; nothing to rebuild), the change the user's on release.
 *
 * @param {object} patch `{window}` or `{opacity}`
 */
export function dragVolume(patch) {
  const volume = {...appearanceNow().volume, ...patch}
  useStore.getState().setDisplayOverride(MODEL_SCOPE, {volume})
  applyDisplayOverrides(useStore.getState().model, [{scope: MODEL_SCOPE, appearance: {volume}}])
}


/** Back to the volume as it loaded, and out of the link. */
export function resetVolume() {
  setModelAppearance({volume: {...VOLUME_DEFAULT}})
}


/**
 * Antialiasing (#2525): a device preference, kept in a cookie and never in
 * `#d:` (viewer/display/antialiasMode.js), applied to the page's viewer at
 * once, which repaints.
 *
 * @param {object} current the setting the menu shows
 * @param {object} patch the rows changed
 * @return {object} the setting as kept
 */
export function changeAntialiasing(current, patch) {
  const next = setAntialiasing({...current, ...patch})
  useStore.getState().viewer?.setAntialiasing?.(next)
  return next
}


/**
 * Read the shown model's grid now: the Display menu opened, so its switch
 * should not wait for the page to be idle.
 */
export function readGridNow() {
  getModelSessionHost().active?.display.readGridNow()
}
