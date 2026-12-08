import React, {ChangeEvent, ReactElement, useEffect, useState} from 'react'
import {
  Box, Button, FormControlLabel, InputBase, Link, ListItemText, MenuItem, Switch, TextField, Typography,
} from '@mui/material'
import {maskKey} from '../../assist/maskKey'
import {DEFAULT_MODEL_LABEL} from '../../tools/assistModels'
import {DEFAULT_MODEL_CHOICE, loadAssistCatalogue} from './assistModelChoice'


/**
 * Settings panel for the bot:
 *  - which model Bldrs' hosted assistant answers with (#1934): the
 *    "Free models (experimental)" opt-in for everyone, and for Pro a menu of
 *    the relay's catalogue with each model's price. The choice is saved on
 *    the device (assistModelChoice.js); the relay re-checks it per request.
 *    Hidden while a key of the user's own is set: that key's transport keeps
 *    the default model, so a menu here would promise a choice it ignores.
 *  - the user's own OpenRouter key, which is optional (without one the
 *    assistant uses Bldrs' hosted models within the plan's credits, #1932).
 *    A saved key is remembered on this device until the user forgets it
 *    (assist/deviceKeyStore.ts; #2549) and is shown only as a mask
 *    (`maskKey`), never as the field's value, so the key is not in the page.
 *    The field starts a new key from empty on focus, leaving it untouched
 *    restores the mask, and a typed key (or an emptied field) is applied on
 *    OK. Forget removes the saved key at once. Choosing a provider and Test
 *    connection are #1930.
 *
 * The model choice and the key are applied on OK.
 *
 * Hosted by the new shell (`isHosted`: the chat's gear and the bld chip's
 * model button, design/new/interface-shell.md §8 "Polish: bld settings",
 * #2509) the panel is controls first: the model choice, the free-models
 * switch and the key, each with one short line, and the background (how
 * prices and credits work, what is listed and why, free versus paid, what
 * providers keep, how a key is kept) on two pages linked in a new tab: the
 * pricing page and the assistant's models page
 * (`marketing/src/app/help/assistant-models/page.tsx`). The one thing a
 * person must read before acting, that free providers may log or train on
 * prompts, stays beside the switch. The old shell's panel keeps its text.
 *
 * @param props
 * @return The settings panel
 */
