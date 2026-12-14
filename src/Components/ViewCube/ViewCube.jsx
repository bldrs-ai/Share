import React, {ReactElement, useEffect, useRef, useState} from 'react'
import {
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  Quaternion,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import Box from '@mui/material/Box'
import Divider from '@mui/material/Divider'
import IconButton from '@mui/material/IconButton'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Tooltip from '@mui/material/Tooltip'
import {useTheme} from '@mui/material/styles'
import {
  Close as CloseIcon,
  Home as HomeIcon,
  KeyboardArrowDown as TiltDownIcon,
  KeyboardArrowUp as TiltUpIcon,
  RotateLeft as RotateLeftIcon,
  RotateRight as RotateRightIcon,
} from '@mui/icons-material'
import useExistInFeature from '../../hooks/useExistInFeature'
import {noteUserCameraMove} from '../Camera/liveCameraLink'
import {useIsMobile} from '../Hooks'
import {chatWidthOf} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import useAppsRail from '../Apps/useAppsRail'
import {ROW_PITCH} from '../../Containers/layoutConstants'
import {appsMode, appsViewCubeInset} from '../../Containers/Shell/appsState'
import {chatViewCubeInset} from '../../Containers/Shell/chatState'
import {SHELL_MOTION_MS, appsDrawerWidthOf, sessionsDrawerWidthOf} from '../../Containers/Shell/shellLayout'
import useShell2 from '../../Containers/Shell/useShell2'
import {WIDGET_SIZE_PX, viewCubePlacement} from './viewCubePlacement'
import debug from '../../utils/debug'
import {noteUserCamera} from '../../viewer/three/renderDemand'


/**
 * ViewCube is an Autodesk-style navigation gizmo rendered in a corner of the
 * viewer.  It shows a chamfered, labeled cube whose orientation mirrors the
 * main camera.  Clicking a face, chamfered edge, or corner snaps the main
 * camera to that standard view and fits the model to frame; hovering a region
 * highlights it (edges/corners in the bldrs green).  Dragging the cube orbits
 * the view freely, and a ring of arrows orbits in fixed steps with a home
 * button.
 *
 * The cube is drawn in its own tiny Three.js scene (independent of the main
 * viewer): 6 face quads, 12 edge bevels and 8 corner triangles, each a
 * pickable sub-mesh carrying its own view direction.  The main camera and its
 * camera-controls instance are reached through `viewer.context` (ThreeContext,
 * the same seam CameraControl.jsx and MeshClipper use), never the legacy
 * `viewer.IFC.context` it wraps.
 *
 * Every cube-driven camera move (snap, drag, ring buttons, menu) clears the
 * `#c:` camera permalink first, as CameraControl does for moves made on the
 * main canvas. Otherwise the URL would keep the old pose.
 *
 * @return {ReactElement}
 */
export default function ViewCube() {
  const viewer = useStore((state) => state.viewer)
  const model = useStore((state) => state.model)
  const setIsViewCubeVisible = useStore((state) => state.setIsViewCubeVisible)
  // Right-drawer state so the widget can sit clear of any open drawer.
  const isNotesVisible = useStore((state) => state.isNotesVisible)
  const isPropertiesVisible = useStore((state) => state.isPropertiesVisible)
  const isBotVisible = useStore((state) => state.isBotVisible)
  const isBotEnabled = useExistInFeature('assist')
  const isAppsVisible = useStore((state) => state.isAppsVisible)
  const rightDrawerWidth = useStore((state) => state.rightDrawerWidth)
  const appsDrawerWidth = useStore((state) => state.appsDrawerWidth)
  const isShell2 = useShell2()
  // The new shell's Apps drawer is resizable (interface-shell.md "Follow-up
  // I"), so its share is its real width, not the old drawer's.
  const shell2AppsInset = useStore((state) => appsViewCubeInset(appsMode(state, false), appsDrawerWidthOf(state)))
  const {isVisible: isAppsRailVisible} = useAppsRail()
  // The new shell's open view menu (the Cut or Display card, a phone's
  // sheet), measured where it is drawn (Containers/Shell/viewMenuEdge.js);
  // always null in the old shell, whose Display popover is unchanged.
  const viewMenuEdge = useStore((state) => (isShell2 ? state.viewMenuEdge : null))
  const theme = useTheme()
  // On mobile the drawers are bottom sheets, so they don't push the widget aside.
  const isMobile = useIsMobile()
  // The new shell's chat, on the left (Follow-up AI, #2597): how far in a
  // left-anchored cube moves to clear it; always 0 in the old shell.
  const chatLeftInset = useStore((state) => (isShell2 ? chatViewCubeInset({
    isOpen: isBotEnabled && state.isBotVisible,
    isMobile,
    isPinned: state.isChatPinned,
    isFullScene: state.isChatFullScene,
    chatWidth: chatWidthOf(state),
    sessionsWidth: state.isSessionsDrawerOpen ? sessionsDrawerWidthOf(state) : 0,
  }) : 0))

  // Which corner the widget sits in, chosen via right-click; persisted locally.
  const [position, setPosition] = useState(readStoredPosition)
  // Cursor anchor for the right-click position menu ({top, left} or null).
  const [menuAnchor, setMenuAnchor] = useState(null)

  const mountRef = useRef(null)
  // Live handles so the ring buttons and fit calls can reach the viewer.
  const controlsRef = useRef(null)
  const contextRef = useRef(null)
  // Read at click time, so a snap always frames the model currently loaded.
  const modelRef = useRef(model)
  modelRef.current = model

  useEffect(() => {
    const context = viewer?.context
    const cameraControls = context?.getCameraControls?.()
    if (!cameraControls) {
      return undefined
    }
    const mount = mountRef.current
    if (!mount) {
      return undefined
    }

    controlsRef.current = cameraControls
    contextRef.current = context

    // --- Mini scene: a fixed orthographic camera looking at a rotating cube ---
    const scene = new Scene()
    const halfExtent = 0.9
    const camera = new OrthographicCamera(
      -halfExtent, halfExtent, halfExtent, -halfExtent, NEAR_PLANE, FAR_PLANE)
    camera.position.set(0, 0, 10)
    camera.lookAt(0, 0, 0)

    const renderer = new WebGLRenderer({alpha: true, antialias: true})
    renderer.setPixelRatio(window.devicePixelRatio)
    renderer.setSize(CUBE_SIZE_PX, CUBE_SIZE_PX)
    mount.appendChild(renderer.domElement)

    const {group, regions, dispose: disposeCube} = createViewCube()
    scene.add(group)

    // --- Keep the cube oriented to match what the main camera sees ---
    // The loop runs every frame but only draws when the orientation or the
    // hover highlight changed, so an idle viewer costs a quaternion compare
    // rather than a second WebGL draw per frame.
    let frameId = 0
    let isDirty = true
    const lastQuaternion = new Quaternion()
    const renderLoop = () => {
      const active = context.getCamera()
      if (active && !active.quaternion.equals(lastQuaternion)) {
        lastQuaternion.copy(active.quaternion)
        // Rotating the cube by the inverse of the camera rotation reproduces the
        // model's on-screen orientation inside the gizmo.
        group.quaternion.copy(active.quaternion).invert()
        isDirty = true
      }
      if (isDirty) {
        renderer.render(scene, camera)
        isDirty = false
      }
      frameId = requestAnimationFrame(renderLoop)
    }
    renderLoop()

    // --- Pointer handling: click a region to snap, drag to orbit freely,
    // hover to highlight the region under the cursor. ---
    const raycaster = new Raycaster()
    const pointer = new Vector2()
    let isPointerDown = false
    let isDragging = false
    let lastX = 0
    let lastY = 0
    let hoveredMesh = null

    const raycastFromPointer = (event) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = (((event.clientX - rect.left) / rect.width) * 2) - 1
      pointer.y = (-((event.clientY - rect.top) / rect.height) * 2) + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(regions, false)
      return hits.length > 0 ? hits[0] : null
    }

    // Highlight the region under the cursor in the bldrs green.  Faces get a
    // translucent wash (so the label stays legible); edges/corners stay solid.
    const setHover = (mesh) => {
      if (mesh === hoveredMesh) {
        return
      }
      if (hoveredMesh) {
        const prev = hoveredMesh.material
        prev.color.setHex(hoveredMesh.userData.baseColor)
        prev.opacity = 1
        prev.transparent = false
        prev.needsUpdate = true
      }
      if (mesh) {
        const mat = mesh.material
        mat.color.setHex(BLDRS_GREEN_HEX)
        if (mesh.userData.kind === 'face') {
          mat.opacity = FACE_HOVER_OPACITY
          mat.transparent = true
          mat.needsUpdate = true
        }
      }
      hoveredMesh = mesh
      isDirty = true
    }

    const snapFromPointer = (event) => {
      const hit = raycastFromPointer(event)
      if (!hit) {
        return
      }
      const direction = hit.object.userData.dir
      noteUserCameraMove(cameraControls)
      snapToDirection(cameraControls, direction)
      fitModelToFrame()
      debug().log('ViewCube: snap to', hit.object.userData.kind, direction)
    }

    const onPointerDown = (event) => {
      if (event.button !== 0) {
        return // Let right/middle click through to the context menu.
      }
      // The user has the camera from here, before the drag or snap queues a
      // move, so a load's camera follow can't refit in between (renderDemand.js).
      noteUserCamera(cameraControls)
      isPointerDown = true
      isDragging = false
      lastX = event.clientX
      lastY = event.clientY
      renderer.domElement.setPointerCapture(event.pointerId)
    }
    const onPointerMove = (event) => {
      if (!isPointerDown) {
        const hit = raycastFromPointer(event)
        setHover(hit ? hit.object : null)
        return
      }
      const dx = event.clientX - lastX
      const dy = event.clientY - lastY
      if (!isDragging && (Math.abs(dx) + Math.abs(dy)) < DRAG_THRESHOLD_PX) {
        return
      }
      if (!isDragging) {
        // The user's own move: the `#c:` link follows the camera from here
        // (Camera/liveCameraLink.js). Not at pointerdown, which may be a
        // click that hits no face and moves nothing.
        noteUserCameraMove(cameraControls)
      }
      isDragging = true
      setHover(null) // Clear the highlight while dragging.
      lastX = event.clientX
      lastY = event.clientY
      const {azimuth, polar} = dragRotation(dx, dy, ROTATE_SENSITIVITY)
      cameraControls.rotate(azimuth, polar, false)
    }
    const onPointerUp = (event) => {
      if (isPointerDown && renderer.domElement.hasPointerCapture(event.pointerId)) {
        renderer.domElement.releasePointerCapture(event.pointerId)
      }
      if (isPointerDown && !isDragging) {
        // A click (not a drag): snap to the picked view.
        snapFromPointer(event)
      }
      isPointerDown = false
      isDragging = false
    }
    const onPointerLeave = () => setHover(null)
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerup', onPointerUp)
    renderer.domElement.addEventListener('pointerleave', onPointerLeave)
    renderer.domElement.style.cursor = 'grab'
    renderer.domElement.style.touchAction = 'none'

    return () => {
      cancelAnimationFrame(frameId)
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave)
      controlsRef.current = null
      contextRef.current = null
      disposeCube()
      renderer.dispose()
      // dispose() frees Three's GPU resources but not the WebGL context
      // itself. Without this, each hide/show leaves a context behind until
      // the browser's context cap evicts the oldest one, which can be the
      // main viewer's (same reason as Containers/viewer.js teardown).
      renderer.forceContextLoss()
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement)
      }
    }
  }, [viewer])

  /**
   * Fit the loaded model to the frame, preserving the view direction.  Safe to
   * call straight after `snapToDirection`: camera-controls' fitToSphere only
   * dollies/moves toward the *end* of the in-flight rotation, so the snap's
   * direction survives the fit.
   *
   * Frames the loaded model explicitly, and before a load has put one in the
   * store, the viewer's session root (the no-argument fit's target since
   * layering.md §7 "2a"; it used to be the scene's last child, which could
   * be a light target or clipping helper appended after the model, #1561).
   */
  const fitModelToFrame = () => {
    contextRef.current?.fitModelToFrame?.(modelRef.current ?? null)
  }

  /**
   * Orbit the main camera by a relative step, guarding against an unmounted
   * viewer.
   *
   * @param {number} deltaAzimuthRad Azimuth delta in radians
   * @param {number} deltaPolarRad Polar delta in radians
   */
  const orbit = (deltaAzimuthRad, deltaPolarRad) => {
    if (controlsRef.current) {
      noteUserCamera(controlsRef.current)
      noteUserCameraMove(controlsRef.current)
      controlsRef.current.rotate(deltaAzimuthRad, deltaPolarRad, true)
    }
  }

  /**
   * Snap the main camera to look from `direction` and fit the model.
   *
   * @param {Vector3} direction Unit direction to place the camera along
   */
  const snapView = (direction) => {
    if (controlsRef.current) {
      noteUserCamera(controlsRef.current)
      noteUserCameraMove(controlsRef.current)
      snapToDirection(controlsRef.current, direction.clone())
      fitModelToFrame()
    }
  }

  /** Snap to a front-right-top isometric "home" view and fit the model. */
  const goHome = () => {
    snapView(ISO_DIRECTION)
  }

  /**
   * Open the views/position menu at the cursor (right-click on the cube).
   *
   * @param {object} event The context-menu event
   */
  const openMenu = (event) => {
    event.preventDefault()
    setMenuAnchor({top: event.clientY, left: event.clientX})
  }

  /**
   * Keyboard access to the cube. Its face snaps are otherwise pointer-only
   * (raycast picks on a canvas), so Enter, Space or the context-menu key open
   * the same menu, anchored on the cube. The menu lists every face view as a
   * labelled item.
   *
   * @param {object} event The keydown event
   */
  const onCubeKeyDown = (event) => {
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'ContextMenu') {
      return
    }
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    setMenuAnchor({top: rect.top + (rect.height / 2), left: rect.left + (rect.width / 2)})
  }

  /**
   * Assistive-technology activation. A screen reader's double-tap (or its
   * activate command) synthesizes a `click` with no key event, so keydown
   * alone misses it. Pointer clicks also land here, but they already
   * snapped via the canvas's pointerup. `detail` (the click count) is 0 only
   * for synthesized activations, so only those open the menu.
   *
   * @param {object} event The click event
   */
  const onCubeClick = (event) => {
    if (event.detail !== 0) {
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    setMenuAnchor({top: rect.top + (rect.height / 2), left: rect.left + (rect.width / 2)})
  }

  /**
   * Snap to a standard face view picked from the menu.
   *
   * @param {Vector3} direction Unit direction of the face
   */
  const chooseView = (direction) => {
    setMenuAnchor(null)
    snapView(direction)
  }

  /**
   * Move the widget to the chosen corner and remember the choice.
   *
   * @param {string} pos One of the POSITION_OPTIONS keys
   */
  const choosePosition = (pos) => {
    setPosition(pos)
    storePosition(pos)
    setMenuAnchor(null)
  }

  // Sit clear of any open right-side drawer (Notes, Apps).  On mobile the
  // drawers are bottom sheets, so only the base margin applies.
  // The right drawer is shared by Notes, Properties and Bot; this is the same
  // visibility predicate as NotesAndPropertiesDrawer's isDrawerVisible.
  // Under the new shell the chat is on the left (interface-shell.md §2.6),
  // so it is not a right-hand drawer there: a left-anchored cube clears it
  // instead (`chatLeftInset`; Follow-up AI, #2597).
  const isRightDrawerVisible = isNotesVisible || isPropertiesVisible || (isBotEnabled && isBotVisible && !isShell2)
  const drawerInset =
    (isRightDrawerVisible ? rightDrawerWidth : 0) +
    (isShell2 ? shell2AppsInset : (isAppsVisible ? appsDrawerWidth : 0)) +
    // The workspace Apps bar (#1993) is a ROW_PITCH column on the right
    // border; this widget is positioned against the full-width viewer
    // container at zIndex 100, so without this it covers the bar's cells.
    (isAppsRailVisible ? ROW_PITCH : 0)
  // One rule for the drawers and the open view menu (viewCubePlacement.js).
  const placement = viewCubePlacement({
    position,
    isMobile,
    drawerInset,
    menuEdge: viewMenuEdge,
    viewportHeight: window.innerHeight,
    leftInset: chatLeftInset,
  })
  // The new shell moves it as its card and drawers move (interface-shell.md
  // §3.2: SHELL_MOTION_MS on the theme's easeInOut, none under reduced
  // motion); the old shell keeps its own slide.
  const motionSx = isShell2 ? {
    'transition': theme.transitions.create(['left', 'right', 'bottom'], {
      duration: SHELL_MOTION_MS,
      easing: theme.transitions.easing.easeInOut,
    }),
    '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
  } : {transition: 'right 0.2s ease'}

  return (
    <Box
      sx={{
        'position': 'absolute',
        ...anchorSx(position, placement),
        'width': `${WIDGET_SIZE_PX}px`,
        'height': `${WIDGET_SIZE_PX}px`,
        'display': 'grid',
        'gridTemplateColumns': '1fr auto 1fr',
        'gridTemplateRows': '1fr auto 1fr',
        'placeItems': 'center',
        'zIndex': 100,
        'pointerEvents': 'none',
        ...motionSx,
        // No room beside the open view menu (a phone's full-height sheet):
        // hidden, which also takes its buttons out of the tab order.
        'visibility': placement.isHidden ? 'hidden' : 'visible',
        '& > *': {pointerEvents: 'auto'},
      }}
      data-testid='view-cube'
    >
      <RingButton
        title='Close view cube'
        onClick={() => setIsViewCubeVisible(false)}
        icon={<CloseIcon/>}
        sx={{gridColumn: 3, gridRow: 1}}
      />
      <RingButton
        title='Rotate up'
        onClick={() => orbit(0, -TILT_STEP_RAD)}
        icon={<TiltUpIcon/>}
        sx={{gridColumn: 2, gridRow: 1}}
      />
      <RingButton
        title='Rotate left'
        onClick={() => orbit(-ORBIT_STEP_RAD, 0)}
        icon={<RotateLeftIcon/>}
        sx={{gridColumn: 1, gridRow: 2}}
      />
      <Box
        ref={mountRef}
        onContextMenu={openMenu}
        onKeyDown={onCubeKeyDown}
        onClick={onCubeClick}
        tabIndex={0}
        role='button'
        aria-label='View cube. Press Enter for standard views'
        aria-haspopup='menu'
        data-testid='view-cube-canvas'
        sx={{gridColumn: 2, gridRow: 2, lineHeight: 0}}
      />
      <RingButton
        title='Rotate right'
        onClick={() => orbit(ORBIT_STEP_RAD, 0)}
        icon={<RotateRightIcon/>}
        sx={{gridColumn: 3, gridRow: 2}}
      />
      <RingButton
        title='Rotate down'
        onClick={() => orbit(0, TILT_STEP_RAD)}
        icon={<TiltDownIcon/>}
        sx={{gridColumn: 2, gridRow: 3}}
      />
      <RingButton
        title='Home (isometric)'
        onClick={goHome}
        icon={<HomeIcon/>}
        sx={{gridColumn: 3, gridRow: 3}}
      />
      <Menu
        open={Boolean(menuAnchor)}
        onClose={() => setMenuAnchor(null)}
        anchorReference='anchorPosition'
        anchorPosition={menuAnchor || undefined}
        // 'menu' (not the default 'selectedMenu') so keyboard focus lands on
        // the first view rather than on the currently selected position.
        variant='menu'
      >
        {STANDARD_VIEWS.map(({label, direction}) => (
          <MenuItem key={label} onClick={() => chooseView(direction)}>
            {label}
          </MenuItem>
        ))}
        <Divider/>
        {POSITION_OPTIONS.map(({key, label}) => (
          <MenuItem
            key={key}
            selected={key === position}
            onClick={() => choosePosition(key)}
          >
            {label}
          </MenuItem>
        ))}
      </Menu>
    </Box>
  )
}


