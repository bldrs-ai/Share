import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * Follow-up AH (#2596; design/new/interface-shell.md §2.4, §3.4): under
 * `?feature=shell2` a phone's sheet closes with a swipe down on its grab
 * bar or header, and with Escape; a desktop's floating panel closes with
 * Escape. Every close is the header's Close: the panel leaves the store,
 * its own flag and hash term go, and focus goes back to what opened it.
 *
 * The swipes are real pointer input (page.mouse: down, moves, up), which
 * the sheet reads as pointer events with capture.
 */

const SHELL2 = '?feature=shell2'
// The `i` hash term, alone or after another term.
const NOTES_HASH = /[#;]i:/
// Past the dismiss threshold (64px) and the height threshold (24px).
const SWIPE_PX = 120
// Past the height threshold, short of the dismiss one.
const HEIGHT_SWIPE_PX = 40
// Short of both: a snap back.
const SHORT_PX = 16
const SHEET_HALF_FRACTION = 0.46
const BOX_TOLERANCE = 1


type ShellWindow = Window & {
  store?: {getState: () => {isNotesVisible: boolean, openPanels: string[]}}
}


/** @return Notes' own flag and the shell's open panels, read off the page */
function panelState(page: Page) {
  return page.evaluate(() => {
    const state = (window as unknown as ShellWindow).store?.getState()
    return {isNotesVisible: state?.isNotesVisible, openPanels: state?.openPanels}
  })
}


/** @return the locator's box, failing the test if it has none */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) {
    throw new Error('no box')
  }
  return box
}


/**
 * Drag from the middle of `from` by `dy` px with the primary button.
 *
 * @param page
 * @param from what is grabbed
 * @param dy px down, negative for up
 */
async function swipe(page: Page, from: Locator, dy: number) {
  const box = await boxOf(from)
  const x = box.x + (box.width / 2)
  const y = box.y + (box.height / 2)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + dy, {steps: 6})
  await page.mouse.up()
}


/**
 * Open Notes from the phone's More menu, as a half-height sheet.
 *
 * @param page
 * @return the sheet
 */
async function openNotesSheet(page: Page): Promise<Locator> {
  await page.getByTestId('TopBar2-More').click()
  await page.getByRole('menuitem', {name: 'Notes'}).click()
  const sheet = page.getByTestId('PanelSheet')
  await expect(sheet).toHaveAttribute('data-panel', 'notes')
  await expect(sheet).toHaveAttribute('data-sheet-height', 'half')
  await expect(page).toHaveURL(NOTES_HASH)
  await expectHeight(page, sheet, SHEET_HALF_FRACTION)
  return sheet
}


/** Wait for the sheet to settle at `fraction` of the panel slot's height. */
async function expectHeight(page: Page, sheet: Locator, fraction: number) {
  const slot = await boxOf(page.getByTestId('ShellRoot-PanelSlot'))
  await expect.poll(async () => Math.abs((await boxOf(sheet)).height - (slot.height * fraction)))
    .toBeLessThanOrEqual(BOX_TOLERANCE)
  // And in place: its foot on the slot's (no drag offset left over).
  await expect.poll(async () => {
    const box = await boxOf(sheet)
    return Math.abs((box.y + box.height) - (slot.y + slot.height))
  }).toBeLessThanOrEqual(BOX_TOLERANCE)
}


/** The close did what the header's Close does. */
async function expectClosed(page: Page, sheetOrPanel: Locator) {
  await expect(sheetOrPanel).toHaveCount(0)
  await expect(page).not.toHaveURL(NOTES_HASH)
  expect(await panelState(page)).toMatchObject({isNotesVisible: false, openPanels: []})
}


