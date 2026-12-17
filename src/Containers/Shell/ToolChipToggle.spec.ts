import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, pauseViewerRendering, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * #2609 (design/new/interface-shell.md Follow-up AM; model-display-controls.md
 * §6.3d): under `?feature=shell2` a press on the Isolate or Hidden tool chip's
 * body switches its operation off, keeping it, and the next press switches it
 * back on as it was; the chip's × removes it. A phone has no tool chips: the
 * Vision menu's Isolate and Hide rows do the press, and the rows under them
 * the remove.
 *
 * Measured by what the scene draws (batched instances), as
 * NavTree/HideIsolated.spec.ts does, not only by the chip's look. IFC
 * (`index.ifc`) and STEP (`index.step`), both the Bldrs logo: seven
 * `Together` leaves under `Thing`, one instance each.
 */
const IFC = {label: 'IFC', path: '/share/v/p/index.ifc/89/112/139/154'}
const STEP = {label: 'STEP', path: '/share/v/p/index.step'}
const SHELL2 = '?feature=shell2'
const THING = 'Thing'
const LEAF = 'Together'
const LEAF_COUNT = 7
const TEST_TIMEOUT_MS = 120_000
// The live view link's debounced write, with room for a slow CI paint.
const LINK_TIMEOUT_MS = 10_000


/**
 * @param page Playwright page
 * @return how many batched instances the scene draws: what the user sees
 */