/**
 * A compact icon button used for the ring of orbit controls around the cube.
 *
 * @property {string} title Tooltip + aria label
 * @property {Function} onClick Callback
 * @property {ReactElement} icon Icon element
 * @property {object} sx Grid placement styles
 * @return {ReactElement}
 */
function RingButton({title, onClick, icon, sx}) {
  return (
    <Tooltip title={title} placement='left'>
      <IconButton
        onClick={onClick}
        size='small'
        aria-label={title}
        sx={sx}
      >
        {icon}
      </IconButton>
    </Tooltip>
  )
}


/**
 * Snap the main camera to look from `direction`, keeping the current target and
 * distance.  Converts the direction to the camera-controls (azimuth, polar)
 * spherical angles and animates there.
 *
 * @param {object} cameraControls camera-controls instance from the viewer
 * @param {Vector3} direction Unit direction to place the camera along
 */
export function snapToDirection(cameraControls, direction) {
  if (!cameraControls) {
    return
  }
  const clampedY = Math.min(1, Math.max(-1, direction.y))
  let polar = Math.acos(clampedY)
  // Nudge off the exact poles so azimuth stays well-defined for top/bottom.
  polar = Math.min(Math.PI - POLAR_EPS, Math.max(POLAR_EPS, polar))
  const azimuth = Math.atan2(direction.x, direction.z)
  cameraControls.rotateTo(azimuth, polar, true)
}


