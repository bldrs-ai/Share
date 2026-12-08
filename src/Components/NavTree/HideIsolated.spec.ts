import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, pauseViewerRendering, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * #2545: while an isolation is on, a tree row's eye did nothing (its pointer
 * events were off), yet was drawn. The rows other than the isolated one now
 * draw no eye, only a spacer of its box; the isolated row keeps its glasses,
 * and ending the isolation brings the working eyes back. Hiding inside an
 * isolation is #2546.
 *
 * One leg per shell: the old NavTree panel, and the path dropdown's tree
 * under `?feature=shell2` (which hosts the same rows).
 */
// 'Together' (IfcBuildingElementProxy) on its storey, as PathDropdownTree.spec.ts selects it.
const TOGETHER_ID = 396
const STOREY_ID = 154
const TOGETHER_PATH = `/share/v/p/index.ifc/89/112/139/${STOREY_ID}/${TOGETHER_ID}`
const SHELL2 = '?feature=shell2'
const LABEL_TOLERANCE = 1


/** @return the row of an element in the open tree */
function rowOf(tree: Locator, id: number): Locator {
  return tree.locator(`[data-testid="NavTreeNode"][data-express-id="${id}"]`)
}


/**
 * @param page Playwright page
 * @return whether the store says an isolation is on
 */
function isIsolating(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return Boolean((window as any).useStore.getState().isTempIsolationModeOn)
  })
}


/** Assert the rows of an open tree, isolated or not. */
async function expectEyesGone(tree: Locator, isolatedId: number, otherId: number) {
  await expect(rowOf(tree, otherId)).toBeVisible()
  await expect(tree.getByTestId('hide-icon')).toHaveCount(0)
  await expect(tree.getByTestId('unhide-icon')).toHaveCount(0)
  await expect(rowOf(tree, otherId).getByTestId('hide-icon-spacer')).toHaveCount(1)
  await expect(rowOf(tree, isolatedId).locator('.icon-nav-glasses')).toHaveCount(1)
}


/** Assert the open tree has its working eyes, and click the other row's. */
async function expectEyesBackAndWorking(tree: Locator, isolatedId: number, otherId: number) {
  await expect(tree.getByTestId('hide-icon-spacer')).toHaveCount(0)
  await expect(rowOf(tree, isolatedId).locator('.icon-nav-glasses')).toHaveCount(0)
  await expect(rowOf(tree, otherId).getByTestId('hide-icon')).toBeVisible()
  await rowOf(tree, otherId).getByTestId('hide-icon').click()
  await expect(rowOf(tree, otherId).getByTestId('unhide-icon')).toBeVisible()
  await expect(rowOf(tree, otherId).getByTestId('hide-icon')).toHaveCount(0)
}


describeMobileAndDesktop('Tree rows during an isolation (#2545)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })

  test('old shell: the NavTree draws no eyes while isolated, and has them back after', async ({page}) => {
    await page.goto(TOGETHER_PATH)
    await waitForModelReady(page)
    await pauseViewerRendering(page)
    const panel = page.getByTestId('NavTreePanel')
    // On a phone the open panel covers the Isolate button, so the panel is
    // closed whenever the isolation is toggled.
    const toggleTree = () => page.getByTestId('control-button-navigation').click()

    await page.getByTestId('Isolate').click()
    await expect.poll(() => isIsolating(page)).toBe(true)
    await toggleTree()
    await expect(panel).toBeVisible()
    await expect(rowOf(panel, STOREY_ID)).toBeVisible()
    await expectEyesGone(panel, TOGETHER_ID, STOREY_ID)
    await toggleTree()
    await expect(panel).toBeHidden()

    await page.getByTestId('Isolate').click()
    await expect.poll(() => isIsolating(page)).toBe(false)
    await toggleTree()
    await expect(panel).toBeVisible()
    await expectEyesBackAndWorking(panel, TOGETHER_ID, STOREY_ID)
  })

  test('?feature=shell2: the path dropdown tree draws no eyes while isolated, keeps its row height, and has them back', async ({page}) => {
    await page.goto(`${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page)
    await pauseViewerRendering(page)
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
    await expect.poll(() => page.evaluate(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ((window as any).useStore.getState().selectedElements ?? []).length)).toBeGreaterThan(0)

    // Isolate from the selection chip; the same menu or the tool chip leaves it.
    await page.getByTestId('SelectionChip-Button').click()
    await page.getByRole('menu', {name: 'The selection'}).getByRole('menuitemcheckbox', {name: /Isolate/}).click()
    await expect.poll(() => isIsolating(page)).toBe(true)
    await page.keyboard.press('Escape')

    const openTree = async () => {
      await page.getByTestId('TopBar2-PathButton-element').click()
      const dropdown = page.getByTestId('PathDropdown')
      await expect(dropdown).toBeVisible()
      if (!ff.isMobile) {
        await dropdown.getByTestId('PathDropdown-ShowTree').click()
      }
      if (!await rowOf(dropdown, STOREY_ID).isVisible()) {
        await dropdown.getByTestId('PathDropdown-Up').click()
      }
      await expect(rowOf(dropdown, STOREY_ID)).toBeVisible()
      return dropdown
    }
    const labelHeight = async (tree: Locator) =>
      (await rowOf(tree, STOREY_ID).getByTestId('NavTreeNodeLabel').boundingBox())?.height ?? 0

    const tree = await openTree()
    await expectEyesGone(tree, TOGETHER_ID, STOREY_ID)
    const isolatedHeight = await labelHeight(tree)
    await page.keyboard.press('Escape')

    // Leave the isolation from the Vision menu (phone) or the tool chip.
    if (ff.isMobile) {
      await page.getByTestId('BottomBar2-VisionButton').click()
      await page.getByRole('menu', {name: 'Vision'}).getByTestId('VisionMenu-Isolate').click()
      await page.keyboard.press('Escape')
    } else {
      await page.getByTestId('ToolChip-isolate').click()
    }
    await expect.poll(() => isIsolating(page)).toBe(false)
    const reopened = await openTree()
    await expectEyesBackAndWorking(reopened, TOGETHER_ID, STOREY_ID)
    // The spacer held the eye's box: the row is the same height with and without it.
    expect(Math.abs(await labelHeight(reopened) - isolatedHeight)).toBeLessThanOrEqual(LABEL_TOLERANCE)
  })
})
