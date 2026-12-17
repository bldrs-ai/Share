import React, {ReactElement, useState} from 'react'
import {createPortal} from 'react-dom'
import {Menu, MenuItem, MenuList, SvgIcon, Typography} from '@mui/material'
import useStore from '../../store/useStore'
import {TooltipIconButton} from '../Buttons'
import {clearPlanes, togglePlane} from './cutPlaneActions'
import {Close as CloseIcon, CropOutlined as CropOutlinedIcon} from '@mui/icons-material'
import ElevationIcon from '../../assets/icons/Elevation.svg'
import PlanIcon from '../../assets/icons/Plan.svg'
import SectionIcon from '../../assets/icons/Section.svg'
import {remountKeyOf} from '../remountKey'


/**
 * Menu of three cut planes for the model. It only draws and calls
 * cutPlaneActions.js: the clipper's binding to the model and a drag's
 * `#cp:` write are `useClipperBinding`, mounted once by CadView, so neither
 * depends on this menu being on screen.
 *
 * Two hosts, one component:
 * - The old shell (ElementsControl): the Section button and its Menu.
 * - The new shell (`isHosted`, Containers/Shell/ViewTools.jsx; design/new/
 *   interface-shell.md Slice 4): no button; the same rows are drawn into
 *   `hostEl`, the Cut card's body (a phone's sheet), as a MenuList, while it
 *   is open. A pick leaves the card open, so several planes can be set.
 *
 * @property {boolean} [isHosted] Drawn by the new shell, without a button
 * @property {HTMLElement|null} [hostEl] Where the new shell wants the rows
 *   now; null while its Cut card is closed
 * @return {ReactElement}
 */
export default function CutPlaneMenu({isHosted = false, hostEl = null}) {
  const model = useStore((state) => state.model)
  const cutPlanes = useStore((state) => state.cutPlanes)
  const isCutPlaneActive = useStore((state) => state.isCutPlaneActive)

  const [anchorEl, setAnchorEl] = useState(null)

  const isMenuVisible = Boolean(anchorEl)

  const handleClose = () => {
    setAnchorEl(null)
  }

  const onToggle = (direction) => {
    setAnchorEl(null)
    togglePlane({direction})
  }

  const isSelected = (direction) => {
    return cutPlanes.findIndex((cutPlane) => cutPlane.direction === direction) > -1
  }

  // An array, not a Fragment: MUI's Menu doesn't take a Fragment child.
  const items = [
    <MenuItem
      key='y'
      onClick={() => onToggle('y')}
      selected={isSelected('y')}
      aria-checked={isSelected('y') ? 'true' : 'false'}
      data-testid='menu-item-plan'
    >
      <SvgIcon><PlanIcon className='icon-share'/></SvgIcon>
      <Typography>Plan</Typography>
    </MenuItem>,
    <MenuItem
      key='x'
      onClick={() => onToggle('x')}
      selected={isSelected('x')}
      aria-checked={isSelected('x') ? 'true' : 'false'}
      data-testid='menu-item-section'
    >
      <SvgIcon><SectionIcon className='icon-share'/></SvgIcon>
      <Typography>Section</Typography>
    </MenuItem>,
    <MenuItem
      key='z'
      onClick={() => onToggle('z')}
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
        clearPlanes()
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
          the component. */}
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

