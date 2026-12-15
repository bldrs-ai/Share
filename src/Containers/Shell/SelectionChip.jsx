import React, {ReactElement, useState, useSyncExternalStore} from 'react'
import {Box, ButtonBase, MenuList, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  AlternateEmail as MentionIcon,
  Close as ClearIcon,
  EditOutlined as EditIcon,
  FilterCenterFocus as IsolateIcon,
  FormatListBulleted as PropertiesIcon,
  HideSourceOutlined as HideIcon,
  HighlightAlt as SelectionIcon,
  NoteAddOutlined as NewIssueIcon,
  PushPinOutlined as PinIcon,
} from '@mui/icons-material'
import {MENTION_MIME, asMention, requestMention} from '../../Components/Bot/chatMentions'
import {hostedSettingsView} from '../../Components/Bot/assistChatView'
import {requestNoteMention} from '../../Components/Notes/noteMentions'
import {clearSelection, elementToolsState, hideSelected, toggleIsolation} from '../../Components/elementsActions'
import {useIsMobile} from '../../Components/Hooks'
import useExistInFeature from '../../hooks/useExistInFeature'
import modelIdentity from '../../routes/modelIdentity'
import useStore from '../../store/useStore'
import {selectAndFrame} from '../../tools/viewTools'
import BarDropdown from './BarDropdown'
import Capsule, {CAPSULE_CONTROL_CLASS} from './Capsule'
import ToolMenuItem from './ToolMenuItem'
import {openChat} from './ChatPanel'
import {CHAT_TITLE} from './chatState'
import {canEditInChat, editInChat} from './editInChat'
import {elementCrumb} from './pathCrumbs'
import {currentSelectedElement, selectionChipLabel, selectionMention, selectionWash} from './selectionChipState'
import {
  SELECTION_CHIPS_MAX_DESKTOP,
  SELECTION_CHIPS_MAX_PHONE,
  chipRow,
  pinSelection,
  pinsOf,
  resolvingPinKeys,
  selectionCount,
  selectionName,
  selectionPinKey,
  selectionPinRefs,
  serialFor,
  shownPins,
  subscribePins,
  unpinSelection,
} from './selectionPins'
import {HINT_LEAVE_ISOLATION, HINT_MODEL_NOT_READY} from './VisionMenu'
import {
  SELECTION_CHIP_LABEL_MAX_DESKTOP,
  SELECTION_CHIP_LABEL_MAX_PHONE,
  SELECTION_MENU_WIDTH,
} from './shellLayout'


/** The Pin row's hint while the selection's name is still on its way */
export const HINT_NAME_PENDING = 'Once its name has loaded'


