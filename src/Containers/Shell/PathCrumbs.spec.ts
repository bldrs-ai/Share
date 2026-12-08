import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up M (#2515; design/new/interface-shell.md §2.1,
 * §2.2, "Follow-up M"): the path's crumbs, its dropdown's field row and
 * Properties, after the owner's look at the top bar.
 *
 * - The model and the element are two crumbs, each a control that opens
 *   the dropdown on its own scope; using the other switches, using the
 *   open one again closes. A desktop separates them with `/` and shows the
 *   element's magnifier; the model's shows on hover, keyboard focus or
 *   while its dropdown is open. A phone keeps its chevron, no magnifiers.
 * - The field row's switch is tree first, results second.
 * - One X: it clears the text, then closes.
 * - No outline on the focused search input; a focused button keeps its ring.
 * - Properties is there only while an element is selected.
 * - After a shift-click the element crumb, and its scope, are the last
 *   pick's; a switch of crumb takes focus into the dropdown, so Escape
 *   closes it (review of #2517).
 *
 * Every test checks the new shell is mounted first.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// 'Together' (IfcBuildingElementProxy, 396) in the home model, as
// PathDropdown.spec.ts selects it.
const TOGETHER_ID = 396
const STOREY_ID = 154
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/${STOREY_ID}/${TOGETHER_ID}`
const TOUCH_TARGET = 44
// How far a dropdown's left edge may sit from the crumb it hangs from.
const ANCHOR_TOLERANCE = 12
// A point on the canvas, away from the bars, to take the pointer off a crumb.
const AWAY = {x: 0, y: 400}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/** Open the home model on Together, past the first-visit dialog. */
async function openOnTogether(page: Page) {
  // A returning user first, so no welcome dialog covers the bars.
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


/** @return the element's computed opacity, as a number */
async function opacityOf(locator: Locator): Promise<number> {
  return await locator.evaluate((el) => Number(getComputedStyle(el).opacity))
}


/** @return the labels of the dropdown tree's rows, in order */
async function treeRows(page: Page): Promise<string[]> {
  return await page.getByTestId('PathDropdown').getByTestId('NavTreeNode')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-node-label') ?? ''))
}


describeMobileAndDesktop('Path crumbs, one X, Properties with a selection (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  test('each crumb opens its own scope; the other switches, the same again closes', async ({page}) => {
    await openOnTogether(page)
    const model = page.getByTestId('TopBar2-PathButton-model')
    const element = page.getByTestId('TopBar2-PathButton-element')
    const dropdown = page.getByTestId('PathDropdown')
    await expect(model).toHaveAccessibleName('Search in Bldrs')
    await expect(element).toHaveAccessibleName('Search in Together')
    // Two controls, side by side, neither inside the other.
    const modelBox = await boxOf(model)
    const elementBox = await boxOf(element)
    expect(elementBox.x).toBeGreaterThanOrEqual(modelBox.x + modelBox.width - 1)

    if (ff.isMobile) {
      // The Mobile board: a chevron between, no magnifiers, 44px targets.
      await expect(page.getByTestId('TopBar2-CrumbSeparator')).toHaveCount(0)
      await expect(page.getByTestId('TopBar2-Path').getByTestId('ChevronRightIcon')).toBeVisible()
      await expect(page.getByTestId('TopBar2-Path').getByTestId('SearchIcon')).toHaveCount(0)
      expect(modelBox.height).toBeGreaterThanOrEqual(TOUCH_TARGET)
      expect(elementBox.height).toBeGreaterThanOrEqual(TOUCH_TARGET)
      // A tap on the element opens its tree, rooted at it.
      await element.click()
      await expect(dropdown).toBeVisible()
      await expect(element).toHaveAttribute('aria-expanded', 'true')
      await expect.poll(() => treeRows(page)).toEqual(['Together'])
      // On the results, the model crumb switches scope with the dropdown
      // kept open in its mode, where a reopen would be the phone's tree.
      await dropdown.getByTestId('PathDropdown-ShowList').click()
      await model.click()
      await expect(model).toHaveAttribute('aria-expanded', 'true')
      await expect(element).toHaveAttribute('aria-expanded', 'false')
      await expect(dropdown.getByTestId('PathDropdown-ShowList')).toHaveAttribute('aria-pressed', 'true')
      await expect(dropdown.getByRole('combobox')).toHaveAttribute('placeholder', 'Search in this model')
      await dropdown.getByTestId('PathDropdown-ShowTree').click()
      // The model's root: no "Up to parent" (Follow-up Q, #2522).
      await expect(dropdown.getByTestId('PathDropdown-Up')).toHaveCount(0)
      await expect.poll(async () => (await treeRows(page)).length).toBeGreaterThan(1)
      await model.click()
      await expect(dropdown).toHaveCount(0)
      return
    }

    // A slash between them, and the element's magnifier shown.
    const separator = page.getByTestId('TopBar2-CrumbSeparator')
    await expect(separator).toHaveText('/')
    const separatorBox = await boxOf(separator)
    expect(separatorBox.x).toBeGreaterThanOrEqual(modelBox.x + modelBox.width - 1)
    expect(separatorBox.x + separatorBox.width).toBeLessThanOrEqual(elementBox.x + 1)
    const modelSearch = page.getByTestId('TopBar2-CrumbSearch-model')
    const elementSearch = page.getByTestId('TopBar2-CrumbSearch-element')
    expect(await opacityOf(elementSearch)).toBe(1)
    // The model's is held in place, hidden, until revealed: by a hover...
    await page.mouse.move(AWAY.x, AWAY.y)
    await expect.poll(() => opacityOf(modelSearch)).toBe(0)
    await model.hover()
    await expect.poll(() => opacityOf(modelSearch)).toBe(1)
    // ...without moving the element crumb under the pointer.
    expect((await boxOf(element)).x).toBeCloseTo(elementBox.x, 0)
    await page.mouse.move(AWAY.x, AWAY.y)
    await expect.poll(() => opacityOf(modelSearch)).toBe(0)
    // ...and by keyboard focus, which draws the crumb's focus ring too.
    await element.focus()
    await page.keyboard.press('Shift+Tab')
    await expect(model).toBeFocused()
    await expect.poll(() => opacityOf(modelSearch)).toBe(1)
    expect(await model.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid')
    await page.keyboard.press('Tab')
    await expect(element).toBeFocused()
    await expect.poll(() => opacityOf(modelSearch)).toBe(0)

    // The element crumb opens the element's search, hanging from it.
    await element.click()
    await expect(dropdown).toBeVisible()
    await expect(element).toHaveAttribute('aria-expanded', 'true')
    await expect(model).toHaveAttribute('aria-expanded', 'false')
    const field = dropdown.getByRole('combobox')
    await expect(field).toHaveAttribute('placeholder', 'Search in this element')
    expect(Math.abs((await boxOf(dropdown)).x - (await boxOf(element)).x)).toBeLessThanOrEqual(ANCHOR_TOLERANCE)
    // Its hits are the element's: Together only, where the model has more.
    await dropdown.getByTestId('PathDropdown-ShowList').click()
    await field.fill('together')
    await field.press('Enter')
    await expect(page).toHaveURL(/q=together/)
    const results = dropdown.getByTestId('PathDropdown-Result')
    await expect(results).toHaveCount(1)
    await expect(results).toHaveAttribute('data-express-id', `${TOGETHER_ID}`)

    // On the results, the model crumb switches scope with the dropdown kept
    // open in its mode, where a reopen would be the tree: the whole model's
    // hits for the same text.
    await model.click()
    await expect(dropdown).toBeVisible()
    await expect(model).toHaveAttribute('aria-expanded', 'true')
    await expect(dropdown.getByTestId('PathDropdown-ShowList')).toHaveAttribute('aria-pressed', 'true')
    await expect(field).toHaveAttribute('placeholder', 'Search in this model')
    await expect.poll(async () => await results.count()).toBeGreaterThan(1)
    // Its tree is the model's, at the root, with no "Up to parent".
    await field.fill('')
    await dropdown.getByTestId('PathDropdown-ShowTree').click()
    await expect(dropdown.getByTestId('PathDropdown-Up')).toHaveCount(0)
    await dropdown.getByTestId('PathDropdown-ShowList').click()
    expect(Math.abs((await boxOf(dropdown)).x - (await boxOf(model)).x)).toBeLessThanOrEqual(ANCHOR_TOLERANCE)
    // Its magnifier stays while its dropdown is open, the pointer elsewhere.
    await page.mouse.move(AWAY.x, AWAY.y)
    await expect.poll(() => opacityOf(modelSearch)).toBe(1)
    await model.click()
    await expect(dropdown).toHaveCount(0)
  })


  // Follow-up M review (#2517): the element crumb names the last pick, so
  // its scope roots there; a switch of crumb takes focus into the dropdown.
  test('after a shift-click the element crumb roots at the last pick; a switch takes focus, Escape closes', async ({page}) => {
    await openOnTogether(page)
    const model = page.getByTestId('TopBar2-PathButton-model')
    const element = page.getByTestId('TopBar2-PathButton-element')
    const dropdown = page.getByTestId('PathDropdown')
    // Both form factors open on the tree (Follow-up Q, #2522).
    const showTree = async () => {
      await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
    }
    // Together, then its storey added with a shift-click in the tree.
    await element.click()
    await showTree()
    await expect.poll(() => treeRows(page)).toEqual(['Together'])
    await dropdown.getByTestId('PathDropdown-Up').click()
    const storeyRow = dropdown.locator(`[data-testid="NavTreeNode"][data-express-id="${STOREY_ID}"]`)
    const storeyName = await storeyRow.getAttribute('data-node-label')
    await storeyRow.getByTestId('NavTreeNodeLabel').click({modifiers: ['Shift']})
    await page.keyboard.press('Escape')
    await expect(dropdown).toHaveCount(0)
    // The crumb names the storey, the last pick, as Properties does...
    await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText(storeyName ?? '')
    // ...and its scope is rooted there, not at Together.
    await element.click()
    await showTree()
    await expect.poll(async () => (await treeRows(page))[0]).toBe(storeyName)
    await expect(dropdown.locator('[data-testid="NavTreeNode"]').first()).toHaveAttribute('data-express-id', `${STOREY_ID}`)

    if (!ff.isMobile) {
      // On the results, a switch of crumb puts focus in the field, as a
      // fresh open does, so typing reaches it.
      await dropdown.getByTestId('PathDropdown-ShowList').click()
      await model.click()
      await expect(model).toHaveAttribute('aria-expanded', 'true')
      const field = dropdown.getByRole('combobox')
      await expect(field).toBeFocused()
      await page.keyboard.type('xyz')
      await expect(field).toHaveValue('xyz')
      // The field opens no popup of its own to take the first Escape
      // (Follow-up V, #2543), so the one below closes the dropdown.
    } else {
      // A phone's switch puts focus on the dropdown, not in the field.
      await model.click()
      await expect(model).toHaveAttribute('aria-expanded', 'true')
      await expect.poll(async () => await page.evaluate(() => {
        const active = document.activeElement
        return Boolean(active?.closest('[data-testid="PathDropdown"]')) && active?.tagName !== 'INPUT'
      })).toBe(true)
    }
    // Escape closes it, and focus is back on the open scope's crumb.
    await page.keyboard.press('Escape')
    await expect(dropdown).toHaveCount(0)
    await expect(model).toBeFocused()
  })


  test('the switch is tree first; one X clears, then closes; no outline on the focused input', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton-model').click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    const tree = dropdown.getByTestId('PathDropdown-ShowTree')
    const list = dropdown.getByTestId('PathDropdown-ShowList')
    expect((await boxOf(tree)).x).toBeLessThan((await boxOf(list)).x)
    // Both open on the tree (Follow-up Q, #2522).
    await expect(tree).toHaveAttribute('aria-pressed', 'true')

    const row = dropdown.getByTestId('PathDropdown-FieldRow')
    const field = dropdown.getByRole('combobox')
    const x = dropdown.getByTestId('PathDropdown-Close')
    await expect(row.getByTestId('CloseIcon')).toHaveCount(1)
    await expect(x).toHaveAccessibleName('Close')
    await field.fill('wall')
    await expect(row.getByTestId('CloseIcon')).toHaveCount(1)
    await expect(x).toHaveAccessibleName('Clear search')

    // Focused, the input draws no outline of its own.
    await expect(field).toBeFocused()
    const inputOutline = await field.evaluate((input) => {
      const notch = input.closest('.MuiOutlinedInput-root')?.querySelector('.MuiOutlinedInput-notchedOutline')
      const style = getComputedStyle(input)
      return {
        notch: notch ? getComputedStyle(notch).borderTopWidth : 'none',
        input: style.outlineStyle === 'none' ? '0px' : style.outlineWidth,
      }
    })
    expect(inputOutline).toEqual({notch: '0px', input: '0px'})
    // A button reached by the keyboard still shows its ring. A desktop's
    // tree mode has the Pin before the X (Follow-up X, #2552), in the panel
    // headers' order, Pin then Close.
    await page.keyboard.press('Tab')
    if (!ff.isMobile) {
      const pin = dropdown.getByRole('button', {name: 'Pin Model tree'})
      await expect(pin).toBeFocused()
      expect(await pin.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid')
      await page.keyboard.press('Tab')
    }
    await expect(x).toBeFocused()
    expect(await x.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid')

    // The X clears the text and keeps the dropdown, then closes it.
    await x.click()
    await expect(field).toHaveValue('')
    await expect(dropdown).toBeVisible()
    await expect(x).toHaveAccessibleName('Close')
    await x.click()
    await expect(dropdown).toHaveCount(0)
  })


  test('Properties is there only while an element is selected', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const properties = page.getByTestId('TopBar2-Properties')
    await expect(page.getByTestId('TopBar2-Crumb-model')).toBeVisible()
    await expect(properties).toHaveCount(0)
    await expect(page.getByTestId('TopBar2-PropertiesCapsule')).toHaveCount(0)
    // Pick Together from a search, as PathDropdown.spec.ts does: the button is back.
    await page.getByTestId('TopBar2-PathButton-model').click()
    const dropdown = page.getByTestId('PathDropdown')
    await dropdown.getByTestId('PathDropdown-ShowList').click()
    const field = dropdown.getByRole('combobox')
    await field.fill('together')
    await field.press('Enter')
    await dropdown.locator(`[data-testid="PathDropdown-Result"][data-express-id="${TOGETHER_ID}"]`).click()
    await expect(dropdown).toHaveCount(0)
    await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText('Together')
    await expect(properties).toBeVisible()
    if (ff.isMobile) {
      await expect(page.getByTestId('TopBar2-Path').getByTestId('TopBar2-Properties')).toBeVisible()
    } else {
      await expect(page.getByTestId('TopBar2-PropertiesCapsule').getByTestId('TopBar2-Properties')).toBeVisible()
    }
    // Clearing the selection takes it away again, capsule and all.
    await page.getByTestId('SelectionChip-Button').click()
    await page.getByTestId('SelectionMenu-Clear').click()
    await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveCount(0)
    await expect(properties).toHaveCount(0)
    await expect(page.getByTestId('TopBar2-PropertiesCapsule')).toHaveCount(0)
  })
})
