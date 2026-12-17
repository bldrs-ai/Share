import React, {ReactElement} from 'react'
import useStore from '../store/useStore'
import {occurrenceKey} from '../utils/occurrencePaths'
import {noteUserDisplayChange} from './Share/viewLink'
import IfcIsolator from '../viewer/three/IfcIsolator'
import {Visibility as VisibilityIcon, VisibilityOff as VisibilityOffIcon} from '@mui/icons-material'
import GlassesIcon from '../assets/icons/Glasses.svg'


/**
 * @param {IfcIsolator} The IFC isoaltor
 * @param {number} IFC element id
 * @param {Array<number>} [occurrencePath] STEP occurrence path of the node, if any
 * @param {number} [geometryExpressId] For an ephemeral solid node (a multibody
 *   STEP part's named body), the solid's own express id — narrows the hide to
 *   that one body's instances instead of the whole part occurrence. Null for
 *   products and IFC.
 * @return {ReactElement}
 */
export default function HideToggleButton({elementId, occurrencePath = null, geometryExpressId = null}) {
  // A STEP occurrence row reads its own occurrence's state: the copies of a
  // reused sub-assembly share their row ids, and each hides on its own.
  const isOccurrence = Array.isArray(occurrencePath) && occurrencePath.length > 0
  // Whether the row is drawn now, as the isolator's rule set answers it
  // (model/visibilityRules.js, #2546): hidden by a rule of its own, one above
  // it, or an isolation it is outside. Asked on every store change, which
  // every hide, show and isolation makes. The store's maps answer for a
  // viewer without the isolator's answer.
  const isHidden = useStore((state) => {
    const isolator = state.viewer?.isolator
    if (typeof isolator?.isRowHidden === 'function') {
      return isolator.isRowHidden({elementId, occurrencePath, geometryExpressId})
    }
    return Boolean(isOccurrence ?
      state.hiddenOccurrenceKeys?.[occurrenceKey(occurrencePath, geometryExpressId)] :
      state.hiddenElements[elementId])
  })
  const updateHiddenStatus = useStore((state) => state.updateHiddenStatus)
  // Likewise for isolation, when it was by occurrence (else by row id). By
  // id, only the top of what was isolated: isolating a storey isolates the
  // ids of everything in it, and the rows under it keep their eyes, so a
  // hide inside the isolation can be made from the tree (#2546).
  const isIsolated = useStore((state) => {
    const byOccurrence = state.isolatedOccurrenceKeys ?? {}
    if (isOccurrence && Object.keys(byOccurrence).length > 0) {
      return Boolean(byOccurrence[occurrenceKey(occurrencePath, geometryExpressId)])
    }
    const parent = state.viewer?.isolator?.parentOfElement?.(elementId)
    return Boolean(state.isolatedElements[elementId]) &&
      !(parent !== undefined && state.isolatedElements[parent])
  })
  const isTempIsolationModeOn = useStore((state) => state.isTempIsolationModeOn)
  const viewer = useStore((state) => state.viewer)

  const toggleHide = () => {
    hideOrUnhide()
    // The user's own hide or unhide: the link follows what's hidden from now
    // on (Share/viewLink.js). Noted after the change, which it writes at once.
    noteUserDisplayChange()
  }

  const hideOrUnhide = () => {
    // STEP: hide this occurrence's own geometry instances. Hiding by expressID
    // would hit the shared product_definition_shape and vanish every reuse of
    // the part (the reported "eye does nothing / H hides both"); resolving the
    // occurrence path to instances hides only this node's placement. The
    // isolator syncs the store, so the eye toggles without updateHiddenStatus.
    if (Array.isArray(occurrencePath) && occurrencePath.length > 0 &&
        typeof viewer.getInstanceIdsForOccurrencePath === 'function') {
      if (!isHidden) {
        // The geometry-id filter (ephemeral solid nodes only) narrows the
        // hide from the whole part occurrence to the one named body.
        viewer.isolator.hideOccurrence(
          elementId,
          viewer.getInstanceIdsForOccurrencePath(0, occurrencePath, {geometryExpressId}),
          {occurrencePath, solidExpressId: geometryExpressId})
      } else {
        viewer.isolator.unHideOccurrence(elementId, {occurrencePath, solidExpressId: geometryExpressId})
      }
      return
    }
    // The row of a top-level STEP product with geometry of its own (its own
    // shells have an empty occurrence path) means the whole product, as a row
    // click and H do (#1909). Its id and its children's own no geometry, so
    // the id route below hid nothing, and could not show what H had hidden
    // (#1924). Every other row answers false here.
    if (isHidden ? viewer.isolator.unHideProduct?.(elementId) : viewer.isolator.hideProduct?.(elementId)) {
      return
    }
    // An element row is one hide or show rule on its own id; its subtree
    // follows it (#2546), and a part hidden on its own eye stays hidden when
    // the element is shown again. A type group of the element-types tree
    // (a non-integer id) has no node of its own: its members are each ruled.
    if (Number.isInteger(elementId)) {
      if (isHidden) {
        viewer.isolator.unHideElementsById([elementId])
      } else {
        viewer.isolator.hideElementsById([elementId])
      }
      return
    }
    const members = viewer.isolator.flattenChildren(elementId)
    if (isHidden) {
      viewer.isolator.unHideElementsById(members)
    } else {
      viewer.isolator.hideElementsById(members)
    }
    updateHiddenStatus(elementId, !isHidden)
  }

  const iconStyle = {
    float: 'right',
    marginTop: '2px',
    height: '20px',
    opacity: 0.3,
  }

  if (isTempIsolationModeOn && isIsolated && !isHidden) {
    // The isolated row's glasses: a status mark, not a control. Every other
    // row keeps its eye during the isolation, live (#2546): a hide made
    // inside the isolation holds when it ends. An isolated row hidden by a
    // rule of its own (H on it) shows its crossed eye, which shows it.
    iconStyle.pointerEvents = 'none'
    iconStyle.opacity = 1
    iconStyle.width = '27px'
    return <GlassesIcon style={iconStyle} className='icon-share icon-nav-glasses'/>
  } else if (!isHidden) {
    return (
      <VisibilityIcon
        onClick={toggleHide}
        className='icon-share icon-nav-eye'
        style={iconStyle}
        data-testid='hide-icon'
      />
    )
  } else {
    return (
      <VisibilityOffIcon
        onClick={toggleHide}
        className='icon-share icon-nav-eye'
        data-testid='unhide-icon'
        style={iconStyle}
        fill={undefined}
      />
    )
  }
}
