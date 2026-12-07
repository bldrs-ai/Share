import React, {ReactElement, useState} from 'react'
import {Box, ButtonBase, MenuList, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  AlternateEmail as MentionIcon,
  Close as ClearIcon,
  FilterCenterFocus as IsolateIcon,
  FormatListBulleted as PropertiesIcon,
  HideSourceOutlined as HideIcon,
  HighlightAlt as SelectionIcon,
} from '@mui/icons-material'
import {MENTION_MIME, requestMention} from '../../Components/Bot/chatMentions'
import {hostedSettingsView} from '../../Components/Bot/assistChatView'
import {clearSelection, elementToolsState, hideSelected, toggleIsolation} from '../../Components/elementsActions'
import {useIsMobile} from '../../Components/Hooks'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import Capsule, {CAPSULE_CONTROL_CLASS} from './Capsule'
import ToolMenuItem from './ToolMenuItem'
import {openChat} from './ChatPanel'
import {elementCrumb} from './pathCrumbs'
import {selectionChipLabel, selectionMention, selectionWash} from './selectionChipState'
import {HINT_LEAVE_ISOLATION, HINT_MODEL_NOT_READY} from './VisionMenu'
import {
  SELECTION_CHIP_LABEL_MAX_DESKTOP,
  SELECTION_CHIP_LABEL_MAX_PHONE,
  SELECTION_MENU_WIDTH,
} from './shellLayout'


/**
 * The selection chip (design/new/interface-shell.md §2.3, Slice 4): what
 * is selected, in a capsule of its own left of the tools, with a menu of
 * what can be done with it. Shown only while something is selected.
 *
 * - One element: its name, the same one the menu's first line shows (the
 *   top bar's element crumb, pathCrumbs.js#elementCrumb, as the Mobile
 *   board's menu does), cut with an ellipsis, the whole name in the
 *   tooltip (Follow-up G, #2498). Several: "Selected N" on a desktop, the
 *   count on a phone (selectionChipState.js#selectionChipLabel).
 * - Tinted with the scene's selection cyan (selectionChipState.js
 *   #selectionWash), so chip and element read as one thing.
 * - Desktop menu: Isolate, Hide, Mention in chat, Clear. Phone: Properties
 *   (opens the Properties sheet, slice 3) first.
 * - On a desktop the chip of one element can be dragged into the chat's
 *   composer, as a copy: it stays here and the selection doesn't change; the
 *   composer inserts an element mention where it is dropped
 *   (Bot/MentionInput.jsx). "Mention in chat" does the same without a drag,
 *   for the keyboard and a phone: it opens the chat and inserts the mention
 *   at the composer's caret (chatMentions.js#requestMention).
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
  const name = count === 1 ? (elementCrumb(model, selectedElement)?.label ?? null) : null
  const {text, isName, label} = selectionChipLabel({count, name, isMobile})
  // The mention is worked out when it's used (a drag's start, the menu
  // row), from the store as it is then.
  const mentionNow = () => (name ? selectionMention(useStore.getState(), name) : null)
  const canMention = count === 1 && Boolean(name)
  const onDragStart = (event) => {
    const mention = mentionNow()
    if (!mention) {
      event.preventDefault()
      return
    }
    // Only the mention's own type: a drop on any other field does nothing.
    event.dataTransfer.setData(MENTION_MIME, JSON.stringify(mention))
    event.dataTransfer.effectAllowed = 'copy'
  }
  const mentionInChat = () => {
    const mention = mentionNow()
    close()
    if (!mention) {
      return
    }
    // The composer is drawn only in the chat's message view.
    hostedSettingsView.set(false)
    requestMention(mention)
    // Focused once the chat is drawn (ChatPanel's focus request waits for a
    // phone's sheet to be on screen, which a focus at mount can't), with the
    // caret after the mention, where MentionInput left it.
    openChat({focus: true})
  }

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
        draggable={!isMobile && canMention}
        onDragStart={onDragStart}
        className={CAPSULE_CONTROL_CLASS}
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
          'backgroundColor': selectionWash(theme, isOpen),
          'color': theme.palette.text.primary,
          ...theme.typography.caption,
          '&:hover': {
            backgroundColor: selectionWash(theme, true),
          },
          '&.Mui-focusVisible': {
            outline: `2px solid ${theme.palette.accent.main}`,
            outlineOffset: '-2px',
          },
        }}
        data-testid='SelectionChip-Button'
      >
        <SelectionIcon sx={{fontSize: theme.typography.body1.fontSize, color: theme.palette.text.secondary}}/>
        <Box
          component='span'
          sx={{
            ...(isName ?
              {
                maxWidth: isMobile ? SELECTION_CHIP_LABEL_MAX_PHONE : SELECTION_CHIP_LABEL_MAX_DESKTOP,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              } :
              {fontVariantNumeric: 'tabular-nums'}),
          }}
          data-testid='SelectionChip-Label'
        >
          {text}
        </Box>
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
          {canMention && (
            <ToolMenuItem
              label='Mention in chat'
              icon={<MentionIcon sx={iconSx}/>}
              onClick={mentionInChat}
              data-testid='SelectionMenu-Mention'
            />
          )}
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
