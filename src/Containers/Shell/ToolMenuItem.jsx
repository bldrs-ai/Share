import React, {ReactElement} from 'react'
import {ListItemIcon, ListItemText, MenuItem} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {Check as CheckIcon} from '@mui/icons-material'
import {useIsMobile} from '../../Components/Hooks'
import {TOUCH_TARGET} from './shellLayout'


/**
 * One row of the bottom bar's menus, the Vision menu and the selection
 * chip's (design/new/interface-shell.md §2.3, §3.1, Slice 4).
 *
 * - A toggle (`isChecked` given) is a `menuitemcheckbox` with
 *   `aria-checked` and a tick while on, as the mocks' rows are; anything
 *   else (opening a card, Clear) is a `menuitem`.
 * - The Disabled stage (§3.1): with a `disabledHint` the row says why
 *   instead of acting, and stays focusable (`aria-disabled`, not MUI's
 *   `disabled`, which takes it out of the pointer's and a screen reader's
 *   reach), as the top bar's Properties button does. Its MenuList passes
 *   `disabledItemsFocusable`, or the arrow keys would skip it.
 * - 44px tall on a phone (§3.4).
 *
 * @property {string} label What it does
 * @property {ReactElement} icon Its icon
 * @property {Function} onClick What it does, unless Disabled
 * @property {boolean} [isChecked] For a toggle, whether it is on
 * @property {string} [disabledHint] Why it can't act now; the Disabled stage
 * @property {string} [detail] A second line, e.g. how many are on
 * @return {ReactElement}
 */
export default function ToolMenuItem({label, icon, onClick, isChecked, disabledHint, detail, ...props}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const isToggle = isChecked !== undefined
  const isDisabled = Boolean(disabledHint)
  return (
    <MenuItem
      role={isToggle ? 'menuitemcheckbox' : 'menuitem'}
      aria-checked={isToggle ? isChecked : undefined}
      aria-disabled={isDisabled || undefined}
      onClick={isDisabled ? undefined : onClick}
      sx={{
        minHeight: isMobile ? TOUCH_TARGET : undefined,
        borderRadius: `${theme.shape.borderRadius}px`,
        ...(isDisabled ? {opacity: theme.palette.action.disabledOpacity} : {}),
      }}
      {...props}
    >
      <ListItemIcon>{icon}</ListItemIcon>
      <ListItemText primary={label} secondary={disabledHint || detail}/>
      {isChecked && <CheckIcon fontSize='small' sx={{ml: 1}}/>}
    </MenuItem>
  )
}
