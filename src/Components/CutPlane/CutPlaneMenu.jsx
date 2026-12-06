import React, {ReactElement, useEffect, useState} from 'react'
import {createPortal} from 'react-dom'
import {Vector3, Box3} from 'three'
import {Menu, MenuItem, MenuList, SvgIcon, Typography} from '@mui/material'
import useStore from '../../store/useStore'
import {createLiveTerm} from '../Share/viewLink'
import debug from '../../utils/debug'
import {addHashParams, getHashParams, getObjectParams, removeParams, replaceHashParams} from '../../utils/location'
import {roundCoordComponent} from '../../utils/math'
import {isNumeric} from '../../utils/strings'
import {TooltipIconButton} from '../Buttons'
import {HASH_PREFIX_CUT_PLANE} from './hashState'
import {Close as CloseIcon, CropOutlined as CropOutlinedIcon} from '@mui/icons-material'
import ElevationIcon from '../../assets/icons/Elevation.svg'
import PlanIcon from '../../assets/icons/Plan.svg'
import SectionIcon from '../../assets/icons/Section.svg'
import {remountKeyOf} from '../remountKey'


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
 * Menu of three cut planes for the model
 *
 * Two hosts, one component, so its effects (the clipper bound to the model,
 * a dragged plane written to the `#cp:` link) run exactly once either way:
 * - The old shell (ElementsControl): the Section button and its Menu.
 * - The new shell (`isHosted`, Containers/Shell/ViewTools.jsx; design/new/
 *   interface-shell.md Slice 4): no button. Mounted for as long as the old
 *   shell mounts this, and the same rows are drawn into `hostEl`, the Cut
 *   card's body (a phone's sheet), as a MenuList, while it is open. A pick
 *   leaves the card open, so several planes can be set.
 *
 * @property {boolean} [isHosted] Drawn by the new shell, without a button
 * @property {HTMLElement|null} [hostEl] Where the new shell wants the rows
 *   now; null while its Cut card is closed
 * @return {ReactElement}
 */
