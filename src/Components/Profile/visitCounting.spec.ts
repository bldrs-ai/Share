import {expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * The Profile menu's "Count my visits" (design/new/analytics-consent.md
 * §"The visitor id"): the opt-out from the first-party visitor id, offered to
 * everyone, on by default. Turning it off replaces the id with `off` in
 * localStorage, so the choice survives a reload; turning it on forgets the
 * choice. The reports themselves never send under webdriver
 * (index/ga.js#shouldInitGa), so what the id does in a report is covered by
 * app/modelOpenCount.test.js and the functions' tests.
 */
const TEST_TIMEOUT_MS = 60_000
const VISITOR_KEY = 'bldrs.visitor'
const MS_PER_SECOND = 1000


describeMobileAndDesktop('Profile: "Count my visits"', () => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await returningUserVisitsHomepageWaitForModel(page)
  })

  test('is on by default signed out; off is remembered across a reload; on forgets it', async ({page}) => {
    // A held id, as a production visit would have drawn one.
    await page.evaluate(([key, msPerSecond]) => localStorage.setItem(String(key), `12345.${Math.floor(Date.now() / Number(msPerSecond))}`),
      [VISITOR_KEY, MS_PER_SECOND])
    await page.getByTestId('control-button-profile').click()
    const toggle = page.getByTestId('menu-visit-counting')
    await expect(toggle).toHaveText('Count my visits')
    await expect(toggle).toHaveAttribute('aria-checked', 'true')

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(await page.evaluate(([key]) => localStorage.getItem(key), [VISITOR_KEY])).toBe('off')

    await page.reload()
    await page.getByTestId('control-button-profile').click()
    await expect(page.getByTestId('menu-visit-counting')).toHaveAttribute('aria-checked', 'false')

    await page.getByTestId('menu-visit-counting').click()
    await expect(page.getByTestId('menu-visit-counting')).toHaveAttribute('aria-checked', 'true')
    expect(await page.evaluate(([key]) => localStorage.getItem(key), [VISITOR_KEY])).toBeNull()
  })
})
