import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, openLinkCold, returningUserVisitsHomepageWaitForModel, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 slice 5 (#2465; design/new/interface-shell.md §2.2, §8
 * "Slice 5"): under `?feature=shell2` the path in the top bar opens one
 * dropdown with search and the model's tree.
 *
 * - Search a name, pick a hit: it is selected, as a search and a tree
 *   click select in the old shell.
 * - The tree is rooted at the selection; "Up to parent" steps out, and a
 *   row picked there is selected.
 * - A phone opens the tree with nothing focused that would bring up the
 *   keyboard.
 * - `#s:` and `#n:` keep their meaning: a link opens the results or the
 *   tree, and the hash follows the dropdown.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// 'Together' (IfcBuildingElementProxy, expressID 396) in the home model, on
// its storey (154), as TopBar2.spec.ts selects it.
const TOGETHER_ID = 396
const STOREY_ID = 154
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/${STOREY_ID}/${TOGETHER_ID}`
// A hash term, alone or after another (utils/location.js joins with `;`).
const SEARCH_HASH = /[#;]s:/
const TOUCH_TARGET = 44
const TREE_HASH = /[#;]n:/


type ShellWindow = Window & {
  store?: {
    getState: () => {
      selectedAnchorIds: string[]
      selectedElements: string[]
    }
  }
}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/** @return the ids the user picked, read off the page's store */
async function pickedIds(page: Page): Promise<string[]> {
  return await page.evaluate(() => {
    const state = (window as unknown as ShellWindow).store?.getState()
    const anchors = state?.selectedAnchorIds ?? []
    return anchors.length > 0 ? anchors : (state?.selectedElements ?? [])
  })
}


/** @return the labels of the tree's rows, in order */
async function treeRows(page: Page): Promise<string[]> {
  return await page.getByTestId('PathDropdown').getByTestId('NavTreeNode')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-node-label') ?? ''))
}


describeMobileAndDesktop('PathDropdown (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    // A cold link otherwise meets the first-visit About.
    await setIsReturningUser(page.context())
  })


  test('search a name and select a hit', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton').click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    if (ff.isMobile) {
      // A phone opens on the tree; the results are one switch away.
      await expect(page).toHaveURL(TREE_HASH)
      await dropdown.getByTestId('PathDropdown-ShowList').click()
    }
    await expect(page).toHaveURL(SEARCH_HASH)
    const field = dropdown.getByRole('combobox')
    await field.fill('together')
    await field.press('Enter')
    await expect(page).toHaveURL(/q=together/)
    // The search selects every hit, as it does in the old shell, and the
    // list holds the same elements.
    await expect.poll(async () => (await pickedIds(page)).sort()).toEqual(
      (await dropdown.getByTestId('PathDropdown-Result')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-express-id') ?? ''))).sort())
    // Picking one hands it to the tree's selection funnel, which goes to its
    // element path. 'Together' also names elements the viewer can't pick
    // (canBePickedInScene), which a tree click leaves alone in either shell,
    // so the element picked is the proxy the other specs use.
    const hit = dropdown.locator(`[data-testid="PathDropdown-Result"][data-express-id="${TOGETHER_ID}"]`)
    await expect(hit).toContainText('Together')
    await hit.click()
    await expect(dropdown).toHaveCount(0)
    await expect(page).not.toHaveURL(SEARCH_HASH)
    await expect(page).toHaveURL(new RegExp(`${TOGETHER_PATH}\\?`))
    // Not asserted: that the selection is then the hit alone. On main, in
    // both old shells too, that navigation drops `?q=` (app/navigate.js
    // #withCurrentSearch, #2453) and CadView's search effect then clears the
    // selection; a NavTree click after a search does the same. Reported on
    // the PR; fixing it changes flag-off behaviour, so it isn't this slice's.
  })


  test('the tree is rooted at the selection; step up a level and select a node', async ({page}) => {
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await expectShell2(page)
    await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText('Together')
    await page.getByTestId('TopBar2-PathButton').click()
    const dropdown = page.getByTestId('PathDropdown')
    if (!ff.isMobile) {
      await dropdown.getByTestId('PathDropdown-ShowTree').click()
    }
    await expect(page).toHaveURL(TREE_HASH)
    await expect.poll(() => treeRows(page)).toEqual(['Together'])
    const up = dropdown.getByTestId('PathDropdown-Up')
    await expect(up).toHaveAttribute('aria-disabled', 'false')
    await up.click()
    // The storey, opened, with Together among its elements.
    await expect.poll(async () => (await treeRows(page)).length).toBeGreaterThan(2)
    const rows = await treeRows(page)
    expect(rows).toContain('Together')
    const storeyRow = dropdown.locator(`[data-testid="NavTreeNode"][data-express-id="${STOREY_ID}"]`)
    await expect(storeyRow).toHaveAttribute('data-is-expanded', 'true')
    expect(rows[0]).toBe(await storeyRow.getAttribute('data-node-label'))
    // Pick the storey itself: selected, and the dropdown closes.
    await storeyRow.getByTestId('NavTreeNodeLabel').click()
    await expect(dropdown).toHaveCount(0)
    await expect(page).not.toHaveURL(TREE_HASH)
    await expect.poll(() => pickedIds(page)).toEqual([`${STOREY_ID}`])
  })


  test('the path opens where the form factor says, without the keyboard on a phone', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton').click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    const focusedTag = await page.evaluate(() => document.activeElement?.tagName)
    if (ff.isMobile) {
      await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
      await expect(dropdown.getByTestId('NavTreePanel')).toBeVisible()
      expect(focusedTag).not.toBe('INPUT')
      const box = await page.getByTestId('TopBar2-PathButton').boundingBox()
      expect(box?.height).toBeGreaterThanOrEqual(TOUCH_TARGET)
    } else {
      await expect(dropdown.getByTestId('PathDropdown-ShowList')).toHaveAttribute('aria-pressed', 'true')
      expect(focusedTag).toBe('INPUT')
    }
    // Escape closes it, and the hash goes with it.
    await page.keyboard.press('Escape')
    await expect(dropdown).toHaveCount(0)
    await expect(page).not.toHaveURL(SEARCH_HASH)
    await expect(page).not.toHaveURL(TREE_HASH)
  })


  test('`#n:` and `#s:` links open the tree and the results cold', async ({page}) => {
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}#n:`)
    await expectShell2(page)
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(async () => (await treeRows(page)).length).toBeGreaterThan(0)

    await openLinkCold(page, `${HOME_MODEL}${SHELL2}&q=together#s:`)
    await expectShell2(page)
    await expect(dropdown).toBeVisible()
    await expect(dropdown.getByTestId('PathDropdown-ShowList')).toHaveAttribute('aria-pressed', 'true')
    await expect(dropdown.getByRole('combobox')).toHaveValue('together')
    await expect(dropdown.getByTestId('PathDropdown-Result').filter({hasText: 'Together'}).first()).toBeVisible()
  })
})
