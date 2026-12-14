import React, {ReactElement} from 'react'
import {Button, Stack} from '@mui/material'
import {SAVE_TAB_EXPORT, SAVE_TAB_GITHUB} from '../Open/saveModelTabs'
import useStore from '../../store/useStore'


/**
 * Save to GitHub and Export GLB from Share, in the new shell only
 * (design/new/interface-shell.md, Follow-up AJ, #2598). The new shell has no
 * Save button, and Share is the one top-bar control a desktop and a phone
 * both show for every model, so this is where saving and exporting are
 * visible without a shortcut. Each opens the one Save dialog
 * (Open/SaveModelControl.jsx#SaveModelDialogHost, mounted by ShellMounts)
 * on its tab, after closing what Share showed (`onLeave`). Everything the
 * dialog does after that is its own: sign-in prompts, the free and Pro
 * export rules, model slots and their events, as from the old shell's Save
 * button.
 *
 * ShareControl draws it only when TopBar2 asks (`isSaveOffered`): the old
 * shell has its own Save button and shows no change.
 *
 * @property {Function} onLeave Closes the Share dialog or the local-file
 *   gate's help before the Save dialog opens over it
 * @return {ReactElement}
 */
export default function ShareSaveRows({onLeave}) {
  const openSaveModel = useStore((state) => state.openSaveModel)
  const open = (tab) => {
    onLeave()
    openSaveModel(tab)
  }
  return (
    <Stack direction='row' spacing={1} justifyContent='center' data-testid='share-save-rows'>
      <Button
        size='small'
        color='accent'
        onClick={() => open(SAVE_TAB_GITHUB)}
        sx={{textTransform: 'none'}}
        data-testid='share-save-to-github'
      >
        {MSG_SAVE_TO_GITHUB}
      </Button>
      <Button
        size='small'
        color='accent'
        onClick={() => open(SAVE_TAB_EXPORT)}
        sx={{textTransform: 'none'}}
        data-testid='share-export-glb'
      >
        {MSG_EXPORT_GLB}
      </Button>
    </Stack>
  )
}


export const MSG_SAVE_TO_GITHUB = 'Save to GitHub…'
export const MSG_EXPORT_GLB = 'Export GLB…'
