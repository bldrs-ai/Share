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
 * - The element crumb's tree is rooted at the selection; "Up to parent"
 *   steps out, and a row picked there is selected.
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
      viewer?: {getSelectedIds?: () => number[]}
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


/**
 * @return the selection as the store and the scene hold it, read as
 *   searchHitRowSelection.spec.ts reads it
 */
async function selection(page: Page): Promise<{anchors: string[], selectedElements: string[], sceneSelected: string[]}> {
  return await page.evaluate(() => {
    const state = (window as unknown as ShellWindow).store?.getState()
    return {
      anchors: [...(state?.selectedAnchorIds ?? [])].sort(),
      selectedElements: [...(state?.selectedElements ?? [])].sort(),
      sceneSelected: (state?.viewer?.getSelectedIds?.() ?? []).map(String).sort(),
    }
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
    await page.getByTestId('TopBar2-PathButton-model').click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    // It opens on the tree (Follow-up Q, #2522); the results are one switch away.
    await expect(page).toHaveURL(TREE_HASH)
    await dropdown.getByTestId('PathDropdown-ShowList').click()
    await expect(page).toHaveURL(SEARCH_HASH)
    const field = dropdown.getByRole('combobox')
    await field.fill('together')
    // Live (Follow-up Q): the hits are listed before Enter. Read them then,
    // not after Enter's navigation, which redraws the list.
    const listedIds = async () => (await dropdown.getByTestId('PathDropdown-Result')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-express-id') ?? ''))).sort()
    await expect.poll(async () => (await listedIds()).length).toBeGreaterThan(1)
    const listed = await listedIds()
    await field.press('Enter')
    await expect(page).toHaveURL(/q=together/)
    // The search selects every hit, as it does in the old shell, and the
    // list holds the same elements.
    await expect.poll(async () => (await pickedIds(page)).sort()).toEqual(listed)
    await expect.poll(listedIds).toEqual(listed)
    expect((await pickedIds(page)).length, 'the search selects several hits').toBeGreaterThan(1)
    // Picking one makes it the selection, alone, in the store and the scene,
    // as a NavTree row picked after a search does (#2476).
    const hit = dropdown.locator(`[data-testid="PathDropdown-Result"][data-express-id="${TOGETHER_ID}"]`)
    await expect(hit).toContainText('Together')
    await hit.click()
    await expect(dropdown).toHaveCount(0)
    await expect(page).not.toHaveURL(SEARCH_HASH)
    await expect(page).toHaveURL(new RegExp(`${TOGETHER_PATH}[?#]`))
    expect(new URL(page.url()).searchParams.get('q')).toBeNull()
    await expect.poll(async () => (await selection(page)).anchors).toEqual([`${TOGETHER_ID}`])
    await expect.poll(async () => (await selection(page)).sceneSelected).toEqual(
      (await selection(page)).selectedElements)
    expect((await selection(page)).sceneSelected).toEqual([`${TOGETHER_ID}`])
  })


  test('the tree is rooted at the selection; step up a level and select a node', async ({page}) => {
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await expectShell2(page)
    await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText('Together')
    await page.getByTestId('TopBar2-PathButton-element').click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(page).toHaveURL(TREE_HASH)
    await expect.poll(() => treeRows(page)).toEqual(['Together'])
    const up = dropdown.getByTestId('PathDropdown-Up')
    await expect(up).toBeVisible()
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


  // A cold link with the element and `#n:` opens the tree before the
  // selection lands; it ends rooted at the element, as the in-app open in
  // the test above does.
  test('a cold `/<element>#n:` link roots the tree at the element', async ({page}) => {
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}#n:`)
    await expectShell2(page)
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => treeRows(page)).toEqual(['Together'])
    const up = dropdown.getByTestId('PathDropdown-Up')
    await expect(up).toBeVisible()
    await up.click()
    const storeyRow = dropdown.locator(`[data-testid="NavTreeNode"][data-express-id="${STOREY_ID}"]`)
    await expect(storeyRow).toBeVisible()
    expect((await treeRows(page))[0]).toBe(await storeyRow.getAttribute('data-node-label'))
    // Up to the model's root, where the row goes (Follow-up Q, #2522): the
    // list scrolls the selected row into view, with a phone's taller rows too.
    while (await up.count() > 0) {
      await up.click()
    }
    const selectedRow = dropdown.locator(`[data-testid="NavTreeNode"][data-express-id="${TOGETHER_ID}"]`)
    await expect(selectedRow).toHaveAttribute('data-is-selected', 'true')
    await expect(selectedRow).toBeInViewport()
    if (ff.isMobile) {
      const box = await selectedRow.boundingBox()
      expect(box?.height).toBeGreaterThanOrEqual(TOUCH_TARGET)
    }
  })


  test('the path opens where the form factor says, without the keyboard on a phone', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton-model').click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    const focusedTag = await page.evaluate(() => document.activeElement?.tagName)
    if (ff.isMobile) {
      await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
      await expect(dropdown.getByTestId('NavTreePanel')).toBeVisible()
      expect(focusedTag).not.toBe('INPUT')
      // The tree's rows are touch targets too.
      const rowBox = await dropdown.getByTestId('NavTreeNode').first().boundingBox()
      expect(rowBox?.height).toBeGreaterThanOrEqual(TOUCH_TARGET)
      const box = await page.getByTestId('TopBar2-PathButton-model').boundingBox()
      expect(box?.height).toBeGreaterThanOrEqual(TOUCH_TARGET)
    } else {
      // The tree on a desktop too (Follow-up Q, #2522), its field focused,
      // since typing filters the tree.
      await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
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