export default function BotSettings({
  apiKey, onApiKeyChange, onClose, modelChoice = DEFAULT_MODEL_CHOICE, onModelChoiceChange, isPro = false,
  loadCatalogue = loadAssistCatalogue, isHosted = false,
}: BotSettingsProps): ReactElement {
  const keyField = useKeyField(apiKey, onApiKeyChange)
  const [freeModels, setFreeModels] = useState<boolean>(modelChoice.freeModels)
  const [model, setModel] = useState<string>(modelChoice.model ?? '')
  const hasKey = apiKey !== ''
  const showPicker = isPro && !hasKey
  const catalogue = useCatalogue(showPicker, loadCatalogue)

  const handleSave = () => {
    keyField.commit()
    onModelChoiceChange?.({freeModels, model: model === '' ? null : model})
    onClose()
  }

  if (isHosted) {
    return (
      <HostedSettings
        hasKey={hasKey}
        showPicker={showPicker}
        catalogue={catalogue}
        model={model}
        onModelChange={setModel}
        freeModels={freeModels}
        onFreeModelsChange={setFreeModels}
        keyField={keyField}
        onSave={handleSave}
      />
    )
  }

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        gap: '1.5em',
        justifyContent: 'space-between',
        overflowY: 'auto',
      }}
      data-testid='BotSettings'
    >
      <Box sx={{display: 'flex', flexDirection: 'column', gap: '1.5em'}}>
        <Box sx={{display: 'flex', flexDirection: 'column', gap: '0.75em'}} data-testid='BotSettings-Model'>
          <Typography variant='subtitle2' component='h3' sx={{fontWeight: 600}}>
            Model
          </Typography>
          {hasKey ? (
            <Typography variant='caption' sx={{color: 'text.secondary'}} data-testid='BotSettings-ModelByokNote'>
              With your own key, the assistant uses {DEFAULT_MODEL_LABEL} on your OpenRouter account. Choosing a
              model is for Bldrs&apos; hosted assistant; clear the key below to use it.
            </Typography>
          ) : (
            <>
              {showPicker ? (
                <ModelMenu
                  catalogue={catalogue}
                  value={model}
                  disabled={freeModels}
                  onChange={setModel}
                />
              ) : (
                <Typography variant='caption' sx={{color: 'text.secondary'}} data-testid='BotSettings-ProHint'>
                  The assistant uses {DEFAULT_MODEL_LABEL}. Pro adds a choice of models.
                </Typography>
              )}
              <FormControlLabel
                control={
                  <Switch
                    size='small'
                    checked={freeModels}
                    onChange={(event: ChangeEvent<HTMLInputElement>) => setFreeModels(event.target.checked)}
                    inputProps={{
                      'aria-describedby': 'bot-free-models-note',
                      'data-testid': 'BotSettings-FreeModelsSwitch',
                    }}
                  />
                }
                label='Free models (experimental)'
              />
              <Typography variant='caption' id='bot-free-models-note' sx={{color: 'text.secondary', mt: '-0.5em'}}>
                {FREE_MODELS_DISCLOSURE}
              </Typography>
            </>
          )}
        </Box>
        <Box sx={{display: 'flex', flexDirection: 'column', gap: '0.75em'}}>
          <Typography variant='subtitle2' component='label' htmlFor='bot-openrouter-api-key' sx={{fontWeight: 600}}>
            Open Router API Key
          </Typography>
          <InputBase
            fullWidth
            {...keyField.inputProps}
            placeholder='Paste your OpenRouter API Key…'
            sx={{
              fontSize: 14,
              backgroundColor: (theme) => theme.palette.mode === 'dark' ?
                'rgba(255,255,255,0.08)' :
                'rgba(0,0,0,0.04)',
              borderRadius: 2,
              px: 2,
              py: 1,
            }}
            inputProps={{
              ...KEY_INPUT_ATTRS,
              'data-testid': 'BotSettings-ApiKeyInput',
              'id': 'bot-openrouter-api-key',
              'aria-describedby': 'bot-openrouter-api-key-note',
            }}
          />
          <Typography variant='caption' id='bot-openrouter-api-key-note' sx={{color: 'text.secondary'}}>
            Optional. Without a key, the assistant uses Bldrs&apos; hosted models within your plan&apos;s credits.
            A key is kept in this browser until you forget it, and sent to OpenRouter and nowhere else.
          </Typography>
          <ForgetKeyButton keyField={keyField}/>
        </Box>
      </Box>
      <Box sx={{display: 'flex', justifyContent: 'flex-end', gap: '0.5em'}}>
        <Button
          variant='contained'
          onClick={handleSave}
          data-testid='BotSettings-OkButton'
        >
          OK
        </Button>
      </Box>
    </Box>
  )
}


/**
 * What the free-models switch says before anyone turns it on (#1934). The
 * relay still sends these requests with `data_collection: "deny"`
 * (ai-chat.js), so OpenRouter routes them only to providers it records as
 * not collecting prompts; but free providers' records are the least settled
 * (OpenRouter calls its data-policy tags "our best knowledge"), and they
 * change often, so the text doesn't promise more than that.
 */
export const FREE_MODELS_DISCLOSURE =
  'Free models cost no credits, but requests may be rate-limited or refused when the shared free pool is busy, ' +
  'and replies can be slower or weaker. Bldrs asks every provider not to store or train on your prompts, but free ' +
  'providers set their own terms and may log or train on prompts, so don\'t send anything sensitive.'


/**
 * The Pro model menu: the default first, then the relay's list with each
 * model's listed price. Models the relay can't serve under its privacy
 * settings aren't in the list at all (aiCatalogue.js), and the caption says
 * so.
 *
 * @param props
 * @return the menu and its caption
 */
function ModelMenu({catalogue, value, disabled, onChange, isHosted = false}: ModelMenuProps): ReactElement {
  const models = (catalogue.value?.models ?? []).filter((m) => m.tiers.includes('pro') && m.id !== catalogue.value?.default)
  const known = value === '' || models.some((m) => m.id === value)
  return (
    <>
      <TextField
        select
        fullWidth
        size='small'
        label='Model'
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        SelectProps={{MenuProps: {PaperProps: {sx: {maxHeight: MENU_MAX_HEIGHT}}}}}
        inputProps={{'data-testid': 'BotSettings-ModelSelect'}}
        helperText={disabled ?
          (isHosted ? HOSTED_TEXT.modelOff : 'Free models are on, so this choice waits until you turn them off.') :
          undefined}
      >
        <MenuItem value=''>
          <ListItemText primary={`Default: ${DEFAULT_MODEL_LABEL}`} secondary='Bldrs&apos; pick, with two fallbacks'/>
        </MenuItem>
        {!known && (
          <MenuItem value={value}>
            <ListItemText primary={value} secondary='Not in the current list'/>
          </MenuItem>
        )}
        {models.map((m) => (
          <MenuItem key={m.id} value={m.id} data-model-id={m.id}>
            <ListItemText primary={m.name} secondary={priceLabel(m.price)}/>
          </MenuItem>
        ))}
      </TextField>
      {isHosted ? (
        // Hosted, the list's caption appears only when there is something to
        // say: the prices' units are on each option, and why the list is
        // what it is is on the models page.
        (catalogue.status === 'loading' || !isLiveCatalogue(catalogue.value)) && (
          <Typography variant='caption' sx={{color: 'text.secondary'}} data-testid='BotSettings-ModelNote'>
            {catalogue.status === 'loading' ? 'Loading models…' : HOSTED_TEXT.catalogueFallback}
          </Typography>
        )
      ) : (
        <Typography variant='caption' sx={{color: 'text.secondary'}} data-testid='BotSettings-ModelNote'>
          {catalogue.status === 'loading' ? 'Loading models…' : catalogueNote(catalogue.value)}
        </Typography>
      )}
    </>
  )
}


