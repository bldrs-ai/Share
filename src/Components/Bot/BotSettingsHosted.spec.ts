import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, setIsReturningUser, visitHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 polish (#2509; design/new/interface-shell.md §8 "Polish: bld
 * settings"): under `?feature=shell2` the chat's settings are controls first
 * (the free-models switch, its one-line warning, the key) and the background
 * is on two pages linked in a new tab: the assistant's models page and the
 * pricing page.
 *
 * Opened from the chat header's gear on both form factors: a desktop's
 * floating panel and a phone's sheet host the same BotSettings. The link
 * targets are same-origin pages of the marketing build, which the Playwright
 * build skips (SKIP_MARKETING), so each is answered by a stand-in page and
 * the new tab is checked by its URL and that stand-in.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 120_000
const MODELS_PATH = '/help/assistant-models/'
const PRICING_PATH = '/pricing/'
// The issue's "about ten words" for the switch's warning.
const MAX_WARNING_WORDS = 10


/**
 * @param page
 * @param isMobile
 * @return the chat's frame: the desktop panel, or the phone's sheet
 */
function chatFrame(page: Page, isMobile: boolean) {
  return isMobile ? page.locator('[data-testid="PanelSheet"][data-panel="chat"]') : page.getByTestId('ChatPanel')
}


describeMobileAndDesktop('bld settings: controls first, background on linked pages (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    // A first visit opens About over everything.
    await setIsReturningUser(page.context())
  })

  test('the gear opens the controls, and each background link opens its page in a new tab', async ({page, context}) => {
    await visitHomepageWaitForModel(page, SHELL2)
    if (ff.isMobile) {
      await page.getByTestId('BldChip-Button').tap()
    } else {
      await page.locator('body').press('/')
    }
    const frame = chatFrame(page, ff.isMobile)
    await expect(frame).toBeVisible()
    const header = ff.isMobile ? frame.getByTestId('PanelHeader-chat') : frame.getByTestId('ChatPanel-Header')
    await header.getByRole('button', {name: 'Chat settings'}).click()
    const settings = frame.getByTestId('BotSettings')
    await expect(settings).toBeVisible()

    // The controls: the switch with its warning beside it, and the key.
    const toggle = settings.getByRole('checkbox', {name: 'Free models (experimental)'})
    await expect(toggle).toBeVisible()
    const warning = settings.getByTestId('BotSettings-FreeModelsWarning')
    await expect(warning).toBeVisible()
    await expect(warning).toContainText('may log or train on prompts')
    const warningText = (await warning.innerText()).trim()
    expect(warningText.split(/\s+/).length).toBeLessThanOrEqual(MAX_WARNING_WORDS)
    await expect(toggle).toHaveAccessibleDescription(warningText)
    await expect(settings.getByLabel('OpenRouter API key')).toBeVisible()
    // The old paragraphs are gone from the panel.
    await expect(settings).not.toContainText('rate-limited')
    await expect(settings).not.toContainText('nowhere else')

    // The links: the right page, in a new tab.
    for (const path of [MODELS_PATH, PRICING_PATH]) {
      await context.route(`**${path}`, (route) => route.fulfill({
        contentType: 'text/html', body: `<html><body>stand-in for ${path}</body></html>`,
      }))
    }
    for (const [name, path] of [['About the models and keys', MODELS_PATH], ['Pricing and credits', PRICING_PATH]]) {
      const link = settings.getByRole('link', {name})
      await expect(link).toHaveAttribute('href', path)
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      const opened = context.waitForEvent('page')
      await link.click()
      const tab = await opened
      // A noopener tab starts blank, then navigates.
      await tab.waitForURL((url) => url.pathname === path)
      await expect(tab.locator('body')).toHaveText(`stand-in for ${path}`)
      await tab.close()
    }
    // The chat stayed where it was.
    await expect(settings).toBeVisible()
    await settings.getByTestId('BotSettings-OkButton').click()
    await expect(settings).toHaveCount(0)
  })
})
