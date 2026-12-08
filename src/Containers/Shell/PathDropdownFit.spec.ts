import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {SEARCH_BAR_PLACEHOLDER_TEXT} from '../../Components/Search/component'
import {homepageSetup, openLinkCold, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up V (#2543; design/new/interface-shell.md §8
 * "Follow-up V"): under `?feature=shell2` the path dropdown's tree fits its
 * rows, up to the cap it had; the search field suggests nothing; and the
 * search results button draws a text glyph.
 *
 * - A tree of a few rows: the dropdown ends just under its last row, far
 *   under the cap, from its first painted frame.
 * - A tree longer than the cap: the dropdown is at the cap and the list
 *   scrolls to its last row.
 * - Typing a filter that leaves few rows shrinks it to them.
 * - Typing in the field (new shell, and the old shell's search bar) opens
 *   no suggestion popup; one Escape closes the new shell's dropdown.
 * - The results button holds a text glyph, "A1".
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// 'Together' (396), a leaf on the home model's one storey (154), as
// PathDropdown.spec.ts selects it. Its tree is one row under "Up to parent".
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/154/396`
// NIST as1: its expanded tree (project, assemblies, parts) is taller than
// a desktop's cap, which the home model's 11 rows are not (on a phone,
// 44px rows put the home model past it).
const AS1_PATH = '/share/v/gh/bldrs-ai/test-models/main/step/nist/as1-oc-214.stp'
const AS1_READY_TIMEOUT_MS = 90_000
// The cap (shellLayout.js#PATH_DROPDOWN_MAX_HEIGHT; a phone's is
// min(420px, 60vh), 420 on this spec's 844px-tall phone).
const CAP = 420
// The inset under the tree's last row (shellLayout.js#PATH_TREE_PAD), and
// the dropdown's border.
const TREE_PAD = 4
const BORDER = 1
// Two device pixels of rounding across the boxes summed.
const BOX_TOLERANCE = 2
// "Well under the cap": a few rows leave at least this much of it unused.
const FEW_ROWS_SLACK = 150
// One element's id: every proxy in the home model is named 'Together', and
// an id matches only whole (#2532).
const QUERY = '396'
// The home model's expanded tree, and what QUERY leaves of it (project,
// site, building, storey, Together).
const HOME_ROWS = 11
const QUERY_ROWS = 5
// The tree's row height (shellLayout.js#PATH_ROW_HEIGHT; a phone's rows are
// TOUCH_TARGET).
const ROW_HEIGHT = {desktop: 28, mobile: 44}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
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
 * Record the dropdown's height in the first animation frame after it is
 * added to the page, i.e. the first frame painted with it. Call before the
 * click that opens it; read with firstFrameHeight.
 */
async function watchFirstFrame(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {pathDropdownFirstFrame?: number}
    delete w.pathDropdownFirstFrame
    const observer = new MutationObserver(() => {
      const paper = document.querySelector('[data-testid="PathDropdown"]')
      if (paper) {
        observer.disconnect()
        requestAnimationFrame(() => {
          w.pathDropdownFirstFrame = paper.getBoundingClientRect().height
        })
      }
    })
    observer.observe(document.body, {childList: true, subtree: true})
  })
}


/** @return the height watchFirstFrame recorded */
async function firstFrameHeight(page: Page): Promise<number> {
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as {pathDropdownFirstFrame?: number}).pathDropdownFirstFrame ?? null)).not.toBeNull()
  return await page.evaluate(() => (window as unknown as {pathDropdownFirstFrame: number}).pathDropdownFirstFrame)
}


/**
 * The tree's rows and boxes, read once the list has drawn its last row in
 * view (a fitted tree draws them all).
 *
 * @return the dropdown's box, the list's scroll box, the row count and
 *   the bottom of the last row
 */
async function treeLayout(dropdown: Locator) {
  const tree = dropdown.getByTestId('NavTreePanel')
  await expect(tree).toBeVisible()
  const rows = Number(await tree.getAttribute('data-row-count'))
  const scroll = await tree.locator(':scope > div').first().evaluate((el) => ({
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight,
  }))
  const lastRow = tree.locator(`[data-row-index="${rows - 1}"]`)
  const lastBottom = (await lastRow.count()) > 0 ? (await boxOf(lastRow)).y + (await boxOf(lastRow)).height : null
  return {box: await boxOf(dropdown), rows, scroll, lastBottom}
}


/**
 * Expect the dropdown to end at its last row: the row, the tree's inset
 * and the border, and nothing more, with no scrolling.
 */
async function expectFitted(dropdown: Locator) {
  // The box follows the count a frame after a change; wait for it to settle.
  await expect.poll(async () => {
    const {box, lastBottom} = await treeLayout(dropdown)
    return lastBottom === null ? Infinity : Math.abs((box.y + box.height) - (lastBottom + TREE_PAD + BORDER))
  }).toBeLessThanOrEqual(BOX_TOLERANCE)
  const {scroll} = await treeLayout(dropdown)
  expect(scroll.scrollHeight).toBeLessThanOrEqual(scroll.clientHeight + 1)
}


describeMobileAndDesktop('Path dropdown fits its rows (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })


  test('a few rows: the dropdown ends under the last one, well under the cap, from its first frame', async ({page}) => {
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await expectShell2(page)
    await watchFirstFrame(page)
    await page.getByTestId('TopBar2-PathButton-element').click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    await expect(dropdown.getByTestId('PathDropdown-Up')).toBeVisible()
    await expectFitted(dropdown)
    const {box, rows} = await treeLayout(dropdown)
    expect(rows).toBe(1)
    expect(box.height).toBeLessThan(CAP - FEW_ROWS_SLACK)
    // No jump: the first painted frame was already this height.
    expect(Math.abs((await firstFrameHeight(page)) - box.height)).toBeLessThanOrEqual(BOX_TOLERANCE)
  })


  test('more rows than fit: the dropdown is at the cap and the list scrolls to its last row', async ({page}) => {
    test.setTimeout(AS1_READY_TIMEOUT_MS * 2)
    if (ff.isMobile) {
      await openLinkCold(page, `${HOME_MODEL}${SHELL2}`)
    } else {
      await setupVirtualPathIntercept(page, AS1_PATH, '')
      await openLinkCold(page, `${AS1_PATH}${SHELL2}`)
      await waitForModelReady(page, AS1_READY_TIMEOUT_MS)
    }
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton-model').click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown.getByTestId('NavTreePanel')).toBeVisible()
    const {box, scroll} = await treeLayout(dropdown)
    expect(Math.abs(box.height - CAP)).toBeLessThanOrEqual(BOX_TOLERANCE)
    // The rows ask for more than the list's box holds.
    expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight + 1)
    const tree = dropdown.getByTestId('NavTreePanel')
    const rows = Number(await tree.getAttribute('data-row-count'))
    await tree.locator(':scope > div').first().evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    const lastRow = tree.locator(`[data-row-index="${rows - 1}"]`)
    await expect(lastRow).toBeInViewport()
    // The last row ends inside the dropdown, above its inset.
    expect((await boxOf(lastRow)).y + (await boxOf(lastRow)).height)
      .toBeLessThanOrEqual(box.y + box.height - TREE_PAD - BORDER + BOX_TOLERANCE)
  })


  test('typing a filter that leaves few rows shrinks the dropdown to them', async ({page}) => {
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}`)
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton-model').click()
    const dropdown = page.getByTestId('PathDropdown')
    const before = await treeLayout(dropdown)
    expect(before.rows).toBe(HOME_ROWS)
    await dropdown.getByRole('combobox').fill(QUERY)
    await expect(dropdown.getByTestId('NavTreePanel')).toHaveAttribute('data-row-count', String(QUERY_ROWS))
    await expectFitted(dropdown)
    const after = await treeLayout(dropdown)
    // At least the rows the filter took away, less any the cap had hidden.
    const shownBefore = Math.min(before.rows, Math.floor(before.scroll.clientHeight / ROW_HEIGHT[ff.name]))
    expect(after.box.height).toBeLessThanOrEqual(
      before.box.height - ((shownBefore - QUERY_ROWS) * ROW_HEIGHT[ff.name]) + BOX_TOLERANCE)
    // Clearing grows it back.
    await dropdown.getByTestId('PathDropdown-Close').click()
    await expect(dropdown.getByTestId('NavTreePanel')).toHaveAttribute('data-row-count', String(HOME_ROWS))
    await expect.poll(async () => (await boxOf(dropdown)).height).toBeCloseTo(before.box.height, 0)
  })


  test('typing in the field opens no suggestions, and one Escape closes the dropdown', async ({page}) => {
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}`)
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton-model').click()
    const dropdown = page.getByTestId('PathDropdown')
    const field = dropdown.getByRole('combobox')
    await field.click()
    // Prefixes of the list the field used to offer on any model.
    for (const text of ['D', 'Wa', 'Te']) {
      await field.fill(text)
      await expect(field).toHaveValue(text)
      await expect(page.locator('.MuiAutocomplete-popper')).toHaveCount(0)
      await expect(page.getByRole('option', {name: /^(Dach|Decke|Wand|Te)$/})).toHaveCount(0)
    }
    await expect(field).toHaveAttribute('aria-expanded', 'false')
    await field.press('Escape')
    await expect(dropdown).toHaveCount(0)
  })


  test('the old shell\'s search bar opens no suggestions either', async ({page}) => {
    await openLinkCold(page, HOME_MODEL)
    await expect(page.getByTestId('ShellRoot')).toHaveCount(0)
    await page.getByTestId('control-button-search').click()
    const input = page.getByPlaceholder(SEARCH_BAR_PLACEHOLDER_TEXT)
    await expect(input).toBeVisible()
    await input.click()
    await expect(page.locator('.MuiAutocomplete-popper')).toHaveCount(0)
    await input.fill('Wa')
    await expect(input).toHaveValue('Wa')
    await expect(page.locator('.MuiAutocomplete-popper')).toHaveCount(0)
    await expect(page.getByRole('option')).toHaveCount(0)
  })


  test('the search results button draws a text glyph', async ({page}) => {
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}`)
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton-model').click()
    const button = page.getByTestId('PathDropdown').getByTestId('PathDropdown-ShowList')
    await expect(button).toHaveAccessibleName('Search results')
    await expect(button.getByTestId('PathDropdown-TextGlyph')).toHaveText('A1')
    await expect(button.getByTestId('PathDropdown-TextGlyph')).toBeVisible()
    await expect(button.getByTestId('FormatListBulletedIcon')).toHaveCount(0)
    const header = page.getByTestId('PathDropdown-Header')
    await header.screenshot({path: test.info().outputPath(`abc-${ff.name}.png`)})
  })
})
