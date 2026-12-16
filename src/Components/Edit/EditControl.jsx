import React, {ReactElement, useState} from 'react'
import {ListItemIcon, ListItemText, Menu, MenuItem} from '@mui/material'
import useStore from '../../store/useStore'
import {TooltipIconButton} from '../Buttons'
import {remountKeyOf} from '../remountKey'
import {
  addBox,
  deleteSelected,
  duplicateSelected,
  editToolsState,
  redoEdit,
  undoEdit,
} from './editActions'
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
 * design/new/model-edit.md §6d), mounted by the old shell's ElementsControl
 * behind `?feature=edit`.
 *
 * A view only: it reads the edit tools' state (editActions.js
 * #editToolsState) and calls the actions (Add box, Duplicate, Delete, Undo,
 * Redo), the only way in on a phone; the keys (app/shortcutKeys.js) call
 * the same functions. The model's edit context, its saved edits and the
 * log's saving are its model session's (session/edit/modelEditing.js,
 * #2624), whichever shell is drawn. A model with no context (not editable,
 * an isolation on, saved edits still to come) gets no button.
 *
 * @property {boolean} [isHidden] whether the button is off for now
 * @return {ReactElement|null}
 */
export default function EditControl({isHidden = false}) {
  const model = useStore((state) => state.model)
  // Each field the tools state is derived from, so the menu follows them.
  const tools = useStore((state) => {
    const {isEditable, hasSelection, canUndo, canRedo} = editToolsState(state)
    return `${isEditable}|${hasSelection}|${canUndo}|${canRedo}`
  })
  const [isEditable, hasSelection, canUndo, canRedo] = tools.split('|').map((flag) => flag === 'true')
  const [anchorEl, setAnchorEl] = useState(null)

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
