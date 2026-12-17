import React, {ReactElement, useEffect, useRef, useState} from 'react'
import {Box, Fade, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import useStore from '../../store/useStore'
import debug from '../../utils/debug'
import WalkController from '../../viewer/walk/WalkController'
import WalkTouchControls from './WalkTouchControls'
import {useIsTouchLayout} from './useIsTouchLayout'
import {createWalkTerm, getWalkPoseFromLocation} from './walkLink'


/**
 * Street View mode's session (view-250, #2433): owns the viewer's
 * WalkController for as long as the viewer lives, keeps the store and the
 * `#w:` link term in step with it, opens a link's walk once the model is
 * ready, leaves walk mode when another model opens, and draws the walk's
 * hint and, on a touch screen, its on-screen controls.
 *
 * Mounted once beside the bottom bar (RootLandscape.jsx); the toolbar button
 * is WalkControl.jsx.
 *
 * @return {ReactElement}
 */
export default function WalkSession() {
  const viewer = useStore((state) => state.viewer)
  const model = useStore((state) => state.model)
  const isModelReady = useStore((state) => state.isModelReady)
  const walkMode = useStore((state) => state.walkMode)
  const walkDoorHint = useStore((state) => state.walkDoorHint)
  const controller = useStore((state) => state.walkController)
  const termRef = useRef(null)
  // The model whose link walk was already applied: once per open.
  const appliedForRef = useRef(null)

  useEffect(() => {
    if (!viewer?.context) {
      return undefined
    }
    const {setWalkState, setWalkController} = useStore.getState()
    // The doors this walk hid, so closing one never shows a door the user
    // hid themselves.
    const walkHiddenDoors = new Set()
    let walk = null
    try {
      walk = new WalkController({
        context: viewer.context,
        isIfc: () => useStore.getState().model?.format === 'ifc',
        resolveElement: (hit) => viewer.getPickedItemId(hit),
        isDoor: (id) => doorIdsOf(useStore.getState().elementTypesMap).has(id),
        setDoorShown: (id, isShown) => setDoorShown(viewer.isolator, walkHiddenDoors, id, isShown),
        onChange: (state) => {
          onModeChange(state.mode, walk, termRef)
          setWalkState(state)
        },
        onPoseChange: () => termRef.current?.changed(),
        setHoverSuspended: (isSuspended) => viewer.setHoverSuspended?.(isSuspended),
      })
    } catch (e) {
      debug().warn('WalkSession: walk mode unavailable', e)
      return undefined
    }
    setWalkController(walk)
    return () => {
      walk.dispose()
      termRef.current?.dispose()
      termRef.current = null
      setWalkController(null)
      setWalkState({mode: 'off', doorHint: null})
    }
  }, [viewer])

  // Another model, or none: walking stops (#2429). The single viewer
  // outlives a model switch (in-app-model-switch.md §5.2a), so the viewer
  // effect above doesn't see it.
  //
  // The left model is also forgotten here, not when the next one is ready:
  // under `singleViewer` this component outlives the switch, and a ref
  // still naming A while B loads keeps A's whole model reachable
  // (singleViewer.spec.ts, "A is collected while B is still loading").
  useEffect(() => {
    return () => {
      appliedForRef.current = null
      useStore.getState().walkController?.exit()
    }
  }, [model])

  // The Share dialog's camera switch: the walk goes into the link, or comes
  // out of it, at once, not at the walker's next step (codex on #2435).
  const isCameraInUrl = useStore((state) => state.isCameraInUrl)
  useEffect(() => {
    termRef.current?.sync()
  }, [isCameraInUrl])

  // A link's walk (`#w:`), once the model is ready to stand on.
  useEffect(() => {
    if (!controller || !isModelReady || !model || appliedForRef.current === model) {
      return
    }
    appliedForRef.current = model
    const pose = getWalkPoseFromLocation()
    if (pose) {
      controller.enter(pose, {isSettled: true})
    }
  }, [controller, isModelReady, model])

  if (walkMode === 'off') {
    return null
  }
  return (
    <>
      <WalkHint mode={walkMode} doorHint={walkDoorHint}/>
      {walkMode === 'walking' && <WalkTouchControls controller={controller} doorHint={walkDoorHint}/>}
    </>
  )
}


/**
 * Hide an opened door the way H hides an element, and show it again on
 * close. Not hidden during isolation, whose subset owns visibility: there
 * it stays drawn and is only passable. Shown again even during isolation
 * (review on #2435): the id leaves the isolator's hidden list and store, so
 * ending isolation rebuilds the view without it.
 *
 * @param {object|null} isolator the viewer's IfcIsolator
 * @param {Set<number>} walkHidden the doors this walk hid
 * @param {number} id
 * @param {boolean} isShown
 */
export function setDoorShown(isolator, walkHidden, id, isShown) {
  if (!isolator) {
    return
  }
  // With the user's hides switched off (#2609) a hide would switch them back
  // on: the door stays drawn and is only passable, as during isolation.
  const hidesOff = isolator.areHidesOff?.() === true
  if (!isShown) {
    const isHidden = isolator.hiddenIds?.includes(id)
    if (isolator.tempIsolationModeOn || hidesOff || isHidden) {
      return
    }
    // hideElementsById drops every hidden id from the selection; keep the
    // user's selection as it was (review on #2435).
    const selection = useStore.getState().selectedElements
    isolator.hideElementsById([id])
    walkHidden.add(id)
    useStore.setState({selectedElements: (selection ?? []).filter((s) => Number(s) !== id)})
    return
  }
  if (!walkHidden.delete(id)) {
    return
  }
  if (hidesOff) {
    // Hidden before the hides went off: only the walk's own hide goes, so
    // switching them on does not bring the door back.
    isolator.removeHideRules([id])
    return
  }
  if (!isolator.hiddenIds?.includes(id)) {
    return
  }
  if (isolator.tempIsolationModeOn) {
    // Only the walk's own hide goes: a Show here would draw a door outside
    // the isolation (#2546).
    isolator.removeHideRules([id])
    return
  }
  isolator.unHideElementsById([id])
}


// The door ids of the last elementTypesMap asked about: the map is rebuilt
// only when a model loads, and a walk asks several times a second.
let doorIdsFor = null
let doorIds = new Set()


/**
 * The doors in the model: the NavTree's element types (IFCSlice
 * `elementTypesMap`, `[{name, elements: [{expressID}]}]`) named Door, which
 * also takes IFC2x3's DoorStandardCase.
 *
 * @param {Array<object>|null} elementTypesMap
 * @return {Set<number>}
 */
export function doorIdsOf(elementTypesMap) {
  if (elementTypesMap === doorIdsFor) {
    return doorIds
  }
  doorIdsFor = elementTypesMap
  doorIds = new Set()
  for (const type of elementTypesMap ?? []) {
    if (typeof type?.name === 'string' && type.name.startsWith('Door')) {
      for (const element of type.elements ?? []) {
        doorIds.add(element.expressID)
      }
    }
  }
  return doorIds
}


/**
 * Start the link term on entering walk mode and remove it on leaving.
 *
 * @param {string} mode
 * @param {WalkController} walk
 * @param {object} termRef
 */
function onModeChange(mode, walk, termRef) {
  if (mode === 'walking' && !termRef.current) {
    // The model this walk is in, as CameraControl keys its live link.
    const builtFor = useStore.getState().modelPath
    termRef.current = createWalkTerm(() => walk.getPose(), () => useStore.getState().isCameraInUrl, {
      isOwnEntry: () => useStore.getState().modelPath === builtFor,
    })
    termRef.current.start()
  } else if (mode !== 'walking' && termRef.current) {
    termRef.current.stop()
    termRef.current = null
  }
}


/**
 * One line at the top of the canvas saying what the keys do. Glass chrome in
 * the theme's colours, so it reads on Day and Night. It fades out after
 * HINT_SHOW_MS, and comes back whenever there's something new to say: the
 * mode or the door hint changes, or the mouse is captured or released
 * (pointer lock: Esc releases it, a click on the canvas takes it back).
 *
 * @property {string} mode 'placing' or 'walking'
 * @property {string|null} doorHint what E does at a door in reach, if any
 * @return {ReactElement}
 */
function WalkHint({mode, doorHint}) {
  const isTouch = useIsTouchLayout()
  const theme = useTheme()
  const [isLocked, setIsLocked] = useState(() => isPointerLocked())
  // Counts lock changes, so each capture or release shows the hint again.
  const [lockChanges, setLockChanges] = useState(0)
  const [isShown, setIsShown] = useState(true)

  useEffect(() => {
    const onLockChange = () => {
      setIsLocked(isPointerLocked())
      setLockChanges((n) => n + 1)
    }
    document.addEventListener('pointerlockchange', onLockChange)
    return () => document.removeEventListener('pointerlockchange', onLockChange)
  }, [])

  useEffect(() => {
    setIsShown(true)
    const timer = setTimeout(() => setIsShown(false), HINT_SHOW_MS)
    return () => clearTimeout(timer)
  }, [mode, doorHint, lockChanges])

  let text
  if (mode === 'placing') {
    text = isTouch ? 'Tap where to stand' : 'Click where to stand. Esc cancels'
  } else if (doorHint) {
    text = isTouch ? `Tap the door button to ${doorHint} the door` : `E: ${doorHint} door`
  } else if (isTouch) {
    text = 'Drag to look, use the stick to walk'
  } else if (isLocked) {
    text = 'WASD to walk, mouse to look, Space to jump, Shift to run. Esc releases the mouse'
  } else {
    text = 'WASD to walk, drag to look, Space to jump. Click the model to capture the mouse'
  }
  return (
    <Fade in={isShown} timeout={HINT_FADE_MS}>
      <Box
        sx={{
          position: 'fixed',
          top: TOP_OFFSET_PX,
          left: '50%',
          transform: 'translateX(-50%)',
          pointerEvents: 'none',
          zIndex: 1,
          maxWidth: 'calc(100% - 32px)',
          px: 2,
          py: 1,
          borderRadius: '10px',
          backgroundColor: theme.palette.secondary.backgroundColor,
          backdropFilter: theme.palette.secondary.backdropFilter,
          color: 'text.primary',
        }}
      >
        <Typography variant='body2' color='text.primary' data-testid='walk-hint'>{text}</Typography>
      </Box>
    </Fade>
  )
}


/** @return {boolean} whether the mouse is captured by some element */
function isPointerLocked() {
  return typeof document !== 'undefined' && Boolean(document.pointerLockElement)
}


const TOP_OFFSET_PX = 72
// How long the hint stays before fading, and the fade itself.
const HINT_SHOW_MS = 5000
const HINT_FADE_MS = 400
