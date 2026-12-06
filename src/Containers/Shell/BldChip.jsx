import React, {ReactElement, useState, useSyncExternalStore} from 'react'
import {Box, ButtonBase, Divider} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {AutoAwesome as BldIcon} from '@mui/icons-material'
import {OPENROUTER_KEY_ID} from '../../assist'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import BotSettings from '../../Components/Bot/BotSettings'
import CreditsMeter from '../../Components/Bot/CreditsMeter'
import {assistModelChoice} from '../../Components/Bot/assistModelChoice'
import {assistChat, assistCredits, assistKeyStore} from '../../Components/Bot/assistState'
import {useIsMobile} from '../../Components/Hooks'
import QuotaLimitDialog from '../../Components/Open/QuotaLimitDialog'
import {AI_CREDITS_FEATURE} from '../../quota/aiCredits'
import {TIERS, getTier} from '../../quota/quota'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import Capsule from './Capsule'
import {BLD_CHIP_BUTTON_ID, openChat} from './ChatPanel'
import ShellChip from './ShellChip'
import {CHAT_TITLE, modelChoiceLabel, replySummary} from './chatState'
import {
  BLD_CHIP_MAX_WIDTH,
  BLD_KEY_CAP_SIZE,
  BLD_METER_WIDTH,
  BLD_SETTINGS_WIDTH,
} from './shellLayout'


/** What the chip says before there is a reply to summarize. */
export const BLD_CHIP_EMPTY = 'Ask bld'


/**
 * The bld chip, the bottom bar's left end (design/new/interface-shell.md
 * §2.3, Slice 7). BottomBar2 mounts it only where `assist` is on.
 *
 * - Its button opens the chat (restored if minimized; on a desktop with the
 *   input focused, as `/` does), or closes it if open. It shows the bld
 *   mark, the `/` key cap on a desktop, and the last reply's opening line
 *   (chatState.js#replySummary), or "Ask bld" before any.
 * - With the chat open, a desktop chip shows instead the usage meter, as
 *   BotChat shows it (CreditsMeter unchanged; only for Bldrs' hosted
 *   assistant, so not with a key of the user's own, and only once the
 *   relay has reported), and the model button, whose dropdown is
 *   BotSettings unchanged: the model choice (the Pro menu, or the free
 *   models switch) and the key, applied on its OK. Hosted with the chat's
 *   `isHosted`, BotChat leaves its own meter out on a desktop, so it is
 *   shown once. A phone's chip is the button alone; the sheet's BotChat
 *   keeps its meter.
 *
 * The meter's "more" (offered once the credits are used up) opens the same
 * out-of-credits dialog BotChat's meter does, the same informational way
 * (`refusal: null`: a reopen the user asked for, counted by nothing).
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
      sx={{flex: '0 1 auto', minWidth: 0, maxWidth: isMobile ? 'none' : BLD_CHIP_MAX_WIDTH, mr: 'auto', gap: 0.5, pr: 0.5}}
      data-testid='BldChip'
    >
      <ButtonBase
        id={BLD_CHIP_BUTTON_ID}
        aria-label={isBotVisible ? `Close ${CHAT_TITLE}` : `Chat with ${CHAT_TITLE}`}
        aria-expanded={isBotVisible}
        title={isMobile ? CHAT_TITLE : `${CHAT_TITLE} (/)`}
        onClick={onClick}
        sx={{
          'flex': '0 1 auto',
          'minWidth': 0,
          // The capsule's height, not 100% of its content box (2px less for
          // the hairline): the 44px target on a phone, as SelectionChip's.
          'height': height,
          'boxSizing': 'border-box',
          'px': 1,
          'gap': 0.75,
          'justifyContent': 'flex-start',
          'borderRadius': `${theme.shape.borderRadius}px`,
          'color': theme.palette.text.primary,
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
        <BldIcon sx={{fontSize: theme.typography.body1.fontSize, flex: '0 0 auto'}}/>
        <Box component='span' sx={{...theme.typography.body2, fontWeight: 'fontWeightMedium', flex: '0 0 auto'}}>
          {CHAT_TITLE}
        </Box>
        {!isMobile && <KeyCap/>}
        {!isOpenOnDesktop && (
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
            {summary ?? BLD_CHIP_EMPTY}
          </Box>
        )}
      </ButtonBase>
      {isOpenOnDesktop && <OpenChipTools/>}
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
        boxShadow: `inset 0 0 0 1px ${theme.palette.secondary.workspaceEdge}`,
        color: theme.palette.text.secondary,
        fontFamily: 'inherit',
      }}
      data-testid='BldChip-KeyCap'
    >
      /
    </Box>
  )
}


/**
 * A desktop chip's tools while the chat is open: the meter and the model
 * button, wired as BotChat wires its own (the same stores and the same
 * Pro check).
 *
 * @return {ReactElement}
 */
function OpenChipTools() {
  const {isAuthenticated} = useAuth0()
  const appMetadata = useStore((state) => state.appMetadata)
  const isPro = getTier(appMetadata, isAuthenticated) === TIERS.PAID
  const credits = useSyncExternalStore(assistCredits.subscribe, assistCredits.get)
  const apiKey = useSyncExternalStore(assistKeyStore.subscribe, () => assistKeyStore.get(OPENROUTER_KEY_ID) ?? '')
  const modelChoice = useSyncExternalStore(assistModelChoice.subscribe, assistModelChoice.get)
  const [isCreditsDialogOpen, setIsCreditsDialogOpen] = useState(false)
  const [modelEl, setModelEl] = useState(null)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const hasKey = apiKey !== ''
  return (
    <>
      {(credits && !hasKey) && (
        <>
          <Divider orientation='vertical' flexItem sx={{my: 0.5}}/>
          <Box sx={{flex: '0 0 auto', width: BLD_METER_WIDTH}}>
            <CreditsMeter credits={credits} onMore={() => setIsCreditsDialogOpen(true)}/>
          </Box>
          <QuotaLimitDialog
            tier={credits.tier}
            isOpen={isCreditsDialogOpen}
            onClose={() => setIsCreditsDialogOpen(false)}
            refusal={null}
            feature={AI_CREDITS_FEATURE}
          />
        </>
      )}
      <ShellChip
        ref={setModelEl}
        text={modelChoiceLabel(modelChoice, hasKey)}
        label='Model settings'
        onClick={() => setIsSettingsOpen(!isSettingsOpen)}
        isActive={isSettingsOpen}
        aria-expanded={isSettingsOpen}
        aria-controls={isSettingsOpen ? 'bld-model-settings' : undefined}
        sx={{maxWidth: BLD_METER_WIDTH, overflow: 'hidden', textOverflow: 'ellipsis'}}
        data-testid='BldChip-Model'
      />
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
          onClose={() => setIsSettingsOpen(false)}
        />
      </BarDropdown>
    </>
  )
}
