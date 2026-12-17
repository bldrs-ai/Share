import {Vector3, Box3} from 'three'
import useStore from '../../store/useStore'
import debug from '../../utils/debug'
import {addHashParams, getHashParams, getObjectParams, removeParams, replaceHashParams} from '../../utils/location'
import {roundCoordComponent} from '../../utils/math'
import {isNumeric} from '../../utils/strings'
import {HASH_PREFIX_CUT_PLANE} from './hashState'


/**
 * The cut-plane actions: what the Section menu (both shells), the Delete key
 * and the new shell's Cut chip do, and what a future assistant `view.cut`
 * tool would call, as plain functions with no React (DESIGN.md §"Controllers
 * are not components"). The menu only draws and calls them.
 *
 * Who owns what (DESIGN.md §"The model-owned pattern"; #2612):
 * - The planes' truth is the model session's per-model `cutPlanes` and
 *   `isCutPlaneActive` (session/modelStateFields.js#cutPlaneModelState), with
 *   the store as its projection, so a model kept in the background keeps its
 *   planes. These actions write them through the store's setters, which
 *   write the bound session.
 * - The clipper (viewer layer) draws them and owns none. Binding it to the
 *   model and following a drag is `useClipperBinding`, mounted once.
 * - The `#cp:` term is the live view link's (Share/viewLink.js). A user's
 *   toggle is a step of its own (a history entry); a drag settle is a
 *   stream, written in place (`writeDraggedPlanes`).
 */


/**
 * Gets the center of a model's bounding box
 * Works for both IFC models (with geometry.boundingBox) and GLB models
 *
 * @param {object} model - The model object
 * @return {Vector3} The center point of the model
 */
export function getModelCenter(model) {
  const modelCenter = new Vector3()

  // A geometry box is the model's only for a plain mesh. A BatchedMesh (a
  // batched IFC/STEP, and every GLB cache hit) carries a packed geometry
  // whose box, where it has one, is empty or in unplaced local space: on a
  // cache hit it read as the origin, so a Section cut and every `#cp:`
  // offset landed relative to (0, 0, 0) rather than the model (#2171).
  // Box3.setFromObject uses the batch's own instance bounds instead.
  const geometryBox = model?.geometry?.boundingBox
  if (geometryBox && geometryBox.isEmpty?.() !== true && !model.isBatchedMesh) {
    // IFC model with geometry.boundingBox
    geometryBox.getCenter(modelCenter)
  } else if (model) {
    // GLB or other model - compute bounding box
    const box = new Box3()
    box.setFromObject(model)
    box.getCenter(modelCenter)
  }

  return modelCenter
}


/**
 * Turn one axis plane on or off, as the Section menu's rows do: off if the
 * store already has a plane for `direction`, on otherwise. The scene, the
 * store and the `#cp:` link move together.
 *
 * @param {object} options
 * @param {string} options.direction 'x', 'y' or 'z'
 * @param {number} [options.offset] from the model's centre, for a new plane
 */
export function togglePlane({direction, offset = 0}) {
  const state = useStore.getState()
  const {viewer, model, cutPlanes} = state
  if (!viewer?.clipper) {
    return
  }
  if (state.setLevelInstance) {
    state.setLevelInstance(null)
  }
  if (cutPlanes.findIndex((cutPlane) => cutPlane.direction === direction) > -1) {
    debug().log('cutPlaneActions#togglePlane: found: ', true)
    removePlane({direction})
    return
  }
  debug().log('cutPlaneActions#togglePlane: found: ', false)
  const {normal, modelCenterOffset} = getPlaneSceneInfo({modelCenter: getModelCenter(model), direction, offset})
  // Its own history step, unlike a drag. Not while the Share dialog's
  // "Cut planes" switch is off: that would put back what it removed.
  if (state.isPlaneInUrl) {
    addHashParams(window.location, HASH_PREFIX_CUT_PLANE, {[direction]: offset}, true)
  }
  state.addCutPlaneDirection({direction, offset})
  viewer.clipper.createFromNormalAndCoplanarPoint(normal, modelCenterOffset, direction, offset)
  viewer.clipper.setInteractionEnabled(true)
  state.setIsCutPlaneActive(true)
}


/**
 * Take one axis plane out of the scene, the store and the `#cp:` link. The
 * other planes are rebuilt from the store's offsets, as the menu always did.
 * Nothing happens if the store has no plane for `direction`.
 *
 * @param {object} options
 * @param {string} options.direction 'x', 'y' or 'z'
 */