/**
 * @param value the relay's catalogue, or null when it couldn't be read
 * @return whether it is the relay's live list
 */
function isLiveCatalogue(value: Catalogue | null): boolean {
  return Boolean(value) && value?.source === 'live'
}


/** Where the hosted panel's background links go: same-origin pages, opened in a new tab. */
export const PRICING_HREF = '/pricing/'
export const ASSISTANT_MODELS_HREF = '/help/assistant-models/'


/**
 * The hosted panel's words (#2509): one short line per control, at most.
 * What these leave out is on the pages the panel links to.
 */
export const HOSTED_TEXT = {
  modelOff: 'Off while free models are on',
  proHint: (label: string) => `${label}. Pro adds a choice of models.`,
  byokNote: (label: string) => `Your key answers with ${label}. Clear it to choose.`,
  freeWarning: 'Free providers may log or train on prompts: nothing sensitive.',
  keyLabel: 'OpenRouter API key',
  keyPlaceholder: 'Paste a key (optional)',
  keyHelp: 'Optional. Kept in this browser until you forget it.',
  keyForget: 'Forget key',
  catalogueFallback: 'Full list unavailable, so standard models only.',
  pricingLink: 'Pricing and credits',
  modelsLink: 'About the models and keys',
}


/**
 * The panel as the new shell hosts it: controls first (BotSettings, #2509).
 * The model choice and the switch sit in one group, so a menu greyed out by
 * the switch reads as its consequence without a sentence saying so.
 *
 * @param props
 * @return the hosted panel
 */
function HostedSettings({
  hasKey, showPicker, catalogue, model, onModelChange, freeModels, onFreeModelsChange, keyField, onSave,
}: HostedSettingsProps): ReactElement {
  const help = {variant: 'caption', sx: {color: 'text.secondary'}} as const
  const heading = {variant: 'subtitle2', sx: {fontWeight: 600}} as const
  return (
    <Box sx={{display: 'flex', flexDirection: 'column', gap: 2}} data-testid='BotSettings'>
      <Box sx={{display: 'flex', flexDirection: 'column', gap: 1}} role='group' aria-labelledby='bot-model-heading'
        data-testid='BotSettings-Model'
      >
        <Typography {...heading} component='h3' id='bot-model-heading'>Model</Typography>
        {hasKey ? (
          <Typography {...help} data-testid='BotSettings-ModelByokNote'>
            {HOSTED_TEXT.byokNote(DEFAULT_MODEL_LABEL)}
          </Typography>
        ) : (
          <>
            {showPicker ? (
              <ModelMenu catalogue={catalogue} value={model} disabled={freeModels} onChange={onModelChange} isHosted/>
            ) : (
              <Typography {...help} data-testid='BotSettings-ProHint'>
                {HOSTED_TEXT.proHint(DEFAULT_MODEL_LABEL)}
              </Typography>
            )}
            <Box sx={{display: 'flex', flexDirection: 'column'}}>
              <FormControlLabel
                control={
                  <Switch
                    size='small'
                    checked={freeModels}
                    onChange={(event: ChangeEvent<HTMLInputElement>) => onFreeModelsChange(event.target.checked)}
                    inputProps={{
                      'aria-describedby': 'bot-free-models-note',
                      'data-testid': 'BotSettings-FreeModelsSwitch',
                    }}
                  />
                }
                label='Free models (experimental)'
              />
              <Typography {...help} id='bot-free-models-note' data-testid='BotSettings-FreeModelsWarning'>
                {HOSTED_TEXT.freeWarning}
              </Typography>
            </Box>
          </>
        )}
      </Box>
      <Box sx={{display: 'flex', flexDirection: 'column', gap: 1}}>
        <Typography {...heading} component='label' htmlFor='bot-openrouter-api-key'>
          {HOSTED_TEXT.keyLabel}
        </Typography>
        <TextField
          fullWidth
          size='small'
          {...keyField.inputProps}
          placeholder={HOSTED_TEXT.keyPlaceholder}
          helperText={HOSTED_TEXT.keyHelp}
          FormHelperTextProps={{id: 'bot-openrouter-api-key-note', sx: {mx: 0}}}
          inputProps={{
            ...KEY_INPUT_ATTRS,
            'data-testid': 'BotSettings-ApiKeyInput',
            'id': 'bot-openrouter-api-key',
            'aria-describedby': 'bot-openrouter-api-key-note',
          }}
        />
        <ForgetKeyButton keyField={keyField}/>
      </Box>
      <Box sx={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1}}>
        <Box sx={{display: 'flex', flexDirection: 'column', gap: 0.5}} data-testid='BotSettings-Links'>
          <BackgroundLink href={ASSISTANT_MODELS_HREF} testId='BotSettings-ModelsLink'>
            {HOSTED_TEXT.modelsLink}
          </BackgroundLink>
          <BackgroundLink href={PRICING_HREF} testId='BotSettings-PricingLink'>
            {HOSTED_TEXT.pricingLink}
          </BackgroundLink>
        </Box>
        <Button variant='contained' onClick={onSave} data-testid='BotSettings-OkButton'>OK</Button>
      </Box>
    </Box>
  )
}