/**
 * Convert a pointer drag delta (in pixels) into a relative camera-controls
 * rotation.  Horizontal drag maps to azimuth, vertical drag to polar; both are
 * negated so the model appears to follow the cursor.
 *
 * @param {number} dx Horizontal pixels moved
 * @param {number} dy Vertical pixels moved
 * @param {number} sensitivity Radians per pixel
 * @return {{azimuth: number, polar: number}} Relative rotation in radians
 */
export function dragRotation(dx, dy, sensitivity) {
  return {azimuth: -dx * sensitivity, polar: -dy * sensitivity}
}


/**
 * Build the chamfered ViewCube as a group of pickable sub-meshes: 6 labeled
 * face quads, 12 edge bevels and 8 corner triangles.  Each mesh carries its
 * view direction and highlight base color in userData.
 *
 * @return {{group: Group, regions: Array<Mesh>, dispose: Function}}
 */
export function createViewCube() {
  const group = new Group()
  const regions = []
  const disposables = []
  const H = CUBE_HALF
  const S = FACE_HALF
  const vec = (x, y, z) => new Vector3(x, y, z)

  const addRegion = (geometry, material, dir, kind, baseColor) => {
    const mesh = new Mesh(geometry, material)
    mesh.userData = {dir, kind, baseColor}
    group.add(mesh)
    regions.push(mesh)
    disposables.push(geometry, material)
  }

  // Faces: an inset quad on each of the 6 outer planes, carrying its label.
  CUBE_FACES.forEach(({n, u, v, label}) => {
    const nn = vec(...n)
    const uu = vec(...u)
    const vv = vec(...v)
    const center = nn.clone().multiplyScalar(H)
    const corner = (su, sv) =>
      center.clone().addScaledVector(uu, su * S).addScaledVector(vv, sv * S)
    const bl = corner(-1, -1)
    const br = corner(1, -1)
    const tr = corner(1, 1)
    const tl = corner(-1, 1)
    const geo = geomFromTris(
      [bl, br, tr, bl, tr, tl],
      [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1])
    const tex = makeFaceTexture(label)
    disposables.push(tex)
    const mat = new MeshBasicMaterial({map: tex, side: DoubleSide})
    addRegion(geo, mat, nn.clone().normalize(), 'face', FACE_BASE_HEX)
  })

  // Edge bevels: a chamfer strip between each pair of perpendicular faces.
  const normals = CUBE_FACES.map((f) => vec(...f.n))
  for (let i = 0; i < normals.length; i++) {
    for (let j = i + 1; j < normals.length; j++) {
      const nA = normals[i]
      const nB = normals[j]
      if (nA.dot(nB) !== 0) {
        continue // Opposite (or same) faces share no edge.
      }
      const axisA = nonZeroAxis(nA)
      const axisB = nonZeroAxis(nB)
      const axisC = THREE_AXES - axisA - axisB
      const sgnA = nA.getComponent(axisA)
      const sgnB = nB.getComponent(axisB)
      const at = (onA, onB, onC) => {
        const out = new Vector3()
        out.setComponent(axisA, onA)
        out.setComponent(axisB, onB)
        out.setComponent(axisC, onC)
        return out
      }
      const pA1 = at(H * sgnA, S * sgnB, S)
      const pA2 = at(H * sgnA, S * sgnB, -S)
      const pB2 = at(S * sgnA, H * sgnB, -S)
      const pB1 = at(S * sgnA, H * sgnB, S)
      const geo = geomFromTris([pA1, pA2, pB2, pA1, pB2, pB1])
      const mat = new MeshBasicMaterial({color: CHAMFER_GREY_HEX, side: DoubleSide})
      addRegion(geo, mat, nA.clone().add(nB).normalize(), 'edge', CHAMFER_GREY_HEX)
    }
  }

  // Corner triangles: a chamfer at each of the 8 cube corners.
  const signs = [-1, 1]
  signs.forEach((sx) => signs.forEach((sy) => signs.forEach((sz) => {
    const pX = vec(H * sx, S * sy, S * sz)
    const pY = vec(S * sx, H * sy, S * sz)
    const pZ = vec(S * sx, S * sy, H * sz)
    const geo = geomFromTris([pX, pY, pZ])
    const mat = new MeshBasicMaterial({color: CHAMFER_GREY_HEX, side: DoubleSide})
    addRegion(geo, mat, vec(sx, sy, sz).normalize(), 'corner', CHAMFER_GREY_HEX)
  })))

  const dispose = () => disposables.forEach((d) => d.dispose && d.dispose())
  return {group, regions, dispose}
}


