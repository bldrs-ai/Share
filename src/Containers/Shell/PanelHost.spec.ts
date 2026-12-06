import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, openLinkCold, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 slice 2 (#2462; design/new/interface-shell.md §2.4, §8
 * "Slice 2"): under `?feature=shell2` Notes opens from the top bar into the
 * panel host. On a desktop it floats, pins into the right-hand column,
 * resizes by keyboard and by drag, minimizes, unpins and closes; on a phone
 * it is a bottom sheet that goes full height and closes. The `i` hash
 * follows it either way, and a `#i:` link opens it cold.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// The `i` hash term, alone or after another term (utils/location.js
// joins terms with `;`).
const NOTES_HASH = /[#;]i:/
const STEP = 16
const DRAG_PX = 48
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
// A measured width against the keyboard or drag step it should have moved by.
const WIDTH_TOLERANCE = 2
const SHEET_DRAG_PX = 120
const TOUCH_TARGET = 44
const SHEET_HALF_FRACTION = 0.46


type ShellWindow = Window & {
  store?: {
    getState: () => {
      isNotesVisible: boolean
      openPanels: string[]
      pinnedPanels: string[]
      panelWidths: {[id: string]: number}
      sheetHeight: string
    }
  }
}


/** @return the shell's panel state and Notes' own flag, read off the page */
async function panelState(page: Page) {
  return await page.evaluate(() => {
    const state = (window as unknown as ShellWindow).store?.getState()
    return {
      isNotesVisible: state?.isNotesVisible,
      openPanels: state?.openPanels,
      pinnedPanels: state?.pinnedPanels,
      width: state?.panelWidths.right,
      sheetHeight: state?.sheetHeight,
    }
  })
}


/** @return the element's box, failing the test if it has none */
async function boxOf(page: Page, testId: string) {
  const box = await page.getByTestId(testId).boundingBox()
  if (!box) {
    throw new Error(`${testId} has no box`)
  }
  return box
}


/** Waits for the Notes panel's width to be within WIDTH_TOLERANCE px of `expected`. */
async function expectWidthNear(page: Page, expected: number) {
  await expect.poll(async () => Math.abs((await boxOf(page, 'HostedPanel-notes')).width - expected))
    .toBeLessThanOrEqual(WIDTH_TOLERANCE)
}


describeMobileAndDesktop('PanelHost (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  if (!ff.isMobile) {
    test('Notes floats, pins, resizes by keyboard and drag, minimizes, unpins and closes', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      const notesButton = page.getByTestId('TopBar2-Notes')
      await notesButton.click()
      const panel = page.getByRole('region', {name: 'Notes'})
      await expect(panel).toBeVisible()
      await expect(panel).toHaveAttribute('data-pinned', 'false')
      await expect(panel.getByTestId('NotesPanel')).toBeVisible()
      await expect(notesButton).toHaveAttribute('aria-pressed', 'true')
      await expect(page).toHaveURL(NOTES_HASH)

      await panel.getByRole('button', {name: 'Pin Notes'}).click()
      await expect(panel).toHaveAttribute('data-pinned', 'true')
      // Pinned, it is flush with the window's right edge.
      const pinnedBox = await boxOf(page, 'HostedPanel-notes')
      const viewport = page.viewportSize()
      expect(Math.abs((pinnedBox.x + pinnedBox.width) - (viewport?.width ?? 0))).toBeLessThanOrEqual(BOX_TOLERANCE)

      // Keyboard: Left widens, Right narrows, 16px a press.
      const startWidth = pinnedBox.width
      const handle = panel.getByRole('separator', {name: 'Resize Notes'})
      await handle.focus()
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')
      await expectWidthNear(page, startWidth + (2 * STEP))
      await page.keyboard.press('ArrowRight')
      await expectWidthNear(page, startWidth + STEP)

      // Drag: the handle is the panel's left edge; dragging it left widens.
      const handleBox = await handle.boundingBox()
      if (!handleBox) {
        throw new Error('resize handle has no box')
      }
      const grab = {x: handleBox.x + (handleBox.width / 2), y: handleBox.y + (handleBox.height / 2)}
      await page.mouse.move(grab.x, grab.y)
      await page.mouse.down()
      await page.mouse.move(grab.x - DRAG_PX, grab.y, {steps: 4})
      await page.mouse.up()
      await expectWidthNear(page, startWidth + STEP + DRAG_PX)

      await panel.getByRole('button', {name: 'Minimize Notes'}).click()
      // Hidden, not unmounted, so the tenant keeps its state.
      await expect(panel.getByTestId('NotesPanel')).toBeHidden()
      await expect(panel.getByRole('heading', {name: 'Notes'})).toBeVisible()
      await panel.getByRole('button', {name: 'Restore Notes'}).click()
      await expect(panel.getByTestId('NotesPanel')).toBeVisible()

      await panel.getByRole('button', {name: 'Unpin Notes'}).click()
      await expect(panel).toHaveAttribute('data-pinned', 'false')

      await panel.getByRole('button', {name: 'Close Notes'}).click()
      await expect(panel).toHaveCount(0)
      await expect(notesButton).toHaveAttribute('aria-pressed', 'false')
      await expect(page).not.toHaveURL(NOTES_HASH)
      expect(await panelState(page)).toMatchObject({isNotesVisible: false, openPanels: [], pinnedPanels: []})
    })
  } else {
    test('Notes opens as a half-height sheet, goes full height, and closes', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      // A phone's Notes is in the top bar's More menu since slice 3 (#2463).
      const moreButton = page.getByTestId('TopBar2-More')
      const buttonBox = await boxOf(page, 'TopBar2-More')
      expect(Math.min(buttonBox.width, buttonBox.height)).toBeGreaterThanOrEqual(TOUCH_TARGET)
      await moreButton.click()
      await page.getByRole('menuitem', {name: 'Notes'}).click()

      const sheet = page.getByTestId('PanelSheet')
      await expect(sheet).toBeVisible()
      await expect(sheet).toHaveAccessibleName('Notes')
      await expect(sheet.getByRole('heading', {name: 'Notes'})).toBeVisible()
      await expect(sheet.getByTestId('NotesPanel')).toBeVisible()
      await expect(page).toHaveURL(NOTES_HASH)
      const slot = await boxOf(page, 'ShellRoot-PanelSlot')
      await expect.poll(async () => (await boxOf(page, 'PanelSheet')).height)
        .toBeCloseTo(slot.height * SHEET_HALF_FRACTION, 0)

      const fullButton = sheet.getByRole('button', {name: 'Full height'})
      const fullBox = await fullButton.boundingBox()
      expect(Math.min(fullBox?.width ?? 0, fullBox?.height ?? 0)).toBeGreaterThanOrEqual(TOUCH_TARGET)
      await fullButton.click()
      await expect(sheet).toHaveAttribute('data-sheet-height', 'full')
      await expect.poll(async () => (await boxOf(page, 'PanelSheet')).height).toBeCloseTo(slot.height, 0)

      // The handle: a real pointer drag up goes full, and one down returns
      // to half.
      const grabHandle = async (dy: number) => {
        const box = await boxOf(page, 'PanelSheet-Handle')
        const x = box.x + (box.width / 2)
        const y = box.y + (box.height / 2)
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x, y + dy, {steps: 6})
        await page.mouse.up()
      }
      await sheet.getByRole('button', {name: 'Half height'}).click()
      await expect(sheet).toHaveAttribute('data-sheet-height', 'half')
      // The height animates; grab the handle once it has settled.
      await expect.poll(async () => Math.abs((await boxOf(page, 'PanelSheet')).height - (slot.height * SHEET_HALF_FRACTION)))
        .toBeLessThanOrEqual(BOX_TOLERANCE)
      await grabHandle(-SHEET_DRAG_PX)
      await expect(sheet).toHaveAttribute('data-sheet-height', 'full')
      await expect.poll(async () => Math.abs((await boxOf(page, 'PanelSheet')).height - slot.height))
        .toBeLessThanOrEqual(BOX_TOLERANCE)
      await grabHandle(SHEET_DRAG_PX)
      await expect(sheet).toHaveAttribute('data-sheet-height', 'half')

      await sheet.getByRole('button', {name: 'Close Notes'}).click()
      await expect(sheet).toHaveCount(0)
      await expect(page).not.toHaveURL(NOTES_HASH)
      expect(await panelState(page)).toMatchObject({isNotesVisible: false, openPanels: []})
    })
  }

  test('a #i: link opens Notes in the host cold, and closing it clears the hash', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}#i:`)
    const panel = page.getByRole('region', {name: 'Notes'})
    await expect(panel).toBeVisible()
    await expect(panel.getByTestId('NotesPanel')).toBeVisible()
    await panel.getByRole('button', {name: 'Close Notes'}).click()
    await expect(panel).toHaveCount(0)
    await expect(page).not.toHaveURL(NOTES_HASH)
  })
})
