import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, setIsReturningUser, visitHomepageWaitForModel, waitForModel} from '../../tests/e2e/utils'


/**
 * assist-310 (#2549; design/new/ai-workspace.md §"Key custody"): an OpenRouter
 * key the user enters is remembered on this device until they Forget it, and
 * the settings field shows it only as a mask, so the key is not in the page.
 * Walks the user's own path on both form factors: open the chat's settings,
 * paste a key, OK, reload, reopen (the mask is there, the key is in
 * localStorage and not in the DOM), then Forget and reload (empty, storage
 * cleared). Opened as BotSettingsHosted.spec.ts does, under `?feature=shell2`.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 120_000
const STORAGE_NAME = 'bldrs.assist.key.openrouter'
// Made up, in OpenRouter's shape (sk-or-v1- and 64 characters), and built
// here rather than written out: a literal shaped like a real key is refused
// by GitHub's push protection.
const MIDDLE_CHARS = 56
const FAKE_KEY = `sk-or-v1-657b${'x'.repeat(MIDDLE_CHARS)}9231`
const EXPECTED_MASK = 'sk-or-v1-657b***********9231'


/**
 * @param page
 * @param isMobile
 * @return the chat's frame: the desktop panel, or the phone's sheet
 */
function chatFrame(page: Page, isMobile: boolean) {
  return isMobile ? page.locator('[data-testid="PanelSheet"][data-panel="chat"]') : page.getByTestId('ChatPanel')
}


/**
 * @param page
 * @param isMobile
 * @return the chat's open settings card
 */
async function openSettings(page: Page, isMobile: boolean): Promise<Locator> {
  const frame = chatFrame(page, isMobile)
  // The chat can come back open after a reload; the chip would then close it.
  if (!await frame.isVisible()) {
    if (isMobile) {
      await page.getByTestId('BldChip-Button').tap()
    } else {
      await page.locator('body').press('/')
    }
  }
  await expect(frame).toBeVisible()
  const header = isMobile ? frame.getByTestId('PanelHeader-chat') : frame.getByTestId('ChatPanel-Header')
  await header.getByRole('button', {name: 'Chat settings'}).click()
  const settings = frame.getByTestId('BotSettings')
  await expect(settings).toBeVisible()
  return settings
}


/**
 * A page reload: a new document over the same origin storage.
 *
 * @param page
 */
async function reloadWaitForModel(page: Page): Promise<void> {
  await page.reload({waitUntil: 'domcontentloaded'})
  await waitForModel(page)
}


/**
 * @param page
 * @return whether the key appears anywhere in the page's markup, an input's
 *   current value, or its URL
 */
function pageHoldsKey(page: Page): Promise<boolean> {
  return page.evaluate((key) => {
    const inInputs = Array.from(document.querySelectorAll('input, textarea'))
      .some((el) => (el as HTMLInputElement).value.includes(key))
    return inInputs || document.documentElement.outerHTML.includes(key) || location.href.includes(key) ||
      document.body.innerText.includes(key)
  }, FAKE_KEY)
}


describeMobileAndDesktop('the assistant key is remembered on this device, masked, and can be forgotten', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })

  test('save, reload: the mask is shown and the key is stored, not in the page; Forget, reload: empty', async ({page}) => {
    await visitHomepageWaitForModel(page, SHELL2)
    let settings = await openSettings(page, ff.isMobile)
    const input = settings.getByTestId('BotSettings-ApiKeyInput')
    await expect(input).toHaveValue('')
    await input.fill(FAKE_KEY)
    await settings.getByTestId('BotSettings-OkButton').click()
    await expect(settings).toHaveCount(0)
    expect(await page.evaluate((name) => localStorage.getItem(name), STORAGE_NAME)).toBe(FAKE_KEY)

    await reloadWaitForModel(page)
    expect(await page.evaluate((name) => localStorage.getItem(name), STORAGE_NAME)).toBe(FAKE_KEY)
    settings = await openSettings(page, ff.isMobile)
    await expect(settings.getByTestId('BotSettings-ApiKeyInput')).toHaveValue(EXPECTED_MASK)
    await expect(settings.getByText('Kept in this browser until you forget it')).toBeVisible()
    // Leaving the field alone must not lose the key.
    await settings.getByTestId('BotSettings-ApiKeyInput').focus()
    await settings.getByTestId('BotSettings-ApiKeyInput').blur()
    await expect(settings.getByTestId('BotSettings-ApiKeyInput')).toHaveValue(EXPECTED_MASK)
    expect(await pageHoldsKey(page)).toBe(false)

    await settings.getByTestId('BotSettings-ForgetKeyButton').click()
    await expect(settings.getByTestId('BotSettings-ApiKeyInput')).toHaveValue('')
    await expect(settings.getByTestId('BotSettings-ForgetKeyButton')).toHaveCount(0)
    expect(await page.evaluate((name) => localStorage.getItem(name), STORAGE_NAME)).toBeNull()

    await reloadWaitForModel(page)
    settings = await openSettings(page, ff.isMobile)
    await expect(settings.getByTestId('BotSettings-ApiKeyInput')).toHaveValue('')
    expect(await page.evaluate((name) => localStorage.getItem(name), STORAGE_NAME)).toBeNull()
  })
})