export function removePlane({direction}) {
  const {viewer, model, cutPlanes, removeCutPlaneDirection} = useStore.getState()
  if (!viewer?.clipper || cutPlanes.findIndex((cutPlane) => cutPlane.direction === direction) === -1) {
    return
  }
  removeParams(HASH_PREFIX_CUT_PLANE, [direction])
  removeCutPlaneDirection(direction)
  viewer.clipper.deleteAllPlanes()
  const modelCenter = getModelCenter(model)
  const restCutPlanes = cutPlanes.filter((cutPlane) => cutPlane.direction !== direction)
  restCutPlanes.forEach((restCutPlane) => {
    const planeInfo = getPlaneSceneInfo({modelCenter, direction: restCutPlane.direction, offset: restCutPlane.offset})
    viewer.clipper.createFromNormalAndCoplanarPoint(
      planeInfo.normal,
      planeInfo.modelCenterOffset,
      restCutPlane.direction,
      restCutPlane.offset,
    )
  })
  const isAnyLeft = restCutPlanes.length > 0
  if (!isAnyLeft) {
    // Not the bare `cp:` that removing the last key leaves behind.
    removePlanesFromHashState()
  }
  useStore.getState().setIsCutPlaneActive(isAnyLeft)
  viewer.clipper.setInteractionEnabled(isAnyLeft)
}


/**
 * The Delete key: remove the plane whose arrow is under the pointer, and keep
 * the store and the `#cp:` link in step with it. The key used to call the
 * clipper alone, so the Section menu kept showing the plane checked and the
 * link kept its term (#2612). A plane the menu doesn't know (the Q shortcut's
 * has no direction) is only taken out of the scene.
 *
 * @param {object} [viewer] defaults to the store's
 */
export function removePlaneAtCursor(viewer = useStore.getState().viewer) {
  const clipper = viewer?.clipper
  if (!clipper) {
    return
  }
  const removed = clipper.deletePlane()
  if (!removed) {
    return
  }
  const {cutPlanes, removeCutPlaneDirection, setIsCutPlaneActive} = useStore.getState()
  if (AXIS_DIRECTIONS.includes(removed.direction) &&
      cutPlanes.some((cutPlane) => cutPlane.direction === removed.direction)) {
    removeParams(HASH_PREFIX_CUT_PLANE, [removed.direction])
    removeCutPlaneDirection(removed.direction)
  }
  if (clipper.planes.length === 0) {
    removePlanesFromHashState()
    setIsCutPlaneActive(false)
    clipper.setInteractionEnabled(false)
  }
}


/**
 * "Clear all": the planes leave the scene, the store and the `cp:` hash term.
 * What the new shell's Cut chip does too.
 */
export function clearPlanes() {
  const {viewer, setCutPlaneDirections, setIsCutPlaneActive} = useStore.getState()
  // These aren't setup when CadView inits
  if (viewer && viewer.clipper && setCutPlaneDirections && setIsCutPlaneActive) {
    resetPlanes(viewer, setCutPlaneDirections, setIsCutPlaneActive)
    removePlanesFromHashState()
  }
}


/**
 * Take the planes out of the scene and the store, and leave the hash alone.
 * CadView's reset runs on a model or view-settings change, after the location
 * already shows where the user is going, so a `cp:` term there belongs to the
 * model being opened, and CadView's view-terms step restores it from the hash
 * at the end of that model's load or return (applyCutPlaneTerms; codex
 * review on #2026).
 *
 * @param {object} viewer
 * @param {Function} setCutPlaneDirections
 * @param {Function} setIsCutPlaneActive
 */
export function resetPlanes(viewer, setCutPlaneDirections, setIsCutPlaneActive) {
  if (viewer && viewer.clipper && setCutPlaneDirections && setIsCutPlaneActive) {
    removePlanes(viewer)
    setCutPlaneDirections([])
    setIsCutPlaneActive(false)
  }
}


/**
 * Deletes all section planes from the viewer.
 *
 * `viewer.clipper.deleteAllPlanes()` removes every plane's arrow and
 * unbinds the renderer + materials, so there's nothing left to scrub.
 * (Pre-5d.2 the fork clipper kept a separate global clipping registry on
 * `viewer.clipper.context` that needed explicit clearing here; the
 * in-repo `MeshClipper` owns its own binding and that escape hatch is
 * gone — `viewer.clipper.context` is now always undefined.)
 *
 * @param {object} viewer
 */
export function removePlanes(viewer) {
  if (!viewer?.clipper) {
    return
  }
  viewer.clipper.deleteAllPlanes()
}