/**
 * The selection chips (design/new/interface-shell.md §2.3, Slice 4,
 * Follow-up G and "Follow-up AC", #2487): in one capsule left of the tools,
 * the chips of pinned selections in the order they were pinned, then the
 * selection's own chip while it isn't pinned. Drawn only while there is a
 * chip to draw.
 *
 * - The selection's chip (the active one) is marked by the selection icon
 *   and the scene's selection cyan (selectionChipState.js#selectionWash); a
 *   pinned chip that isn't the selection shows its name alone. A pinned
 *   chip of the selection on screen is the active chip, in its pinned place.
 * - Named after its element (selectionChipState.js#selectionChipLabel):
 *   one element's name; several, the first named one's and `+N`; none
 *   named, "Selection <serial>".
 * - The selection's chip has an Edit pencil beside it while the assistant
 *   could edit that element (`?feature=edit` and `assist`, one element, an
 *   editable model, no isolation): it opens the chat with `Edit <mention>: `
 *   ready to finish (editInChat.js).
 * - Its menu: Isolate, Hide, Mention in chat, Mention in a new issue
 *   (#2488, while Notes are enabled), Pin, Clear on a desktop;
 *   Properties (opens the Properties sheet, slice 3) first on a phone. Pin is
 *   a toggle: ticked while the selection is pinned, a second press unpins.
 * - A pinned chip that isn't the selection selects its element(s) again on
 *   a click, through the assistant's element chips' call
 *   (tools/viewTools.js#selectAndFrame), so the scene, the tree,
 *   Properties, the crumb and the link follow as for any selection.
 * - Past SELECTION_CHIPS_MAX_* chips (D16: three on a desktop, one on a
 *   phone) the oldest pins go into a `+N` chip's menu (selectionPins.js
 *   #chipRow); the selection's chip always stays.
 * - Pins are per model and in page memory only (D18, selectionPins.js):
 *   never in the URL, storage, analytics or Sentry.
 * - On a desktop the chip of one element can be dragged into the chat's
 *   composer, as a copy: it stays here and the selection doesn't change; the
 *   composer inserts an element mention where it is dropped
 *   (Bot/MentionInput.jsx). "Mention in chat" does the same without a drag,
 *   for the keyboard and a phone: it opens the chat and inserts the mention
 *   at the composer's caret (chatMentions.js#requestMention). The same
 *   drag onto a hosted note's or comment's editor inserts the mention there
 *   (Notes/noteMentions.js, #2488), and so does a pinned chip's of one
 *   element; "Mention in a new issue" opens Notes on a new issue whose
 *   description starts with it.
 *
 * Isolate and Hide are ElementsControl's (elementsActions.js), under its
 * conditions: Isolate while the model is ready or to leave isolation,
 * Hide outside isolation. Clear is ElementsControl's too: it leaves
 * isolation first, then calls CadView's `deselectItems`. Isolate, Hide and
 * Pin leave the menu open, as the Vision menu's toggles do; Clear and
 * Properties close it.
 *
 * @property {number} height The capsule's height
 * @property {Function} deselectItems CadView's, through ShellRoot
 * @return {ReactElement|null}
 */
export default function SelectionChip({height, deselectItems}) {
  const isMobile = useIsMobile()
  const modelPath = useStore((state) => state.modelPath)
  const modelId = modelPath ? modelIdentity(modelPath) : null
  const pins = useSyncExternalStore(subscribePins, () => pinsOf(modelId))
  const selectedElements = useStore((state) => state.selectedElements)
  const isModelReady = useStore((state) => state.isModelReady)
  // What a pin resolves against and what names the selection; read below
  // through getState, subscribed here so the row follows them.
  useStore((state) => state.viewer)
  useStore((state) => state.rootElement)
  useStore((state) => state.searchIndex)
  useStore((state) => state.editContext)
  useStore((state) => state.editLog)
  useStore((state) => state.selectedElement)
  useStore((state) => state.selectedAnchorIds)
  useStore((state) => state.selectedOccurrencePath)
  useStore((state) => state.selectedOccurrenceRows)

  const state = useStore.getState()
  const {isSelected} = elementToolsState({selectedElements, isModelReady})
  // The key alone at render: the refs a pin keeps are worked out when the
  // user pins (ActiveChip#togglePin), and every pin is checked in one
  // resolver call (review of #2592: a call per element or per pin cost that
  // many passes over the model at each render).
  const activeKey = isSelected ? selectionPinKey(state) : ''
  const resolving = resolvingPinKeys(pins, state)
  const shown = shownPins(pins, (pin) => resolving.has(pin.key))
  const {chips, overflow} = chipRow({
    pins: shown,
    activeKey,
    hasActive: isSelected,
    max: isMobile ? SELECTION_CHIPS_MAX_PHONE : SELECTION_CHIPS_MAX_DESKTOP,
  })
  if (chips.length === 0) {
    return null
  }
  return (
    <Capsule height={height} sx={{flex: '0 0 auto', minWidth: 0}} role='group' aria-label='Selections' data-testid='SelectionChips'>
      {overflow.length > 0 && <OverflowChip height={height} pins={overflow}/>}
      {chips.map(({pin, isActive}) => (isActive ?
        <ActiveChip
          // One key for the active chip, pinned or not, so pinning it from
          // its menu keeps the menu open (Pin is a toggle).
          key='-active'
          height={height}
          pin={pin}
          activeKey={activeKey}
          modelId={modelId}
          deselectItems={deselectItems}
        /> :
        <PinnedChip key={pin.key} height={height} pin={pin}/>
      ))}
    </Capsule>
  )
}


