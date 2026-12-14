import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'
import {
  NEWER_VERSION,
  OLDER_VERSION,
  VERSION_HISTORY_PATH,
  versionCommits,
  versionContents,
} from '../../tests/fixtures/versionHistory'


/**
 * interface-200 Follow-up C (#2486; design/new/interface-shell.md §2.1,
 * §8 "Follow-up C"): under `?feature=shell2` the Versions panel is the
 * mocks' list. A row per commit, newest first: a radio dot, the message
 * over who and when, the short sha, a check on the version on screen.
 * Picking an older row opens it, and "Back to the latest version" returns.
 *
 * Both form factors open it from a `#v:` link, and from the source chip:
 * a desktop's in the path, a phone's in the path dropdown's first row,
 * where it opens Versions as a sheet (Follow-up AG, #2595).
 */

const SHELL2 = '?feature=shell2'
const sourcePath = (ref: string) => `/share/v/gh/bldrs-ai/test-models/${ref}/${VERSION_HISTORY_PATH}`
const SHORT_SHA = 7
// The mocks' two-line row.
const VERSION_ROW_MIN_HEIGHT = 40
// A phone's touch target.
const TOUCH_TARGET = 44
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * Serve the version-history fixture's GitHub calls, as ShowVersion.spec.ts
 * does, for a load that reaches GitHub before MSW controls the page.
 *
 * @param page
 */
async function routeVersionFixture(page: Page) {
  await page.context().route(
    /^https:\/\/api\.github\.com(?:\.[\w-]+)?\/repos\/bldrs-ai\/test-models\/(?:commits|contents\/.*)(?:\?.*)?$/,
    async (route) => {
      const url = new URL(route.request().url())
      const path = decodeURIComponent(url.pathname)
      if (path.endsWith('/commits') && url.searchParams.get('path')?.replace(/^\//, '') === VERSION_HISTORY_PATH) {
        await route.fulfill({json: versionCommits(false)})
      } else if (path.endsWith(`/contents/${VERSION_HISTORY_PATH}`)) {
        const contents = versionContents(url.searchParams.get('ref'), false)
        await route.fulfill(contents ? {json: contents} : {status: 404, json: {message: 'Not Found'}})
      } else {
        await route.fallback()
      }
    },
  )
}


/** @return the locator's box, failing the test if it has none */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) {
    throw new Error('no box')
  }
  return box
}


