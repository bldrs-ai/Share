import {viewToolsOffered} from '../../Components/elementsActions'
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
  // Only the rules about what is held and where Cut is drawn are read; the
  // selection and the model decide what can be started, not what is on.
  const {showCut, canShowAll} = viewToolsOffered({
    selectedElements: [], isModelReady: false, isTempIsolationModeOn, isIsolationOff, hiddenElements, walkMode,
  })
  const tools = []
  if (isTempIsolationModeOn || isIsolationOff) {
    tools.push(TOOL_ISOLATE)
  }
  if (canShowAll || isHidingOff) {
    tools.push(TOOL_HIDE)
  }
  if (showCut && cutPlanes.length > 0) {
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
 *   (#2609, viewToolsActions.js#toggleTool), keeping it. Cut and Walk have no state that is off but kept:
 *   a press on either stops it, as its remove does.
 */
export function isSwitchable(tool) {
  return tool === TOOL_ISOLATE || tool === TOOL_HIDE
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
