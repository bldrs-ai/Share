import {Locator, Page, expect, test} from '@playwright/test'
import {DESKTOP_VIEWPORT, describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {openLinkCold, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up X (#2552; design/new/interface-shell.md §2.2,
 * §2.4, "Follow-up X"): the model tree pins on the left, and two pinned
 * panels stacked in a column share a border with a grab handle.
 *
 * - Desktop: the dropdown's Pin puts the tree against main's left edge,
 *   where clicking one element after another keeps it open while
 *   Properties and the crumb follow; Unpin hands it back to the dropdown.
 * - Desktop: the tree over the pinned chat, and Properties over Notes,
 *   each split at a horizontal separator moved by drag and by Up/Down, and
 *   neither panel goes under its least.
 * - Desktop: a reload pins nothing again, as the other panels' pins don't
 *   survive one, and nothing of it is in the URL.
 * - Phone: no Pin on the tree, and the sheets as before.
 *
 * Every test checks the new shell is mounted first.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// 'Together' (IfcBuildingElementProxy, 396) on its storey (154) in the home
// model, as PathDropdown.spec.ts selects them.
const TOGETHER_ID = 396
const STOREY_ID = 154
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/${STOREY_ID}/${TOGETHER_ID}`
// The desktop bars (shellLayout.js) and the default viewport's height
// (formFactor.ts#DESKTOP_VIEWPORT): the column between the bars.
const TOP_BAR = 40
const BOTTOM_BAR = 36
const COLUMN = DESKTOP_VIEWPORT.height - TOP_BAR - BOTTOM_BAR
// shellLayout.js#PANEL_SPLIT_MIN_HEIGHT, RESIZE_STEP.
const SPLIT_MIN = 144
const STEP = 16
const DRAG_PX = 100
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
// Set to a directory to also write the review screenshots (each state at
// twice the pixel density); unset in CI.
const SCREENSHOTS = process.env.PIN_SCREENSHOTS_DIR


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/** Open the home model on Together, past the first-visit dialog. */
async function openOnTogether(page: Page) {
  await returningUserVisitsHomepageWaitForModel(page, SHELL2)
  await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
  await waitForModelReady(page)
  await expectShell2(page)
  await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText('Together')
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
 * Pin the tree from the model crumb's dropdown.
 *
 * @return the pinned panel
 */
async function pinTree(page: Page): Promise<Locator> {
  await page.getByTestId('TopBar2-PathButton-model').click()
  const dropdown = page.getByTestId('PathDropdown')
  await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
  await dropdown.getByRole('button', {name: 'Pin Model tree'}).click()
  await expect(dropdown).toHaveCount(0)
  const tree = page.getByRole('region', {name: 'Model tree'})
  await expect(tree).toHaveAttribute('data-pinned', 'true')
  return tree
}


/**
 * Pin Properties from its top-bar dropdown.
 *
 * @return the pinned panel
 */
async function pinProperties(page: Page): Promise<Locator> {
  await page.getByTestId('TopBar2-Properties').click()
  await page.getByTestId('PropertiesDropdown').getByRole('button', {name: 'Pin Properties'}).click()
  const panel = page.getByRole('region', {name: 'Properties'})
  await expect(panel).toHaveAttribute('data-pinned', 'true')
  return panel
}


/** Drag a handle by `dy` px with a real pointer. */
async function dragBy(page: Page, handle: Locator, dy: number) {
  const box = await boxOf(handle)
  const x = box.x + (box.width / 2)
  const y = box.y + (box.height / 2)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + dy, {steps: 6})
  await page.mouse.up()
}


/**
 * The split's two sides meet at one border, its handle reports the upper
 * one's height, and each keeps at least the least.
 */
async function expectSplitAt(upper: Locator, lower: Locator, handle: Locator, height: number) {
  await expect.poll(async () => Math.abs((await boxOf(upper)).height - height)).toBeLessThanOrEqual(BOX_TOLERANCE)
  await expect(handle).toHaveAttribute('aria-valuenow', String(height))
  const upperBox = await boxOf(upper)
  const lowerBox = await boxOf(lower)
  expect(Math.abs(lowerBox.y - (upperBox.y + upperBox.height))).toBeLessThanOrEqual(BOX_TOLERANCE)
  expect(upperBox.height).toBeGreaterThanOrEqual(SPLIT_MIN - BOX_TOLERANCE)
  expect(lowerBox.height).toBeGreaterThanOrEqual(SPLIT_MIN - BOX_TOLERANCE)
}


/**
 * Moves a split's border by keyboard and by drag, and past both ends.
 *
 * @param upper The panel over the border
 * @param lower The panel under it
 * @param handle The border's separator
 */
async function exerciseSplit(page: Page, upper: Locator, lower: Locator, handle: Locator) {
  await expect(handle).toHaveAttribute('aria-orientation', 'horizontal')
  await expect(handle).toHaveAttribute('aria-valuemin', String(SPLIT_MIN))
  const start = Number(await handle.getAttribute('aria-valuenow'))
  await expectSplitAt(upper, lower, handle, start)
  // Keyboard: Down lowers the border, Up raises it, a step a press.
  await handle.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expectSplitAt(upper, lower, handle, start + (2 * STEP))
  await page.keyboard.press('ArrowUp')
  await expectSplitAt(upper, lower, handle, start + STEP)
  // Drag: up by DRAG_PX.
  await dragBy(page, handle, -DRAG_PX)
  await expectSplitAt(upper, lower, handle, start + STEP - DRAG_PX)
  // Past either end, each panel keeps its least.
  await dragBy(page, handle, -COLUMN)
  await expectSplitAt(upper, lower, handle, SPLIT_MIN)
  await dragBy(page, handle, COLUMN)
  const max = Number(await handle.getAttribute('aria-valuemax'))
  await expectSplitAt(upper, lower, handle, max)
  await page.keyboard.press('ArrowDown')
  await expectSplitAt(upper, lower, handle, max)
}


describeMobileAndDesktop('Pinned tree and split columns (?feature=shell2)', (ff) => {
  if (SCREENSHOTS) {
    test.use({deviceScaleFactor: 2})
  }

  if (!ff.isMobile) {
    test('the tree pins on the left; two clicks select, Properties and the crumb follow, the tree stays', async ({page}) => {
      await openOnTogether(page)
      const tree = await pinTree(page)
      // Against main's left edge (the window's, with Sessions closed),
      // between the bars.
      let box = await boxOf(tree)
      expect(Math.abs(box.x)).toBeLessThanOrEqual(BOX_TOLERANCE)
      expect(Math.abs(box.y - TOP_BAR)).toBeLessThanOrEqual(BOX_TOLERANCE)
      expect(Math.abs(box.height - COLUMN)).toBeLessThanOrEqual(BOX_TOLERANCE)
      const properties = await pinProperties(page)
      await expect(properties).toContainText('Together')

      // Two clicks in the pinned tree: each selects, and the tree stays.
      const storeyRow = tree.locator(`[data-testid="NavTreeNode"][data-express-id="${STOREY_ID}"]`)
      const storeyName = await storeyRow.getAttribute('data-node-label') ?? ''
      expect(storeyName).not.toBe('')
      await storeyRow.getByTestId('NavTreeNodeLabel').click()
      await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText(storeyName)
      await expect(properties).toContainText(storeyName)
      await expect(tree).toBeVisible()
      await expect(page.getByTestId('PathDropdown')).toHaveCount(0)
      await tree.locator(`[data-testid="NavTreeNode"][data-express-id="${TOGETHER_ID}"]`)
        .getByTestId('NavTreeNodeLabel').click()
      await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText('Together')
      await expect(properties).toContainText('Together')
      await expect(tree).toBeVisible()
      await expect(tree.locator(`[data-testid="NavTreeNode"][data-express-id="${TOGETHER_ID}"]`))
        .toHaveAttribute('data-is-selected', 'true')
      if (SCREENSHOTS) {
        await page.screenshot({path: `${SCREENSHOTS}/pin-tree.png`})
      }

      // With Sessions open, the tree sits against the drawer's right edge.
      await page.getByTestId('TopBar2-SessionsToggle').click()
      const drawer = page.getByTestId('SessionsDrawer')
      await expect(drawer).toBeVisible()
      await expect.poll(async () => {
        const drawerBox = await boxOf(drawer)
        return Math.abs((await boxOf(tree)).x - (drawerBox.x + drawerBox.width))
      }).toBeLessThanOrEqual(BOX_TOLERANCE)
      await page.getByTestId('SessionsDrawer-Collapse').click()
      await expect.poll(async () => Math.abs((await boxOf(tree)).x)).toBeLessThanOrEqual(BOX_TOLERANCE)

      // Minimize is the other pinned panels': its header only, then back.
      await tree.getByRole('button', {name: 'Minimize Model tree'}).click()
      await expect(tree.getByTestId('PinnedTree')).toBeHidden()
      box = await boxOf(tree)
      expect(box.height).toBeLessThan(SPLIT_MIN)
      await tree.getByRole('button', {name: 'Restore Model tree'}).click()
      await expect(tree.getByTestId('PinnedTree')).toBeVisible()

      // Unpin hands it back to the dropdown, open on the tree.
      await tree.getByRole('button', {name: 'Unpin Model tree'}).click()
      await expect(page.getByRole('region', {name: 'Model tree'})).toHaveCount(0)
      const dropdown = page.getByTestId('PathDropdown')
      await expect(dropdown).toBeVisible()
      await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
    })

    test('the chat fits under a pinned tree; their border moves by drag and by Up and Down', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      const tree = await pinTree(page)
      await page.getByTestId('BldChip-Button').click()
      const chat = page.getByTestId('ChatPanel')
      await expect(chat).toBeVisible()
      await chat.getByRole('button', {name: 'Pin bld'}).click()
      await expect(chat).toHaveAttribute('data-pinned', 'true')
      const handle = tree.getByRole('separator', {name: 'Resize Model tree and bld'})
      // One column, one width: the chat's is the tree's.
      const treeBox = await boxOf(tree)
      const chatBox = await boxOf(chat)
      expect(Math.abs(treeBox.width - chatBox.width)).toBeLessThanOrEqual(BOX_TOLERANCE)
      expect(Math.abs(treeBox.x - chatBox.x)).toBeLessThanOrEqual(BOX_TOLERANCE)
      // Halved until the border moves.
      await expectSplitAt(tree, chat, handle, Math.round(COLUMN / 2))
      if (SCREENSHOTS) {
        await page.screenshot({path: `${SCREENSHOTS}/pin-tree-chat.png`})
      }
      await exerciseSplit(page, tree, chat, handle)
      // The chat's foot stays on the bottom bar.
      const foot = await boxOf(chat)
      expect(Math.abs((foot.y + foot.height) - (TOP_BAR + COLUMN))).toBeLessThanOrEqual(BOX_TOLERANCE)
    })

    test('Properties and Notes pinned share a border that moves by drag and by Up and Down', async ({page}) => {
      await openOnTogether(page)
      const properties = await pinProperties(page)
      await page.getByTestId('TopBar2-Notes').click()
      const notes = page.getByRole('region', {name: 'Notes'})
      await notes.getByRole('button', {name: 'Pin Notes'}).click()
      await expect(notes).toHaveAttribute('data-pinned', 'true')
      const handle = properties.getByRole('separator', {name: 'Resize Properties and Notes'})
      await expectSplitAt(properties, notes, handle, Math.round(COLUMN / 2))
      if (SCREENSHOTS) {
        await page.screenshot({path: `${SCREENSHOTS}/pin-props-notes.png`})
      }
      await exerciseSplit(page, properties, notes, handle)
      // One width for the stack, as before.
      expect(Math.abs((await boxOf(properties)).width - (await boxOf(notes)).width)).toBeLessThanOrEqual(BOX_TOLERANCE)
      // Minimized, Notes is its header and the border goes.
      await notes.getByRole('button', {name: 'Minimize Notes'}).click()
      await expect(properties.getByRole('separator', {name: 'Resize Properties and Notes'})).toHaveCount(0)
    })

    // The other panels' pins and widths are page memory (ShellSlice), so the
    // tree's pin and the splits are too: a reload starts with none, and
    // none of it is ever in the URL.
    test('a reload pins nothing again, as for the other panels, and the URL never carries a pin', async ({page}) => {
      await openOnTogether(page)
      await pinTree(page)
      await pinProperties(page)
      await page.getByTestId('TopBar2-Notes').click()
      await page.getByRole('region', {name: 'Notes'}).getByRole('button', {name: 'Pin Notes'}).click()
      await page.getByRole('separator', {name: 'Resize Properties and Notes'}).focus()
      await page.keyboard.press('ArrowDown')
      const url = page.url()
      expect(url).not.toMatch(/tree|split|pin/i)
      await page.reload({waitUntil: 'domcontentloaded'})
      await waitForModelReady(page)
      await expectShell2(page)
      await expect(page.getByRole('region', {name: 'Model tree'})).toHaveCount(0)
      await expect(page.getByRole('region', {name: 'Notes'})).toHaveAttribute('data-pinned', 'false')
      const state = await page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const s = (window as any).store?.getState()
        return {pinned: s?.pinnedPanels, splits: s?.panelSplits}
      })
      expect(state).toEqual({pinned: [], splits: {}})
    })
  } else {
    test('a phone offers no Pin on the tree, draws no left column, and keeps its sheets', async ({page}) => {
      await openOnTogether(page)
      await page.getByTestId('TopBar2-PathButton-model').click()
      const dropdown = page.getByTestId('PathDropdown')
      await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
      await expect(dropdown.locator('[data-testid="NavTreeNode"]').first()).toBeVisible()
      await expect(dropdown.getByRole('button', {name: 'Pin Model tree'})).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(dropdown).toHaveCount(0)
      // Even a pin carried in the store from a desktop draws nothing here.
      await page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const s = (window as any).store.getState()
        s.openPanel('tree')
        s.pinPanel('tree')
      })
      await expect(page.getByTestId('LeftPanelHost')).toHaveCount(0)
      await expect(page.getByTestId('PanelSheet')).toHaveCount(0)
      // Properties is the sheet it was, and no split handle is drawn in it.
      await page.getByTestId('TopBar2-Properties').click()
      const sheet = page.getByTestId('PanelSheet')
      await expect(sheet).toHaveAccessibleName('Properties')
      await expect(sheet).toContainText('Together')
      await expect(page.getByRole('separator', {name: /^Resize .* and /})).toHaveCount(0)
      if (SCREENSHOTS) {
        await page.screenshot({path: `${SCREENSHOTS}/pin-phone.png`})
      }
    })
  }
})
