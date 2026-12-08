import React, {ReactElement, useEffect, useMemo, useState} from 'react'
import {ListItemIcon, ListItemText, Menu, MenuItem} from '@mui/material'
import {editLogKeyOf} from '../../session/edit/editLogKey'
import useStore from '../../store/useStore'
import {TooltipIconButton} from '../Buttons'
import {remountKeyOf} from '../remountKey'
import {
  addBox,
  deleteSelected,
  duplicateSelected,
  editContextFor,
  editToolsState,
  followElementChanges,
  redoEdit,
  undoEdit,
} from './editActions'
import {followEditLog, isRestoreWaiting, restoreSavedEdits} from './editPersistence'
import {
  AddBoxOutlined as AddBoxOutlinedIcon,
  ContentCopy as ContentCopyIcon,
  DeleteOutlined as DeleteOutlinedIcon,
  EditOutlined as EditOutlinedIcon,
  Redo as RedoIcon,
  Undo as UndoIcon,
} from '@mui/icons-material'


/**
 * The Edit button and its menu: create-300 L2's minimal UI (#1917;
 * design/new/model-edit.md §6d), mounted by ElementsControl behind
 * `?feature=edit`.
 *
 * Two jobs:
 *
 * 1. **Install the model's edit context.** When a model with a spatial tree
 *    is ready, its `{backend, resolver}` goes into EditSlice, which is what
 *    makes the actions and the edit keys do anything. A model the backend
 *    cannot edit (a scene-graph format, a volume) gets none, and the button
 *    is not drawn. The context is removed when this unmounts or the model
 *    goes; the model's log stays with its session (EditSlice.js).
 * 2. **Offer the actions** (editActions.js) to a pointer, which is the only
 *    way in on a phone: Add box, Duplicate, Delete, Undo, Redo. The keys
 *    (app/shortcutKeys.js) call the same functions.
 *
 * `isHidden` (an isolation is on, ElementsControl) takes the button and the
 * context away and still replays the model's saved edits: a link that
 * opens a model isolated must show it as the user left it, not its source
 * with a deleted wall back in place.
 *
 * @property {boolean} [isHidden] whether editing is off for now
 * @return {ReactElement|null}
 */
export default function EditControl({isHidden = false}) {
  const model = useStore((state) => state.model)
  const viewer = useStore((state) => state.viewer)
  const rootElement = useStore((state) => state.rootElement)
  const isModelReady = useStore((state) => state.isModelReady)
  const setEditContext = useStore((state) => state.setEditContext)
  const isCacheWriteInFlight = useStore((state) => state.isCacheWriteInFlight)
  // Each field the tools state is derived from, so the menu follows them.
  const tools = useStore((state) => {
    const {isEditable, hasSelection, canUndo, canRedo} = editToolsState(state)
    return `${isEditable}|${hasSelection}|${canUndo}|${canRedo}`
  })
  const [isEditable, hasSelection, canUndo, canRedo] = tools.split('|').map((flag) => flag === 'true')
  const [anchorEl, setAnchorEl] = useState(null)

  // One context per model, whatever tree it is asked with: the store's tree
  // follows the log once there are edits (editedTree.js), and the context
  // keeps the source's. So the effect below runs per model, not per edit.
  const context = useMemo(
    () => (isModelReady ? editContextFor(model, rootElement) : null), [model, rootElement, isModelReady])
  // The context goes in only once its saved edits can be replayed
  // (editPersistence.js#isRestoreWaiting), so the menu and the keys cannot
  // edit a model whose saved edits are still to come.
  // The key the load recorded for this model, never one derived from the
  // store's `modelPath`, which is already the next model's during a switch
  // (session/edit/editLogKey.js).
  const modelKey = editLogKeyOf(model)
  // Memoised: the answer reads the saved text from storage.
  const isWaiting = useMemo(
    () => context !== null && isRestoreWaiting(context, modelKey, isCacheWriteInFlight),
    [context, modelKey, isCacheWriteInFlight])
  useEffect(() => {
    if (context === null || isWaiting) {
      return undefined
    }
    setEditContext(context)
    restoreSavedEdits(context, modelKey, model)
    if (isHidden) {
      // Installed only for the replay, which goes through the store's
      // `applyEdit`. Editing is off while hidden, so the context comes
      // straight back out; the slice keeps this backend's log for when the
      // control is shown.
      setEditContext(null)
      return undefined
    }
    const stopFollowing = followElementChanges(context.backend, viewer)
    const stopSaving = followEditLog(context, model)
    return () => {
      stopSaving()
      stopFollowing()
      // Only if it is still this model's: the next model's effect may have
      // installed its own before this cleanup runs.
      if (useStore.getState().editContext === context) {
        setEditContext(null)
      }
    }
  // Not `modelKey` or `model`: a context is one model's, and so are they.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context, viewer, setEditContext, isWaiting, isHidden])

  if (!isEditable || isHidden) {
    return null
  }

  const close = () => setAnchorEl(null)
  const item = (label, Icon, action, enabled, testId) => (
    <MenuItem
      key={testId}
      onClick={() => {
        close()
        action()
      }}
      disabled={!enabled}
      data-testid={testId}
    >
      <ListItemIcon><Icon fontSize='small'/></ListItemIcon>
      <ListItemText>{label}</ListItemText>
    </MenuItem>
  )

  return (
    <>
      <TooltipIconButton
        title='Edit'
        icon={<EditOutlinedIcon className='icon-share'/>}
        onClick={(event) => setAnchorEl(event.currentTarget)}
        selected={anchorEl !== null}
        variant='control'
        placement='top'
        dataTestId='control-button-edit'
      />
      {/* One Menu per model, as CutPlaneMenu's: MUI keeps a mounted Menu's
          first closures, and with them that render's model. */}
      <Menu
        key={remountKeyOf(model)}
        elevation={1}
        anchorEl={anchorEl}
        open={anchorEl !== null}
        onClose={close}
        anchorOrigin={{vertical: 'top', horizontal: 'center'}}
        transformOrigin={{vertical: 'bottom', horizontal: 'center'}}
        data-testid='menu-edit'
      >
        {[
          item('Add box', AddBoxOutlinedIcon, addBox, true, 'edit-add-box'),
          item('Duplicate', ContentCopyIcon, duplicateSelected, hasSelection, 'edit-duplicate'),
          item('Delete', DeleteOutlinedIcon, deleteSelected, hasSelection, 'edit-delete'),
          item('Undo', UndoIcon, undoEdit, canUndo, 'edit-undo'),
          item('Redo', RedoIcon, redoEdit, canRedo, 'edit-redo'),
        ]}
      </Menu>
    </>
  )
}
