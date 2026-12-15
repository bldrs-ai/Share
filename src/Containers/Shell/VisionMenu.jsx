import React, {ReactElement, useState} from 'react'
import {Badge, Divider, MenuList} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  Close as RemoveIcon,
  CropOutlined as CutIcon,
  DirectionsWalk as WalkIcon,
  FilterCenterFocus as IsolateIcon,
  HideSourceOutlined as HideIcon,
  SlideshowOutlined as PresentIcon,
  TuneOutlined as DisplayIcon,
  VisibilityOutlined as VisionIcon,
} from '@mui/icons-material'
import {
  elementToolsState,
  hasHiddenElements,
  hideSelected,
  setHidesOn,
  setIsolationOn,
  toggleIsolation,
} from '../../Components/elementsActions'
import {useIsMobile} from '../../Components/Hooks'
import {toggleWalk} from '../../Components/Walk/WalkControl'
import {VIEW_CARD_CUT, VIEW_CARD_DISPLAY} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import ShellIconButton from './ShellIconButton'
import ToolMenuItem from './ToolMenuItem'
import {PRESENT_MODE_LABEL, VISION_BUTTON_ID, setPresentMode} from './presentModeState'
import {TOOL_HIDE, TOOL_ISOLATE, turnToolOff, useViewTools} from './viewToolsState'
import {useViewHosts} from './viewHosts'
import {VISION_MENU_WIDTH} from './shellLayout'


/** Why Isolate and Hide can't act: they act on the selection */
export const HINT_SELECT_FIRST = 'Select an element first'


/** Why Hide and Cut can't act during isolation (as ElementsControl hides them) */
export const HINT_LEAVE_ISOLATION = 'Leave isolation first'


/** Why Cut and Walk wait */
export const HINT_MODEL_NOT_READY = 'Once the model has loaded'


/** A row's second line while its tool is kept but switched off (#2609) */
export const DETAIL_OFF = 'Off'


/** Why Display can't act: nothing in its card applies */
export const HINT_NOTHING_TO_ADJUST = 'Nothing to adjust for this model'


/**
 * The Vision eye and its menu, at the bottom bar's right end (design/new/
 * interface-shell.md §2.3, Slice 4): Isolate, Hide, Cut, Walk, Display, in
 * that order, opened by a click (never on hover). Slice 9 (#2469) adds
 * Present mode after a divider, on both form factors: a toggle, ticked
 * while on, that closes the menu (the bars it hangs from are leaving); on a
 * peeked bar, unticking it is the pointer's and the phone's way out
 * (presentModeState.js).
 *
 * - Isolate, Hide and Walk are toggles and leave the menu open, so several
 *   can be set (the mocks' rule); Cut and Display open their card and close
 *   it. A row that is on is ticked, which is how a phone, with no room for
 *   tool chips, shows which tools are on; the eye's badge counts them.
 * - Every action is the old shell's: elementsActions.js (ElementsControl's
 *   isolator calls, each noting the user's display change for the live
 *   `#d:` link) and WalkControl's toggle. Each row is offered when the old
 *   shell offers its button, and otherwise is in the Disabled stage with
 *   the reason: Isolate and Hide need a selection (and the model), Hide
 *   and Cut are not offered during isolation, Walk needs the model (and is
 *   left out where the viewer has no walk controller, as WalkControl is).
 * - Isolate and Hide are checkboxes of their tool being on (Follow-up AM,
 *   #2609, as the desktop's tool chips): with none held, a press isolates or
 *   hides the selection; held, a press switches the isolation or the hides
 *   off, kept (the row unticked, its second line "Off"), and the next
 *   switches them on as they were. While one is held a row under it removes
 *   it, as the chip's × does: Leave isolation, and Show hidden elements (the
 *   old shell's Show all, which ends the isolation too). Hiding more while
 *   some are hidden is the selection chip's Hide. This is a phone's way to
 *   both actions, with no tool chips.
 * - The eye's badge counts the tools held, on or off: each is a chip on a
 *   desktop, which stays while off. Its name says how many of them are off.
 *
 * @property {HTMLElement|null} anchorEl The eye, once mounted
 * @property {Function} setAnchorEl The eye's callback ref
 * @property {number} size The eye's size: the capsule's height
 * @return {ReactElement}
 */