/**
 * Build a BufferGeometry from a flat list of triangle vertices.
 *
 * @param {Array<Vector3>} verts Triangle vertices (length a multiple of 3)
 * @param {Array<number>} [uvs] Optional UV pairs, one per vertex
 * @return {BufferGeometry}
 */
function geomFromTris(verts, uvs) {
  const geo = new BufferGeometry()
  const pos = new Float32Array(verts.length * 3)
  verts.forEach((vtx, i) => {
    pos[i * 3] = vtx.x
    pos[(i * 3) + 1] = vtx.y
    pos[(i * 3) + 2] = vtx.z
  })
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  if (uvs) {
    geo.setAttribute('uv', new Float32BufferAttribute(new Float32Array(uvs), 2))
  }
  geo.computeVertexNormals()
  return geo
}


/**
 * @param {Vector3} axisVector A unit vector aligned to one axis
 * @return {number} The index (0, 1 or 2) of its non-zero component
 */
function nonZeroAxis(axisVector) {
  if (axisVector.x !== 0) {
    return 0
  }
  return axisVector.y !== 0 ? 1 : 2
}


/**
 * Render a face label onto a canvas for use as a cube-face texture.
 *
 * @param {string} label Face label, e.g. 'FRONT'
 * @return {CanvasTexture}
 */