/**
 * Put up a model's cut planes as its view terms say, in the scene and in the
 * store together: the cut-plane half of CadView's one view-terms step
 * (CadView#applyViewTerms), which a load's end and a return to a model kept
 * in the background (open-t200 slice 3b) both run, so a shared link opened
 * cold and a return through the same link cut the model the same way.
 *
 * - A `#cp:` term wins: the clipper shows exactly its planes, replacing any
 *   the attach put back from the kept view state, and the store says so. As
 *   the round-2 rule for the other terms (codex on #2445): a link's terms
 *   beat what the model was left with.
 * - Else, on a return, the kept planes (`keptPlanes`: `viewState.planes`,
 *   which rootAttachment#bindModel_ has already put back in the clipper) go
 *   into the store too, as a drag's settle writes them (writeDraggedPlanes):
 *   without it the model showed cut while the Section menu showed no cut,
 *   and a click on that axis added a second plane (codex on #2445, round 3).
 * - Else (a load with no `#cp:` term) nothing: the reset at the model change
 *   left none.
 *
 * The `#cp:` term is read, never written: it is already the link's.
 *
 * @param {object} viewer
 * @param {object|null} model the model shown (the store's)
 * @param {object} options
 * @param {object} options.location the page's, for the `#cp:` term
 * @param {Array<object>|null} [options.keptPlanes] a return's kept planes,
 *   null for a load
 */
export function applyCutPlaneTerms(viewer, model, {location, keptPlanes = null}) {
  const clipper = viewer?.clipper
  if (!model || !clipper) {
    return
  }
  const {setCutPlaneDirections, setIsCutPlaneActive} = useStore.getState()
  const linkPlanes = getPlanes(getHashParams(location, HASH_PREFIX_CUT_PLANE))
  if (linkPlanes.length > 0) {
    // Bound already, by useClipperBinding or the attach, in which case this
    // keeps the clipper; bound here if neither has run yet.
    clipper.setModel(model)
    clipper.deleteAllPlanes()
    const modelCenter = getModelCenter(model)
    for (const {direction, offset} of linkPlanes) {
      const {normal, modelCenterOffset} = getPlaneSceneInfo({modelCenter, direction, offset})
      clipper.createFromNormalAndCoplanarPoint(normal, modelCenterOffset, direction, offset)
    }
    clipper.setInteractionEnabled(true)
    setCutPlaneDirections(linkPlanes.map(({direction, offset}) => ({direction, offset})))
    setIsCutPlaneActive(true)
    return
  }
  if (!Array.isArray(keptPlanes) || keptPlanes.length === 0) {
    return
  }
  // The menu's planes only: a Q-shortcut plane (no direction) is cut in the
  // scene but was never in the store, so it is not put there now either.
  const offsets = getPlanesOffset(viewer, model) ?? {}
  const directions = keptPlanes
    .filter(({direction}) => AXIS_DIRECTIONS.includes(direction))
    .map(({direction, offset}) => ({direction, offset: offsets[direction] ?? offset}))
  setCutPlaneDirections(directions)
  setIsCutPlaneActive(directions.length > 0)
}


/** The menu's planes (getPlaneSceneInfo), the only ones a `#cp:` link holds. */
const AXIS_DIRECTIONS = ['x', 'y', 'z']


/**
 * Get the location of cut plane from the center of the model
 *
 * @param {object} viewer
 * @param {object} ifcModel
 * @return {object} {x: 0, y: 0, ...}
 */
export function getPlanesOffset(viewer, ifcModel) {
  const planes = viewer?.clipper?.planes ?? []

  if (planes.length > 0) {
    let planeNormal
    let planeAxisCenter
    let planeOffsetFromCenter
    const planesOffset = {}
    const modelCenter = getModelCenter(ifcModel)
    debug().log('cutPlaneActions#getPlanesOffset: modelCenter: ', modelCenter)

    planes.forEach((planeData) => {
      // Only the menu's axis planes have a `#cp:` form; a Q-shortcut plane
      // (MeshClipper#createPlaneAtCursor) has an arbitrary normal and no
      // direction, and would write a key per non-zero normal component.
      if (!AXIS_DIRECTIONS.includes(planeData.direction)) {
        return
      }
      const plane = planeData.plane
      const normal = plane.normal
      const constant = plane.constant

      for (const [key, value] of Object.entries(normal)) {
        if (value !== 0) {
          const planeOffsetFromModelBoundary = constant
          planeNormal = key
          planeAxisCenter = modelCenter[planeNormal]
          planeOffsetFromCenter = planeOffsetFromModelBoundary - planeAxisCenter
          // Scale-relative, not 3 fixed decimals: a millimetre part's
          // offsets all sit inside the old absolute quantum, so every
          // plane in a shared #cp: link snapped to the model centre.
          planesOffset[planeNormal] = roundCoordComponent(planeOffsetFromCenter)
        }
      }
    })
    return planesOffset
  }
  return undefined
}


/**
 * Write the menu planes' current offsets into the `#cp:` permalink and the
 * store, after a drag (`useClipperBinding`'s debounced `onPlaneMoved`).
 *
 * @param {object} viewer
 * @param {object} model
 */
