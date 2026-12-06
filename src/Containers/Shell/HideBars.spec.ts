import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, returningUserVisitsHomepageWaitForModel, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 slice 9 (#2469; design/new/interface-shell.md §2.8, §8
 * "Slice 9"; the owner's D1): under `?feature=shell2` the Vision menu's
 * Present mode hides both bars by a transform, so the canvas keeps its box.
 * A desktop peeks a bar with the pointer at its edge and Escape brings both
 * back, leaving the selection alone; a phone peeks a bar with its handle, a
 * tap on the scene sends it away, and the Vision menu on a peeked bar turns
 * Present mode off.
 *
 * "Hidden" is measured, not read off an attribute: a bar is hidden when its
 * box is outside the viewport, and back when it is inside it.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 120_000
// From inside the 20px edge zone (shellLayout.js#PEEK_EDGE_ZONE).
const EDGE_OFFSET = 5
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
// Tabs pressed to look for a stop inside a hidden bar: more than the
// page's controls outside the bars.
const TAB_PRESSES = 12
const APP = 'ExampleApp'
// The registry entry's card text; the card itself has no accessible name.
const APP_CARD_TEXT = 'Events Logger'


type Box = {x: number, y: number, width: number, height: number}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * @param locator
 * @return its box, which must exist
 */
async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box as Box
}


/**
 * @param page
 * @param id A bar's test id
 * @return where the bar is against the viewport, once its slide is done
 */
async function barPlace(page: Page, id: string): Promise<'inside' | 'outside' | 'partly'> {
  const box = await page.getByTestId(id).boundingBox()
  const viewport = page.viewportSize()
  if (!box || !viewport) {
    return 'outside'
  }
  if (box.y >= viewport.height - BOX_TOLERANCE || box.y + box.height <= BOX_TOLERANCE) {
    return 'outside'
  }
  if (box.y >= -BOX_TOLERANCE && box.y + box.height <= viewport.height + BOX_TOLERANCE) {
    return 'inside'
  }
  return 'partly'
}


/**
 * @param page
 * @param top Where the top bar must be
 * @param bottom Where the bottom bar must be
 */
async function expectBars(page: Page, top: string, bottom: string) {
  await expect.poll(() => barPlace(page, 'TopBar2')).toBe(top)
  await expect.poll(() => barPlace(page, 'BottomBar2')).toBe(bottom)
}


/** @return the store's selection size */
function selectedCount(page: Page): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.evaluate(() => (window as any).store.getState().selectedElements.length)
}


/**
 * Pick at the canvas centre as the user does: a double click, or a double
 * tap on a phone (BottomBar2.spec.ts#pickAtCentre).
 *
 * @param page
 * @param isMobile
 */
async function pickAtCentre(page: Page, isMobile: boolean) {
  const point = await canvasCentre(page)
  if (isMobile) {
    await page.touchscreen.tap(point.x, point.y)
    await page.touchscreen.tap(point.x, point.y)
  } else {
    await page.mouse.dblclick(point.x, point.y)
  }
}


/** @return the canvas's centre, checked to be uncovered */
async function canvasCentre(page: Page): Promise<{x: number, y: number}> {
  const point = await page.evaluate(() => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    const x = Math.round(rect.left + (rect.width / 2))
    const y = Math.round(rect.top + (rect.height / 2))
    return {x, y, isCanvas: document.elementFromPoint(x, y) === canvas}
  })
  expect(point.isCanvas, 'the canvas centre is not covered').toBe(true)
  return point
}


/**
 * Open the Vision menu from the eye and pick Present mode.
 *
 * @param page
 * @param isChecked Whether the row must be ticked before the pick
 */
async function pickPresentMode(page: Page, isChecked: boolean) {
  await page.getByTestId('BottomBar2-VisionButton').click()
  const row = page.getByRole('menu', {name: 'Vision'}).getByRole('menuitemcheckbox', {name: 'Present mode'})
  await expect(row).toHaveAttribute('aria-checked', String(isChecked))
  await row.click()
  await expect(page.getByRole('menu', {name: 'Vision'})).toHaveCount(0)
}