function makeFaceTexture(label) {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#f5f5f5'
  ctx.fillRect(0, 0, size, size)
  ctx.strokeStyle = '#888'
  ctx.lineWidth = 6
  ctx.strokeRect(0, 0, size, size)
  ctx.fillStyle = '#333'
  ctx.font = 'bold 20px Helvetica, Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, size / 2, size / 2)
  const texture = new CanvasTexture(canvas)
  texture.minFilter = LinearFilter
  return texture
}


// Model space (Y-up, loader-aligned): +Z front, +X right, +Y top.  Each face
// has a right (u) and up (v) tangent with u x v = n so labels read upright.
const CUBE_FACES = [
  {n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], label: 'FRONT'},
  {n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], label: 'BACK'},
  {n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], label: 'RIGHT'},
  {n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], label: 'LEFT'},
  {n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], label: 'TOP'},
  {n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], label: 'BOTTOM'},
]

const CUBE_SIZE_PX = 96
const NEAR_PLANE = 0.1
const FAR_PLANE = 100
const ORBIT_STEP_RAD = Math.PI / 2 // 90 degrees
const TILT_STEP_RAD = Math.PI / 4 // 45 degrees
const POLAR_EPS = 0.001
const DRAG_THRESHOLD_PX = 4
const ROTATE_SENSITIVITY = 0.008 // radians per pixel of drag
const THREE_AXES = 3 // axis indices 0, 1, 2 sum to 3
const CUBE_HALF = 0.5 // half the cube's edge length
const CHAMFER = 0.16 // how far faces are inset to form the chamfer
const FACE_HALF = CUBE_HALF - CHAMFER // face half-span
const BLDRS_GREEN_HEX = 0x459a47 // brand building-green (the Pro tier's; DS token logo-lime)
const CHAMFER_GREY_HEX = 0xd8d8d8 // edge/corner bevel base color
const FACE_BASE_HEX = 0xffffff // face texture shown untinted
const FACE_HOVER_OPACITY = 0.6 // translucent green wash for a hovered face
const ISO_DIRECTION = new Vector3(1, 1, 1).normalize()
// Face views offered in the menu: the keyboard and assistive-technology
// equivalent of clicking a cube face. Directions match CUBE_FACES.
const STANDARD_VIEWS = CUBE_FACES.map(({n, label}) => ({
  label: `${label.charAt(0)}${label.slice(1).toLowerCase()} view`,
  direction: new Vector3(...n),
}))