export default function VisionMenu({anchorEl, setAnchorEl, size}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const viewer = useStore((state) => state.viewer)
  const selectedElements = useStore((state) => state.selectedElements)
  const isModelReady = useStore((state) => state.isModelReady)
  const isIsolated = useStore((state) => state.isTempIsolationModeOn)
  const isIsolationOff = useStore((state) => state.isIsolationOff)
  const hiddenElements = useStore((state) => state.hiddenElements)
  const isHidingOff = useStore((state) => state.isHidingOff)
  const cutCount = useStore((state) => state.cutPlanes.length)
  const walkMode = useStore((state) => state.walkMode)
  const hasWalk = useStore((state) => state.walkController !== null)
  const canToggleViewCube = useStore((state) => !state.isTempIsolationModeOn && state.walkMode === 'off')
  const setViewCard = useStore((state) => state.setViewCard)
  const {isDisplayOffered} = useViewHosts()
  const viewTools = useViewTools()
  const onToolCount = viewTools.tools.length
  const offToolCount = viewTools.off.size
  const isPresentMode = useStore((state) => state.isPresentMode)
  const [isOpen, setIsOpen] = useState(false)

  const {canIsolateOrHide} = elementToolsState({selectedElements, isModelReady})
  const hasHidden = hasHiddenElements(hiddenElements)
  const close = () => setIsOpen(false)
  const openCard = (card) => {
    close()
    setViewCard(card)
  }

  let isolateHint = null
  if (!canIsolateOrHide && !isIsolated && !isIsolationOff) {
    isolateHint = HINT_SELECT_FIRST
  }
  // Hide and Show all work inside an isolation as outside it (#2546).
  let hideHint = null
  if (!canIsolateOrHide && !hasHidden && !isHidingOff) {
    hideHint = HINT_SELECT_FIRST
  }
  const onIsolate = () => {
    if (isIsolated || isIsolationOff) {
      setIsolationOn(viewer, isIsolationOff)
    } else {
      toggleIsolation(viewer)
    }
  }
  const onHide = () => {
    if (hasHidden || isHidingOff) {
      setHidesOn(viewer, isHidingOff)
    } else {
      hideSelected(viewer)
    }
  }
  let visionLabel = 'Vision'
  if (isMobile && onToolCount > 0) {
    visionLabel = offToolCount > 0 ?
      `Vision, ${onToolCount - offToolCount} on, ${offToolCount} off` : `Vision, ${onToolCount} on`
  }
  let cutHint = null
  if (isIsolated) {
    cutHint = HINT_LEAVE_ISOLATION
  } else if (!isModelReady) {
    cutHint = HINT_MODEL_NOT_READY
  }
  const walkHint = (!isModelReady && walkMode === 'off') ? HINT_MODEL_NOT_READY : null
  const displayHint = (!isDisplayOffered && !canToggleViewCube) ? HINT_NOTHING_TO_ADJUST : null

  const iconSx = {fontSize: theme.typography.h6.fontSize}
  return (
    <>
      <ShellIconButton
        ref={setAnchorEl}
        id={VISION_BUTTON_ID}
        // The badge is drawn, so its count is said in the name.
        label={visionLabel}
        isActive={isOpen}
        aria-haspopup='menu'
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        size={size}
        data-testid='BottomBar2-VisionButton'
      >
        {isMobile ?
          <Badge
            // The count of tools that are on; MUI hides a zero.
            badgeContent={onToolCount}
            sx={{
              '& .MuiBadge-badge': {
                backgroundColor: theme.palette.accent.main,
                color: theme.palette.accent.contrastText,
              },
            }}
            data-testid='BottomBar2-VisionBadge'
          >
            <VisionIcon className='icon-share'/>
          </Badge> :
          <VisionIcon className='icon-share'/>}
      </ShellIconButton>
      <BarDropdown
        anchorEl={anchorEl}
        open={isOpen}
        onClose={close}
        role='presentation'
        placement='top-end'
        sx={{width: VISION_MENU_WIDTH}}
        data-testid='VisionMenu'
      >
        <MenuList aria-label='Vision' autoFocusItem={isOpen} disabledItemsFocusable sx={{p: 0.5}}>
          <ToolMenuItem
            label='Isolate'
            icon={<IsolateIcon sx={iconSx}/>}
            isChecked={isIsolated}
            disabledHint={isolateHint}
            detail={isIsolationOff ? DETAIL_OFF : undefined}
            onClick={onIsolate}
            data-testid='VisionMenu-Isolate'
          />
          {(isIsolated || isIsolationOff) && (
            <ToolMenuItem
              label='Leave isolation'
              icon={<RemoveIcon sx={iconSx}/>}
              onClick={() => turnToolOff(TOOL_ISOLATE)}
              data-testid='VisionMenu-Isolate-remove'
            />
          )}
          <ToolMenuItem
            label='Hide'
            icon={<HideIcon sx={iconSx}/>}
            isChecked={hasHidden}
            disabledHint={hideHint}
            detail={isHidingOff ? DETAIL_OFF : undefined}
            onClick={onHide}
            data-testid='VisionMenu-Hide'
          />
          {(hasHidden || isHidingOff) && (
            <ToolMenuItem
              label='Show hidden elements'
              icon={<RemoveIcon sx={iconSx}/>}
              onClick={() => turnToolOff(TOOL_HIDE)}
              data-testid='VisionMenu-Hide-remove'
            />
          )}
          <ToolMenuItem
            label='Cut'
            icon={<CutIcon sx={iconSx}/>}
            disabledHint={cutHint}
            detail={cutCount > 0 ? `${cutCount} on` : undefined}
            onClick={() => openCard(VIEW_CARD_CUT)}
            data-testid='VisionMenu-Cut'
          />
          {hasWalk && (
            <ToolMenuItem
              label='Walk'
              icon={<WalkIcon sx={iconSx}/>}
              isChecked={walkMode !== 'off'}
              disabledHint={walkHint}
              onClick={toggleWalk}
              data-testid='VisionMenu-Walk'
            />
          )}
          <ToolMenuItem
            label='Display'
            icon={<DisplayIcon sx={iconSx}/>}
            disabledHint={displayHint}
            onClick={() => openCard(VIEW_CARD_DISPLAY)}
            data-testid='VisionMenu-Display'
          />
          <Divider/>
          <ToolMenuItem
            label={PRESENT_MODE_LABEL}
            icon={<PresentIcon sx={iconSx}/>}
            isChecked={isPresentMode}
            onClick={() => {
              close()
              setPresentMode(!isPresentMode, isMobile)
            }}
            data-testid='VisionMenu-PresentMode'
          />
        </MenuList>
      </BarDropdown>
    </>
  )
}