describeMobileAndDesktop('Closing a panel by swipe or Escape (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
  })


  if (ff.isMobile) {
    test('a swipe down on the grab bar closes a half sheet, and focus goes back to More', async ({page}) => {
      const sheet = await openNotesSheet(page)
      await swipe(page, sheet.getByTestId('PanelSheet-Handle'), SWIPE_PX)
      await expectClosed(page, sheet)
      // Notes was opened from the More menu, whose row is gone with it.
      await expect(page.getByTestId('TopBar2-More')).toBeFocused()
    })

    test('from full height a swipe on the header goes to half, and a second closes', async ({page}) => {
      const sheet = await openNotesSheet(page)
      await sheet.getByRole('button', {name: 'Full height'}).click()
      await expect(sheet).toHaveAttribute('data-sheet-height', 'full')
      await expectHeight(page, sheet, 1)
      // The header row, not only the bar, is a drag target.
      const title = sheet.getByRole('heading', {name: 'Notes'})
      await swipe(page, title, HEIGHT_SWIPE_PX)
      await expect(sheet).toHaveAttribute('data-sheet-height', 'half')
      await expectHeight(page, sheet, SHEET_HALF_FRACTION)
      await swipe(page, title, SWIPE_PX)
      await expectClosed(page, sheet)
    })

    test('the sheet follows a drag and snaps back short of a dismiss, a swipe up goes full, a short drag snaps back', async ({page}) => {
      const sheet = await openNotesSheet(page)
      const handle = sheet.getByTestId('PanelSheet-Handle')
      // Held mid-drag, the sheet has moved down with the pointer.
      const start = await boxOf(sheet)
      const grip = await boxOf(handle)
      await page.mouse.move(grip.x + (grip.width / 2), grip.y + (grip.height / 2))
      await page.mouse.down()
      await page.mouse.move(grip.x + (grip.width / 2), grip.y + (grip.height / 2) + HEIGHT_SWIPE_PX, {steps: 4})
      await expect(sheet).toHaveAttribute('data-dragging', 'true')
      await expect.poll(async () => Math.abs((await boxOf(sheet)).y - (start.y + HEIGHT_SWIPE_PX)))
        .toBeLessThanOrEqual(BOX_TOLERANCE)
      // Released there, past the height threshold but short of a dismiss:
      // back at half, still open.
      await page.mouse.up()
      await expect(sheet).toHaveAttribute('data-sheet-height', 'half')
      await expectHeight(page, sheet, SHEET_HALF_FRACTION)
      await swipe(page, handle, -SWIPE_PX)
      await expect(sheet).toHaveAttribute('data-sheet-height', 'full')
      await expectHeight(page, sheet, 1)
      // A drag shorter than any threshold snaps back too.
      await swipe(page, handle, SHORT_PX)
      await expect(sheet).toHaveAttribute('data-sheet-height', 'full')
      await expectHeight(page, sheet, 1)
      expect(await panelState(page)).toMatchObject({isNotesVisible: true, openPanels: ['notes']})
    })

    test('a drag on the sheet\'s body is the body\'s, not the sheet\'s', async ({page}) => {
      const sheet = await openNotesSheet(page)
      // A point in the body that is no control: a control would refuse a
      // drag start anyway (its taps are its own), whoever listened.
      const point = await sheet.evaluate((el) => {
        const header = el.querySelector('[data-testid="PanelSheet-DragArea"]') as HTMLElement
        const box = el.getBoundingClientRect()
        const x = box.left + (box.width / 2)
        for (let y = box.bottom - 4; y > header.getBoundingClientRect().bottom; y -= 4) {
          const hit = document.elementFromPoint(x, y)
          if (hit && el.contains(hit) && !header.contains(hit) && !hit.closest('button, a, input, textarea, select')) {
            return {x, y}
          }
        }
        return null
      })
      expect(point, 'a plain point in the body').not.toBeNull()
      if (point) {
        await page.mouse.move(point.x, point.y)
        await page.mouse.down()
        await page.mouse.move(point.x, point.y + SWIPE_PX, {steps: 6})
        await page.mouse.up()
      }
      await expect(sheet).toHaveAttribute('data-sheet-height', 'half')
      await expectHeight(page, sheet, SHEET_HALF_FRACTION)
      expect(await panelState(page)).toMatchObject({isNotesVisible: true, openPanels: ['notes']})
    })

    test('Escape closes the sheet it opened with focus in', async ({page}) => {
      const sheet = await openNotesSheet(page)
      await page.keyboard.press('Escape')
      await expectClosed(page, sheet)
      await expect(page.getByTestId('TopBar2-More')).toBeFocused()
    })
  } else {
    test('Escape inside a floating panel closes it and gives focus back to its button; a pinned one stays', async ({page}) => {
      const notesButton = page.getByTestId('TopBar2-Notes')
      await notesButton.click()
      const panel = page.getByRole('region', {name: 'Notes'})
      await expect(panel).toHaveAttribute('data-pinned', 'false')
      await expect(page).toHaveURL(NOTES_HASH)
      // A click on the panel's title puts focus in the panel.
      await panel.getByRole('heading', {name: 'Notes'}).click()
      await page.keyboard.press('Escape')
      await expectClosed(page, panel)
      await expect(notesButton).toBeFocused()

      // Pinned, it is a column beside the model: Escape leaves it.
      await notesButton.click()
      await panel.getByRole('button', {name: 'Pin Notes'}).click()
      await expect(panel).toHaveAttribute('data-pinned', 'true')
      await panel.getByRole('heading', {name: 'Notes'}).click()
      await page.keyboard.press('Escape')
      await expect(panel).toBeVisible()
      await expect(page).toHaveURL(NOTES_HASH)
    })
  }
})
