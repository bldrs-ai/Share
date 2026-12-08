import React, {ReactElement} from 'react'
import {ButtonGroup, Stack} from '@mui/material'
import useExistInFeature from '../hooks/useExistInFeature'
import useStore from '../store/useStore'
import {TooltipIconButton} from './Buttons'
import CutPlaneMenu from './CutPlane/CutPlaneMenu'
import EditControl from './Edit/EditControl'
import ResidencyControl from './Residency/ResidencyControl'
import WalkControl from './Walk/WalkControl'
import {
  clearSelection,
  elementToolsState,
  hasHiddenElements,
  hideSelected,
  toggleIsolation,
  unhideAll,
} from './elementsActions'
import {
  Close as CloseIcon,
  FilterCenterFocus as FilterCenterFocusIcon,
  HideSourceOutlined as HideSourceOutlinedIcon,
  ViewInArOutlined as ViewInArOutlinedIcon,
  VisibilityOutlined as VisibilityOutlinedIcon,
} from '@mui/icons-material'


/**
 * ElementsControl contains tools for controlling element visibility.
 *
 * State sources. Pre-2026-05 this component tracked `isIsolate` and
 * `isHidden` in React local state, mutated only by its own button
 * clicks. That drifted out of sync any time the isolator changed
 * state through another path — keyboard shortcuts (I/H/U/R via
 * `setKeydownListeners`), the per-element Hide/Unhide icon in the
 * nav tree, programmatic isolator calls, etc. — leaving the user
 * with no way to exit isolation when the Isolate button's gating
 * `selectedElement !== null` had become false (e.g. after pressing
 * `Esc` mid-isolation).
 *
 * The store's `isTempIsolationModeOn` and `hiddenElements` are
 * already the single source of truth — the isolator writes them
 * directly. This component now reads them and lets button
 * visibility follow the real state. See
 * design/new/viewer-replacement.md §3b.iii open items.
 *
 * @property {Function} deselectItems deselects currently selected element
 * @return {ReactElement}
 */
export default function ElementsControl({deselectItems}) {
  const viewer = useStore((state) => state.viewer)
  const selectedElements = useStore((state) => state.selectedElements)
  const isTempIsolationModeOn = useStore((state) => state.isTempIsolationModeOn)
  const hiddenElements = useStore((state) => state.hiddenElements)
  const isViewCubeVisible = useStore((state) => state.isViewCubeVisible)
  const toggleIsViewCubeVisible = useStore((state) => state.toggleIsViewCubeVisible)
  const walkMode = useStore((state) => state.walkMode)
  const isModelReady = useStore((state) => state.isModelReady)
  const isEditEnabled = useExistInFeature('edit')
  // What the selection allows: elementsActions.js#elementToolsState says
  // why Isolate and Hide need the model and Clear only the selection. The
  // actions themselves are elementsActions.js's, shared with the new shell's
  // bottom bar (Containers/Shell/), each noting the user's display change
  // for the live `#d:` link.
  const {isSelected, canIsolateOrHide} = elementToolsState({selectedElements, isModelReady})
  // Show the "Show all" button whenever any element is hidden now.
  const hasHidden = hasHiddenElements(hiddenElements)


  return (
    <Stack
      spacing={2}
      direction='row'
      justifyContent='center'
      alignItems='center'
      data-testid='element-group'
    >
      <ButtonGroup orientation='horizontal' variant='controls'>
        {/*
         * Cut plane stays hidden during isolation — its clipping
         * planes would interact poorly with the isolation subset
         * (which replaces the model's geometry slot).
         */}
        {!isTempIsolationModeOn && <CutPlaneMenu/>}

        {/*
         * View cube toggle. A viewport navigation aid grouped with the
         * cut plane; hidden during isolation to match CutPlaneMenu (the
         * gizmo would orbit the isolation subset, not the whole model).
         * Enables/disables the ViewCube widget; state persists via the
         * store's ViewCubeSlice.
         */}
        {!isTempIsolationModeOn && walkMode === 'off' &&
         <TooltipIconButton
           title='View cube'
           onClick={toggleIsViewCubeVisible}
           icon={<ViewInArOutlinedIcon className='icon-share'/>}
           placement='top'
           variant='control'
           selected={isViewCubeVisible}
           dataTestId='control-button-view-cube'
         />}

        {/*
         * Street View mode (view-250, #2433): drop a person into the model
         * and walk it in first person. Stays during isolation: walking an
         * isolated subset is a way to look round just that part.
         */}
        <WalkControl/>

        {/*
         * Residency (demand-model eviction / infill). Grouped with the
         * cut plane here in the bottom bar — both are "how much of the
         * model am I looking at" controls. Self-gates: renders nothing
         * unless the loaded model has batched instances to dial.
         */}
        <ResidencyControl/>

        {/*
         * Edit (create-300 L2, #1917; `?feature=edit`): add, duplicate,
         * delete, undo, redo. Self-gates on a model it can edit. Hidden
         * during isolation: an isolated subset is a view of the model, and
         * a copy or a new box would land outside it, unseen. Still mounted
         * then, because it is also what replays the model's saved edits.
         */}
        {isEditEnabled && <EditControl isHidden={isTempIsolationModeOn}/>}

        {/*
         * Isolate toggle. Visible whenever there's something to
         * isolate (a selection) OR we're currently isolated —
         * critical for the "always have a way to exit isolation"
         * invariant. Without the `|| isTempIsolationModeOn` clause,
         * deselecting mid-isolation strands the user with no UI
         * affordance to leave isolation mode.
         */}
        {(canIsolateOrHide || isTempIsolationModeOn) &&
         <TooltipIconButton
           title='Isolate'
           onClick={() => toggleIsolation(viewer)}
           icon={<FilterCenterFocusIcon className='icon-share'/>}
           placement='top'
           variant='solid'
           selected={isTempIsolationModeOn}
         />}

        {/*
         * Show all. The isolator's `unHideAllElements` guards on
         * `tempIsolationModeOn` (no-op during isolation — the
         * unhide path goes through `resetTempIsolation`'s
         * hiddenIds-aware branch). Match that guard here so the
         * button isn't a dead click during isolation; users exit
         * isolation first, then unhide.
         */}
        {hasHidden && !isTempIsolationModeOn &&
          <TooltipIconButton
            title='Show all'
            onClick={() => unhideAll(viewer)}
            icon={<VisibilityOutlinedIcon className='icon-share'/>}
            placement='top'
            variant='solid'
          />}

        {/*
         * Hide. Same isolation guard as `hideSelectedElements`
         * (`if (this.tempIsolationModeOn) return`) — don't surface
         * a button that no-ops.
         */}
        {canIsolateOrHide && !isTempIsolationModeOn &&
         <TooltipIconButton
           title='Hide'
           onClick={() => hideSelected(viewer)}
           icon={<HideSourceOutlinedIcon className='icon-share'/>}
           placement='top'
           variant='solid'
         />}

        {/*
         * Clear. Always available when something's selected,
         * including during isolation. On click, exits isolation
         * first if active — "deselect the thing I isolated" is
         * the natural read of clicking the X next to the selection
         * during isolation, and leaving isolation orphaned with no
         * selection that drove it produces the "invalid state"
         * described in the user feedback (Isolate button stays lit
         * but there's nothing logically isolated).
         */}
        {isSelected &&
         <TooltipIconButton
           title='Clear'
           onClick={() => clearSelection(viewer, isTempIsolationModeOn, deselectItems)}
           icon={<CloseIcon className='icon-share'/>}
           placement='top'
           variant='solid'
         />}
      </ButtonGroup>
    </Stack>
  )
}