export default function CutPlaneMenu({isHosted = false, hostEl = null}) {
  const model = useStore((state) => state.model)
  const viewer = useStore((state) => state.viewer)
  const cutPlanes = useStore((state) => state.cutPlanes)
  const addCutPlaneDirection = useStore((state) => state.addCutPlaneDirection)
  const removeCutPlaneDirection = useStore((state) => state.removeCutPlaneDirection)
  const setLevelInstance = useStore((state) => state.setLevelInstance)
  const setCutPlaneDirections = useStore((state) => state.setCutPlaneDirections)

  const isCutPlaneActive = useStore((state) => state.isCutPlaneActive)
  const setIsCutPlaneActive = useStore((state) => state.setIsCutPlaneActive)

  const [anchorEl, setAnchorEl] = useState(null)

  const isMenuVisible = Boolean(anchorEl)

  debug().log('CutPlaneMenu: cutPlanes: ', cutPlanes)

  const handleClose = () => {
    setAnchorEl(null)
  }

  // Bind the clipper to the current model. The clipper builds a fresh
  // per-model `MeshClipper` (any mesh format — IFC, GLB, …). setModel is
  // synchronous — the planeHash effect below runs in the same render
  // cycle and sees the bound clipper.
  //
  // Capture the plugin instance in `clipper` so the cleanup can call
  // `setModel(null)` even after a viewer swap has replaced
  // `viewer.clipper`. Without this capture, the cleanup throws
  // `TypeError: Cannot read properties of null (reading 'setModel')`
  // during a viewer swap (theme change, model reload), which leaves the
  // LoadingBackdrop stuck and blocks subsequent clicks. The plugin
  // instance itself remains alive via the closure.
  //
  // The cleanup lets go only of the model it bound: the end of a load or a
  // return (CadView#applyViewTerms → applyCutPlaneTerms) may have bound the
  // next model and put its `#cp:` planes up before this effect's cleanup for
  // the last one runs, and a `setModel(null)` then would take them down.
  // `setModel` of the model already bound keeps its planes (Clipper#setModel).
  useEffect(() => {
    const clipper = viewer?.clipper
    if (model && clipper && typeof clipper.setModel === 'function') {
      clipper.setModel(model)
      return () => {
        if (clipper.model === model) {
          clipper.setModel(null)
        }
      }
    }
    return undefined
  }, [model, viewer])

  // A dragged plane goes into the permalink (owner on #2171: a link kept
  // which planes were on but not where, so a new tab replayed every cut at
  // the model centre), and into the store, whose offsets togglePlane
  // rebuilds the other planes from. It is the cut planes' term of the live
  // view link (Share/viewLink.js): a drag is the user's own change, and a
  // stream of moves, written once it settles, in place (writeDraggedPlanes).
  useEffect(() => {
    const clipper = viewer?.clipper
    if (!model || !clipper) {
      return undefined
    }
    const term = createLiveTerm({write: () => writeDraggedPlanes(viewer, model)})
    clipper.onPlaneMoved = term.start
    return () => {
      // A drag's last move still lands in the link if the menu goes first.
      term.flush()
      term.dispose()
      if (clipper.onPlaneMoved === term.start) {
        clipper.onPlaneMoved = null
      }
    }
  }, [model, viewer])

  // A link's `#cp:` planes are not put up here: CadView's one view-terms step
  // does it at the end of a load and of a return (applyCutPlaneTerms, below),
  // after the attach, so a return's kept planes and a link's are decided in
  // one place (codex on #2445, round 3).

  const togglePlane = ({direction, offset = 0}) => {
    if (setLevelInstance) {
      setLevelInstance(null)
    }
    const modelCenter = getModelCenter(model)
    setAnchorEl(null)
    const {normal, modelCenterOffset} = getPlaneSceneInfo({modelCenter, direction, offset})
    debug().log('CutPlaneMenu#togglePlane: normal: ', normal)
    debug().log('CutPlaneMenu#togglePlane: modelCenterOffset: ', modelCenterOffset)

    if (cutPlanes.findIndex((cutPlane) => cutPlane.direction === direction) > -1) {
      debug().log('CutPlaneMenu#togglePlane: found: ', true)
      removeParams(HASH_PREFIX_CUT_PLANE, [direction])
      removeCutPlaneDirection(direction)
      viewer.clipper.deleteAllPlanes()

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

      if (restCutPlanes.length === 0) {
        setIsCutPlaneActive(false)
        viewer.clipper.setInteractionEnabled(false)
      } else {
        viewer.clipper.setInteractionEnabled(true)
      }
    } else {
      debug().log('CutPlaneMenu#togglePlane: found: ', false)
      // Its own history step, unlike a drag. Not while the Share dialog's
      // "Cut planes" switch is off: that would put back what it removed.
      if (useStore.getState().isPlaneInUrl) {
        addHashParams(window.location, HASH_PREFIX_CUT_PLANE, {[direction]: offset}, true)
      }
      addCutPlaneDirection({direction, offset})
      viewer.clipper.createFromNormalAndCoplanarPoint(normal, modelCenterOffset, direction, offset)
      viewer.clipper.setInteractionEnabled(true)
      setIsCutPlaneActive(true)
    }
  }

  const isSelected = (direction) => {
    return cutPlanes.findIndex((cutPlane) => cutPlane.direction === direction) > -1
  }

  // An array, not a Fragment: MUI's Menu doesn't take a Fragment child.
  const items = [
    <MenuItem
      key='y'
      onClick={() => togglePlane({direction: 'y'})}
      selected={isSelected('y')}
      aria-checked={isSelected('y') ? 'true' : 'false'}
      data-testid='menu-item-plan'
    >
      <SvgIcon><PlanIcon className='icon-share'/></SvgIcon>
      <Typography>Plan</Typography>
    </MenuItem>,
    <MenuItem
      key='x'
      onClick={() => togglePlane({direction: 'x'})}
      selected={isSelected('x')}
      aria-checked={isSelected('x') ? 'true' : 'false'}
      data-testid='menu-item-section'
    >
      <SvgIcon><SectionIcon className='icon-share'/></SvgIcon>
      <Typography>Section</Typography>
    </MenuItem>,
    <MenuItem
      key='z'
      onClick={() => togglePlane({direction: 'z'})}
      selected={isSelected('z')}
      aria-checked={isSelected('z') ? 'true' : 'false'}
      data-testid='menu-item-elevation'
    >
      <SvgIcon><ElevationIcon className='icon-share'/></SvgIcon>
      <Typography>Elevation</Typography>
    </MenuItem>,
    <MenuItem
      key='clear'
      onClick={() => {
        setAnchorEl(null)
        resetState(viewer, setCutPlaneDirections, setIsCutPlaneActive)
      }}
      data-testid='menu-item-clear-all'
    >
      <CloseIcon className='icon-share'/>
      <Typography>Clear all</Typography>
    </MenuItem>,
  ]

  if (isHosted) {
    // Keyed per model as the Menu below is, so no row keeps an earlier
    // model's closures.
    return hostEl ?
      createPortal(
        <MenuList key={remountKeyOf(model)} aria-label='Cut planes' data-testid='menu-cut-plane'>
          {items}
        </MenuList>,
        hostEl) :
      null
  }

  return (
    <>
      <TooltipIconButton
        title='Section'
        icon={<CropOutlinedIcon className='icon-share'/>}
        onClick={(event) => setAnchorEl(event.currentTarget)}
        selected={anchorEl !== null || !!cutPlanes.length || isCutPlaneActive}
        variant='control'
        placement='top'
        dataTestId='control-button-cut-plane'
      />
      {/* One Menu per model (remountKey.js): MUI keeps a mounted Menu's first
          render's closures (`onClose` among them), and with them this
          render's `model`, so under one viewer for the page the first model
          shown stayed reachable (open-t200 slice 2d). The Menu alone, not
          the component, whose effects own the permalink's planes. */}
      <Menu
        key={remountKeyOf(model)}
        elevation={1}
        id='basic-menu'
        anchorEl={anchorEl}
        open={isMenuVisible}
        onClose={handleClose}
        anchorOrigin={{vertical: 'top', horizontal: 'center'}}
        transformOrigin={{vertical: 'bottom', horizontal: 'center'}}
        data-testid='menu-cut-plane'
      >
        {items}
      </Menu>
    </>
  )
}


/**
 * "Clear all": the planes leave the scene, the store and the `cp:` hash term.
 *
 * @param {object} viewer
 * @param {Function} setCutPlaneDirections
 * @param {Function} setIsCutPlaneActive
 */
export function resetState(viewer, setCutPlaneDirections, setIsCutPlaneActive) {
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
    // Bound already, by the menu's effect or the attach, in which case this
    // keeps the clipper; bound here when the menu is not mounted.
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
    debug().log('CutPlaneMenu#getPlanesOffset: modelCenter: ', modelCenter)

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
 * store, after a drag (CutPlaneMenu's debounced `onPlaneMoved`).
 *
 * @param {object} viewer
 * @param {object} model
 */
export function writeDraggedPlanes(viewer, model) {
  // The menu's effect flushes a pending write when the model changes (review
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
  // Turning a plane on or off (togglePlane) stays a history entry. The link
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
    debug().log('CutPlaneMenu#addPlaneLocationToUrl: planeInfo: ', planeInfo)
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
  debug().log('CutPlaneMenu#getPlanes: planeObjectParams: ', planeObjectParams)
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
  debug().log('CutPlaneMenu#getPlanes: planes: ', planes)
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
