import React from 'react'
import {fireEvent, render, screen, waitFor} from '@testing-library/react'
import BotSettings, {
  ASSISTANT_MODELS_HREF, FREE_MODELS_DISCLOSURE, HOSTED_TEXT, PRICING_HREF, priceLabel,
} from './BotSettings'


// Made up, in OpenRouter's shape (sk-or-v1- and 64 characters), and built
// here rather than written out: a literal shaped like a real key is refused
// by GitHub's push protection.
const MIDDLE_CHARS = 56
const FAKE_KEY = `sk-or-v1-657b${'x'.repeat(MIDDLE_CHARS)}9231`


describe('BotSettings', () => {
  // #2549: a saved key is shown as its mask; the key itself is not in the page.
  it('shows a saved key as its mask, with the key nowhere in the DOM', () => {
    const key = FAKE_KEY
    const {container} = render(<BotSettings apiKey={key} onApiKeyChange={jest.fn()} onClose={jest.fn()}/>)

    const input = screen.getByTestId('BotSettings-ApiKeyInput') as HTMLInputElement
    expect(input.value).toBe('sk-or-v1-657b***********9231')
    expect(container.innerHTML).not.toContain(key)
    expect(container.innerHTML).not.toContain('e6f708192a3b4c5d6e7f8')
    expect(input).toHaveAttribute('autocomplete', 'off')
  })

  it('focus starts a new key from empty; leaving it untouched brings the mask back and keeps the key', () => {
    const handleChange = jest.fn()
    render(<BotSettings apiKey='sk-or-v1-abcdefghijklmnop' onApiKeyChange={handleChange} onClose={jest.fn()}/>)
    const input = screen.getByTestId('BotSettings-ApiKeyInput') as HTMLInputElement
    const mask = input.value

    fireEvent.focus(input)
    expect(input.value).toBe('')
    fireEvent.blur(input)
    expect(input.value).toBe(mask)
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))
    expect(handleChange).not.toHaveBeenCalled()
  })

  it('a key that was typed survives the blur a click on OK causes, and is applied', () => {
    const handleChange = jest.fn()
    render(<BotSettings apiKey='sk-or-v1-abcdefghijklmnop' onApiKeyChange={handleChange} onClose={jest.fn()}/>)
    const input = screen.getByTestId('BotSettings-ApiKeyInput') as HTMLInputElement
    fireEvent.focus(input)
    fireEvent.change(input, {target: {value: 'sk-or-v1-new'}})
    fireEvent.blur(input)
    expect(input.value).toBe('sk-or-v1-new')
    expect(input.type).toBe('password')
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))
    expect(handleChange).toHaveBeenCalledWith('sk-or-v1-new')
  })

  it('emptying the field and confirming forgets the key, even through the blur', () => {
    const handleChange = jest.fn()
    render(<BotSettings apiKey='sk-or-v1-abcdefghijklmnop' onApiKeyChange={handleChange} onClose={jest.fn()}/>)
    const input = screen.getByTestId('BotSettings-ApiKeyInput') as HTMLInputElement
    fireEvent.focus(input)
    fireEvent.change(input, {target: {value: 'x'}})
    fireEvent.change(input, {target: {value: ''}})
    fireEvent.blur(input)
    expect(input.value).toBe('')
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))
    expect(handleChange).toHaveBeenCalledWith('')
  })

  it('Forget removes a saved key at once, and only shows while one is saved', () => {
    const handleChange = jest.fn()
    const {rerender} = render(<BotSettings apiKey='sk-or-v1-abcdefghijklmnop' onApiKeyChange={handleChange} onClose={jest.fn()}/>)
    fireEvent.click(screen.getByTestId('BotSettings-ForgetKeyButton'))
    expect(handleChange).toHaveBeenCalledWith('')
    rerender(<BotSettings apiKey='' onApiKeyChange={handleChange} onClose={jest.fn()}/>)
    expect((screen.getByTestId('BotSettings-ApiKeyInput') as HTMLInputElement).value).toBe('')
    expect(screen.queryByTestId('BotSettings-ForgetKeyButton')).toBeNull()
  })

  it('says the key is kept in this browser until forgotten', () => {
    render(<BotSettings apiKey='' onApiKeyChange={jest.fn()} onClose={jest.fn()}/>)
    expect(screen.getByText(/kept in this browser until you forget it/)).toBeInTheDocument()
  })

  // A key is optional now (#1932): clearing it and saving is how a user goes
  // back to the hosted assistant.
  it('saves an emptied key, so the user can go back to the hosted assistant', () => {
    const handleChange = jest.fn()
    render(<BotSettings apiKey='old-key' onApiKeyChange={handleChange} onClose={jest.fn()}/>)

    fireEvent.change(screen.getByTestId('BotSettings-ApiKeyInput'), {target: {value: '  '}})
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))

    expect(handleChange).toHaveBeenCalledWith('')
  })

  it('saves trimmed API key and closes settings', () => {
    const handleChange = jest.fn()
    const handleClose = jest.fn()
    render(<BotSettings apiKey='old' onApiKeyChange={handleChange} onClose={handleClose}/>)

    const input = screen.getByTestId('BotSettings-ApiKeyInput') as HTMLInputElement
    fireEvent.change(input, {target: {value: '   new-key   '}})
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))

    expect(handleChange).toHaveBeenCalledWith('new-key')
    expect(handleClose).toHaveBeenCalled()
  })
})


