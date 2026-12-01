import {Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {
  homepageSetup,
  pauseViewerRendering,
  returningUserVisitsHomepageWaitForModel,
  setIsReturningUser,
  waitForModel,
} from '../../tests/e2e/utils'


/**
 * The assistant panel driving the viewer (#1675). The model is MSW's
 * scripted OpenRouter stream (src/__mocks__/api-handlers-openrouter.ts),
 * straight from OpenRouter with the user's own key, or through MSW's stand-in
 * for Bldrs' hosted relay without one (#1932):
 * for the select prompt it calls `model.query` for the proxies, then
 * `view.select` on the refs the REAL registry returned, then answers with
 * the count the select reported. So the selection these tests see in the
 * NavTree is the one the loop made, through the same tools a user's
 * session would use. Real openrouter.ai is blocked by the network guard
 * (homepageSetup) and refused by MSW.
 *
 * `index.ifc` is the Bldrs logo: seven `Together` IfcBuildingElementProxy
 * elements under Build / Every / Thing.
 */
const IFC_PATH = '/share/v/p/index.ifc?feature=assist'
const PROXY_LABEL = 'Together'
const PROXY_COUNT = 7
const DUMMY_KEY = 'sk-or-v1-playwright-dummy'
const {describe} = test


describeMobileAndDesktop('Assistant', (ff) => {
  // The chip's times are in the viewer's locale and zone; fix them so the
  // specs can name the zone.
  test.use({locale: 'en-US', timezoneId: 'America/Los_Angeles'})

  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await page.goto(IFC_PATH)
    await waitForModelReady(page)
    // These tests read the tree and the panel, not pixels.
    await pauseViewerRendering(page)
  })

  test('answers as it streams, selects through the tools, and Undo restores the selection', async ({page}) => {
    const realProviderRequests = watchRealProvider(page)
    // The user's own selection first, so Undo has something to restore.
    const tree = await openTree(page)
    await tree.locator(`[data-node-label="${PROXY_LABEL}"]`).first().click()
    await expect(tree.locator('[data-is-selected="true"]')).toHaveCount(1)
    await closeTreeOnPhone(page, ff.isMobile)

    await openAssistant(page)
    await enterKey(page)
    await page.getByRole('textbox', {name: 'Message the assistant'}).fill(SCRIPT.selectPrompt)
    await page.keyboard.press('Enter')

    // The reply streams in, around the actions it took.
    await expect(page.getByText(SCRIPT.preamble.trim())).toBeVisible()
    await expect(page.getByText(SCRIPT.selectedAnswer(PROXY_COUNT))).toBeVisible()
    // The turn's steps are one chip, compact: the latest task's line, the
    // tool's own report and not the model's.
    await expect(page.getByTestId('BotChat-Tasks')).toHaveCount(1)
    const actions = page.getByTestId('BotChat-Action')
    await expect(actions).toHaveCount(1)
    await expect(actions.nth(0)).toContainText(`Selected ${PROXY_COUNT} elements`)

    // The selection is in the tree: every proxy.
    let panel = await openTree(page)
    await expect(panel.locator('[data-is-selected="true"]')).toHaveCount(PROXY_COUNT)
    await closeTreeOnPhone(page, ff.isMobile)

    // Undo, by keyboard: the user's one-row selection is back.
    await showAssistant(page)
    const undo = page.getByRole('button', {name: `Undo: Selected ${PROXY_COUNT} elements`})
    await undo.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('BotChat-Undone')).toHaveText('Undone')
    await expect(undo).toHaveCount(0)
    panel = await openTree(page)
    await expect(panel.locator('[data-is-selected="true"]')).toHaveCount(1)
    await expect(panel.locator('[data-is-selected="true"]')).toHaveAttribute('data-node-label', PROXY_LABEL)

    expect(realProviderRequests).toEqual([])
  })

  // #1932: a user with no key of their own still gets an answer, from Bldrs'
  // hosted relay (MSW's stand-in for netlify/functions/ai-chat.js). The first
  // request goes out signed out with no token, the relay mints one, and every
  // later request of the turn carries it; nothing goes to openrouter.ai.
  test('with no key of its own, answers through the hosted relay', async ({page}) => {
    const realProviderRequests = watchRealProvider(page)
    const relayAuth: Array<string | null> = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/.netlify/functions/ai-chat') {
        relayAuth.push(request.headers()['authorization'] ?? null)
      }
    })
    await openAssistant(page)
    await page.getByRole('textbox', {name: 'Message the assistant'}).fill(SCRIPT.selectPrompt)
    await page.keyboard.press('Enter')

    await expect(page.getByText(SCRIPT.preamble.trim())).toBeVisible()
    await expect(page.getByText(SCRIPT.selectedAnswer(PROXY_COUNT))).toBeVisible()
    await expect(page.getByTestId('BotChat-Error')).toHaveCount(0)
    await expect(page.getByTestId('BotChat-Action').nth(0)).toContainText(`Selected ${PROXY_COUNT} elements`)
    const panel = await openTree(page)
    await expect(panel.locator('[data-is-selected="true"]')).toHaveCount(PROXY_COUNT)

    // The shared anonymous metering token (quota/meterToken.js).
    const token = await page.evaluate(() => localStorage.getItem('bldrs.meter.token'))
    expect(token).toMatch(/^bm1\./)
    expect(relayAuth.length).toBeGreaterThanOrEqual(2)
    expect(relayAuth[0]).toBeNull()
    expect(relayAuth.slice(1)).toEqual(relayAuth.slice(1).map(() => `Bearer ${token}`))
    expect(realProviderRequests).toEqual([])
  })

  // assist-310: a reply is Markdown. The mock streams it in small pieces, so
  // a marker is split across chunks mid-turn.
  test('renders the reply as Markdown, not as raw characters', async ({page}) => {
    await openAssistant(page)
    // The reply's bubble remounts when it becomes ratable (#2313). A remount
    // that rendered without GFM would show the table as raw pipes for one
    // commit, which a single innerText read can miss. Watch every DOM change
    // instead: once a reply has had a <table>, no reply may show pipe-table text.
    await page.evaluate(() => {
      const w = window as unknown as {__rawPipes: string[]}
      w.__rawPipes = []
      let sawTable = false
      new MutationObserver(() => {
        for (const el of Array.from(document.querySelectorAll('[data-testid="BotChat-Reply"]'))) {
          if (el.querySelector('table')) {
            sawTable = true
          } else if (sawTable && /\|\s*-{3}|\|\s*Tool\s*\|/.test(el.textContent || '')) {
            w.__rawPipes.push(el.textContent || '')
          }
        }
      }).observe(document.body, {childList: true, subtree: true, characterData: true})
    })
    await page.getByRole('textbox', {name: 'Message the assistant'}).fill(SCRIPT.markdownPrompt)
    await page.keyboard.press('Enter')

    const reply = page.getByTestId('BotChat-Reply')
    await expect(reply.locator('strong')).toHaveText('Project')
    await expect(reply.getByRole('listitem')).toHaveText(['first item', 'second item'])
    await expect(reply.locator('code').first()).toHaveText('view.select')
    // GFM loads as its own chunk (remarkGfmEntry.js); the table arrives with it.
    await expect(reply.locator('th')).toHaveText(['Tool', 'Does'])
    // None of the markers survive into the text the user reads.
    const shown = await reply.innerText()
    expect(shown).not.toContain('**')
    expect(shown).not.toContain('`')
    expect(shown).not.toContain('- first')
    expect(shown).not.toContain('|---')
    // The reply gets its feedback row once it is done, which remounts it; wait
    // for that, then check the observer saw no raw-pipe commit before or after.
    await expect(page.getByTestId('BotChat-ReplyGroup')).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as {__rawPipes: string[]}).__rawPipes)).toEqual([])
    // The user's own words stay plain.
    await expect(page.getByText(SCRIPT.markdownPrompt)).toBeVisible()
  })

  // assist-310: a turn's steps are one chip. Compact shows the latest task,
  // expanded lists every one with its duration, the times toggle to the full
  // form with the zone, and the chip fits the narrow drawer.
  test('shows a turn\'s steps as one chip with durations and toggleable times', async ({page}) => {
    await openAssistant(page)
    // The running state lasts as long as a tool does, a few ms here, so
    // watch the DOM for it rather than poll: the call's label is on screen,
    // with its progress mark, before the result replaces it.
    await page.evaluate(() => {
      const seen: string[] = []
      ;(window as unknown as {__seenRunning: string[]}).__seenRunning = seen
      new MutationObserver(() => {
        const running = document.querySelector('[data-testid="BotChat-TaskRunning"]')
        if (running) {
          seen.push(running.parentElement?.textContent ?? '')
        }
      }).observe(document.body, {childList: true, subtree: true})
    })
    await page.getByRole('textbox', {name: 'Message the assistant'}).fill(SCRIPT.selectPrompt)
    await page.keyboard.press('Enter')
    await expect(page.getByText(SCRIPT.selectedAnswer(PROXY_COUNT))).toBeVisible()
    const seenRunning = await page.evaluate(() => (window as unknown as {__seenRunning: string[]}).__seenRunning)
    expect(seenRunning).toContain('Finding elements…')
    await expect(page.getByTestId('BotChat-TaskRunning')).toHaveCount(0)

    const chip = page.getByTestId('BotChat-Tasks')
    const actions = chip.getByTestId('BotChat-Action')
    await expect(chip).toHaveCount(1)
    await expect(actions).toHaveCount(1)
    await expect(actions.nth(0)).toContainText(`Selected ${PROXY_COUNT} elements`)
    await expect(chip.getByTestId('BotChat-TaskDuration')).toHaveCount(0)

    // Done: the abbreviated start and total duration, no seconds on the clock.
    const start = chip.getByTestId('BotChat-TasksStart')
    await expect(start).toHaveText(/^\(\d{1,2}:\d{2}\s[AP]M, \d+(s|m( \d+s)?)\)$/)
    await expect(start).toHaveAttribute('title', /\d{4}.*\d{1,2}:\d{2}:\d{2}\s[AP]M P[SD]T$/)
    await start.click()
    await expect(start).toHaveText(/^\(\w{3} \d{1,2}, \d{4}.*\d{1,2}:\d{2}:\d{2}\s[AP]M P[SD]T, .+\)$/)
    await start.click()
    await expect(start).toHaveText(/^\(\d{1,2}:\d{2}\s[AP]M, /)

    // Expanded: the read, then the select, each with its own duration.
    const toggle = chip.getByRole('button', {name: 'Steps'})
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(chip.getByTestId('BotChat-TasksCount')).toHaveText('2 commands')
    await expect(actions).toHaveCount(2)
    await expect(actions.nth(0)).toContainText(`Found ${PROXY_COUNT} elements`)
    await expect(actions.nth(1)).toContainText(`Selected ${PROXY_COUNT} elements`)
    await expect(chip.getByTestId('BotChat-TaskDuration')).toHaveText([/^\(\d+s\)$/, /^\(\d+s\)$/])
    await expect(chip.getByTestId('BotChat-TasksStart')).toBeVisible()
    await expect(chip.getByTestId('BotChat-TasksEnd')).toBeVisible()
    // The earlier step has no Undo; the select's is still there.
    await expect(actions.nth(0).getByRole('button')).toHaveCount(0)
    await expect(actions.nth(1).getByRole('button', {name: `Undo: Selected ${PROXY_COUNT} elements`})).toBeVisible()

    // It fits: nothing in the transcript scrolls sideways.
    const overflow = await page.getByTestId('BotChat-Messages').evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)

    await toggle.click()
    await expect(actions).toHaveCount(1)
  })

  test('Stop ends a reply mid-stream', async ({page}) => {
    await openAssistant(page)
    await enterKey(page)
    await page.getByRole('textbox', {name: 'Message the assistant'}).fill(SCRIPT.longPrompt)
    await page.getByRole('button', {name: 'Send'}).click()

    const reply = page.getByTestId('BotChat-Reply')
    await expect(reply).toContainText(SCRIPT.longWord.trim())
    await page.getByRole('button', {name: 'Stop the reply'}).click()
    await expect(page.getByText('Stopped.')).toBeVisible()
    await expect(page.getByRole('button', {name: 'Send'})).toBeVisible()
    // The reply stopped growing, well short of the whole story.
    const stopped = await reply.textContent() ?? ''
    expect(stopped.length).toBeLessThan(SCRIPT.longWord.repeat(SCRIPT.longWords).trim().length)
    await page.waitForTimeout(SCRIPT.longDelayMs * 5)
    expect(await reply.textContent()).toBe(stopped)
  })

  test('New chat clears the conversation, by keyboard, and the assistant answers afresh', async ({page}) => {
    await openAssistant(page)
    await enterKey(page)
    const box = page.getByRole('textbox', {name: 'Message the assistant'})
    await box.fill('hello there')
    await page.keyboard.press('Enter')
    await expect(page.getByText(SCRIPT.fallback)).toBeVisible()

    const newChat = page.getByRole('button', {name: 'New chat'})
    await newChat.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByText(SCRIPT.fallback)).toHaveCount(0)
    await expect(page.getByText('hello there')).toHaveCount(0)

    await box.fill('hello again')
    await page.keyboard.press('Enter')
    await expect(page.getByText('hello again')).toBeVisible()
    await expect(page.getByText(SCRIPT.fallback)).toHaveCount(1)
  })
})


