import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 "Properties in the new look" (#2583; design/new/
 * interface-shell.md "Follow-up AE: Properties in the new look"): under
 * `?feature=shell2` the top bar's Properties dropdown, the pinned panel and
 * the phone's sheet all draw one flat body: no card, no row hairlines, no
 * "Property sets" heading; labels and values in mono; each property set a
 * labelled section that opens from the keyboard; "Expand all" only with two
 * or more sets; long labels and values wrap inside the panel rather than
 * being cut.
 *
 * The element is a column in Momentum.ifc (#428, an IfcBuildingElementProxy)
 * with six sets: a long one (ArchiCADProperties, 36 rows, long German labels
 * and a GUID value) and short ones (Pset_BuildingElementProxyCommon, 3 rows).
 * The home model's elements carry no sets. A STEP part (multibodyBoard.step)
 * shows its rows in the same body with no sets.
 */

const SHELL2 = '?feature=shell2'
// Momentum.ifc is copied to `__test_fixtures__/` by test-flows-build
// (streamingBatchPick.spec.ts opens it the same way). Project 88, site 111,
// building 153, storey 175 ('Untergeschoss'), the column 428.
const MOMENTUM = '/share/v/p/__test_fixtures__/Momentum.ifc'
const COLUMN_PATH = `${MOMENTUM}/88/111/153/175/428`
const SET_COUNT = 6
const LONG_SET = 'ArchiCADProperties'
const SHORT_SET = 'Pset_BuildingElementProxyCommon'
const LONG_LABEL = 'Baustoff / Mehrschichtiger Aufbau / Profil / Schraffur'
const LONG_VALUE = '3F91F1A9-1605-4043-B670-7EFC6A632428'
// A board with a chip and a three-body header placed twice; J1 is a part
// (navTreeSolidRow.spec.ts).
const STEP_MODEL = '/share/v/gh/bldrs-ai/test-models/main/step/multibodyBoard.step'
const STEP_ROOT = 676
const STEP_J1 = 688
const READY_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = 180_000
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
// The shell's own sizes (Containers/Shell/panelText.js): the label is the
// 12px secondary line; a desktop's body is 15px, a phone's 14px.
const LABEL_SIZE = '12px'
const VALUE_SIZE_DESKTOP = '15px'
const VALUE_SIZE_PHONE = '14px'
// A line of text (panelText.js lineHeight): a row taller than one has wrapped.
const LINE_HEIGHT = 20
const WRAPPED_MIN_HEIGHT = LINE_HEIGHT + (LINE_HEIGHT / 2)
// shellLayout.js TOUCH_TARGET
const TOUCH_TARGET = 44


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/** Open Momentum on the column, in the new shell. */
async function openOnColumn(page: Page) {
  await openLinkCold(page, `${COLUMN_PATH}${SHELL2}`)
  await waitForModelReady(page, READY_TIMEOUT_MS)
  await expectShell2(page)
}


/**
 * @return The property row whose label is `label`, in `body`
 */
function rowOf(body: Locator, label: string): Locator {
  return body.locator('tr').filter({has: body.page().locator(`td[aria-label="Property: ${label}"]`)}).first()
}


/** @return The set's summary, the button that opens and closes it */
function setButton(body: Locator, name: string): Locator {
  return body.getByRole('button', {name, exact: true})
}


/**
 * Fail unless `cell` and its text let a long token break onto another line
 * and nothing in it is cut: no `nowrap`, no ellipsis, a wrap rule that breaks
 * inside a word, and no text wider than the cell (a cell that clips has a
 * scrollWidth past its clientWidth). None of these depend on the font.
 */
async function expectWrapsNotCut(cell: Locator) {
  const text = cell.locator('.MuiTypography-root').first()
  for (const el of [cell, text]) {
    const style = await el.evaluate((node) => {
      const s = getComputedStyle(node)
      return {
        whiteSpace: s.whiteSpace,
        textOverflow: s.textOverflow,
        overflowWrap: s.overflowWrap,
        wordBreak: s.wordBreak,
      }
    })
    expect(style.whiteSpace).not.toMatch(/^(nowrap|pre)$/)
    expect(style.textOverflow).not.toBe('ellipsis')
    const breaksWords = ['anywhere', 'break-word'].includes(style.overflowWrap) ||
      ['break-all', 'break-word'].includes(style.wordBreak)
    expect(breaksWords).toBe(true)
  }
  expect(await cell.evaluate((td) => td.scrollWidth - td.clientWidth)).toBeLessThanOrEqual(BOX_TOLERANCE)
}


/**
 * What every surface's body must be: flat, no sets heading, the column's
 * name, the six sets with "Expand all", mono labels and values at the
 * shell's sizes, and a long set whose long label and GUID wrap inside the
 * body.
 *
 * @return The body
 */
async function expectHostedBody(container: Locator, isMobile: boolean) {
  const body = container.getByTestId('HostedProperties')
  await expect(body).toBeVisible()
  await expect(rowOf(body, 'Name')).toContainText('143')
  // No card inside the host's surface, and no sets heading or its switch.
  await expect(body.locator('.MuiPaper-elevation1')).toHaveCount(0)
  await expect(body.getByText('Property sets', {exact: true})).toHaveCount(0)
  await expect(body.getByRole('checkbox')).toHaveCount(0)
  // No hairline under a row.
  const nameCell = body.locator('td[aria-label="Property: Name"]').first()
  expect(await nameCell.evaluate((td) => getComputedStyle(td).borderBottomStyle)).toBe('none')
  // Mono, at the shell's sizes.
  const label = nameCell.locator('.MuiTypography-propTitle')
  const value = rowOf(body, 'Name').locator('.MuiTypography-propValue')
  expect(await label.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/monospace/)
  expect(await value.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/monospace/)
  expect(await label.evaluate((el) => getComputedStyle(el).fontSize)).toBe(LABEL_SIZE)
  expect(await value.evaluate((el) => getComputedStyle(el).fontSize))
    .toBe(isMobile ? VALUE_SIZE_PHONE : VALUE_SIZE_DESKTOP)

  await expect(body.getByTestId('PropertySet')).toHaveCount(SET_COUNT)
  await expect(body.getByRole('button', {name: 'Expand all'})).toBeVisible()

  // The long set: open it, and its long label and GUID are there in full,
  // wrapped inside the body rather than cut or overflowing it.
  const longSet = setButton(body, LONG_SET)
  if (await longSet.getAttribute('aria-expanded') !== 'true') {
    await longSet.click()
  }
  await expect(longSet).toHaveAttribute('aria-expanded', 'true')
  const longLabel = body.locator(`td[aria-label="Property: ${LONG_LABEL}"]`)
  await expect(longLabel).toHaveText(LONG_LABEL)
  const guidRow = rowOf(body, 'Eindeutige ID')
  await expect(guidRow).toContainText(LONG_VALUE)
  const bodyBox = await body.boundingBox()
  const guidBox = await guidRow.boundingBox()
  const labelBox = await longLabel.boundingBox()
  expect((guidBox?.x ?? 0) + (guidBox?.width ?? Infinity))
    .toBeLessThanOrEqual((bodyBox?.x ?? 0) + (bodyBox?.width ?? 0) + BOX_TOLERANCE)
  // Wrapped, not cut. Whether the GUID needs a second line depends on the
  // monospace font the browser has (CI's fits 36 characters in a phone's
  // value column; DejaVu Sans Mono doesn't), so its cell is checked for the
  // rules that let it wrap rather than for its height. The long label, about
  // 55 characters in a column of about 90px, wraps in any font, so it is
  // checked for its height too.
  const guidCell = guidRow.locator(`td[aria-label="Value: ${LONG_VALUE}"]`)
  await expectWrapsNotCut(guidCell)
  await expectWrapsNotCut(longLabel)
  expect(labelBox?.height ?? 0).toBeGreaterThan(WRAPPED_MIN_HEIGHT)
  // Nothing scrolls sideways.
  expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(BOX_TOLERANCE)

  // A short set opens from the keyboard and closes again.
  const shortSet = setButton(body, SHORT_SET)
  await shortSet.focus()
  await expect(shortSet).toHaveAttribute('aria-expanded', 'false')
  await body.page().keyboard.press('Enter')
  await expect(shortSet).toHaveAttribute('aria-expanded', 'true')
  await expect(rowOf(body, 'LoadBearing')).toBeVisible()
  await body.page().keyboard.press('Space')
  await expect(shortSet).toHaveAttribute('aria-expanded', 'false')
  return body
}


describeMobileAndDesktop('Properties in the new look (#2583)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })

  if (!ff.isMobile) {
    test('the dropdown shows the sets flat, and pinning shows the same body', async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await openOnColumn(page)
      const button = page.getByTestId('TopBar2-Properties')
      await button.click()
      const dropdown = page.getByRole('dialog', {name: 'Properties'})
      await expect(dropdown).toBeVisible()
      // The first set opens with the element; the rest start closed.
      const sets = dropdown.getByTestId('PropertySet')
      await expect(sets.first().getByRole('button').first()).toHaveAttribute('aria-expanded', 'true')
      await expect(sets.nth(1).getByRole('button').first()).toHaveAttribute('aria-expanded', 'false')
      await expectHostedBody(dropdown, false)

      // Focus order in the dropdown: Pin, then Expand all, then the sets.
      const pin = dropdown.getByRole('button', {name: 'Pin Properties'})
      await pin.focus()
      await page.keyboard.press('Tab')
      await expect(dropdown.getByRole('button', {name: 'Expand all'})).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(dropdown.getByTestId('PropertySet').first().getByRole('button').first()).toBeFocused()

      await pin.click()
      const panel = page.getByRole('region', {name: 'Properties', exact: true})
      await expect(panel).toHaveAttribute('data-pinned', 'true')
      await expect(dropdown).toHaveCount(0)
      await expectHostedBody(panel, false)

      // Expand all opens every set, Collapse all closes them.
      await panel.getByRole('button', {name: 'Expand all'}).click()
      for (const set of await panel.getByTestId('PropertySet').all()) {
        await expect(set.getByRole('button').first()).toHaveAttribute('aria-expanded', 'true')
      }
      await panel.getByRole('button', {name: 'Collapse all'}).click()
      for (const set of await panel.getByTestId('PropertySet').all()) {
        await expect(set.getByRole('button').first()).toHaveAttribute('aria-expanded', 'false')
      }

      // With nothing selected the pinned panel says so in one line.
      await page.evaluate(() => {
        type StoreWindow = Window & {store?: {getState: () => {setSelectedElement: (e: unknown) => void}}}
        (window as unknown as StoreWindow).store?.getState().setSelectedElement(null)
      })
      await expect(panel.getByTestId('HostedProperties-NoSelection'))
        .toHaveText('Select an element to see its properties.')
      await expect(panel.getByTestId('HostedProperties')).toHaveCount(0)
    })
  } else {
    test('the sheet shows the same body at half and at full height', async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await openOnColumn(page)
      await page.getByTestId('TopBar2-Path').getByRole('button', {name: 'Properties'}).click()
      const sheet = page.getByTestId('PanelSheet')
      await expect(sheet).toHaveAttribute('data-panel', 'properties')
      await expect(sheet).toHaveAttribute('data-sheet-height', 'half')
      await expectHostedBody(sheet, true)
      // Each set's summary is a touch target.
      const summaryBox = await setButton(sheet, SHORT_SET).boundingBox()
      expect(summaryBox?.height ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET - BOX_TOLERANCE)

      await sheet.getByRole('button', {name: 'Full height'}).click()
      await expect(sheet).toHaveAttribute('data-sheet-height', 'full')
      await expect(sheet.getByTestId('HostedProperties')).toBeVisible()
      await expect(sheet.getByTestId('PropertySet')).toHaveCount(SET_COUNT)
    })
  }

  // STEP has no IFC property sets: its part shows its rows in the same body,
  // with no sets, no "Expand all" and no heading.
  test('a STEP part shows its rows and no sets', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    const path = `${STEP_MODEL}/${STEP_ROOT}/${STEP_J1}`
    // The model's path, not the element's: the intercept's fallback route is
    // built from the file path, and one that ends in element ids never matches
    // the Contents request, so a request the service worker misses just after
    // the cold navigation would go to the network and the model never load.
    await setupVirtualPathIntercept(page, STEP_MODEL, '')
    await openLinkCold(page, `${path}${SHELL2}#p:`)
    await waitForModelReady(page, READY_TIMEOUT_MS)
    await expectShell2(page)
    const shown = ff.isMobile ?
      page.getByTestId('PanelSheet') :
      page.getByRole('dialog', {name: 'Properties'})
    const body = shown.getByTestId('HostedProperties')
    await expect(body).toBeVisible()
    await expect(rowOf(body, 'Type')).toBeVisible()
    await expect(body.getByTestId('PropertySet')).toHaveCount(0)
    await expect(body.getByRole('button', {name: /(Expand|Collapse) all/})).toHaveCount(0)
    await expect(body.getByText('Property sets', {exact: true})).toHaveCount(0)
    await expect(body.getByText('Loading properties…')).toHaveCount(0)
  })
})
