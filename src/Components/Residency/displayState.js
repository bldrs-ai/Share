import {isFeatureEnabled} from '../../FeatureFlags'
import {modelHasColorChoice, modelHasShadingChoice} from '../../viewer/display/DisplayController'
import {gridAxisCount, modelCanFetchGrid} from '../../viewer/display/gridMode'
import {volumeOf} from '../../viewer/display/volumeMode'


/**
 * Which of the Display menu's sections the shown model offers (#2613), a
 * pure function of the store: each section self-gates, and the menu is
 * offered when any one is.
 *
 * - **Grid**: the model's engine read found at least one axis
 *   (`gridAxes`, written by the session's display upkeep), or the read is
 *   still out on a model that can make it (`gridPending`: the section holds
 *   its place, disabled, so the open menu doesn't grow under the pointer).
 *   None on a GLB cache hit, which has no engine.
 * - **Volume**: a volume (loader/nrrd.js).
 * - **Shading**: `displayControls` (default-on; the gate stays for S5) and a
 *   model with materials to wireframe.
 * - **Color**: a model the synthetic palette applies to.
 * - **Residency** and **While moving**: the controller and the motion
 *   driver the session built (`residencyController`, a model with batched
 *   instances to evict; `motionResidencyDriver`).
 * - **Antialiasing**: any model a viewer shows, a device preference.
 *
 * @param {object} state the store's `model`, `viewer`,
 *   `residencyController`, `motionResidencyDriver`, `gridAxes`
 * @return {object} `{showGrid, gridPending, volume, showShading, showColor,
 *   residency, motion, showAntialiasing}`
 */
export function displaySections({model, viewer, residencyController, motionResidencyDriver, gridAxes}) {
  const hasGridRecords = Array.isArray(gridAxes)
  return {
    showGrid: hasGridRecords && gridAxisCount(gridAxes) > 0,
    gridPending: !hasGridRecords && modelCanFetchGrid(model),
    volume: volumeOf(model),
    showShading: isFeatureEnabled('displayControls') && modelHasShadingChoice(model),
    showColor: modelHasColorChoice(model),
    residency: residencyController ?? null,
    motion: residencyController ? (motionResidencyDriver ?? null) : null,
    showAntialiasing: Boolean(model && viewer?.antialiasing),
  }
}


/**
 * Whether the Display menu has anything to offer for the shown model: the old
 * shell's button shows, and the new shell's Vision menu offers its Display
 * row (Containers/Shell/VisionMenu.jsx), on this one condition.
 *
 * @param {object} state see {@link displaySections}
 * @return {boolean}
 */
export function isDisplayOffered(state) {
  return hasDisplaySection(displaySections(state))
}


/**
 * @param {object} sections from {@link displaySections}
 * @return {boolean} whether any section is offered
 */
export function hasDisplaySection(sections) {
  return Boolean(sections.residency || sections.showColor || sections.showShading || sections.volume ||
    sections.showGrid || sections.gridPending || sections.showAntialiasing)
}