describe('Assistant flag', () => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })

  // The old chat saved the key in plain text, forever. Every start deletes it,
  // flag or no flag, panel or no panel (Components/Bot/legacyKey.js).
  test('the old chat\'s plaintext key is deleted on startup, without the assistant', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, {pauseRenderer: true})
    await page.evaluate(() => localStorage.setItem('openrouter_api_key', 'sk-or-old-plaintext'))
    await page.reload({waitUntil: 'domcontentloaded'})
    await waitForModel(page, {pauseRenderer: true})
    await expect.poll(() => page.evaluate(() => localStorage.getItem('openrouter_api_key'))).toBeNull()
  })

  test('is off by default; ?feature=assist and the old ?feature=bot both show it', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, {pauseRenderer: true})
    await expect(page.getByTestId('control-button-ai-assistant')).toHaveCount(0)

    for (const flag of ['assist', 'bot']) {
      await page.goto(`/share/v/p/index.ifc?feature=${flag}`, {waitUntil: 'domcontentloaded'})
      await waitForModel(page, {pauseRenderer: true})
      await expect(page.getByTestId('control-button-ai-assistant')).toBeVisible()
      await expect(page.getByTestId('BotChat')).not.toBeVisible()
    }
  })
})


/**
 * @param page
 * @return the URLs of every request to the real provider (the guard aborts them; none should be made)
 */
