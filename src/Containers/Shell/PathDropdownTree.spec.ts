import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, openLinkCold, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up C (#2486; design/new/interface-shell.md §2.2,
 * §8 "Follow-up C"): under `?feature=shell2` the path dropdown's search
 * row and tree are drawn as the mocks draw them.
 *
 * - The switch, the search input and its X sit in one field, in one row.
 * - Tree rows are one line: a caret column (empty on a leaf, so names line
 *   up), the name, then the element's kind; each depth is indented by the
 *   mocks' step. The selected row has the selection's wash, a hovered one
 *   the hover wash. Picking a row still selects it.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// 'Together' (IfcBuildingElementProxy, 396) on its storey (154), as
// PathDropdown.spec.ts selects it.
const TOGETHER_ID = 396
const STOREY_ID = 154
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/${STOREY_ID}/${TOGETHER_ID}`
// The mocks' sizes (Containers/Shell/shellLayout.js).
const FIELD_HEIGHT = {desktop: 28, phone: 44}
const ROW_HEIGHT = {desktop: 28, phone: 44}
const INDENT = {desktop: 14, phone: 16}
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1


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


/** @return the selected ids, read off the page's store */
async function pickedIds(page: Page): Promise<string[]> {
  return await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = (window as any).store?.getState()
    const anchors = state?.selectedAnchorIds ?? []
    return anchors.length > 0 ? anchors : (state?.selectedElements ?? [])
  })
}


describeMobileAndDesktop('Path dropdown tree, as the mocks (?feature=shell2)', (ff) => {
  const size = ff.isMobile ? 'phone' : 'desktop'

  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })

  test('the field holds the switch, search and Close; rows are indented one-line rows with kinds', async ({page}) => {
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton-element').click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    if (!ff.isMobile) {
      await dropdown.getByTestId('PathDropdown-ShowTree').click()
    }

    // One row, left to right: the field, holding the switch (tree first,
    // Follow-up M) and the input, then the X beside it.
    const field = await boxOf(dropdown.getByTestId('PathDropdown-Field'))
    expect(field.height).toBeCloseTo(FIELD_HEIGHT[size], 0)
    const close = await boxOf(dropdown.getByTestId('PathDropdown-Close'))
    const parts = [
      await boxOf(dropdown.getByTestId('PathDropdown-ShowTree')),
      await boxOf(dropdown.getByTestId('PathDropdown-ShowList')),
      await boxOf(dropdown.getByRole('combobox')),
      close,
    ]
    // The X, and on a desktop the Pin before it, are outside the field's
    // box (the owner, 2026-12-08, #2552); the switch and the input inside.
    expect(close.x).toBeGreaterThanOrEqual(field.x + field.width - BOX_TOLERANCE)
    expect(parts[2].x + parts[2].width).toBeLessThanOrEqual(field.x + field.width + BOX_TOLERANCE)
    if (!ff.isMobile) {
      const pin = await boxOf(dropdown.getByTestId('PathDropdown-Pin'))
      expect(pin.x).toBeGreaterThanOrEqual(field.x + field.width - BOX_TOLERANCE)
      expect(pin.x + pin.width).toBeLessThanOrEqual(close.x + BOX_TOLERANCE)
    }
    for (const part of parts) {
      expect(part.y).toBeGreaterThanOrEqual(field.y - BOX_TOLERANCE)
      expect(part.y + part.height).toBeLessThanOrEqual(field.y + field.height + BOX_TOLERANCE)
    }
    for (let i = 1; i < parts.length; i++) {
      expect(parts[i].x).toBeGreaterThanOrEqual(parts[i - 1].x + parts[i - 1].width - BOX_TOLERANCE)
    }
    // Opened from the element's crumb (Follow-up M).
    await expect(dropdown.getByRole('combobox')).toHaveAttribute('placeholder', 'Search in this element')

    // Step up to the storey: it and its elements, one depth apart.
    await dropdown.getByTestId('PathDropdown-Up').click()
    const storey = dropdown.locator(`[data-testid="NavTreeNode"][data-express-id="${STOREY_ID}"]`)
    const together = dropdown.locator(`[data-testid="NavTreeNode"][data-express-id="${TOGETHER_ID}"]`)
    await expect(storey).toBeVisible()
    await expect(together).toBeVisible()
    const storeyName = await boxOf(storey.getByTestId('NavTreeNodeName'))
    const togetherName = await boxOf(together.getByTestId('NavTreeNodeName'))
    // A leaf keeps the caret's column, so its name is one indent in from
    // its parent's name, not shifted by the missing caret.
    expect(togetherName.x - storeyName.x).toBeCloseTo(INDENT[size], 0)
    await expect(storey.getByTestId('NavTreeNodeToggle')).toBeVisible()
    await expect(together.getByTestId('NavTreeNodeToggle')).toHaveCount(0)

    // One line per row, at the mocks' height, with the kind after the name.
    const label = await boxOf(together.getByTestId('NavTreeNodeLabel'))
    expect(label.height).toBeCloseTo(ROW_HEIGHT[size], 0)
    expect(togetherName.height).toBeLessThan(label.height)
    const kind = together.getByTestId('NavTreeNodeKind')
    await expect(kind).not.toHaveText('')
    const kindBox = await boxOf(kind)
    expect(kindBox.x).toBeGreaterThanOrEqual(togetherName.x + togetherName.width - BOX_TOLERANCE)
    expect(Math.abs((kindBox.y + (kindBox.height / 2)) - (togetherName.y + (togetherName.height / 2))))
      .toBeLessThanOrEqual(BOX_TOLERANCE + 1)

    // The selected row has the selection's wash; the storey has none until hovered.
    const background = (row: Locator) => row.getByTestId('NavTreeNodeLabel')
      .evaluate((el) => getComputedStyle(el).backgroundColor)
    await expect(together).toHaveAttribute('data-is-selected', 'true')
    const selectedWash = await background(together)
    expect(selectedWash).not.toBe('rgba(0, 0, 0, 0)')
    expect(await background(storey)).toBe('rgba(0, 0, 0, 0)')
    if (!ff.isMobile) {
      await storey.getByTestId('NavTreeNodeLabel').hover()
      await expect.poll(() => background(storey)).not.toBe('rgba(0, 0, 0, 0)')
      expect(await background(storey)).not.toBe(selectedWash)
    }

    // Picking a row still selects it and closes the dropdown.
    await storey.getByTestId('NavTreeNodeLabel').click()
    await expect(dropdown).toHaveCount(0)
    await expect.poll(() => pickedIds(page)).toEqual([`${STOREY_ID}`])
  })
})
