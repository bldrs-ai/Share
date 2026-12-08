import React, {ReactElement, useRef, useState} from 'react'
import {Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField} from '@mui/material'
import useStore from '../../store/useStore'


/**
 * The New project dialog: a name, then Create (or Enter) makes the project,
 * which the store opens expanded. A blank name makes nothing. It focuses its
 * field on entry rather than via autoFocus, which jsx-a11y rejects.
 *
 * Moved out of ProjectsDrawer unchanged, so the new shell's Sessions drawer
 * (`?feature=shell2`, design/new/interface-shell.md Slice 6) creates
 * projects with the same dialog. Only one of the two drawers is ever
 * mounted, so the test ids stay the same in both.
 *
 * @property {boolean} isOpen Whether it is shown
 * @property {Function} onClose Called on Cancel, Create and the backdrop
 * @property {Function} [onCreated] `(projectId) => void`, after a project is
 *   made (not on a blank name or a cancel), before `onClose`: the Sessions
 *   drawer's Move to project > New project moves its session into it
 *   (interface-shell.md "Follow-up W", #2547)
 * @return {ReactElement}
 */
export default function NewProjectDialog({isOpen, onClose, onCreated}) {
  const createWorkspaceProject = useStore((state) => state.createWorkspaceProject)
  const [newProjectName, setNewProjectName] = useState('')
  const nameFieldRef = useRef(null)

  const onCreateProject = () => {
    const name = newProjectName.trim()
    if (name !== '') {
      const projectId = createWorkspaceProject(name)
      onCreated?.(projectId)
    }
    setNewProjectName('')
    onClose()
  }

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      TransitionProps={{onEntered: () => nameFieldRef.current?.focus()}}
    >
      <DialogTitle>New project</DialogTitle>
      <DialogContent>
        <TextField
          inputRef={nameFieldRef}
          label='Project name'
          variant='outlined'
          margin='dense'
          value={newProjectName}
          onChange={(event) => setNewProjectName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              onCreateProject()
            }
          }}
          inputProps={{'data-testid': 'projects-new-name'}}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant='contained' color='accent' onClick={onCreateProject} data-testid='projects-new-create'>
            Create
        </Button>
      </DialogActions>
    </Dialog>
  )
}