export function writeDraggedPlanes(viewer, model) {
  // The binding's effect flushes a pending write when the model changes (review
  // of #2171): by then the planes and link belong to the next model.
  if (useStore.getState().model !== model) {
    return
  }
  const offsets = getPlanesOffset(viewer, model)
  if (!offsets || Object.keys(offsets).length === 0) {
    return
  }
  const {cutPlanes, setCutPlaneDirections, isPlaneInUrl} = useStore.getState()
  // In place, not as a new history entry: a drag settle is a value streaming
  // into the link, like the live camera's (Share/viewLink.js), so Back
  // shouldn't step through each one, and a `hashchange`/`popstate` would
  // re-run every location effect for it (utils/location.js#replaceHashParams).
  // Turning a plane on or off (`togglePlane`) stays a history entry. The link
  // only while the Share dialog's switch is on; the store always, since
  // togglePlane rebuilds the other planes from its offsets.
  if (isPlaneInUrl) {
    replaceHashParams(window.location, HASH_PREFIX_CUT_PLANE, offsets, true)
  }
  setCutPlaneDirections(cutPlanes.map((cutPlane) =>
    (cutPlane.direction in offsets ? {...cutPlane, offset: offsets[cutPlane.direction]} : cutPlane)))
}


/**
 * Add plane normal and the offset to the hash state
 *
 * @param {object} viewer
 * @param {object} ifcModel
 */
export function addPlanesToHashState(viewer, ifcModel) {
  const planes = viewer?.clipper?.planes ?? []
  if (planes.length > 0) {
    const planeInfo = getPlanesOffset(viewer, ifcModel)
    debug().log('cutPlaneActions#addPlaneLocationToUrl: planeInfo: ', planeInfo)
    addHashParams(window.location, HASH_PREFIX_CUT_PLANE, planeInfo, true)
  }
}


/**
 * Get offset info of x, y, z from plane hash string
 *
 * @param {string} planeHash
 * @return {Array}
 */
export function getPlanes(planeHash) {
  if (!planeHash) {
    return []
  }
  const parts = planeHash.split(':')
  if (parts[0] !== HASH_PREFIX_CUT_PLANE || !parts[1]) {
    return []
  }
  const planeObjectParams = getObjectParams(planeHash)
  debug().log('cutPlaneActions#getPlanes: planeObjectParams: ', planeObjectParams)
  const planes = []
  Object.entries(planeObjectParams).forEach((entry) => {
    const [key, value] = entry
    const removableParamKeys = []
    if (isNumeric(key)) {
      removableParamKeys.push(key)
    } else {
      planes.push({
        direction: key,
        // parseFloat, not floatStrTrim: re-rounding on read would undo
        // the write-side precision from getPlanesOffset.
        offset: parseFloat(value),
      })
    }
    if (removableParamKeys.length) {
      removeParams(HASH_PREFIX_CUT_PLANE, removableParamKeys)
    }
  })
  debug().log('cutPlaneActions#getPlanes: planes: ', planes)
  return planes
}


/** Removes cut plane params from hash state */
export function removePlanesFromHashState() {
  removeParams(HASH_PREFIX_CUT_PLANE)
}


/**
 * Get plane information (normal, model center offset)
 *
 * @param {Vector3} modelCenter
 * @param {string} direction
 * @param {number} offset
 * @return {object}
 */
export function getPlaneSceneInfo({modelCenter, direction, offset = 0}) {
  let normal
  let planeOffsetX = 0
  let planeOffsetY = 0
  let planeOffsetZ = 0
  // Coerce to finite without rounding. This is scene placement rather
  // than serialization, so quantizing here would re-apply the absolute
  // step that getPlanesOffset and getPlanes just stopped applying, and
  // a millimetre part's planes would still land on the centre.
  const parsedOffset = typeof offset === 'string' ? parseFloat(offset) : offset
  const finiteOffset = Number.isFinite(parsedOffset) ? parsedOffset : 0

  switch (direction) {
    case 'x':
      normal = new Vector3(-1, 0, 0)
      planeOffsetX = finiteOffset
      break
    case 'y':
      normal = new Vector3(0, -1, 0)
      planeOffsetY = finiteOffset
      break
    case 'z':
      normal = new Vector3(0, 0, -1)
      planeOffsetZ = finiteOffset
      break
    default:
      normal = new Vector3(0, 1, 0)
      break
  }

  const modelCenterOffset =
        new Vector3(
          modelCenter.x + planeOffsetX,
          modelCenter.y + planeOffsetY,
          modelCenter.z + planeOffsetZ)
  return {normal, modelCenterOffset}
}