/**
 * Select a pin's element(s) again. The refs resolved when the row was drawn
 * (selectionPins.js#shownPins); a model changed under the click selects
 * nothing, as an element chip's click does (Bot/RefChip.jsx).
 *
 * @param {object} pin
 */
function selectPin(pin) {
  try {
    selectAndFrame(pin.refs)
  } catch {
    // The model changed under the click: nothing moved.
  }
}


/**
 * The shared look of a chip in the row: a capsule control as tall as the
 * capsule (a phone's 44px target), its label cut with an ellipsis.
 *
 * @param {object} theme
 * @param {number} height
 * @return {object} sx
 */
function chipSx(theme, height) {
  return {
    'height': height,
    'flex': '0 0 auto',
    'boxSizing': 'border-box',
    'px': 1,
    'gap': 0.75,
    'display': 'inline-flex',
    'alignItems': 'center',
    'whiteSpace': 'nowrap',
    'borderRadius': `${theme.shape.borderRadius}px`,
    'color': theme.palette.text.primary,
    ...theme.typography.caption,
    '&.Mui-focusVisible': {
      outline: `2px solid ${theme.palette.accent.main}`,
      outlineOffset: '-2px',
    },
  }
}


/**
 * @param {boolean} isMobile
 * @return {object} sx for a chip's name, cut with an ellipsis
 */
function nameSx(isMobile) {
  return {
    maxWidth: isMobile ? SELECTION_CHIP_LABEL_MAX_PHONE : SELECTION_CHIP_LABEL_MAX_DESKTOP,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  }
}


/**
 * A pinned chip that isn't the selection: its name alone, no wash. A click
 * selects it again.
 *
 * @property {number} height The capsule's height
 * @property {object} pin The pin it draws
 * @return {ReactElement}
 */
function PinnedChip({height, pin}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const label = `Select ${pin.label}${pin.count > 1 ? ` (${pin.count} elements)` : ''}, pinned`
  // A pin of one element drags into the chat or a note as its mention
  // (#2488), as the selection's chip does, with the label it shows.
  const mention = pin.refs.length === 1 ? asMention({label: pin.label, ref: pin.refs[0]}) : null
  const onDragStart = (event) => {
    if (!mention) {
      event.preventDefault()
      return
    }
    event.dataTransfer.setData(MENTION_MIME, JSON.stringify(mention))
    event.dataTransfer.effectAllowed = 'copy'
  }
  return (
    <ButtonBase
      aria-label={label}
      title={label}
      onClick={() => selectPin(pin)}
      draggable={!isMobile && Boolean(mention)}
      onDragStart={onDragStart}
      className={CAPSULE_CONTROL_CLASS}
      sx={{
        ...chipSx(theme, height),
        'color': theme.palette.text.secondary,
        '&:hover': {backgroundColor: theme.palette.action.hover},
      }}
      data-testid='SelectionChip-Pinned'
      data-pin-key={pin.key}
    >
      <Box component='span' sx={nameSx(isMobile)}>{pin.label}</Box>
    </ButtonBase>
  )
}


/**
 * The `+N` chip (D16): the pins that don't fit, oldest first, in a menu;
 * a row selects its pin again.
 *
 * @property {number} height The capsule's height
 * @property {Array<object>} pins The pins that don't fit
 * @return {ReactElement}
 */
function OverflowChip({height, pins}) {
  const theme = useTheme()
  const [anchorEl, setAnchorEl] = useState(null)
  const [isOpen, setIsOpen] = useState(false)
  const label = `${pins.length} more pinned ${pins.length === 1 ? 'selection' : 'selections'}`
  const iconSx = {fontSize: theme.typography.h6.fontSize}
  return (
    <>
      <ButtonBase
        ref={setAnchorEl}
        aria-label={label}
        title={label}
        aria-haspopup='menu'
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className={CAPSULE_CONTROL_CLASS}
        sx={{
          ...chipSx(theme, height),
          'color': theme.palette.text.secondary,
          'fontVariantNumeric': 'tabular-nums',
          'backgroundColor': isOpen ? theme.palette.action.selected : 'transparent',
          '&:hover': {backgroundColor: theme.palette.action.hover},
        }}
        data-testid='SelectionChip-Overflow'
      >
        {`+${pins.length}`}
      </ButtonBase>
      <BarDropdown
        anchorEl={anchorEl}
        open={isOpen}
        onClose={() => setIsOpen(false)}
        role='presentation'
        placement='top-start'
        sx={{width: SELECTION_MENU_WIDTH}}
        data-testid='SelectionChip-OverflowMenu'
      >
        <MenuList aria-label='Pinned selections' autoFocusItem={isOpen} sx={{p: 0.5}}>
          {pins.map((pin) => (
            <ToolMenuItem
              key={pin.key}
              label={pin.label}
              icon={<PinIcon sx={iconSx}/>}
              onClick={() => {
                setIsOpen(false)
                selectPin(pin)
              }}
              data-testid='SelectionChip-OverflowRow'
              data-pin-key={pin.key}
            />
          ))}
        </MenuList>
      </BarDropdown>
    </>
  )
}


