import {Locator, Page, expect, test} from '@playwright/test'
import {DESKTOP_VIEWPORT, MOBILE_VIEWPORT, describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, openLinkCold, setIsReturningUser, visitHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 slice 8 (#2468; design/new/interface-shell.md §2.7, §8
 * "Slice 8"): under `?feature=shell2` Apps opens from the top bar's Apps
 * button (a phone's More menu) as a drawer (a phone's sheet), where an app
 * is started, and keeps running while the drawer closes, reopens, pins,
 * collapses to the app bar, expands again, crosses the phone breakpoint,
 * unpins, and goes Back to the listing and reopens the app from its Running
 * row, until it is stopped.
 *
 * "Keeps running" is checked inside the app's own document, not by an
 * element being there: a value typed into the app, a mark set on its
 * window, and a count of the frame's `load` events, which a reload (the
 * frame's element removed and put back, or moved) would reset or bump.
 *
 * The app is the registry's ExampleApp, the Events Logger, served by the
 * build itself (`/widgets/event-logger.html`), so nothing leaves the page's
 * origin; homepageSetup blocks every other host.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
const APP = 'ExampleApp'
// The registry entry's description, the row's tooltip; its row reads the name.
const APP_DESCRIPTION = 'Events Logger'
const APPS_HASH = /[#;]apps:/
const TYPED = 'still here'
const DRAWER_WIDTH = 280
const APP_BAR_WIDTH = 46
const TOUCH_TARGET = 44
const DESKTOP_ROW_HEIGHT = 28
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1


type MarkedFrame = HTMLIFrameElement & {
  contentWindow: (Window & {appMark?: string}) | null
  loadCount?: number
}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/** @return the running app's frame element */
function frameEl(page: Page): Locator {
  return page.getByTestId(`AppFrame-${APP}`).locator('iframe')
}


/**
 * Wait for the app's document, then mark it three ways: a value typed into
 * its form, a property on its window, and a counter of the frame's later
 * loads.
 *
 * @param page
 */
async function startAndMarkApp(page: Page) {
  const app = page.frameLocator(`[data-testid="AppFrame-${APP}"] iframe`)
  await expect(app.getByRole('heading', {name: 'Event Logger'})).toBeVisible()
  await app.locator('#iframe-message').fill(TYPED)
  await frameEl(page).evaluate((el: MarkedFrame) => {
    if (el.contentWindow) {
      el.contentWindow.appMark = 'set before'
    }
    el.loadCount = 0
    el.addEventListener('load', () => {
      el.loadCount = (el.loadCount ?? 0) + 1
    })
  })
}


/**
 * The app's document is the one marked: not reloaded, not replaced.
 *
 * @param page
 * @param step What just happened, for the failure message
 */
async function expectAppKept(page: Page, step: string) {
  const state = await frameEl(page).evaluate((el: MarkedFrame) => ({
    mark: el.contentWindow?.appMark,
    loads: el.loadCount,
    typed: (el.contentDocument?.getElementById('iframe-message') as HTMLInputElement | null)?.value,
  }))
  expect({step, ...state}).toEqual({step, mark: 'set before', loads: 0, typed: TYPED})
}


/**
 * The app's frame is shown exactly over the slot the view gave it.
 *
 * @param page
 */
async function expectFrameOverSlot(page: Page) {
  await expect(frameEl(page)).toBeVisible()
  await expect.poll(async () => {
    const slot = await page.getByTestId('AppsDrawer-AppSlot').boundingBox()
    const frame = await page.getByTestId(`AppFrame-${APP}`).boundingBox()
    if (!slot || !frame) {
      return Infinity
    }
    return Math.max(
      Math.abs(slot.x - frame.x), Math.abs(slot.y - frame.y),
      Math.abs(slot.width - frame.width), Math.abs(slot.height - frame.height))
  }).toBeLessThanOrEqual(BOX_TOLERANCE)
}


describeMobileAndDesktop('AppsDrawer (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page, context}) => {
    await homepageSetup(page)
    await setIsReturningUser(context)
  })


  if (!ff.isMobile) {
    test('an app keeps running through close, reopen, pin, collapse and expand, until stopped', async ({page}) => {
      await visitHomepageWaitForModel(page, {search: SHELL2, pauseRenderer: true})
      await expectShell2(page)
      const appsButton = page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true})
      await appsButton.click()
      const drawer = page.getByRole('region', {name: 'Apps'})
      await expect(drawer).toBeVisible()
      await expect(drawer).toHaveAttribute('data-pinned', 'false')
      // Not drawn while the drawer is open (Follow-up J, #2507): the drawer's
      // header has Close.
      await expect(appsButton).toHaveCount(0)
      await expect(page).toHaveURL(APPS_HASH)
      expect((await drawer.boundingBox())?.width).toBeCloseTo(DRAWER_WIDTH, 0)

      await drawer.getByTestId(`AppsDrawer-Available-${APP}`).getByRole('button', {name: APP, exact: true}).click()
      await expectFrameOverSlot(page)
      await startAndMarkApp(page)

      // Closed: the frame is hidden, not gone, and the hash goes.
      await drawer.getByRole('button', {name: 'Close Apps'}).click()
      await expect(drawer).toHaveCount(0)
      await expect(frameEl(page)).toBeHidden()
      await expect(page).not.toHaveURL(APPS_HASH)
      await expectAppKept(page, 'closed')

      await appsButton.click()
      await expectFrameOverSlot(page)
      await expectAppKept(page, 'reopened')

      // Pinned: a full-height column on the right edge.
      await drawer.getByRole('button', {name: 'Pin Apps'}).click()
      await expect(drawer).toHaveAttribute('data-pinned', 'true')
      const viewport = page.viewportSize()
      const column = await drawer.boundingBox()
      expect(Math.abs((column?.x ?? 0) + (column?.width ?? 0) - (viewport?.width ?? 0))).toBeLessThanOrEqual(BOX_TOLERANCE)
      expect(Math.abs((column?.height ?? 0) - (viewport?.height ?? 0))).toBeLessThanOrEqual(BOX_TOLERANCE)
      await expectFrameOverSlot(page)
      await expectAppKept(page, 'pinned')

      // Collapsed: the 46px app bar, holding the Apps button.
      await drawer.getByRole('button', {name: 'Collapse Apps'}).click()
      const bar = page.getByTestId('AppBar')
      await expect(bar).toBeVisible()
      expect((await bar.boundingBox())?.width).toBeCloseTo(APP_BAR_WIDTH, 0)
      await expect(page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true})).toHaveCount(0)
      await expect(frameEl(page)).toBeHidden()
      await expectAppKept(page, 'collapsed')

      await bar.getByRole('button', {name: 'Apps', exact: true}).click()
      await expect(drawer).toHaveAttribute('data-pinned', 'true')
      await expectFrameOverSlot(page)
      await expectAppKept(page, 'expanded')

      // Across the phone breakpoint and back: the phone's sheet, then the
      // pinned column again.
      await page.setViewportSize(MOBILE_VIEWPORT)
      await expect(page.getByTestId('PanelSheet')).toHaveAttribute('data-panel', 'apps')
      await expectFrameOverSlot(page)
      await expectAppKept(page, 'to a phone')
      await page.setViewportSize(DESKTOP_VIEWPORT)
      await expect(drawer).toHaveAttribute('data-pinned', 'true')
      await expectFrameOverSlot(page)
      await expectAppKept(page, 'back to a desktop')

      // Unpinned from the column: floating again, still open.
      await drawer.getByRole('button', {name: 'Unpin Apps'}).click()
      await expect(drawer).toHaveAttribute('data-pinned', 'false')
      await expectFrameOverSlot(page)
      await expectAppKept(page, 'unpinned')

      // Back to the listing: the app is listed running and its frame is
      // hidden, not gone; reopened from its Running row, the same document.
      await drawer.getByRole('button', {name: 'Back to apps'}).click()
      const runningRow = drawer.getByTestId(`AppsDrawer-Running-${APP}`)
      await expect(runningRow).toBeVisible()
      await expect(frameEl(page)).toBeHidden()
      await expectAppKept(page, 'back to the listing')
      await runningRow.getByRole('button', {name: `Open ${APP}`}).click()
      await expectFrameOverSlot(page)
      await expectAppKept(page, 'reopened from Running')

      // Stop ends it: the frame goes, and the drawer lists no running app.
      await drawer.getByRole('button', {name: `Stop ${APP}`}).click()
      await expect(page.getByTestId(`AppFrame-${APP}`)).toHaveCount(0)
      await expect(drawer.getByTestId(`AppsDrawer-Running-${APP}`)).toHaveCount(0)
      await expect(drawer.getByTestId('AppsDrawer-NoRunning')).toHaveText('No apps running.')
    })

    test('Escape closes the floating drawer and returns focus to the Apps button', async ({page}) => {
      await visitHomepageWaitForModel(page, {search: SHELL2, pauseRenderer: true})
      await expectShell2(page)
      const appsButton = page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true})
      await appsButton.click()
      await expect(page.getByRole('textbox', {name: 'Search apps'})).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('region', {name: 'Apps'})).toHaveCount(0)
      await expect(appsButton).toBeFocused()
      await expect(page).not.toHaveURL(APPS_HASH)
    })
  } else {
    test('the Apps sheet: start an app, close, reopen with it still running, stop', async ({page}) => {
      await visitHomepageWaitForModel(page, {search: SHELL2, pauseRenderer: true})
      await expectShell2(page)
      const more = page.getByRole('button', {name: 'More'})
      await more.click()
      const appsItem = page.getByRole('menuitem', {name: 'Apps', exact: true})
      expect((await appsItem.boundingBox())?.height).toBeGreaterThanOrEqual(TOUCH_TARGET)
      await appsItem.click()
      const sheet = page.getByTestId('PanelSheet')
      await expect(sheet).toHaveAttribute('data-panel', 'apps')
      await expect(page).toHaveURL(APPS_HASH)

      await sheet.getByTestId(`AppsDrawer-Available-${APP}`).getByRole('button', {name: APP, exact: true}).click()
      await expectFrameOverSlot(page)
      await startAndMarkApp(page)
      const stop = sheet.getByRole('button', {name: `Stop ${APP}`})
      expect((await stop.boundingBox())?.height).toBeGreaterThanOrEqual(TOUCH_TARGET)

      await sheet.getByRole('button', {name: 'Close Apps'}).click()
      await expect(sheet).toHaveCount(0)
      await expect(frameEl(page)).toBeHidden()
      await expect(page).not.toHaveURL(APPS_HASH)
      await expectAppKept(page, 'closed')

      await more.click()
      await page.getByRole('menuitem', {name: 'Apps', exact: true}).click()
      await expect(sheet).toHaveAttribute('data-panel', 'apps')
      await expectFrameOverSlot(page)
      await expectAppKept(page, 'reopened')

      // Closed, across to a desktop viewport and back, and reopened: the
      // breakpoint swaps the sheet's sync for the desktop's both ways while
      // Apps is closed, and the app still runs.
      await sheet.getByRole('button', {name: 'Close Apps'}).click()
      await expect(sheet).toHaveCount(0)
      await page.setViewportSize(DESKTOP_VIEWPORT)
      await expect(page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true})).toBeVisible()
      await expect(frameEl(page)).toBeHidden()
      await expectAppKept(page, 'closed, on a desktop')
      await page.setViewportSize(MOBILE_VIEWPORT)
      await expect(more).toBeVisible()
      await expectAppKept(page, 'closed, back on a phone')
      await more.click()
      await page.getByRole('menuitem', {name: 'Apps', exact: true}).click()
      await expect(sheet).toHaveAttribute('data-panel', 'apps')
      await expectFrameOverSlot(page)
      await expectAppKept(page, 'reopened after the round trip')

      await sheet.getByRole('button', {name: `Stop ${APP}`}).click()
      await expect(page.getByTestId(`AppFrame-${APP}`)).toHaveCount(0)
      await expect(sheet.getByTestId(`AppsDrawer-Available-${APP}`)).toBeVisible()
      await expect(sheet.getByTestId('AppsDrawer-NoRunning')).toHaveText('No apps running.')
    })
  }

  test('the listing: empty Running, one-line rows, search after the lists, open, stop', async ({page}) => {
    await visitHomepageWaitForModel(page, {search: SHELL2, pauseRenderer: true})
    await expectShell2(page)
    let scope: Locator
    if (ff.isMobile) {
      await page.getByRole('button', {name: 'More'}).click()
      await page.getByRole('menuitem', {name: 'Apps', exact: true}).click()
      scope = page.getByTestId('PanelSheet')
      await expect(scope).toHaveAttribute('data-panel', 'apps')
    } else {
      await page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true}).click()
      scope = page.getByRole('region', {name: 'Apps'})
    }
    const rowHeight = ff.isMobile ? TOUCH_TARGET : DESKTOP_ROW_HEIGHT
    // Nothing runs yet: Running is there and says so.
    await expect(scope.getByRole('heading', {name: 'Running'})).toBeVisible()
    await expect(scope.getByTestId('AppsDrawer-NoRunning')).toHaveText('No apps running.')
    await expect(scope.getByRole('heading', {name: 'Running'})).toHaveCSS('font-size', '12px')

    // One line, ending in an add button; the description is the tooltip.
    const row = scope.getByTestId(`AppsDrawer-Available-${APP}`)
    await expect(row).toBeVisible()
    await expect(row).not.toContainText(APP_DESCRIPTION)
    expect((await row.boundingBox())?.height).toBeCloseTo(rowHeight, 0)
    await expect(row.getByRole('button', {name: `Add ${APP}`})).toBeVisible()
    await expect(row.getByRole('button', {name: APP, exact: true})).toHaveAccessibleDescription(APP_DESCRIPTION)

    // The pin is there for the keyboard; a pointer over the row shows it, a
    // phone always shows it.
    const pin = row.getByTestId(`app-pin-${APP}`)
    if (ff.isMobile) {
      await expect(pin).toHaveCSS('opacity', '1')
      expect((await pin.boundingBox())?.height).toBeGreaterThanOrEqual(TOUCH_TARGET)
    } else {
      await page.mouse.move(0, 0)
      await expect(pin).toHaveCSS('opacity', '0')
      await row.hover()
      await expect(pin).toHaveCSS('opacity', '1')
      await page.mouse.move(0, 0)
      await page.keyboard.press('Tab')
      await pin.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      await expect(pin).toBeFocused()
      await expect(pin).toHaveCSS('opacity', '1')
    }

    // The search sits below the lists.
    const search = scope.getByRole('textbox', {name: 'Search apps'})
    await expect(search).toHaveAttribute('placeholder', 'Search more apps')
    expect((await search.boundingBox())?.y).toBeGreaterThan((await row.boundingBox())?.y ?? Infinity)
    await search.fill('zzz')
    await expect(scope.getByTestId('AppsDrawer-NoMatch')).toHaveText('No apps match.')
    await expect(row).toHaveCount(0)
    await search.fill('example')
    await expect(row).toBeVisible()

    // Open the app from its row, go back: it runs; stop it: Running is empty.
    await row.getByRole('button', {name: APP, exact: true}).click()
    await expect(scope.getByTestId('AppsDrawer-AppSlot')).toHaveAttribute('data-app', APP)
    await scope.getByRole('button', {name: 'Back to apps'}).click()
    await expect(scope.getByTestId(`AppsDrawer-Running-${APP}`)).toBeVisible()
    await expect(scope.getByTestId('AppsDrawer-NoRunning')).toHaveCount(0)
    await scope.getByRole('button', {name: `Stop ${APP}`}).click()
    await expect(scope.getByTestId('AppsDrawer-NoRunning')).toHaveText('No apps running.')
  })

  test('a cold `#apps:` link opens Apps in the new shell', async ({page}) => {
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}#apps:`)
    await expectShell2(page)
    if (ff.isMobile) {
      await expect(page.getByTestId('PanelSheet')).toHaveAttribute('data-panel', 'apps')
    } else {
      await expect(page.getByRole('region', {name: 'Apps'})).toHaveAttribute('data-pinned', 'false')
    }
    await expect(page).toHaveURL(APPS_HASH)
  })
})
