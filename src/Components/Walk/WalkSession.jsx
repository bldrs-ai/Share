import React, {ReactElement, useEffect, useRef} from 'react'
import {Box, Stack, Typography} from '@mui/material'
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
    let walk = null
    try {
      walk = new WalkController({
        context: viewer.context,
        isIfc: () => useStore.getState().model?.format === 'ifc',
        resolveElement: (hit) => viewer.getPickedItemId(hit),
        isDoor: (id) => doorIdsOf(useStore.getState().elementTypesMap).has(id),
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
  useEffect(() => {
    return () => {
      useStore.getState().walkController?.exit()
    }
  }, [model])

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
    termRef.current = createWalkTerm(() => walk.getPose(), () => useStore.getState().isCameraInUrl)
    termRef.current.start()
  } else if (mode !== 'walking' && termRef.current) {
    termRef.current.stop()
    termRef.current = null
  }
}


/**
 * One line at the top of the canvas saying what the keys do.
 *
 * @property {string} mode 'placing' or 'walking'
 * @property {string|null} doorHint what E does at a door in reach, if any
 * @return {ReactElement}
 */
function WalkHint({mode, doorHint}) {
  const isTouch = useIsTouchLayout()
  let text
  if (mode === 'placing') {
    text = isTouch ? 'Tap where to stand' : 'Click where to stand. Esc cancels'
  } else if (doorHint) {
    text = isTouch ? `Tap the door button to ${doorHint} the door` : `E: ${doorHint} door`
  } else {
    text = isTouch ?
      'Drag to look, use the stick to walk' :
      'WASD to walk, mouse to look, Space to jump, Shift to run. Esc releases the mouse'
  }
  return (
    <Box
      sx={{
        position: 'fixed',
        top: TOP_OFFSET_PX,
        left: '50%',
        transform: 'translateX(-50%)',
        pointerEvents: 'none',
        zIndex: 1,
        maxWidth: 'calc(100% - 32px)',
      }}
    >
      <Stack
        sx={{
          px: 2,
          py: 1,
          borderRadius: '10px',
          backgroundColor: 'background.paper',
          opacity: HINT_OPACITY,
        }}
      >
        <Typography variant='body2' data-testid='walk-hint'>{text}</Typography>
      </Stack>
    </Box>
  )
}


const TOP_OFFSET_PX = 72
const HINT_OPACITY = 0.85