describeMobileAndDesktop('Versions list (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await routeVersionFixture(page)
  })

  test('lists the versions as the mocks do, opens an older one, and goes back to the latest', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${sourcePath('main')}${SHELL2}#v:`)
    await expectShell2(page)
    const panel = page.getByRole('region', {name: 'Versions'})
    await expect(panel).toBeVisible()
    const rows = panel.getByRole('menuitemradio')
    await expect(rows).toHaveCount(2)
    const [newest, older] = [rows.nth(0), rows.nth(1)]

    // The newest is on screen: checked, its message medium weight, "Latest".
    await expect(newest).toHaveAttribute('aria-checked', 'true')
    await expect(older).toHaveAttribute('aria-checked', 'false')
    await expect(newest).toContainText(NEWER_VERSION.message)
    await expect(newest).toContainText('Latest. Fixture author')
    await expect(newest).toContainText(NEWER_VERSION.sha.slice(0, SHORT_SHA))
    await expect(newest.getByTestId('VersionsList-Check')).toBeVisible()
    await expect(older.getByTestId('VersionsList-Check')).toHaveCount(0)
    await expect(panel.getByTestId('VersionsList-Latest')).toHaveCount(0)

    // Laid out as the mocks: the dot, then the message over who and when,
    // the short sha at the end of the who-and-when line (under the message,
    // so it never crowds it), in a row at least two lines tall.
    const row = await boxOf(newest)
    const dot = await boxOf(newest.getByTestId('VersionsList-Dot'))
    const title = await boxOf(newest.getByText(NEWER_VERSION.message, {exact: true}))
    const meta = await boxOf(newest.getByText(/^Latest\. Fixture author/))
    const sha = await boxOf(newest.getByText(NEWER_VERSION.sha.slice(0, SHORT_SHA), {exact: true}))
    expect(row.height).toBeGreaterThanOrEqual(VERSION_ROW_MIN_HEIGHT - BOX_TOLERANCE)
    expect(dot.x + dot.width).toBeLessThanOrEqual(title.x + BOX_TOLERANCE)
    expect(meta.y).toBeGreaterThanOrEqual(title.y + title.height - BOX_TOLERANCE)
    expect(meta.x).toBeCloseTo(title.x, 0)
    expect(sha.x).toBeGreaterThanOrEqual(meta.x + meta.width - BOX_TOLERANCE)
    expect(sha.y).toBeGreaterThanOrEqual(title.y + title.height - BOX_TOLERANCE)
    expect(sha.x + sha.width).toBeLessThanOrEqual(row.x + row.width + BOX_TOLERANCE)
    // The title is the host's alone, and the body says which ref is on screen.
    await expect(panel.getByText('Versions', {exact: true})).toHaveCount(1)
    await expect(panel.getByTestId('VersionsList-Header')).toHaveText('On main')
    // Who and when show in full at the default width: the line is neither
    // cut off nor wider than the row.
    const metaEl = newest.getByText(/^Latest\. Fixture author/)
    expect(await metaEl.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(meta.x + meta.width).toBeLessThanOrEqual(row.x + row.width + BOX_TOLERANCE)
    await expect(metaEl).toContainText(/^Latest\. Fixture author, \S+/)
    // The sha is monospace, and the message is clamped to two lines.
    expect(await newest.getByTestId('VersionsList-Sha').evaluate((el) => getComputedStyle(el).fontFamily))
      .toMatch(/mono/i)
    expect(await newest.getByTestId('VersionsList-Message').evaluate((el) => getComputedStyle(el).webkitLineClamp))
      .toBe('2')
    // The current row is filled; the other is not.
    const fill = (loc: Locator) => loc.evaluate((el) => getComputedStyle(el).backgroundColor)
    const newestFill = await fill(newest)
    expect(newestFill).not.toBe('rgba(0, 0, 0, 0)')
    expect(await fill(older)).not.toBe(newestFill)

    // Open the older version: the route pins its sha, and the list says so.
    await older.click()
    await expect(page).toHaveURL(new RegExp(`/${OLDER_VERSION.sha}/`))
    await waitForModelReady(page)
    if (!await panel.isVisible()) {
      await openLinkCold(page, `${sourcePath(OLDER_VERSION.sha)}${SHELL2}#v:`)
    }
    await expect(rows.nth(1)).toHaveAttribute('aria-checked', 'true')
    await expect(rows.nth(0)).toHaveAttribute('aria-checked', 'false')
    const latest = panel.getByTestId('VersionsList-Latest')
    await expect(latest).toHaveText('Back to the latest version')
    await latest.click()
    await expect(page).toHaveURL(new RegExp(`/main/${VERSION_HISTORY_PATH}`))
  })


  test('opens from the source chip: the path\'s on a desktop, the path dropdown\'s on a phone', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${sourcePath('main')}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    const panel = page.getByRole('region', {name: 'Versions'})
    await expect(panel).toHaveCount(0)
    if (ff.isMobile) {
      // The top bar stays as the Mobile board: no chip in it.
      await expect(page.getByTestId('TopBar2-Source')).toHaveCount(0)
      await page.getByTestId('TopBar2-TreeButton').click()
      const dropdown = page.getByTestId('PathDropdown')
      const chip = dropdown.getByTestId('PathDropdown-Source')
      await expect(chip).toHaveText('github')
      await expect(chip).toHaveAccessibleName(/^Versions\. /)
      expect((await boxOf(chip)).height).toBeGreaterThanOrEqual(TOUCH_TARGET - BOX_TOLERANCE)
      await chip.click()
      await expect(dropdown).toHaveCount(0)
      await expect(page.getByTestId('PanelSheet')).toHaveAttribute('data-panel', 'versions')
    } else {
      await page.getByTestId('TopBar2-Path').getByTestId('TopBar2-Source').click()
    }
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('menuitemradio')).toHaveCount(2)
    await expect(page).toHaveURL(/#v:/)
  })
})
