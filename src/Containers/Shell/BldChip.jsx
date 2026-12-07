import React, {ReactElement, useState, useSyncExternalStore} from 'react'
import {Box, Button, ButtonBase, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {ArrowDropUp as CaretUpIcon, AutoAwesome as BldIcon} from '@mui/icons-material'
import {OPENROUTER_KEY_ID} from '../../assist'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import BotSettings from '../../Components/Bot/BotSettings'
import {assistModelChoice} from '../../Components/Bot/assistModelChoice'
import {assistChat, assistCredits, assistKeyStore} from '../../Components/Bot/assistState'
import {meterView} from '../../Components/Bot/meterView'
import {useIsMobile} from '../../Components/Hooks'
import QuotaLimitDialog from '../../Components/Open/QuotaLimitDialog'
import {AI_CREDITS_FEATURE} from '../../quota/aiCredits'
import {aiCreditsCopy} from '../../quota/aiCreditsCopy'
import {TIERS, getTier} from '../../quota/quota'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import Capsule, {CAPSULE_CONTROL_CLASS} from './Capsule'
import {BLD_CHIP_BUTTON_ID, openChat} from './ChatPanel'
import {CHAT_TITLE, modelChoiceLabel, replySummary} from './chatState'
import {
  BLD_CHIP_MAX_WIDTH,
  BLD_DIVIDER_HEIGHT,
  BLD_KEY_CAP_SIZE,
  BLD_METER_TRACK_HEIGHT,
  BLD_METER_TRACK_WIDTH,
  BLD_MODEL_MAX_WIDTH,
  BLD_SETTINGS_WIDTH,
  BLD_USAGE_CARD_WIDTH,
  ICON_SIZE_BOTTOM_DESKTOP,
  ICON_SIZE_MENU_PHONE,
} from './shellLayout'


/** The usage card's title. The meter is the plan's allowance (D6), shown as a share, never an amount. */
export const BLD_USAGE_TITLE = 'AI credits'


/**
 * The bld chip, the bottom bar's left end (design/new/interface-shell.md
 * §2.3, Slice 7). BottomBar2 mounts it only where `assist` is on.
 *
 * Its parts are the mocks' (Follow-up A, #2484):
 * - Its button opens the chat (restored if minimized; on a desktop with the
 *   input focused, as `/` does), or closes it if open. On a desktop it
 *   shows the `/` key cap where a chip's icon goes, then, with the chat
 *   closed, the last reply's opening line (chatState.js#replySummary);
 *   before any reply, the key cap alone. On a phone it shows the bld mark
 *   and the name, as the Mobile board does.
 * - With the chat open, a desktop chip shows instead the usage meter and
 *   the model button. The meter (only for Bldrs' hosted assistant, so not
 *   with a key of the user's own, and only once the relay has reported) is
 *   a bare track filled to the share of the plan's allowance used (D6, the
 *   window nearest its cap, as the relay reports it; meterView.js), its
 *   sentence in its name and tooltip. It opens the usage card: the
 *   sentence, the bar, and once the credits are used up the tier's next
 *   step, which opens the same out-of-credits dialog BotChat's meter does,
 *   the same informational way (`refusal: null`: a reopen the user asked
 *   for, counted by nothing). The used-up state stays inside the chip: a
 *   full track in the theme's error colour (a low one in its warning
 *   colour), the words in the tooltip and the card. The model button's
 *   dropdown is BotSettings as the shell hosts it (`isHosted`, #2509:
 *   controls first, background on linked pages): the model choice (the Pro
 *   menu, or the free models switch) and the key, applied on its OK. Hosted with the
 *   chat's `isHosted`, BotChat leaves its own meter out on a desktop, so it
 *   is shown once. A phone's chip is the button alone; the sheet's BotChat
 *   keeps its meter.
 *
 * Reads only page state the assistant already keeps (assistState.js); it
 * loads nothing and makes no request. The catalogue BotSettings shows Pro
 * is fetched only once its dropdown is open, as in BotChat's settings.
 *
 * @property {number} height The capsule's height
 * @return {ReactElement}
 */
export default function BldChip({height}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const isBotVisible = useStore((state) => state.isBotVisible)
  const setIsBotVisible = useStore((state) => state.setIsBotVisible)
  const {messages} = useSyncExternalStore(assistChat.subscribe, assistChat.get)
  const summary = replySummary(messages)
  const isOpenOnDesktop = isBotVisible && !isMobile

  const onClick = () => {
    if (isBotVisible) {
      setIsBotVisible(false)
    } else {
      openChat({focus: !isMobile})
    }
  }

  return (
    <Capsule
      height={height}
      sx={{flex: '0 1 auto', minWidth: 0, maxWidth: isMobile ? 'none' : BLD_CHIP_MAX_WIDTH, mr: 'auto', gap: 0.25}}
      data-testid='BldChip'
    >
      <ButtonBase
        id={BLD_CHIP_BUTTON_ID}
        aria-label={isBotVisible ? `Close ${CHAT_TITLE}` : `Chat with ${CHAT_TITLE}`}
        aria-expanded={isBotVisible}
        title={isMobile ? CHAT_TITLE : `${CHAT_TITLE} (/)`}
        onClick={onClick}
        className={CAPSULE_CONTROL_CLASS}
        sx={{
          'flex': '0 1 auto',
          'minWidth': 0,
          // The capsule's height, not 100% of its content box (2px less for
          // the hairline): the 44px target on a phone, as SelectionChip's.
          'height': height,
          'boxSizing': 'border-box',
          'px': isMobile ? 1 : BLD_BUTTON_PAD_DESKTOP,
          'gap': BLD_BUTTON_GAP,
          'justifyContent': 'flex-start',
          'borderRadius': `${theme.shape.borderRadius}px`,
          'color': theme.palette.text.primary,
          // The mocks' focused stage: the open chat's chip in the selected
          // wash and medium weight.
          'fontWeight': isBotVisible ? 'fontWeightMedium' : 'fontWeightRegular',
          'backgroundColor': isBotVisible ? theme.palette.secondary.selected : 'transparent',
          '&:hover': {
            backgroundColor: isBotVisible ? theme.palette.secondary.selected : theme.palette.action.hover,
          },
          '&.Mui-focusVisible': {
            outline: `2px solid ${theme.palette.accent.main}`,
            outlineOffset: '-2px',
          },
        }}
        data-testid='BldChip-Button'
      >
        {isMobile && (
          <>
            <BldIcon sx={{fontSize: ICON_SIZE_MENU_PHONE, flex: '0 0 auto', color: theme.palette.action.active}}/>
            <Box component='span' sx={{...theme.typography.body2, flex: '0 0 auto'}}>
              {CHAT_TITLE}
            </Box>
          </>
        )}
        {!isMobile && <KeyCap/>}
        {(!isMobile && !isOpenOnDesktop && summary) && (
          <Box
            component='span'
            sx={{
              ...theme.typography.caption,
              color: theme.palette.text.secondary,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            data-testid='BldChip-Summary'
          >
            {summary}
          </Box>
        )}
      </ButtonBase>
      {isOpenOnDesktop && <OpenChipTools height={height}/>}
    </Capsule>
  )
}


/**
 * The `/` key cap, which says the key that opens the chat (useSlashKey).
 *
 * @return {ReactElement}
 */
function KeyCap() {
  const theme = useTheme()
  return (
    <Box
      component='kbd'
      aria-hidden='true'
      sx={{
        ...theme.typography.caption,
        flex: '0 0 auto',
        boxSizing: 'border-box',
        minWidth: BLD_KEY_CAP_SIZE,
        height: BLD_KEY_CAP_SIZE,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: `${theme.shape.borderRadius}px`,
        px: 0.5,
        boxShadow: `inset 0 0 0 1px ${theme.palette.secondary.workspaceEdge}`,
        color: theme.palette.text.primary,
        fontFamily: 'monospace',
      }}
      data-testid='BldChip-KeyCap'
    >
      /
    </Box>
  )
}


/**
 * A desktop chip's tools while the chat is open: the meter, a hairline and
 * the model button, wired as BotChat wires its own (the same stores and the
 * same Pro check).
 *
 * @property {number} height The chip capsule's height
 * @return {ReactElement}
 */
function OpenChipTools({height}) {
  const theme = useTheme()
  const {isAuthenticated} = useAuth0()
  const appMetadata = useStore((state) => state.appMetadata)
  const isPro = getTier(appMetadata, isAuthenticated) === TIERS.PAID
  const credits = useSyncExternalStore(assistCredits.subscribe, assistCredits.get)
  const apiKey = useSyncExternalStore(assistKeyStore.subscribe, () => assistKeyStore.get(OPENROUTER_KEY_ID) ?? '')
  const modelChoice = useSyncExternalStore(assistModelChoice.subscribe, assistModelChoice.get)
  const [modelEl, setModelEl] = useState(null)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const hasKey = apiKey !== ''
  return (
    <>
      {(credits && !hasKey) && (
        <>
          <UsageMeter credits={credits} height={height}/>
          <Box
            aria-hidden='true'
            sx={{flex: '0 0 auto', width: '1px', height: BLD_DIVIDER_HEIGHT, backgroundColor: theme.palette.divider}}
          />
        </>
      )}
      <ButtonBase
        ref={setModelEl}
        aria-label={`Model settings: ${modelChoiceLabel(modelChoice, hasKey)}`}
        title='Model'
        aria-haspopup='dialog'
        aria-expanded={isSettingsOpen}
        aria-controls={isSettingsOpen ? 'bld-model-settings' : undefined}
        onClick={() => setIsSettingsOpen(!isSettingsOpen)}
        className={CAPSULE_CONTROL_CLASS}
        sx={chipPartSx(theme, isSettingsOpen, height)}
        data-testid='BldChip-Model'
      >
        <Box
          component='span'
          sx={{
            ...theme.typography.body2,
            maxWidth: BLD_MODEL_MAX_WIDTH,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {modelChoiceLabel(modelChoice, hasKey)}
        </Box>
        <CaretUpIcon sx={{fontSize: ICON_SIZE_BOTTOM_DESKTOP, color: theme.palette.action.active}}/>
      </ButtonBase>
      <BarDropdown
        id='bld-model-settings'
        anchorEl={modelEl}
        open={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        label='Model settings'
        placement='top-start'
        sx={{width: BLD_SETTINGS_WIDTH, p: 2}}
        data-testid='BldChip-Settings'
      >
        <BotSettings
          apiKey={apiKey}
          onApiKeyChange={(value) => assistKeyStore.set(OPENROUTER_KEY_ID, value)}
          modelChoice={modelChoice}
          onModelChoiceChange={assistModelChoice.set}
          isPro={isPro}
          isHosted
          onClose={() => setIsSettingsOpen(false)}
        />
      </BarDropdown>
    </>
  )
}


/**
 * The chip's usage meter: a bare track, the mocks' 44x4, filled to the
 * share of the allowance used; its sentence (meterView.js) is its name and
 * tooltip. It opens the usage card, which says it in words and, once the
 * credits are used up, offers the tier's next step.
 *
 * @property {object} credits `{tier, used, limit, exhausted}`
 * @property {number} height The chip capsule's height
 * @return {ReactElement}
 */
function UsageMeter({credits, height}) {
  const theme = useTheme()
  const {percent, state, label} = meterView(credits)
  const {cta, ctaLabel} = aiCreditsCopy(credits.tier)
  const [meterEl, setMeterEl] = useState(null)
  const [isCardOpen, setIsCardOpen] = useState(false)
  const [isCreditsDialogOpen, setIsCreditsDialogOpen] = useState(false)
  const fill = meterFill(theme, state)
  return (
    <>
      <ButtonBase
        ref={setMeterEl}
        aria-label={label}
        title={label}
        aria-haspopup='dialog'
        aria-expanded={isCardOpen}
        onClick={() => setIsCardOpen(!isCardOpen)}
        className={CAPSULE_CONTROL_CLASS}
        sx={chipPartSx(theme, isCardOpen, height)}
        data-testid='BldChip-Meter'
        data-state={state}
      >
        <MeterTrack percent={percent} fill={fill} width={BLD_METER_TRACK_WIDTH}/>
      </ButtonBase>
      <BarDropdown
        anchorEl={meterEl}
        open={isCardOpen}
        onClose={() => setIsCardOpen(false)}
        label={BLD_USAGE_TITLE}
        placement='top-start'
        sx={{width: BLD_USAGE_CARD_WIDTH, p: 1.5, display: 'flex', flexDirection: 'column', gap: 1}}
        data-testid='BldChip-Usage'
      >
        <Typography variant='body2' sx={{fontWeight: 'fontWeightMedium'}}>{BLD_USAGE_TITLE}</Typography>
        <Box sx={{display: 'flex', flexDirection: 'column', gap: 0.5}}>
          <Typography variant='caption' sx={{color: theme.palette.text.secondary}} data-testid='BldChip-UsageText'>
            {label}
          </Typography>
          <MeterTrack percent={percent} fill={fill}/>
        </Box>
        {(state === 'exhausted' && cta !== null) && (
          <Button
            size='small'
            onClick={() => {
              setIsCardOpen(false)
              setIsCreditsDialogOpen(true)
            }}
            sx={{alignSelf: 'flex-end', textTransform: 'none'}}
            data-testid='BldChip-UsageMore'
          >
            {ctaLabel}
          </Button>
        )}
      </BarDropdown>
      <QuotaLimitDialog
        tier={credits.tier}
        isOpen={isCreditsDialogOpen}
        onClose={() => setIsCreditsDialogOpen(false)}
        refusal={null}
        feature={AI_CREDITS_FEATURE}
      />
    </>
  )
}


/**
 * A meter's track and fill.
 *
 * @property {number} percent 0 to 100
 * @property {string} fill The fill's colour
 * @property {number} [width] In px; the parent's width when not given
 * @return {ReactElement}
 */
function MeterTrack({percent, fill, width}) {
  const theme = useTheme()
  return (
    <Box
      aria-hidden='true'
      sx={{
        display: 'block',
        flex: '0 0 auto',
        width: width ?? '100%',
        height: BLD_METER_TRACK_HEIGHT,
        borderRadius: `${BLD_METER_TRACK_HEIGHT / 2}px`,
        overflow: 'hidden',
        backgroundColor: theme.palette.secondary.workspaceEdge,
      }}
    >
      <Box
        sx={{display: 'block', width: `${percent}%`, height: '100%', backgroundColor: fill}}
        data-testid='BldChip-MeterFill'
      />
    </Box>
  )
}


/**
 * @param {object} theme
 * @param {string} state meterView's 'normal', 'low' or 'exhausted'
 * @return {string} the fill's colour: the mocks' icon ink, then the theme's
 *   warning and error colours as BotChat's meter turns
 */
export function meterFill(theme, state) {
  if (state === 'exhausted') {
    return theme.palette.error.main
  }
  if (state === 'low') {
    return theme.palette.warning.main
  }
  return theme.palette.action.active
}


/**
 * A button inside the open chip (the meter, the model): the chip's height,
 * the theme's radius, the hover and selected washes and the accent focus
 * ring, as the chip's own button. A capsule control (Capsule.jsx, Follow-up
 * J), so it is the capsule's height, not its content box's, and its wash is
 * inset as the chip button's is.
 *
 * @param {object} theme
 * @param {boolean} isOpen What it opens is open
 * @param {number} height The chip capsule's height
 * @return {object} sx
 */
function chipPartSx(theme, isOpen, height) {
  return {
    'flex': '0 0 auto',
    'height': height,
    'px': 1,
    'gap': 0.25,
    'borderRadius': `${theme.shape.borderRadius}px`,
    'color': theme.palette.text.primary,
    'backgroundColor': isOpen ? theme.palette.secondary.selected : 'transparent',
    '&:hover': {backgroundColor: isOpen ? theme.palette.secondary.selected : theme.palette.action.hover},
    '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
  }
}


// The chip button's inline padding on a desktop and its gap, in theme
// spacing: the mocks' 5px around the key cap and between the parts.
const BLD_BUTTON_PAD_DESKTOP = 0.625
const BLD_BUTTON_GAP = 0.625
