import {expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {toggleTheme} from '../../tests/e2e/modelSwitch'
import {
  answerToolbenchesEmpty,
  homepageSetup,
  setIsReturningUser,
  visitHomeModelWithoutServiceWorker,
} from '../../tests/e2e/utils'


const APP = 'ExampleApp'
const APP_TITLE = 'Events Logger'
const NIGHT_PAPER = 'rgb(66, 66, 66)'
const DAY_PAPER = 'rgb(245, 245, 245)'
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1


/**
 * The old shell's Apps drawer (Share#2660): the listing as rows shared with
 * the new shell (AppRow.jsx), an open app under one header with its menu,
 * its frame edge to edge, and Share's theme passed to the app
 * (AppsMessagesHandler.js `theme`). The new shell's drawer is covered by
 * Containers/Shell/AppsDrawer.spec.ts and DrawerPolish.spec.ts.
 *
 * The app is the in-repo Events Logger, which follows the theme it is told
 * by setting `data-theme` on its root: apps outside this repo do the same
 * through the toolbench kit.
 */
describeMobileAndDesktop('Apps drawer: listing, app header and theme (old shell)', () => {
  // So `page.route` can answer the toolbenches (answerToolbenchesEmpty).
  test.use({serviceWorkers: 'block'})

  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await answerToolbenchesEmpty(page)
    await setIsReturningUser(page.context())
    await visitHomeModelWithoutServiceWorker(page)
    await page.getByTestId('control-button-apps').click()
  })

  test('lists apps as rows with their own names and icons, and opens one from its row', async ({page}) => {
    const row = page.getByTestId(`AppsListing-App-${APP}`)
    await expect(row.getByText(APP_TITLE, {exact: true})).toBeVisible()
    await expect(row.getByTestId(`AppRow-Meta-${APP}`)).toHaveText('Built in · Opens models')
    await expect(row).not.toContainText(APP)
    const icon = row.getByTestId(`AppIcon-${APP}`)
    await expect.poll(() => icon.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    await expect(page.getByTestId('AppRow-Meta-Railing')).toHaveText('bldrs-ai/aec-tools · Opens models')
    // Every row is as wide as the listing: no cards of different widths.
    const listing = await page.getByTestId('AppsListing').boundingBox()
    for (const name of [APP, 'Railing']) {
      const box = await page.getByTestId(`AppsListing-App-${name}`).boundingBox()
      expect(Math.abs((box?.width ?? 0) - (listing?.width ?? 0))).toBeLessThanOrEqual(BOX_TOLERANCE)
    }
    // A row ends in its pin, and nothing stops an app from here.
    await expect(row.getByRole('button')).toHaveCount(2)
    await expect(row.getByRole('button', {name: `Pin ${APP_TITLE} to the Apps bar`})).toBeVisible()

    const search = page.getByRole('textbox', {name: 'Search apps'})
    await search.fill('zzz')
    await expect(page.getByTestId('AppsListing-NoMatch')).toBeVisible()
    await search.fill('logger')
    await row.getByRole('button', {name: APP_TITLE, exact: true}).click()
    await expect(page.getByTestId('AppPanel-Header').getByRole('heading', {name: APP_TITLE})).toBeVisible()
  })

  test('an open app fills the drawer under one header; Back keeps it running, Stop is in its menu', async ({page}) => {
    await page.getByTestId(`AppsListing-App-${APP}`).getByRole('button', {name: APP_TITLE, exact: true}).click()
    const panel = page.getByTestId('AppPanel')
    const header = page.getByTestId('AppPanel-Header')
    const iframe = panel.locator('iframe')
    await expect(page.frameLocator('iframe[src="/widgets/event-logger.html"]').getByRole('heading', {name: 'Event Logger'}))
      .toBeVisible()
    await expect(iframe).toHaveCSS('border-top-width', '0px')
    // Edge to edge: as wide as the panel, and straight under the header.
    const panelBox = await panel.boundingBox()
    const frameBox = await iframe.boundingBox()
    const headerBox = await header.boundingBox()
    expect(Math.abs((frameBox?.width ?? 0) - (panelBox?.width ?? 0))).toBeLessThanOrEqual(BOX_TOLERANCE)
    expect(Math.abs((frameBox?.y ?? 0) - ((headerBox?.y ?? 0) + (headerBox?.height ?? 0)))).toBeLessThanOrEqual(BOX_TOLERANCE)

    await header.getByRole('button', {name: 'Back'}).click()
    const row = page.getByTestId(`AppsListing-App-${APP}`)
    await expect(row.getByText('Running')).toBeVisible()
    await row.getByRole('button', {name: APP_TITLE, exact: true}).click()
    await page.getByRole('button', {name: `${APP_TITLE} options`}).click()
    await expect(page.getByRole('menuitem')).toHaveText(['Reload', 'Open in a new tab', 'Stop'])
    await page.getByRole('menuitem', {name: 'Stop'}).click()
    await expect(panel).toHaveCount(0)
    await expect(row.getByText('Running')).toHaveCount(0)
  })

  test('the app is told Share\'s theme when it opens and when it changes', async ({page}) => {
    await toggleTheme(page)
    await page.getByTestId(`AppsListing-App-${APP}`).getByRole('button', {name: APP_TITLE, exact: true}).click()
    const app = page.frameLocator('iframe[src="/widgets/event-logger.html"]')
    // Told as its channel opens, unasked.
    await expect(app.locator('html')).toHaveAttribute('data-theme', 'night')
    await expect(app.locator('body')).toHaveCSS('background-color', NIGHT_PAPER)
    // And again on a change, in the same document.
    await app.locator('#iframe-message').fill('still here')
    await toggleTheme(page)
    await expect(app.locator('html')).toHaveAttribute('data-theme', 'day')
    await expect(app.locator('body')).toHaveCSS('background-color', DAY_PAPER)
    await expect(app.locator('#iframe-message')).toHaveValue('still here')
    // It can ask, too.
    await app.locator('#iframe-message').fill('getTheme')
    await app.getByRole('button', {name: 'Send'}).click()
    await expect(app.locator('#message-from-parent')).toHaveText('Processing response of type getTheme')
  })
})
