import {resetState as clearCutPlanes} from '../../Components/CutPlane/CutPlaneMenu'
import {hasHiddenElements, toggleIsolation, unhideAll} from '../../Components/elementsActions'
import {toggleWalk} from '../../Components/Walk/WalkControl'
import useStore from '../../store/useStore'


/** Isolation is on (the store's `isTempIsolationModeOn`). */
export const TOOL_ISOLATE = 'isolate'


/** Some elements are hidden (the store's `hiddenElements`). */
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
 * @param {object} state The store's state
 * @return {Array<string>} the TOOL_* that are on
 */
export function onTools({isTempIsolationModeOn, hiddenElements, cutPlanes, walkMode}) {
  const tools = []
  if (isTempIsolationModeOn) {
    tools.push(TOOL_ISOLATE)
  }
  if (hasHiddenElements(hiddenElements)) {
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
 * Turn a tool off, the way the old shell's own control does: leave
 * isolation (ElementsControl's Isolate), show every hidden element (Show
 * all), clear every cut plane (CutPlaneMenu's Clear all, which also takes
 * them out of the `#cp:` link), stop walking (WalkControl). The element
 * actions note the user's display change for the live `#d:` link
 * (elementsActions.js).
 *
 * @param {string} tool A TOOL_*
 */
export function turnToolOff(tool) {
  const {viewer, setCutPlaneDirections, setIsCutPlaneActive} = useStore.getState()
  switch (tool) {
    case TOOL_ISOLATE:
      toggleIsolation(viewer)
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
 * @return {Array<string>} the TOOL_* that are on now, re-rendering when
 *   that changes
 */
export function useOnTools() {
  const isTempIsolationModeOn = useStore((state) => state.isTempIsolationModeOn)
  const hiddenElements = useStore((state) => state.hiddenElements)
  const cutPlanes = useStore((state) => state.cutPlanes)
  const walkMode = useStore((state) => state.walkMode)
  return onTools({isTempIsolationModeOn, hiddenElements, cutPlanes, walkMode})
}