// #1934: which model the hosted assistant answers with.
describe('BotSettings model choice', () => {
  const CATALOGUE = {
    source: 'live',
    default: 'qwen/qwen3.7-flash',
    free: 'bldrs/free',
    models: [
      {id: 'qwen/qwen3.7-flash', name: 'Qwen: Qwen3.7 Flash', price: {input: 0.2, output: 0.8},
        tiers: ['anonymous', 'free', 'pro']},
      {id: 'anthropic/claude-haiku-4.5', name: 'Anthropic: Claude Haiku 4.5', price: {input: 1, output: 5}, tiers: ['pro']},
      {id: 'x-ai/grok-4.7', name: 'SpaceXSI: Grok 4.7', price: {input: 4, output: 12}, tiers: ['pro']},
    ],
  }

  /**
   * @param props BotSettings props past the key's
   * @return the save callback
   */
  function renderSettings(props: object = {}) {
    const onModelChoiceChange = jest.fn()
    const element = (
      <BotSettings
        apiKey=''
        onApiKeyChange={jest.fn()}
        onClose={jest.fn()}
        onModelChoiceChange={onModelChoiceChange}
        {...props}
      />
    )
    render(element)
    return onModelChoiceChange
  }

  it('a signed-out or free user gets the free-models switch, its disclosure, and a Pro hint, and no menu', () => {
    const loadCatalogue = jest.fn(() => Promise.resolve(CATALOGUE))
    const save = renderSettings({loadCatalogue})
    expect(screen.getByTestId('BotSettings-ProHint')).toHaveTextContent('Pro adds a choice of models.')
    expect(screen.queryByLabelText('Model')).toBeNull()
    expect(loadCatalogue).not.toHaveBeenCalled()
    const toggle = screen.getByRole('checkbox', {name: 'Free models (experimental)'})
    expect(toggle).toHaveAccessibleDescription(FREE_MODELS_DISCLOSURE)
    expect(FREE_MODELS_DISCLOSURE).toMatch(/rate-limited/)
    expect(FREE_MODELS_DISCLOSURE).toMatch(/may log or train on prompts/)
    fireEvent.click(toggle)
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))
    expect(save).toHaveBeenCalledWith({freeModels: true, model: null})
  })

  it('shows the saved choice, and turning free models off saves that', () => {
    const save = renderSettings({modelChoice: {freeModels: true, model: null}})
    const toggle = screen.getByRole('checkbox', {name: 'Free models (experimental)'}) as HTMLInputElement
    expect(toggle.checked).toBe(true)
    fireEvent.click(toggle)
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))
    expect(save).toHaveBeenCalledWith({freeModels: false, model: null})
  })

  it('Pro gets a menu of the relay\'s models with their prices, and saves the one picked', async () => {
    const save = renderSettings({isPro: true, loadCatalogue: () => Promise.resolve(CATALOGUE)})
    fireEvent.mouseDown(await screen.findByRole('combobox', {name: 'Model'}))
    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual([
      'Default: Qwen3.7 FlashBldrs\' pick, with two fallbacks',
      'Anthropic: Claude Haiku 4.5$1.00 / $5.00 per M tokens',
      'SpaceXSI: Grok 4.7$4.00 / $12.00 per M tokens',
    ])
    fireEvent.click(screen.getByRole('option', {name: /SpaceXSI: Grok 4.7/}))
    await waitFor(() => expect(screen.getByRole('combobox', {name: 'Model'})).toHaveTextContent('SpaceXSI: Grok 4.7'))
    expect(screen.getByTestId('BotSettings-ModelNote')).toHaveTextContent(/Only models that can answer without/)
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))
    expect(save).toHaveBeenCalledWith({freeModels: false, model: 'x-ai/grok-4.7'})
  })

  it('Pro\'s menu waits while free models are on, and says so', async () => {
    renderSettings({isPro: true, modelChoice: {freeModels: true, model: 'x-ai/grok-4.7'},
      loadCatalogue: () => Promise.resolve(CATALOGUE)})
    const menu = await screen.findByRole('combobox', {name: 'Model'})
    expect(menu).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText(/this choice waits until you turn them off/)).toBeInTheDocument()
  })

  it('says when only the curated models could be listed', async () => {
    renderSettings({isPro: true, loadCatalogue: () => Promise.resolve({...CATALOGUE, source: 'static'})})
    expect(await screen.findByText(/Couldn't load the full model list/)).toBeInTheDocument()
  })

  it('with a key of the user\'s own, the model settings are replaced by a note, and the choice is kept', () => {
    const loadCatalogue = jest.fn(() => Promise.resolve(CATALOGUE))
    const save = renderSettings({apiKey: 'sk-or-own', isPro: true, loadCatalogue,
      modelChoice: {freeModels: false, model: 'x-ai/grok-4.7'}})
    expect(screen.getByTestId('BotSettings-ModelByokNote')).toHaveTextContent('With your own key')
    expect(screen.queryByRole('checkbox', {name: 'Free models (experimental)'})).toBeNull()
    expect(screen.queryByRole('combobox', {name: 'Model'})).toBeNull()
    expect(loadCatalogue).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))
    expect(save).toHaveBeenCalledWith({freeModels: false, model: 'x-ai/grok-4.7'})
  })

  it('prints prices with cents from a dollar, two significant digits below', () => {
    expect(priceLabel({input: 0.09, output: 0.175})).toBe('$0.09 / $0.18 per M tokens')
    expect(priceLabel({input: 1.35, output: 6.75})).toBe('$1.35 / $6.75 per M tokens')
  })
})


