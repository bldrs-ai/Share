import {clearPlanes} from '../../Components/CutPlane/cutPlaneActions'
import {
  endIsolation,
  hasHiddenElements,
  hideSelected,
  setHidesOn,
  setIsolationOn,
  toggleIsolation,
  unhideAll,
} from '../../Components/elementsActions'
import {toggleWalk} from '../../Components/Walk/WalkControl'
import useStore from '../../store/useStore'
import {TOOL_CUT, TOOL_HIDE, TOOL_ISOLATE, TOOL_WALK} from './viewToolsState'


/*
 * The view tools' actions (#2609): what a press on a tool chip, its remove
 * and the Vision menu's Isolate and Hide rows do. Plain functions over the
 * store and the viewer (DESIGN.md "Controllers are not components"), so the
 * chips, the menu, a key and a test get the same behaviour. Which tools are
 * on, and which are off, are conditions in viewToolsState.js.
 */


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
 * every cut plane (the Cut menu's Clear all, cutPlaneActions.js, which also
 * takes them out of the `#cp:` link), stop walking (WalkControl). A tool chip's remove, and
 * the Vision menu's. The element actions note the user's display change for
 * the live `#d:` link (elementsActions.js).
 *
 * @param {string} tool A TOOL_*
 */
export function turnToolOff(tool) {
  const {viewer} = useStore.getState()
  switch (tool) {
    case TOOL_ISOLATE:
      endIsolation(viewer)
      break
    case TOOL_HIDE:
      unhideAll(viewer)
      break
    case TOOL_CUT:
      clearPlanes()
      break
    case TOOL_WALK:
      toggleWalk()
      break
    default:
      throw new Error(`Unknown view tool: ${tool}`)
  }
}


/**
 * The Vision menu's Isolate row. While an isolation is held, drawn or off,
 * it switches it as the chip's body does ({@link toggleTool}); with none, it
 * isolates the selection (the I key's action).
 */
export function pressIsolate() {
  const {viewer, isTempIsolationModeOn, isIsolationOff} = useStore.getState()
  if (isTempIsolationModeOn || isIsolationOff) {
    toggleTool(TOOL_ISOLATE)
  } else {
    toggleIsolation(viewer)
  }
}


/**
 * The Vision menu's Hide row. While hides are held, on or off, it switches
 * them as the chip's body does ({@link toggleTool}); with none, it hides the
 * selection (the H key's action).
 */
export function pressHide() {
  const {viewer, hiddenElements, isHidingOff} = useStore.getState()
  if (hasHiddenElements(hiddenElements) || isHidingOff) {
    toggleTool(TOOL_HIDE)
  } else {
    hideSelected(viewer)
  }
}