const DEFAULT_POSITION = 'bottom-right'
const VIEWCUBE_POSITION_KEY = 'bldrs-viewcube-position'
// Corner options offered by the right-click menu.
const POSITION_OPTIONS = [
  {key: 'upper-left', label: 'Upper left'},
  {key: 'upper-center', label: 'Upper center'},
  {key: 'upper-right', label: 'Upper right'},
  {key: 'bottom-left', label: 'Bottom left'},
  {key: 'bottom-right', label: 'Bottom right'},
]


/**
 * Absolute-position styles for the chosen corner.  Right-anchored positions
 * respect the drawer and view-menu inset, bottom-anchored ones a phone's
 * view-menu sheet; the centered position is centered horizontally.
 *
 * @param {string} position One of the POSITION_OPTIONS keys
 * @param {{left: number, right: number, top: number, bottom: number}} placement Offsets in
 *   px (viewCubePlacement.js)
 * @return {object} sx position fragment
 */
function anchorSx(position, placement) {
  const top = `${placement.top}px`
  const bottom = `${placement.bottom}px`
  const left = `${placement.left}px`
  const right = `${placement.right}px`
  switch (position) {
    case 'upper-left': return {top, left}
    case 'upper-center': return {top, left: '50%', transform: 'translateX(-50%)'}
    case 'upper-right': return {top, right}
    case 'bottom-left': return {bottom, left}
    default: return {bottom, right}
  }
}


/** @return {string} The persisted widget position, or the default. */
function readStoredPosition() {
  try {
    const stored = window.localStorage.getItem(VIEWCUBE_POSITION_KEY)
    return POSITION_OPTIONS.some((o) => o.key === stored) ? stored : DEFAULT_POSITION
  } catch {
    return DEFAULT_POSITION
  }
}


/**
 * Persist the chosen widget position.
 *
 * @param {string} position One of the POSITION_OPTIONS keys
 */
function storePosition(position) {
  try {
    window.localStorage.setItem(VIEWCUBE_POSITION_KEY, position)
  } catch (e) {
    debug().warn('ViewCube: could not persist position', e)
  }
}
