import {Page, expect, test} from '@playwright/test'
import {captureGlbLogs, resetGlbLogs, waitForGlbLog} from '../../tests/e2e/glbLogs'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {clearOpfs, homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 polish (#2508; design/new/load-log-format.md "The Source
 * line"): on a GLB cache hit the load report's first line names only the
 * model, its format and its size, and the cached GLB's size is on the Source
 * line, `Source: browser cache, GLB 1.3 MB; saved <date> (GitHub content
 * unchanged)` since #2550. No line a person can read says "OPFS".
 *
 * The same model is opened twice: the first load parses it and writes the
 * cache, the second is the hit. Both read the store's report lines, the text
 * every surface shows (the card, the old shell's dialog, the snackbar, Copy
 * report). A desktop also opens the new shell's card from the format chip and
 * reads its Model row and its text; a phone's path has no format chip (the
 * Mobile board has no load report), so a phone reads the lines alone.
 */

const MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/grid-axes.ifc'
const FLAGS = '?feature=shell2,glbVerbose'
const TEST_TIMEOUT_MS = 120_000
const CACHE_TIMEOUT_MS = 30_000
const MODEL_LINE = /^Model: grid-axes\.ifc — IFC, \d+\.\d MB$/
const HIT_SOURCE_LINE = /^Source: browser cache, GLB \d+\.\d MB; saved [^()]+ \(GitHub content unchanged\)$/
const MISS_SOURCE_LINE = 'Source: network download (GitHub); cached in this browser'


/** @return the load's report lines, as the store holds them */
function storeReport(page: Page): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.evaluate(() => (window as any).store.getState().loadReportLines as string[])
}


/**
 * @param lines a report
 * @param prefix a line's opening word, e.g. `Source:`
 * @return the report's lines that start with it
 */
function linesStartingWith(lines: string[], prefix: string): string[] {
  return lines.filter((line) => line.startsWith(prefix))
}


describeMobileAndDesktop('Load report: the cached GLB on the Source line (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    // A fresh context's storage is empty; this guards the first load from a
    // cache entry left by a run killed mid-write.
    await clearOpfs(page)
  })

  test('a second open names the cached GLB on the Source line, never on the first line', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await setupVirtualPathIntercept(page, MODEL, '')
    const glbLogs = captureGlbLogs(page)

    // First open: parsed from the download, which is kept in the browser.
    await page.goto(`${MODEL}${FLAGS}`)
    await waitForModelReady(page)
    await waitForGlbLog(glbLogs, 'writer: wrote', CACHE_TIMEOUT_MS)
    const first = await storeReport(page)
    expect(linesStartingWith(first, 'Source:')).toEqual([MISS_SOURCE_LINE])
    // The engine's own lines (how it read the file, its index) too.
    expect(first.join('\n')).not.toMatch(/opfs/i)

    // Second open: the cached GLB.
    resetGlbLogs(glbLogs)
    await page.goto(`${MODEL}${FLAGS}`)
    await waitForModelReady(page)
    await waitForGlbLog(glbLogs, 'cache HIT', CACHE_TIMEOUT_MS)
    await expect.poll(async () => linesStartingWith(await storeReport(page), 'Total:').length).toBe(1)
    const second = await storeReport(page)
    const models = linesStartingWith(second, 'Model:')
    expect(models.length).toBeGreaterThan(0)
    for (const model of models) {
      expect(model).toMatch(MODEL_LINE)
    }
    const sources = linesStartingWith(second, 'Source:')
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatch(HIT_SOURCE_LINE)
    expect(second.join('\n')).not.toMatch(/opfs/i)

    if (ff.isMobile) {
      await expect(page.getByTestId('TopBar2-Format')).toHaveCount(0)
      return
    }
    await page.getByTestId('TopBar2-Format').click()
    const card = page.getByRole('dialog', {name: 'Load report'})
    await expect(card).toBeVisible()
    const summary = card.getByTestId('LoadReportCard-Summary')
    await expect(summary).toContainText(models[models.length - 1].slice('Model: '.length))
    await expect(summary).not.toContainText('cached GLB')
    await expect(card.getByTestId('LoadReportCard-Notes')).toContainText(sources[0])
    await card.getByTestId('LoadReportCard-FullToggle').click()
    const full = card.getByRole('region', {name: 'Full load report'})
    await expect(full).toBeVisible()
    expect(await card.innerText()).not.toMatch(/opfs/i)
  })
})
