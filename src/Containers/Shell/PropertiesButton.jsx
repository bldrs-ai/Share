import React, {ReactElement, useState} from 'react'
import {Box, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  FormatListBulleted as PropertiesIcon,
  PushPinOutlined as PinIcon,
} from '@mui/icons-material'
import {useIsMobile} from '../../Components/Hooks'
import {PropertiesBody} from '../../Components/Properties/PropertiesPanel'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import ShellIconButton from './ShellIconButton'
import {PANEL_PROPERTIES} from './panels'
import {PANEL_BUTTON_DESKTOP, PANEL_HEADER_GAP, PANEL_HEADER_HEIGHT_DESKTOP} from './shellLayout'


/** The Properties dropdown's width (§2.1, from the mocks) */
export const PROPERTIES_DROPDOWN_WIDTH = 320


/** The Properties dropdown's tallest (§2.1, from the mocks) */
export const PROPERTIES_DROPDOWN_MAX_HEIGHT = 420


/** The dropdown's id, for the button's `aria-controls` */
const PROPERTIES_DROPDOWN_ID = 'PropertiesDropdown'


/**
 * The top bar's Properties button (design/new/interface-shell.md §2.1,
 * §2.4, Slice 3). It flips `isPropertiesVisible`, as PropertiesControl
 * does; ShellMounts#PropertiesSync keeps the `p` hash and the panel host in
 * step with that flag.
 *
 * - Desktop: Properties is a 320px dropdown under the button, at most
 *   420px tall, whose Pin moves it into the panel host as a pinned panel.
 *   While pinned the button minimizes and restores it, as the mocks do.
 * - Phone: the button sits after the crumbs in the path capsule and
 *   Properties is a sheet (the host's phone tenant).
 *
 * Drawn only while an element is selected (TopBar2, PathCapsule;
 * Follow-up M, #2515), as PropertiesControl is hidden then. Clearing the
 * selection takes the button away but leaves `isPropertiesVisible` as it
 * was: a pinned Properties stays in the panel host (empty, with its own
 * header), and an open dropdown, which hangs from the button, is drawn
 * again under it with the next selection, as it stayed open before.
 *
 * @property {number} size The button's size: the capsule's height
 * @return {ReactElement}
 */
export default function PropertiesButton({size}) {
  const isMobile = useIsMobile()
  const theme = useTheme()
  const isPropertiesVisible = useStore((state) => state.isPropertiesVisible)
  const setIsPropertiesVisible = useStore((state) => state.setIsPropertiesVisible)
  const isPinned = useStore((state) =>
    state.openPanels.includes(PANEL_PROPERTIES) && state.pinnedPanels.includes(PANEL_PROPERTIES))
  const isMinimized = useStore((state) => state.minimizedPanels.includes(PANEL_PROPERTIES))
  const toggleMinimized = useStore((state) => state.toggleMinimized)
  // State, not a ref: a cold `#p:` link opens the dropdown on the first
  // render that has the button to hang from.
  const [anchorEl, setAnchorEl] = useState(null)

  const isPinnedHere = !isMobile && isPinned
  const isDropdownOpen = !isMobile && isPropertiesVisible && !isPinned

  // Pinned, a click minimizes or restores the pinned panel, but the name
  // stays 'Properties': the panel's own header has the Minimize and Restore
  // buttons by those names.
  const onClick = () => {
    if (isPinnedHere) {
      toggleMinimized(PANEL_PROPERTIES)
    } else {
      setIsPropertiesVisible(!isPropertiesVisible)
    }
  }
  // Open in the host, then pin: pinPanel ignores a panel that isn't open.
  // Both are synchronous store writes, so the host never draws it floating.
  const onPin = () => {
    const {openPanel, pinPanel} = useStore.getState()
    openPanel(PANEL_PROPERTIES)
    pinPanel(PANEL_PROPERTIES)
  }
  return (
    <>
      <ShellIconButton
        ref={setAnchorEl}
        label='Properties'
        isActive={isPropertiesVisible && !isMinimized}
        aria-expanded={isMobile || isPinnedHere ? undefined : isDropdownOpen}
        aria-haspopup={isMobile || isPinnedHere ? undefined : 'dialog'}
        aria-controls={isDropdownOpen ? PROPERTIES_DROPDOWN_ID : undefined}
        onClick={onClick}
        size={size}
        data-testid='TopBar2-Properties'
      >
        <PropertiesIcon className='icon-share'/>
      </ShellIconButton>
      {!isMobile && (
        <BarDropdown
          anchorEl={anchorEl}
          open={isDropdownOpen}
          id={PROPERTIES_DROPDOWN_ID}
          onClose={() => setIsPropertiesVisible(false)}
          label='Properties'
          sx={{width: PROPERTIES_DROPDOWN_WIDTH, maxHeight: PROPERTIES_DROPDOWN_MAX_HEIGHT}}
          data-testid='PropertiesDropdown'
        >
          <Box
            sx={{
              flex: '0 0 auto',
              display: 'flex',
              alignItems: 'center',
              gap: `${PANEL_HEADER_GAP}px`,
              minHeight: PANEL_HEADER_HEIGHT_DESKTOP,
              pl: 1.5,
              pr: '6px',
            }}
          >
            <Typography
              variant='body1'
              component='h2'
              noWrap
              sx={{flex: '1 1 auto', minWidth: 0, fontWeight: 'fontWeightMedium'}}
            >
              Properties
            </Typography>
            <ShellIconButton label='Pin Properties' onClick={onPin} size={PANEL_BUTTON_DESKTOP}>
              <PinIcon sx={{fontSize: theme.typography.body1.fontSize}}/>
            </ShellIconButton>
          </Box>
          <Box sx={{flex: '1 1 auto', minHeight: 0, overflow: 'auto', px: 1, pb: 1}}>
            <PropertiesBody/>
          </Box>
        </BarDropdown>
      )}
    </>
  )
}