/**
 * The selection's own chip, pinned or not, with its menu.
 *
 * @property {number} height The capsule's height
 * @property {object|null} pin the selection's pin, null while it isn't pinned
 * @property {string} activeKey the selection's key, '' before the model can
 *   name it (selectionPins.js#selectionPinKey)
 * @property {string|null} modelId the model's identity, the pins' key
 * @property {Function} deselectItems CadView's, for Clear
 * @return {ReactElement}
 */
function ActiveChip({height, pin, activeKey, modelId, deselectItems}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const viewer = useStore((state) => state.viewer)
  const model = useStore((state) => state.model)
  const selectedElements = useStore((state) => state.selectedElements)
  // Read through currentSelectedElement below; subscribed so the chip
  // follows the properties' arrival and the selection they belong to.
  useStore((state) => state.selectedElement)
  useStore((state) => state.selectedAnchorIds)
  useStore((state) => state.selectedOccurrencePath)
  const isModelReady = useStore((state) => state.isModelReady)
  const isIsolated = useStore((state) => state.isTempIsolationModeOn)
  const isPropertiesEnabled = useStore((state) => state.isPropertiesEnabled)
  const setIsPropertiesVisible = useStore((state) => state.setIsPropertiesVisible)
  const isNotesEnabled = useStore((state) => state.isNotesEnabled)
  const setIsNotesVisible = useStore((state) => state.setIsNotesVisible)
  const setIsCreateNoteVisible = useStore((state) => state.setIsCreateNoteVisible)
  // The Edit pencil's condition (editInChat.js); subscribed so it follows.
  const canEdit = useStore(canEditInChat)
  const isAssistOn = useExistInFeature('assist')
  const [anchorEl, setAnchorEl] = useState(null)
  const [isOpen, setIsOpen] = useState(false)

  const {canIsolateOrHide} = elementToolsState({selectedElements, isModelReady})
  const state = useStore.getState()
  const count = selectionCount(state)
  const close = () => setIsOpen(false)
  // The card's first line and a mention's label: the top bar's element
  // crumb (its fallback for an unnamed element is its type and id).
  // Null while the properties are still the selection before's
  // (selectionChipState.js#currentSelectedElement), so no row or label
  // carries that element's name.
  const crumb = selectedElements.length === 1 ?
    (elementCrumb(model, currentSelectedElement(state))?.label ?? null) : null
  const {name, isKnown} = selectionName(state)
  const serial = (!name && isKnown) ? serialFor(modelId, activeKey) : null
  const live = selectionChipLabel({count, name, serial, isMobile})
  // A pinned chip keeps the text it was pinned with.
  const text = pin ? pin.label : live.text
  const isName = pin ? true : live.isName
  const label = pin ? `The selection: ${pin.label}${count > 1 ? ` (${count} elements)` : ''}, pinned` : live.label
  // The mention is worked out when it's used (a drag's start, the menu
  // row), from the store as it is then.
  const mentionNow = () => (crumb ? selectionMention(useStore.getState(), crumb) : null)
  const canMention = selectedElements.length === 1 && Boolean(crumb)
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
  // D19's note row (#2488): Notes opened on a new issue whose description
  // starts with the mention (noteMentions.js#requestNoteMention, taken by
  // the hosted issue form). The keyboard's and a phone's way into a note.
  const mentionInNewIssue = () => {
    const mention = mentionNow()
    close()
    if (!mention) {
      return
    }
    requestNoteMention(mention)
    setIsNotesVisible(true)
    setIsCreateNoteVisible(true)
  }
  const togglePin = () => {
    if (pin) {
      unpinSelection(modelId, pin.key)
    } else {
      // The refs, with their stable GlobalIds, only now
      // (selectionPins.js#selectionPinRefs).
      const {key, refs} = selectionPinRefs(useStore.getState())
      if (key === activeKey) {
        pinSelection(modelId, {key, refs, label: live.text, count})
      }
    }
  }
  // A pin needs the selection's refs (the model's tree and viewer) and a
  // name to keep; until then the row says what it waits for.
  let pinHint = null
  if (!pin && (activeKey === '' || !modelId)) {
    pinHint = HINT_MODEL_NOT_READY
  } else if (!pin && !live.isName) {
    pinHint = HINT_NAME_PENDING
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
    <Box sx={{display: 'flex', flex: '0 0 auto'}} data-testid='SelectionChip'>
      <ButtonBase
        ref={setAnchorEl}
        aria-label={label}
        title={label}
        aria-haspopup='menu'
        aria-expanded={isOpen}
        aria-current='true'
        onClick={() => setIsOpen(!isOpen)}
        draggable={!isMobile && canMention}
        onDragStart={onDragStart}
        className={CAPSULE_CONTROL_CLASS}
        sx={{
          // The capsule's height, not 100% of its content box (2px less
          // for the hairline): the 44px target on a phone, as TopBar2's
          // buttons are sized.
          ...chipSx(theme, height),
          'backgroundColor': selectionWash(theme, isOpen),
          '&:hover': {
            backgroundColor: selectionWash(theme, true),
          },
        }}
        data-testid='SelectionChip-Button'
        data-pin-key={pin ? pin.key : undefined}
      >
        {/* The active chip's mark (#2487): a pinned chip that isn't the
            selection has none. */}
        <SelectionIcon
          sx={{fontSize: theme.typography.body1.fontSize, color: theme.palette.text.secondary}}
          data-testid='SelectionChip-ActiveMark'
        />
        <Box
          component='span'
          sx={isName ? nameSx(isMobile) : {fontVariantNumeric: 'tabular-nums'}}
          data-testid='SelectionChip-Label'
        >
          {text}
        </Box>
      </ButtonBase>
      {(canEdit && isAssistOn && Boolean(crumb)) && (
        <ButtonBase
          aria-label={`Edit ${crumb} with ${CHAT_TITLE}`}
          title={`Edit with ${CHAT_TITLE}`}
          onClick={() => editInChat(useStore.getState(), crumb)}
          className={CAPSULE_CONTROL_CLASS}
          sx={{
            ...chipSx(theme, height),
            'width': height,
            'justifyContent': 'center',
            '&:hover': {backgroundColor: theme.palette.action.hover},
          }}
          data-testid='SelectionChip-Edit'
        >
          <EditIcon sx={{fontSize: theme.typography.body1.fontSize}}/>
        </ButtonBase>
      )}
      <BarDropdown
        anchorEl={anchorEl}
        open={isOpen}
        onClose={close}
        role='presentation'
        placement='top-end'
        sx={{width: SELECTION_MENU_WIDTH}}
        data-testid='SelectionMenu'
      >
        {crumb && (
          <Typography
            variant='caption'
            noWrap
            title={crumb}
            sx={{px: 1.5, pt: 1, color: theme.palette.text.secondary}}
          >
            {crumb}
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
          {(canMention && isNotesEnabled) && (
            <ToolMenuItem
              label='Mention in a new issue'
              icon={<NewIssueIcon sx={iconSx}/>}
              onClick={mentionInNewIssue}
              data-testid='SelectionMenu-NewIssue'
            />
          )}
          <ToolMenuItem
            label='Pin'
            icon={<PinIcon sx={iconSx}/>}
            isChecked={Boolean(pin)}
            disabledHint={pinHint}
            onClick={togglePin}
            data-testid='SelectionMenu-Pin'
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
    </Box>
  )
}
