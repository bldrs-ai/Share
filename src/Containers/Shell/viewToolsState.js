import {resetState as clearCutPlanes} from '../../Components/CutPlane/CutPlaneMenu'
import {endIsolation, hasHiddenElements, setHidesOn, setIsolationOn, unhideAll} from '../../Components/elementsActions'
import {toggleWalk} from '../../Components/Walk/WalkControl'
import useStore from '../../store/useStore'


/**
 * Isolation is held: drawn (the store's `isTempIsolationModeOn`) or switched
 * off (`isIsolationOff`, #2609).
 */
export const TOOL_ISOLATE = 'isolate'


/**
 * The user's hides are held: some elements hidden (the store's
 * `hiddenElements`), or the hides switched off (`isHidingOff`, #2609).
 */
export const TOOL_HIDE = 'hide'


/** Some cut planes are up (the store's `cutPlanes`). */
export const TOOL_CUT = 'cut'


/** Placing a walker or walking (the store's `walkMode`). */
export const TOOL_WALK = 'walk'


/**
 * Which view tools are on, in the bar's order (design/new/
 * interface-shell.md §2.3, Slice 4): each is a tool chip on a desktop and
 * one count of the Vision eye's badge on a phone.
 *
 * During isolation the cut-plane tool is left out, as ElementsControl
 * leaves out its menu then: the old shell unmounts the cut-plane menu (its
 * clipping would fight the isolation subset), so its chip would be a
 * control that does nothing. The hidden-elements tool stays: hides inside an
 * isolation are allowed, and Show all clears them and the isolation
 * (#2546).
 *
 * A tool switched off but kept (#2609: the isolation, the user's hides) is
 * still listed, so its chip stays in the bar and reads as off
 * ({@link offTools}). An isolation switched off is not drawn, so the cut
 * planes are offered again.
 *
 * @param {object} state The store's state
 * @return {Array<string>} the TOOL_* that are on, or kept off
 */
export function onTools({isTempIsolationModeOn, isIsolationOff, hiddenElements, isHidingOff, cutPlanes, walkMode}) {
  const tools = []
  if (isTempIsolationModeOn || isIsolationOff) {
    tools.push(TOOL_ISOLATE)
  }
  if (hasHiddenElements(hiddenElements) || isHidingOff) {
    tools.push(TOOL_HIDE)
  }
  if (!isTempIsolationModeOn && cutPlanes.length > 0) {
    tools.push(TOOL_CUT)
  }
  if (walkMode !== 'off') {
    tools.push(TOOL_WALK)
  }
  return tools
}


/**
 * @param {object} state The store's state
 * @return {Set<string>} the TOOL_* held but switched off (#2609): listed by
 *   {@link onTools}, drawn as off
 */
export function offTools({isIsolationOff, isHidingOff}) {
  const off = new Set()
  if (isIsolationOff) {
    off.add(TOOL_ISOLATE)
  }
  if (isHidingOff) {
    off.add(TOOL_HIDE)
  }
  return off
}


/**
 * @param {string} tool A TOOL_*
 * @return {boolean} whether a press on its chip switches it off and on
 *   (#2609), keeping it. Cut and Walk have no state that is off but kept:
 *   a press on either stops it, as its remove does.
 */
export function isSwitchable(tool) {
  return tool === TOOL_ISOLATE || tool === TOOL_HIDE
}


/**
 * A press on a tool's chip (#2609, design/new/interface-shell.md Follow-up
 * AM): the isolation and the user's hides switch off, kept, and the next
 * press switches them on as they were; Cut and Walk stop
 * ({@link turnToolOff}).
 *
 * @param {string} tool A TOOL_*
 */
export function toggleTool(tool) {
  const {viewer, isIsolationOff, isHidingOff} = useStore.getState()
  switch (tool) {
    case TOOL_ISOLATE:
      setIsolationOn(viewer, isIsolationOff)
      break
    case TOOL_HIDE:
      setHidesOn(viewer, isHidingOff)
      break
    default:
      turnToolOff(tool)
  }
}


/**
 * Remove a tool, the way the old shell's own control does: end the
 * isolation, drawn or switched off (ElementsControl's Isolate), show every
 * hidden element (Show all, which ends the isolation too, #2546), clear
 * every cut plane (CutPlaneMenu's Clear all, which also takes them out of
 * the `#cp:` link), stop walking (WalkControl). A tool chip's remove, and
 * the Vision menu's. The element actions note the user's display change for
 * the live `#d:` link (elementsActions.js).
 *
 * @param {string} tool A TOOL_*
 */
export function turnToolOff(tool) {
  const {viewer, setCutPlaneDirections, setIsCutPlaneActive} = useStore.getState()
  switch (tool) {
    case TOOL_ISOLATE:
      endIsolation(viewer)
      break
    case TOOL_HIDE:
      unhideAll(viewer)
      break
    case TOOL_CUT:
      clearCutPlanes(viewer, setCutPlaneDirections, setIsCutPlaneActive)
      break
    case TOOL_WALK:
      toggleWalk()
      break
    default:
      throw new Error(`Unknown view tool: ${tool}`)
  }
}


/**
 * @return {{tools: Array<string>, off: Set<string>}} the TOOL_* that are on
 *   or kept off now, and those of them that are off, re-rendering when that
 *   changes
 */
export function useViewTools() {
  const isTempIsolationModeOn = useStore((state) => state.isTempIsolationModeOn)
  const isIsolationOff = useStore((state) => state.isIsolationOff)
  const hiddenElements = useStore((state) => state.hiddenElements)
  const isHidingOff = useStore((state) => state.isHidingOff)
  const cutPlanes = useStore((state) => state.cutPlanes)
  const walkMode = useStore((state) => state.walkMode)
  const state = {isTempIsolationModeOn, isIsolationOff, hiddenElements, isHidingOff, cutPlanes, walkMode}
  return {tools: onTools(state), off: offTools(state)}
}


/**
 * @return {Array<string>} the TOOL_* that are on or kept off now (each a
 *   chip), re-rendering when that changes
 */
export function useOnTools() {
  return useViewTools().tools
}