describeMobileAndDesktop('Present mode (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })


  test('Present mode hides both bars without moving the canvas', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    await expectBars(page, 'inside', 'inside')
    const canvas = page.locator('#viewer-container canvas').first()
    const before = await boxOf(canvas)

    await pickPresentMode(page, false)
    await expectBars(page, 'outside', 'outside')
    expect(await boxOf(canvas)).toEqual(before)
    // The cue, once, through the app's snackbar.
    const snackbar = page.getByTestId('snackbar')
    await expect(snackbar).toContainText(ff.isMobile ? 'Tap a handle to bring the bars back' : 'Press Esc to leave Present mode')

    if (ff.isMobile) {
      // The snackbar sits over the bottom handle while it shows (found,
      // not changed: the app's snackbar is bottom-centre on a phone).
      await snackbar.getByRole('button', {name: 'Close'}).tap()
      await expect(snackbar).toBeHidden()
      // The phone's way out: the bottom handle peeks the bar, a tap on the
      // scene sends it away, and Present mode off from a peeked bar brings
      // both back.
      const bottomHandle = page.getByRole('button', {name: 'Show the bottom bar'})
      await expect(page.getByRole('button', {name: 'Show the top bar'})).toBeVisible()
      await bottomHandle.tap()
      await expectBars(page, 'outside', 'inside')
      const centre = await canvasCentre(page)
      await page.touchscreen.tap(centre.x, centre.y)
      await expectBars(page, 'outside', 'outside')
      await bottomHandle.tap()
      await expectBars(page, 'outside', 'inside')
      await pickPresentMode(page, true)
      await expectBars(page, 'inside', 'inside')
      await expect(bottomHandle).toHaveCount(0)
    } else {
      // A hidden bar is out of the tab order: no Tab lands in either.
      await page.locator('body').focus()
      for (let i = 0; i < TAB_PRESSES; i++) {
        await page.keyboard.press('Tab')
        const isInBar = await page.evaluate(() => Boolean(document.activeElement?.closest('[data-shell-bar]')))
        expect(isInBar, `Tab ${i + 1} landed in a hidden bar`).toBe(false)
      }
    }
    expect(await boxOf(canvas)).toEqual(before)
  })

  if (!ff.isMobile) {
    test('the pointer at an edge peeks its bar, which works, then leaves; Escape restores both, keeping the selection', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await pickAtCentre(page, false)
      await expect.poll(() => selectedCount(page)).toBeGreaterThan(0)
      const selected = await selectedCount(page)

      await pickPresentMode(page, false)
      await expectBars(page, 'outside', 'outside')

      const viewport = page.viewportSize() as {width: number, height: number}
      await page.mouse.move(viewport.width / 2, viewport.height - EDGE_OFFSET)
      await expectBars(page, 'outside', 'inside')
      // A peeked bar works: its menu opens, and holds the peek open.
      await page.getByTestId('BottomBar2-VisionButton').click()
      const menu = page.getByRole('menu', {name: 'Vision'})
      await expect(menu).toBeVisible()
      await expect(menu.getByRole('menuitemcheckbox', {name: 'Present mode'})).toHaveAttribute('aria-checked', 'true')
      // The menu takes this Escape, not Present mode.
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await expectBars(page, 'outside', 'inside')

      await page.mouse.move(viewport.width / 2, viewport.height / 2)
      await expectBars(page, 'outside', 'outside')

      // On the canvas, where its own handler would deselect on Escape
      // (app/shortcutKeys.js). Focused without a click, which would pick.
      await page.locator('#viewer-container canvas').first().focus()
      await page.keyboard.press('Escape')
      await expectBars(page, 'inside', 'inside')
      // Escape left Present mode and went no further: the canvas's own
      // Escape (deselect) did not also run.
      expect(await selectedCount(page)).toBe(selected)
      await expect(page.getByTestId('BottomBar2-VisionButton')).toBeFocused()
    })

    // An app's frame is fixed over its slot (AppFrames.jsx); a transform on
    // any ancestor of either would move it. Only the bars are transformed.
    test('a running app\'s frame stays over its slot through Present mode', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true}).click()
      await page.getByRole('region', {name: 'Apps'}).getByText(APP_CARD_TEXT).click()
      const frame = page.getByTestId(`AppFrame-${APP}`)
      const slot = page.getByTestId('AppsDrawer-AppSlot')
      await expect(frame.locator('iframe')).toBeVisible()
      const expectFrameOverSlot = async () => {
        await expect.poll(async () => {
          const [s, f] = [await slot.boundingBox(), await frame.boundingBox()]
          if (!s || !f) {
            return Infinity
          }
          return Math.max(
            Math.abs(s.x - f.x), Math.abs(s.y - f.y), Math.abs(s.width - f.width), Math.abs(s.height - f.height))
        }).toBeLessThanOrEqual(BOX_TOLERANCE)
      }
      await expectFrameOverSlot()
      const before = await boxOf(frame)

      await pickPresentMode(page, false)
      await expectBars(page, 'outside', 'outside')
      await expectFrameOverSlot()
      expect(await boxOf(frame)).toEqual(before)

      await page.keyboard.press('Escape')
      await expectBars(page, 'inside', 'inside')
      await expectFrameOverSlot()
      expect(await boxOf(frame)).toEqual(before)
    })
  }
})