/**
 * Attributes of the key field's <input> that keep a browser and its password
 * manager from treating a provider key as a login: no autofill or save
 * prompt, no spellcheck or capitalisation of a secret.
 */
const KEY_INPUT_ATTRS = {
  autoComplete: 'off',
  autoCapitalize: 'off',
  autoCorrect: 'off',
  spellCheck: false,
} as const


/**
 * The key field's state (#2549). The saved key is never the field's value:
 * while nothing is typed the field shows its mask, so the real key is not in
 * the DOM. Focus starts a new key from empty (`draft`); leaving the field
 * untouched drops the draft and brings the mask back, keeping the saved key.
 * Once the user has changed the field (`dirty`), the draft stays through blur
 * (clicking OK blurs first) and OK applies it, an emptied one forgetting the
 * key. Without a saved key the field is just empty.
 *
 * @param apiKey the saved key, or ''
 * @param onApiKeyChange applies a key; '' forgets it
 * @return the field's props, `commit` for OK and `forget`
 */
function useKeyField(apiKey: string, onApiKeyChange: (key: string) => void): KeyField {
  const [draft, setDraft] = useState<string | null>(null)
  const [dirty, setDirty] = useState<boolean>(false)
  const [isFocused, setIsFocused] = useState<boolean>(false)

  useEffect(() => {
    // The saved key changed (saved, forgotten, or changed in another tab).
    setDraft(null)
    setDirty(false)
  }, [apiKey])

  const showsMask = draft === null
  return {
    hasSavedKey: apiKey !== '',
    inputProps: {
      // The mask is not a secret, and a password field would dot it out.
      type: showsMask || isFocused ? 'text' : 'password',
      value: draft ?? maskKey(apiKey),
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        setDraft(event.target.value)
        setDirty(true)
      },
      onFocus: () => {
        setIsFocused(true)
        setDraft((current) => current ?? '')
      },
      onBlur: () => {
        setIsFocused(false)
        if (!dirty) {
          setDraft(null)
        }
      },
    },
    commit: () => {
      if (dirty && draft !== null) {
        onApiKeyChange(draft.trim())
      }
    },
    forget: () => {
      onApiKeyChange('')
      setDraft(null)
      setDirty(false)
    },
  }
}


/**
 * Forget, beside the key field: removes the saved key from this browser and
 * from memory at once, without waiting for OK. Only shown while one is saved.
 *
 * @param props
 * @return the button, or nothing
 */
function ForgetKeyButton({keyField}: {keyField: KeyField}): ReactElement | null {
  if (!keyField.hasSavedKey) {
    return null
  }
  return (
    <Button
      size='small'
      variant='text'
      color='inherit'
      onClick={keyField.forget}
      sx={{alignSelf: 'flex-start', px: 0, minWidth: 0, textDecoration: 'underline'}}
      data-testid='BotSettings-ForgetKeyButton'
    >
      {HOSTED_TEXT.keyForget}
    </Button>
  )
}


/**
 * A link to a background page, in a new tab: the chat and its model stay
 * as they are. `noopener noreferrer`, as for any new-tab link.
 *
 * @param props
 * @return the link
 */
