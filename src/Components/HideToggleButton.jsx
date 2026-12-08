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
  const isHidden = useStore((state) => (isOccurrence ?
    state.hiddenOccurrenceKeys?.[occurrenceKey(occurrencePath, geometryExpressId)] :
    state.hiddenElements[elementId]))
  const updateHiddenStatus = useStore((state) => state.updateHiddenStatus)
  // Likewise for isolation, when it was by occurrence (else by row id).
  const isIsolated = useStore((state) => {
    const byOccurrence = state.isolatedOccurrenceKeys ?? {}
    return isOccurrence && Object.keys(byOccurrence).length > 0 ?
      byOccurrence[occurrenceKey(occurrencePath, geometryExpressId)] :
      state.isolatedElements[elementId]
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
    const toBeHidden = viewer.isolator.flattenChildren(elementId)
    if (!isHidden) {
      viewer.isolator.hideElementsById(toBeHidden)
      if (!Number.isInteger(elementId)) {
        updateHiddenStatus(elementId, true)
      }
    } else {
      viewer.isolator.unHideElementsById(toBeHidden)
      if (!Number.isInteger(elementId)) {
        updateHiddenStatus(elementId, false)
      }
    }
  }

  // While an isolation is on, every row but the isolated one drew an eye the
  // click could not reach (pointer events were off): an inert control that
  // looked live. Draw nothing there instead. Hiding inside an isolation is a
  // separate feature (#2546). Only what is drawn changes: a row hidden before
  // the isolation keeps its store state and shows its crossed eye again when
  // the isolation ends. A spacer of the eye's own box (Styles.jsx's
  // `.icon-nav-eye`, 12px wide; the icon is 20px tall) stands in, so the
  // label does not shift or re-wrap as isolation comes and goes.
  if (isTempIsolationModeOn && !isIsolated) {
    return (
      <span
        aria-hidden='true'
        data-testid='hide-icon-spacer'
        style={{display: 'inline-block', width: '12px', height: '20px'}}
      />
    )
  }

  const iconStyle = {
    float: 'right',
    marginTop: '2px',
    height: '20px',
    opacity: 0.3,
  }
  if (isTempIsolationModeOn) {
    // The isolated row's glasses: a status mark, not a control.
    iconStyle.pointerEvents = 'none'
    iconStyle.opacity = 1
    iconStyle.width = '27px'
  }

  if (isIsolated) {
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