// #2509: hosted by the new shell, the panel is controls first, with one
// short line each, and the background on two pages opened in a new tab.
describe('BotSettings hosted by the new shell', () => {
  const CATALOGUE = {
    source: 'live',
    default: 'qwen/qwen3.7-flash',
    free: 'bldrs/free',
    models: [
      {id: 'x-ai/grok-4.7', name: 'SpaceXSI: Grok 4.7', price: {input: 4, output: 12}, tiers: ['pro']},
    ],
  }
  // About ten words: the issue's "one short line of help".
  const MAX_HELP_WORDS = 10

  /**
   * @param props BotSettings props past the key's
   * @return the callbacks
   */
  function renderHosted(props: object = {}) {
    const onModelChoiceChange = jest.fn()
    const onApiKeyChange = jest.fn()
    render(
      <BotSettings
        apiKey=''
        onApiKeyChange={onApiKeyChange}
        onClose={jest.fn()}
        onModelChoiceChange={onModelChoiceChange}
        isHosted
        {...props}
      />,
    )
    return {onModelChoiceChange, onApiKeyChange}
  }

  /** @return the panel's whole text */
  function panelText(): string {
    return screen.getByTestId('BotSettings').textContent ?? ''
  }

  it('shows the switch, its one-line warning, the key and two background links, and no paragraphs', () => {
    renderHosted()
    const toggle = screen.getByRole('checkbox', {name: 'Free models (experimental)'})
    // The warning a person must read before turning it on stays by the switch.
    expect(toggle).toHaveAccessibleDescription(HOSTED_TEXT.freeWarning)
    expect(HOSTED_TEXT.freeWarning).toMatch(/may log or train on prompts/)
    expect(screen.getByLabelText(HOSTED_TEXT.keyLabel)).toHaveAccessibleDescription(HOSTED_TEXT.keyHelp)
    expect(screen.getByTestId('BotSettings-ProHint')).toHaveTextContent('Pro adds a choice of models.')
    // The old paragraphs are on the linked pages, not here.
    expect(panelText()).not.toContain(FREE_MODELS_DISCLOSURE)
    expect(panelText()).not.toMatch(/rate-limited|per million tokens|nowhere else/)
  })

  it('keeps every help line to about ten words', () => {
    const helps = [
      HOSTED_TEXT.modelOff, HOSTED_TEXT.proHint('Qwen3.7 Flash'), HOSTED_TEXT.byokNote('Qwen3.7 Flash'),
      HOSTED_TEXT.freeWarning, HOSTED_TEXT.keyHelp, HOSTED_TEXT.catalogueFallback,
    ]
    for (const help of helps) {
      expect(help.split(/\s+/).length).toBeLessThanOrEqual(MAX_HELP_WORDS)
    }
  })

  it('links the pricing page and the models page, each in a new tab', () => {
    renderHosted()
    const models = screen.getByRole('link', {name: HOSTED_TEXT.modelsLink})
    const pricing = screen.getByRole('link', {name: HOSTED_TEXT.pricingLink})
    expect(models).toHaveAttribute('href', ASSISTANT_MODELS_HREF)
    expect(pricing).toHaveAttribute('href', PRICING_HREF)
    for (const link of [models, pricing]) {
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }
    expect(ASSISTANT_MODELS_HREF).toBe('/help/assistant-models/')
    expect(PRICING_HREF).toBe('/pricing/')
  })

  it('Pro\'s menu is greyed out while free models are on, in one short line', async () => {
    renderHosted({isPro: true, modelChoice: {freeModels: true, model: null},
      loadCatalogue: () => Promise.resolve(CATALOGUE)})
    const menu = await screen.findByRole('combobox', {name: 'Model'})
    expect(menu).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText(HOSTED_TEXT.modelOff)).toBeInTheDocument()
    // A live list needs no caption: the prices' units are on each option.
    await waitFor(() => expect(screen.queryByTestId('BotSettings-ModelNote')).toBeNull())
    fireEvent.click(screen.getByRole('checkbox', {name: 'Free models (experimental)'}))
    await waitFor(() => expect(menu).not.toHaveAttribute('aria-disabled'))
    expect(screen.queryByText(HOSTED_TEXT.modelOff)).toBeNull()
  })

  it('says in one line when only the standard models could be listed', async () => {
    renderHosted({isPro: true, loadCatalogue: () => Promise.resolve({...CATALOGUE, source: 'static'})})
    expect(await screen.findByText(HOSTED_TEXT.catalogueFallback)).toBeInTheDocument()
  })

  it('with a key of the user\'s own, says so in a line and hides the model controls', () => {
    renderHosted({apiKey: 'sk-or-own'})
    expect(screen.getByTestId('BotSettings-ModelByokNote')).toHaveTextContent('Your key answers with')
    expect(screen.queryByRole('checkbox', {name: 'Free models (experimental)'})).toBeNull()
  })

  it('shows a saved key masked, not in the DOM, with Forget beside it', () => {
    const key = FAKE_KEY
    const {onApiKeyChange} = renderHosted({apiKey: key})
    const input = screen.getByTestId('BotSettings-ApiKeyInput') as HTMLInputElement
    expect(input.value).toBe('sk-or-v1-657b***********9231')
    expect(screen.getByTestId('BotSettings').innerHTML).not.toContain(key)
    expect(HOSTED_TEXT.keyHelp).toBe('Optional. Kept in this browser until you forget it.')
    fireEvent.click(screen.getByRole('button', {name: HOSTED_TEXT.keyForget}))
    expect(onApiKeyChange).toHaveBeenCalledWith('')
  })

  it('applies the switch and the trimmed key on OK', () => {
    const {onModelChoiceChange, onApiKeyChange} = renderHosted()
    fireEvent.click(screen.getByRole('checkbox', {name: 'Free models (experimental)'}))
    fireEvent.change(screen.getByTestId('BotSettings-ApiKeyInput'), {target: {value: '  sk-or-new  '}})
    fireEvent.click(screen.getByTestId('BotSettings-OkButton'))
    expect(onModelChoiceChange).toHaveBeenCalledWith({freeModels: true, model: null})
    expect(onApiKeyChange).toHaveBeenCalledWith('sk-or-new')
  })

  it('leaves the old shell\'s panel as it was', () => {
    render(<BotSettings apiKey='' onApiKeyChange={jest.fn()} onClose={jest.fn()}/>)
    expect(screen.getByRole('checkbox', {name: 'Free models (experimental)'}))
      .toHaveAccessibleDescription(FREE_MODELS_DISCLOSURE)
    expect(screen.getByLabelText('Open Router API Key')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