function watchRealProvider(page: Page): string[] {
  const urls: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).hostname === 'openrouter.ai') {
      urls.push(request.url())
    }
  })
  return urls
}


/** @param page */
async function openAssistant(page: Page) {
  await page.getByTestId('control-button-ai-assistant').click()
  await expect(page.getByTestId('BotChat')).toBeVisible()
}


/**
 * Bring the assistant panel back after the tree covered it (on a phone the
 * panels are tabs of one drawer).
 *
 * @param page
 */
async function showAssistant(page: Page) {
  if (!await page.getByTestId('BotChat').isVisible()) {
    await page.getByRole('tab', {name: /AI Assistant/}).click()
  }
  await expect(page.getByTestId('BotChat')).toBeVisible()
}


/** @param page */
async function enterKey(page: Page) {
  await page.getByTestId('BotSettings-OpenButton').click()
  await page.getByLabel('Open Router API Key').fill(DUMMY_KEY)
  await page.getByTestId('BotSettings-OkButton').click()
  await expect(page.getByTestId('BotSettings')).not.toBeVisible()
}


/**
 * Open the NavTree and expand it down to the proxies.
 *
 * @param page
 * @return the panel
 */
async function openTree(page: Page) {
  const panel = page.getByTestId('NavTreePanel')
  if (!await panel.isVisible()) {
    const tab = page.getByRole('tab', {name: /Navigation/})
    if (await tab.count() > 0) {
      await tab.click()
    } else {
      await page.getByTestId('control-button-navigation').click()
    }
  }
  await expect(panel).toBeVisible()
  for (const label of ['Bldrs', 'Build', 'Every', 'Thing']) {
    const row = panel.locator(`[data-node-label="${label}"]`).first()
    if (await row.getAttribute('data-is-expanded') === 'false') {
      await row.getByTestId('NavTreeNodeToggle').click()
    }
  }
  await expect(panel.locator(`[data-node-label="${PROXY_LABEL}"]`)).toHaveCount(PROXY_COUNT)
  return panel
}


/**
 * On a phone the tree's drawer covers the rest; on a desktop it stays open
 * beside the assistant.
 *
 * @param page
 * @param isMobile the form factor's
 */
async function closeTreeOnPhone(page: Page, isMobile: boolean) {
  if (isMobile && await page.getByTestId('NavTreePanel').isVisible()) {
    await page.getByTestId('control-button-navigation').click()
    await expect(page.getByTestId('NavTreePanel')).not.toBeVisible()
  }
}