function BackgroundLink({href, testId, children}: {href: string, testId: string, children: string}): ReactElement {
  return (
    <Link
      href={href}
      target='_blank'
      rel='noopener noreferrer'
      variant='caption'
      underline='hover'
      data-testid={testId}
    >
      {children}
    </Link>
  )
}


/**
 * @param value the relay's catalogue, or null when it couldn't be read
 * @return the caption under the menu
 */
function catalogueNote(value: Catalogue | null): string {
  if (!value || value.source !== 'live') {
    return 'Couldn\'t load the full model list, so only Bldrs\' standard models are shown. Try again later.'
  }
  return 'Prices are per million tokens, input / output, as OpenRouter lists them; your credits are charged ' +
    'what each request actually costs. Only models that can answer without the provider keeping your prompts ' +
    'are listed.'
}


/**
 * @param price USD per million tokens
 * @return e.g. "$1.00 / $5.00 per M tokens"
 */
export function priceLabel(price: {input: number, output: number}): string {
  return `${formatUsd(price.input)} / ${formatUsd(price.output)} per M tokens`
}


/**
 * Rounded up, never down, so a shown price doesn't understate one.
 *
 * @param usd
 * @return dollars with cents from $1 up, and two significant digits below
 */
function formatUsd(usd: number): string {
  if (!(usd > 0)) {
    return '$0'
  }
  // The decimals that keep two significant digits below $1, cents above.
  const decimals = usd >= 1 ? 2 : 1 - Math.floor(Math.log10(usd))
  const scale = 10 ** decimals
  // The slack keeps a price that is exact in decimal (0.09) from rounding
  // up past itself on its binary float error.
  const rounded = Math.ceil((usd * scale) - FLOAT_SLACK) / scale
  return `$${usd >= 1 ? rounded.toFixed(2) : String(rounded)}`
}
const FLOAT_SLACK = 1e-9


/**
 * The relay's catalogue, fetched when the picker is shown.
 *
 * @param enabled whether the picker is shown
 * @param load the loader
 * @return `{status, value}`
 */
function useCatalogue(enabled: boolean, load: () => Promise<Catalogue | null>): CatalogueState {
  const [state, setState] = useState<CatalogueState>({status: 'idle', value: null})
  useEffect(() => {
    if (!enabled) {
      return undefined
    }
    let live = true
    setState({status: 'loading', value: null})
    load().then((value) => {
      if (live) {
        setState({status: 'ready', value})
      }
    }, () => {
      if (live) {
        setState({status: 'ready', value: null})
      }
    })
    return () => {
      live = false
    }
  }, [enabled, load])
  return state
}


const MENU_MAX_HEIGHT = 360


interface CatalogueModel {
  id: string
  name: string
  price: {input: number, output: number}
  tiers: string[]
}

interface Catalogue {
  source: string
  default: string
  free: string
  models: CatalogueModel[]
}

interface CatalogueState {
  status: 'idle' | 'loading' | 'ready'
  value: Catalogue | null
}

interface ModelMenuProps {
  catalogue: CatalogueState
  value: string
  disabled: boolean
  onChange: (value: string) => void
  /** Hosted by the new shell: the shorter words (HOSTED_TEXT). */
  isHosted?: boolean
}

interface HostedSettingsProps {
  hasKey: boolean
  showPicker: boolean
  catalogue: CatalogueState
  model: string
  onModelChange: (value: string) => void
  freeModels: boolean
  onFreeModelsChange: (value: boolean) => void
  keyField: KeyField
  onSave: () => void
}

interface KeyField {
  hasSavedKey: boolean
  /** Spread onto the key's input. */
  inputProps: {
    type: 'text' | 'password'
    value: string
    onChange: (event: ChangeEvent<HTMLInputElement>) => void
    onFocus: () => void
    onBlur: () => void
  }
  /** Apply what was typed, if anything was. */
  commit: () => void
  /** Remove the saved key now. */
  forget: () => void
}

interface ModelChoice {
  freeModels: boolean
  model: string | null
}

type BotSettingsProps = {
  apiKey: string
  onApiKeyChange: (value: string) => void
  onClose: () => void
  /** The saved model choice (assistModelChoice.js). */
  modelChoice?: ModelChoice
  onModelChoiceChange?: (choice: ModelChoice) => void
  /** Whether the account is Pro: only Pro gets the model menu. */
  isPro?: boolean
  /** For tests: the catalogue loader. */
  loadCatalogue?: () => Promise<Catalogue | null>
  /** Hosted by the new shell: controls first, background on linked pages (#2509). */
  isHosted?: boolean
}
