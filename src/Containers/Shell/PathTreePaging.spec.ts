import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up T (#2533; design/new/interface-shell.md §2.2,
 * §8 "Follow-up T"): under `?feature=shell2` the path dropdown's tree is an
 * outline you scroll through. The owner: "have the navtree expanded by
 * default up to 2 full windows.. for larger navtrees implement scrolled
 * paging with both top and bottom eviction after very generous memory
 * allotments are used".
 *
 * - A fresh open is expanded, at least two windows of rows deep, and the
 *   list is as tall as the whole tree.
 * - Scrolling reaches the last row and the first again without a caret.
 * - A node the user collapses stays collapsed across a scroll away and
 *   back, and a close and reopen.
 * - A cold `#sel:` link's far element is scrolled to.
 *
 * Momentum is the largest model in the repo, and its tree (69 nodes) is far
 * below the allotment (NavTree/pagedTree.js#ROW_ALLOTMENT), so nothing is
 * dropped here: eviction at both ends is covered by pagedTree.test.js and
 * NavTreePanel.paged.test.jsx with a small allotment.
 */

const SHELL2 = '?feature=shell2'
const MOMENTUM = '/share/v/p/__test_fixtures__/Momentum.ifc'
// Its spatial tree, expanded: 69 rows. The first is the project; the last,
// in document order, the roof (Dach-004) on the third storey.
const MOMENTUM_ROWS = 69
const PROJECT_ID = 88
const LOWER_STOREY_ID = 175
const LOWER_STOREY_CHILDREN = 9
const LAST_ID = 204725
// Momentum on this CI's CPU WebGL (PathSearch.spec.ts).
const MOMENTUM_TIMEOUT_MS = 180000


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/** Open Momentum, cold, at `suffix` (a hash), and wait for it. */
async function openMomentum(page: Page, suffix = '') {
  await returningUserVisitsHomepageWaitForModel(page, SHELL2)
  await openLinkCold(page, `${MOMENTUM}${SHELL2}${suffix}`)
  await waitForModelReady(page, MOMENTUM_TIMEOUT_MS)
  await expectShell2(page)
}


/** @return The dropdown's tree, opened from the model crumb */
async function openTree(page: Page): Promise<Locator> {
  await page.getByTestId('TopBar2-PathButton-model').click()
  const tree = page.getByTestId('PathDropdown').getByTestId('NavTreePanel')
  await expect(tree).toBeVisible()
  return tree
}


/** @return The tree's scrolling box (the virtualized list's outer box) */
function scroller(tree: Locator): Locator {
  return tree.locator(':scope > div').first()
}


/** @return The tree's row count, as the list was given it */
async function rowCount(tree: Locator): Promise<number> {
  return Number(await tree.getAttribute('data-row-count'))
}


/**
 * @param tree
 * @param id An express id
 * @return The row drawn for it
 */
function row(tree: Locator, id: number): Locator {
  return tree.locator(`[data-testid="NavTreeNode"][data-express-id="${id}"]`)
}


/** Scroll the tree's list to `top` px, as a wheel or a drag would. */
async function scrollTo(tree: Locator, top: number | 'end') {
  await scroller(tree).evaluate((el, to) => {
    el.scrollTop = to === 'end' ? el.scrollHeight : to
  }, top)
}


describeMobileAndDesktop('Path tree: expanded, paged on scroll (?feature=shell2)', () => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  test('a fresh open is expanded two windows deep and scrolls to the last row and back', async ({page}) => {
    test.setTimeout(MOMENTUM_TIMEOUT_MS * 2)
    await openMomentum(page)
    const tree = await openTree(page)
    expect(await rowCount(tree)).toBe(MOMENTUM_ROWS)
    const box = await scroller(tree).evaluate((el) => ({height: el.clientHeight, scrollHeight: el.scrollHeight}))
    const rowHeight = (await row(tree, PROJECT_ID).boundingBox())?.height ?? 0
    expect(rowHeight).toBeGreaterThan(0)
    // The list is as tall as the whole tree, expanded, which is more than
    // two windows here, so paging is what shows the rest.
    expect(box.scrollHeight).toBeCloseTo(MOMENTUM_ROWS * rowHeight, 0)
    expect(box.scrollHeight).toBeGreaterThan(2 * box.height)
    // Two windows of rows are built before any scroll.
    const windowRows = Math.ceil(box.height / rowHeight)
    expect(Number(await tree.getAttribute('data-held-rows'))).toBeGreaterThanOrEqual(2 * windowRows)
    // Expanded: every drawn row with a caret is open, the storey's walls
    // right under it, with no click.
    await expect(tree.locator('[role="treeitem"][aria-expanded="false"]')).toHaveCount(0)
    await expect(tree.locator('[role="treeitem"][aria-expanded="true"]').first()).toBeVisible()
    await expect(row(tree, LOWER_STOREY_ID)).toHaveAttribute('data-is-expanded', 'true')

    // To the end by scrolling alone: the last row of the tree.
    await scrollTo(tree, 'end')
    const last = row(tree, LAST_ID)
    await expect(last).toBeInViewport()
    await expect(tree.locator(`[data-row-index="${MOMENTUM_ROWS - 1}"]`)).toBeInViewport()
    await expect(row(tree, PROJECT_ID)).toHaveCount(0)
    // And back to the first.
    await scrollTo(tree, 0)
    await expect(row(tree, PROJECT_ID)).toBeInViewport()
    await expect(last).toHaveCount(0)
  })


  test('a node the user collapses stays collapsed across a scroll away and back and a reopen', async ({page}) => {
    test.setTimeout(MOMENTUM_TIMEOUT_MS * 2)
    await openMomentum(page)
    let tree = await openTree(page)
    const storey = row(tree, LOWER_STOREY_ID)
    await storey.getByTestId('NavTreeNodeToggle').click()
    await expect(storey).toHaveAttribute('data-is-expanded', 'false')
    await expect.poll(() => rowCount(tree)).toBe(MOMENTUM_ROWS - LOWER_STOREY_CHILDREN)

    await scrollTo(tree, 'end')
    await expect(row(tree, LAST_ID)).toBeInViewport()
    await expect(storey).toHaveCount(0)
    await scrollTo(tree, 0)
    await expect(storey).toHaveAttribute('data-is-expanded', 'false')

    // Closed and opened again: the same. (The X, since the caret that had
    // focus was scrolled out of the list and back.)
    await page.getByTestId('PathDropdown').getByTestId('PathDropdown-Close').click()
    await expect(page.getByTestId('PathDropdown')).toHaveCount(0)
    tree = await openTree(page)
    await expect(row(tree, LOWER_STOREY_ID)).toHaveAttribute('data-is-expanded', 'false')
    expect(await rowCount(tree)).toBe(MOMENTUM_ROWS - LOWER_STOREY_CHILDREN)
    // Open again by its caret: its walls are back.
    await row(tree, LOWER_STOREY_ID).getByTestId('NavTreeNodeToggle').click()
    await expect.poll(() => rowCount(tree)).toBe(MOMENTUM_ROWS)
  })


  test('a cold `#sel:` link\'s far element is scrolled to in the whole model\'s tree', async ({page}) => {
    test.setTimeout(MOMENTUM_TIMEOUT_MS * 2)
    await openMomentum(page, `#sel:e${LAST_ID}`)
    await expect.poll(() => page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const state = (window as any).store?.getState()
      return (state?.selectedAnchorIds?.length ? state.selectedAnchorIds : state?.selectedElements ?? []).map(String)
    })).toEqual([`${LAST_ID}`])
    const tree = await openTree(page)
    const selected = row(tree, LAST_ID)
    await expect(selected).toHaveAttribute('data-is-selected', 'true')
    await expect(selected).toBeInViewport()
    await expect(tree.locator(`[data-row-index="${MOMENTUM_ROWS - 1}"]`)).toBeAttached()
    // The top of the tree is scrolled away: the row was found by its index.
    await expect(row(tree, PROJECT_ID)).toHaveCount(0)
  })
})
