import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up C (#2486; design/new/interface-shell.md §2.1,
 * §8 "Follow-up C"): under `?feature=shell2` the format chip opens the
 * load report as the mocks' card hanging from it: the model, the stages
 * with their times in a right-aligned column, Total, the heap, then "Full
 * report" with every line verbatim and Copy report.
 *
 * The format chip is a desktop affordance (the Mobile board has no chips
 * and no load report), so a phone checks only that the chip isn't there.
 */

const SHELL2 = '?feature=shell2'
// The mocks' card width.
const LOAD_REPORT_WIDTH = 348
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
// A short desktop window, lower than the card with its full log open.
const SHORT_VIEWPORT = {width: 1280, height: 420}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/** @return the load's report lines, as the store holds them */
function storeReport(page: Page): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.evaluate(() => (window as any).store.getState().loadReportLines as string[])
}


describeMobileAndDesktop('Load report card (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })

  if (ff.isMobile) {
    test('a phone\'s path has no format chip, as the Mobile board', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await expect(page.getByTestId('TopBar2-PathButton-model')).toBeVisible()
      await expect(page.getByTestId('TopBar2-Format')).toHaveCount(0)
    })
    return
  }

  test('the format chip opens the card under it; Full report and Copy report', async ({page, context}) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const chip = page.getByTestId('TopBar2-Format')
    await expect(chip).toBeEnabled()
    await chip.click()
    const card = page.getByRole('dialog', {name: 'Load report'})
    await expect(card).toBeVisible()
    await expect(chip).toHaveAttribute('aria-expanded', 'true')

    // It hangs from the chip, at the mocks' width.
    const chipBox = await chip.boundingBox()
    const cardBox = await card.boundingBox()
    if (!chipBox || !cardBox) {
      throw new Error('no box')
    }
    expect(cardBox.y).toBeGreaterThanOrEqual(chipBox.y + chipBox.height - BOX_TOLERANCE)
    expect(Math.abs(cardBox.x - chipBox.x)).toBeLessThanOrEqual(BOX_TOLERANCE + 1)
    expect(cardBox.width).toBeCloseTo(LOAD_REPORT_WIDTH, 0)

    // The stages' times end at one right edge, Total's too.
    const lines = await storeReport(page)
    const totalLine = lines.find((line) => line.startsWith('Total: ')) ?? ''
    expect(totalLine).not.toBe('')
    const timeRights = await card.locator('[data-testid="LoadReportCard-Stage"], [data-testid="LoadReportCard-Total"]')
      .evaluateAll((rows) => rows.map((row) => {
        const value = row.lastElementChild as HTMLElement
        const box = value.getBoundingClientRect()
        return Math.round(box.right)
      }))
    expect(timeRights.length).toBeGreaterThan(1)
    expect(new Set(timeRights).size).toBe(1)
    // The Total row shows the line's time; the heap has its own line since
    // #2550, so the time is all that follows `Total: ` up to the stats.
    const [, totalTime] = /^Total: ([\d.]+s)/.exec(totalLine) ?? []
    expect(totalTime).toBeDefined()
    await expect(card.getByTestId('LoadReportCard-Total')).toHaveText(`Total${totalTime}`)

    // Full report: every line, verbatim, under the summary.
    await card.getByTestId('LoadReportCard-FullToggle').click()
    const full = card.getByRole('region', {name: 'Full load report'})
    await expect(full).toBeVisible()
    expect(await full.innerText()).toBe(lines.join('\n'))

    // Copy report copies the same text, and says so.
    const copy = card.getByTestId('LoadReportCard-Copy')
    await copy.click()
    await expect(copy).toHaveText('Report copied')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(lines.join('\n'))

    // Escape closes it and gives focus back to the chip.
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)
    await expect(chip).toBeFocused()
  })

  test('on a short window the card ends inside it and scrolls to Copy report', async ({page, context}) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.setViewportSize(SHORT_VIEWPORT)
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    await page.getByTestId('TopBar2-Format').click()
    const card = page.getByRole('dialog', {name: 'Load report'})
    await expect(card).toBeVisible()
    await card.getByTestId('LoadReportCard-FullToggle').click()
    await expect(card.getByRole('region', {name: 'Full load report'})).toBeVisible()

    // The dropdown is bounded by the viewport, not by its content.
    const cardBox = await card.boundingBox()
    if (!cardBox) {
      throw new Error('no box')
    }
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(SHORT_VIEWPORT.height)

    // Copy report is reached by scrolling inside the card, and works.
    const copy = card.getByTestId('LoadReportCard-Copy')
    await copy.scrollIntoViewIfNeeded()
    const copyBox = await copy.boundingBox()
    if (!copyBox) {
      throw new Error('no box')
    }
    expect(copyBox.y + copyBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height + BOX_TOLERANCE)
    await copy.click()
    await expect(copy).toHaveText('Report copied')
  })
})