function drawnInstances(page: Page): Promise<number> {
  return page.evaluate(() => {
    let drawn = 0
    /* eslint-disable @typescript-eslint/no-explicit-any */
    ;(window as any).useStore.getState().viewer.isolator.ifcModel.traverse((obj: any) => {
      if (obj.isBatchedMesh && obj.instanceParents) {
        for (let batchId = 0; batchId < obj.instanceParents.length; batchId++) {
          drawn += obj.getVisibleAt(batchId) ? 1 : 0
        }
      }
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return drawn
  })
}


/**
 * @param page Playwright page
 * @return the link's `#d:` token, or null
 */
function displayToken(page: Page): string | null {
  const token = new URL(page.url()).hash.substring(1).split(';').find((part) => part.startsWith('d:'))
  return token ? token.substring(2) : null
}


/**
 * Open the path dropdown's tree down to the leaves.
 *
 * @param page Playwright page
 * @param isMobile the leg's form factor
 * @return the dropdown
 */
async function openPathTree(page: Page, isMobile: boolean): Promise<Locator> {
  await page.getByTestId('TopBar2-PathButton-model').click()
  const dropdown = page.getByTestId('PathDropdown')
  await expect(dropdown).toBeVisible()
  const showTree = dropdown.getByTestId('PathDropdown-ShowTree')
  if (!isMobile && await showTree.isVisible()) {
    await showTree.click()
  }
  for (const label of ['Bldrs', 'Build', 'Every', THING]) {
    const row = dropdown.locator(`[data-node-label="${label}"]`).first()
    await expect(row).toBeVisible()
    if (await row.getAttribute('data-is-expanded') === 'false') {
      await row.getByTestId('NavTreeNodeToggle').click()
    }
  }
  await expect(dropdown.locator(`[data-node-label="${LEAF}"]`).first()).toBeVisible()
  return dropdown
}


/**
 * @param page Playwright page
 * @param testId the selection menu's row
 */
async function selectionMenu(page: Page, testId: string) {
  await page.getByTestId('SelectionChip-Button').click()
  await page.getByTestId(testId).click()
  await page.keyboard.press('Escape')
}


/**
 * One Vision menu row, then close the menu (a phone's way to the chips).
 *
 * @param page Playwright page
 * @param testId the row
 */
async function visionRow(page: Page, testId: string) {
  await page.getByTestId('BottomBar2-VisionButton').click()
  await page.getByRole('menu', {name: 'Vision'}).getByTestId(testId).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu', {name: 'Vision'})).toHaveCount(0)
}


for (const model of [IFC, STEP]) {
  describeMobileAndDesktop(`Tool chips toggle their operation (#2609), ${model.label}`, (ff) => {
    test.beforeEach(async ({page}) => {
      await homepageSetup(page)
      await setIsReturningUser(page.context())
    })

    test('the isolation and the hides switch off and on, and the remove ends each', async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await page.goto(`${model.path}${SHELL2}`)
      await waitForModelReady(page)
      await pauseViewerRendering(page)
      await expect(page.getByTestId('ShellRoot')).toBeVisible()
      const all = await drawnInstances(page)
      expect(all).toBeGreaterThanOrEqual(LEAF_COUNT)

      // Isolate Thing, then hide one leaf inside it, from the selection chip.
      let tree = await openPathTree(page, ff.isMobile)
      await tree.locator(`[data-node-label="${THING}"]`).first().getByTestId('NavTreeNodeLabel').click()
      await page.keyboard.press('Escape')
      await selectionMenu(page, 'SelectionMenu-Isolate')
      await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT)
      tree = await openPathTree(page, ff.isMobile)
      await tree.locator(`[data-node-label="${LEAF}"]`).nth(0).getByTestId('NavTreeNodeLabel').click()
      await page.keyboard.press('Escape')
      await selectionMenu(page, 'SelectionMenu-Hide')
      await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 1)

      const isolateChip = page.getByTestId('ToolChip-isolate')
      const hideChip = page.getByTestId('ToolChip-hide')
      const toggleIsolation = () => (ff.isMobile ?
        visionRow(page, 'VisionMenu-Isolate') : page.getByTestId('ToolChip-isolate-toggle').click())
      const toggleHides = () => (ff.isMobile ?
        visionRow(page, 'VisionMenu-Hide') : page.getByTestId('ToolChip-hide-toggle').click())

      // The isolation off: everything is drawn but the hidden leaf, and the
      // chip (a phone: the menu row and the badge) stays, reading as off.
      await toggleIsolation()
      await expect.poll(() => drawnInstances(page)).toBe(all - 1)
      if (ff.isMobile) {
        await expect(page.getByTestId('BottomBar2-VisionBadge')).toHaveText('2')
        await page.getByTestId('BottomBar2-VisionButton').click()
        const row = page.getByRole('menu', {name: 'Vision'}).getByTestId('VisionMenu-Isolate')
        await expect(row).toHaveAttribute('aria-checked', 'false')
        await expect(row).toContainText('Off')
        await page.keyboard.press('Escape')
      } else {
        await expect(isolateChip).toHaveAttribute('data-off', 'true')
        await expect(page.getByTestId('ToolChip-isolate-toggle')).toHaveAttribute('aria-pressed', 'false')
        await expect(page.getByTestId('ToolChip-isolate-toggle')).toHaveAccessibleName('Turn isolation on')
      }
      // The link carries what is drawn: the hide, no isolation.
      await expect.poll(() => displayToken(page), {timeout: LINK_TIMEOUT_MS}).toMatch(/hide=/)
      expect(displayToken(page)).not.toMatch(/iso=/)

      // On again: isolated as it was.
      await toggleIsolation()
      await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 1)
      if (!ff.isMobile) {
        await expect(isolateChip).toHaveAttribute('data-off', 'false')
      }

      // The hides off and on, inside the isolation.
      await toggleHides()
      await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT)
      if (!ff.isMobile) {
        await expect(hideChip).toHaveAttribute('data-off', 'true')
      }
      await toggleHides()
      await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 1)

      // The remove ends the isolation, off as on: switch it off first.
      await toggleIsolation()
      await expect.poll(() => drawnInstances(page)).toBe(all - 1)
      if (ff.isMobile) {
        await visionRow(page, 'VisionMenu-Isolate-remove')
        await expect(page.getByTestId('BottomBar2-VisionBadge')).toHaveText('1')
      } else {
        await page.getByRole('button', {name: 'Leave isolation'}).click()
        await expect(isolateChip).toHaveCount(0)
        await expect(hideChip).toBeVisible()
      }
      await expect.poll(() => drawnInstances(page)).toBe(all - 1)

      // And the Hidden chip's remove shows everything.
      if (ff.isMobile) {
        await visionRow(page, 'VisionMenu-Hide-remove')
      } else {
        await page.getByRole('button', {name: 'Show hidden elements'}).click()
        await expect(hideChip).toHaveCount(0)
      }
      await expect.poll(() => drawnInstances(page)).toBe(all)
    })
  })
}
