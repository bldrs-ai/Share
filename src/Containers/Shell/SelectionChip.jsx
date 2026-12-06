import React, {ReactElement, useState} from 'react'
import {Box, ButtonBase, MenuList, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  Close as ClearIcon,
  FilterCenterFocus as IsolateIcon,
  FormatListBulleted as PropertiesIcon,
  HideSourceOutlined as HideIcon,
  HighlightAlt as SelectionIcon,
} from '@mui/icons-material'
import {clearSelection, elementToolsState, hideSelected, toggleIsolation} from '../../Components/elementsActions'
import {useIsMobile} from '../../Components/Hooks'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import Capsule from './Capsule'
import ToolMenuItem from './ToolMenuItem'
import {elementCrumb} from './pathCrumbs'
import {HINT_LEAVE_ISOLATION, HINT_MODEL_NOT_READY} from './VisionMenu'


/** The selection menu's width, from the Mobile board */
export const SELECTION_MENU_WIDTH = 220


/**
 * The selection chip (design/new/interface-shell.md §2.3, Slice 4): what
 * is selected, in a capsule of its own left of the tools, with a menu of
 * what can be done with it. Shown only while something is selected.
 *
 * - Desktop: "Selected" and the count, as the mocks' set chip; menu
 *   Isolate, Hide, Clear.
 * - Phone: the count; menu Properties (opens the Properties sheet, slice 3),
 *   Isolate, Hide, Clear.
 * - The menu's first line names the element when one is selected, by the
 *   top bar's element crumb (pathCrumbs.js#elementCrumb), as the Mobile
 *   board's does.
 *
 * Isolate and Hide are ElementsControl's (elementsActions.js), under its
 * conditions: Isolate while the model is ready or to leave isolation,
 * Hide outside isolation. Clear is ElementsControl's too: it leaves
 * isolation first, then calls CadView's `deselectItems`. Isolate and Hide
 * leave the menu open, as the Vision menu's toggles do; Clear and
 * Properties close it.
 *
 * @property {number} height The capsule's height
 * @property {Function} deselectItems CadView's, through ShellRoot
 * @return {ReactElement|null}
 */
export default function SelectionChip({height, deselectItems}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const viewer = useStore((state) => state.viewer)
  const model = useStore((state) => state.model)
  const selectedElements = useStore((state) => state.selectedElements)
  const selectedElement = useStore((state) => state.selectedElement)
  const isModelReady = useStore((state) => state.isModelReady)
  const isIsolated = useStore((state) => state.isTempIsolationModeOn)
  const isPropertiesEnabled = useStore((state) => state.isPropertiesEnabled)
  const setIsPropertiesVisible = useStore((state) => state.setIsPropertiesVisible)
  const [anchorEl, setAnchorEl] = useState(null)
  const [isOpen, setIsOpen] = useState(false)

  const {isSelected, canIsolateOrHide} = elementToolsState({selectedElements, isModelReady})
  if (!isSelected) {
    return null
  }
  const count = selectedElements.length
  const close = () => setIsOpen(false)
  const name = count === 1 ? elementCrumb(model, selectedElement)?.label : null
  const label = `The selection: ${count} ${count === 1 ? 'element' : 'elements'}`

  // A selection made on a load's preview comes before the model the
  // isolator acts on (elementsActions.js#elementToolsState).
  let hideHint = null
  if (isIsolated) {
    hideHint = HINT_LEAVE_ISOLATION
  } else if (!canIsolateOrHide) {
    hideHint = HINT_MODEL_NOT_READY
  }
  const iconSx = {fontSize: theme.typography.h6.fontSize}
  return (
    <Capsule height={height} sx={{flex: '0 0 auto'}} data-testid='SelectionChip'>
      <ButtonBase
        ref={setAnchorEl}
        aria-label={label}
        title={label}
        aria-haspopup='menu'
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        sx={{
          // The capsule's height, not 100% of its content box (2px less
          // for the hairline): the 44px target on a phone, as TopBar2's
          // buttons are sized.
          'height': height,
          'flex': '0 0 auto',
          'boxSizing': 'border-box',
          'px': 1,
          'gap': 0.75,
          'display': 'inline-flex',
          'alignItems': 'center',
          'whiteSpace': 'nowrap',
          'borderRadius': `${theme.shape.borderRadius}px`,
          'backgroundColor': isOpen ? theme.palette.secondary.selected : 'transparent',
          ...theme.typography.caption,
          '&:hover': {
            backgroundColor: isOpen ? theme.palette.secondary.selected : theme.palette.action.hover,
          },
          '&.Mui-focusVisible': {
            outline: `2px solid ${theme.palette.accent.main}`,
            outlineOffset: '-2px',
          },
        }}
        data-testid='SelectionChip-Button'
      >
        <SelectionIcon sx={{fontSize: theme.typography.body1.fontSize, color: theme.palette.text.secondary}}/>
        {!isMobile && <span>Selected</span>}
        <Box component='span' sx={{fontVariantNumeric: 'tabular-nums'}}>{count}</Box>
      </ButtonBase>
      <BarDropdown
        anchorEl={anchorEl}
        open={isOpen}
        onClose={close}
        role='presentation'
        placement='top-end'
        sx={{width: SELECTION_MENU_WIDTH}}
        data-testid='SelectionMenu'
      >
        {name && (
          <Typography
            variant='caption'
            noWrap
            title={name}
            sx={{px: 1.5, pt: 1, color: theme.palette.text.secondary}}
          >
            {name}
          </Typography>
        )}
        <MenuList aria-label='The selection' autoFocusItem={isOpen} disabledItemsFocusable sx={{p: 0.5}}>
          {(isMobile && isPropertiesEnabled) && (
            <ToolMenuItem
              label='Properties'
              icon={<PropertiesIcon sx={iconSx}/>}
              onClick={() => {
                close()
                setIsPropertiesVisible(true)
              }}
              data-testid='SelectionMenu-Properties'
            />
          )}
          <ToolMenuItem
            label='Isolate'
            icon={<IsolateIcon sx={iconSx}/>}
            isChecked={isIsolated}
            // Leaving isolation is always offered; entering it needs the
            // model.
            disabledHint={(canIsolateOrHide || isIsolated) ? null : HINT_MODEL_NOT_READY}
            onClick={() => toggleIsolation(viewer)}
            data-testid='SelectionMenu-Isolate'
          />
          <ToolMenuItem
            label='Hide'
            icon={<HideIcon sx={iconSx}/>}
            disabledHint={hideHint}
            onClick={() => hideSelected(viewer)}
            data-testid='SelectionMenu-Hide'
          />
          <ToolMenuItem
            label='Clear'
            icon={<ClearIcon sx={iconSx}/>}
            onClick={() => {
              close()
              clearSelection(viewer, isIsolated, deselectItems)
            }}
            data-testid='SelectionMenu-Clear'
          />
        </MenuList>
      </BarDropdown>
    </Capsule>
  )
}
