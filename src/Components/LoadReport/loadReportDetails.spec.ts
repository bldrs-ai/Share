import {Locator, Page, expect, test} from '@playwright/test'
import {captureGlbLogs, resetGlbLogs, waitForGlbLog} from '../../tests/e2e/glbLogs'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {clearOpfs, homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200: the load report's details (#2550; design/new/load-log-format.md
 * lines 5a, 6, 8, 10 and "Location line"). For a STEP assembly and an IFC
 * model, from GitHub:
 *
 * - a Bounds line, which the new shell's card shows right after Units;
 * - a Location line for IFC only;
 * - the heap on a `JS Heap: a → b MiB` line, three decimals, one line in the
 *   card, whose unit shows the figures in bytes and back;
 * - the Source line: a first load downloaded the file and kept it, a second
 *   one read the browser cache, with the date the cached copy was saved;
 * - warnings and errors counted on one line, their messages behind Details.
 *
 * A desktop reads the new shell's card from the format chip; a phone's path
 * has no format chip (the Mobile board has no load report), so a phone reads
 * the old shell's report dialog, the "i" control, which shows the lines as
 * text. The IFC leg reads the old shell's dialog on a desktop too.
 */

const STEP_MODEL = '/share/v/gh/bldrs-ai/test-models/main/step/nist/as1-oc-214.stp'
const IFC_MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/grid-axes.ifc'
const SHELL2_FLAGS = '?feature=shell2,glbVerbose'
const OLD_SHELL_FLAGS = '?feature=glbVerbose'
const TEST_TIMEOUT_MS = 180_000
const CACHE_TIMEOUT_MS = 60_000
const SHOTS = process.env.LOAD_REPORT_SHOTS ?? ''

const BOUNDS_LINE = /^Bounds: \d+\.?\d* × \d+\.?\d* × \d+\.?\d* m$/
const HEAP_LINE = /^JS Heap: (\d+\.\d{3}) → (\d+\.\d{3}) MiB$/
const DOWNLOAD_SOURCE_LINE = 'Source: network download (GitHub); cached in this browser'
// A GLB cache hit, with the date the artifact was saved (any locale's short
// date and time, which has a digit in it).
const HIT_SOURCE_LINE = /^Source: browser cache, GLB \d+\.\d MB; saved [^()]*\d[^()]* \(GitHub content unchanged\)$/
const WARNINGS_LINE = /^Warnings: (\d+) · Errors: (\d+)$/


/** @return the load's report lines, as the store holds them */
function storeReport(page: Page): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.evaluate(() => (window as any).store.getState().loadReportLines as string[])
}


/** @return the JS Heap line's two samples in bytes, as the store holds them */
function storeHeap(page: Page): Promise<{startBytes: number, endBytes: number} | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.evaluate(() => (window as any).store.getState().loadReportHeap)
}


/**
 * Open a model and wait until its report is final: its Total line and, once
 * the model is framed after it, its Bounds line.
 *
 * @param page
 * @param url
 * @return the report lines
 */
async function openAndReadReport(page: Page, url: string): Promise<string[]> {
  await page.goto(url)
  await waitForModelReady(page)
  await expect.poll(async () => (await storeReport(page)).some((line) => line.startsWith('Bounds:')),
    {timeout: CACHE_TIMEOUT_MS}).toBe(true)
  return storeReport(page)
}


/**
 * The old shell's report dialog, opened from the "i" control once the grace
 * snackbar has gone.
 *
 * @param page
 * @return the dialog's report text
 */
async function openOldShellReport(page: Page): Promise<Locator> {
  const ok = page.getByTestId('LoadStatusOk')
  if (await ok.isVisible()) {
    await ok.click()
  }
  const control = page.getByTestId('control-button-load-report')
  await expect(control).toBeVisible()
  await control.click()
  const text = page.getByTestId('LoadReportText')
  await expect(text).toBeVisible()
  return text
}


/**
 * @param lines a report
 * @param prefix a line's opening word, e.g. `Source:`
 * @return the report's lines that start with it
 */
function linesStartingWith(lines: string[], prefix: string): string[] {
  return lines.filter((line) => line.startsWith(prefix))
}


describeMobileAndDesktop('Load report details: bounds, JS heap, source, warnings (#2550)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await clearOpfs(page)
  })

  test('a STEP assembly: Bounds after Units, no Location, the heap in MiB and bytes, then the cache', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await setupVirtualPathIntercept(page, STEP_MODEL, '')
    const glbLogs = captureGlbLogs(page)
    const flags = ff.isMobile ? OLD_SHELL_FLAGS : SHELL2_FLAGS

    // First open: downloaded, and kept in this browser.
    const first = await openAndReadReport(page, `${STEP_MODEL}${flags}`)
    expect(linesStartingWith(first, 'Location:')).toEqual([])
    expect(linesStartingWith(first, 'Bounds:')).toHaveLength(1)
    expect(linesStartingWith(first, 'Bounds:')[0]).toMatch(BOUNDS_LINE)
    const heapLines = first.filter((line) => HEAP_LINE.test(line))
    expect(heapLines).toHaveLength(1)
    // The heap is on its own line now, not on Total.
    expect(linesStartingWith(first, 'Total:')[0]).not.toContain('heap')
    expect(linesStartingWith(first, 'Source:')).toEqual([DOWNLOAD_SOURCE_LINE])

    if (ff.isMobile) {
      const text = await openOldShellReport(page)
      expect(await text.innerText()).toBe(first.join('\n'))
      if (SHOTS) {
        await page.screenshot({path: `${SHOTS}/report-step-phone.png`})
      }
      return
    }

    await page.getByTestId('TopBar2-Format').click()
    const card = page.getByRole('dialog', {name: 'Load report'})
    await expect(card).toBeVisible()
    // Bounds is the row right after Units.
    const terms = await card.getByTestId('LoadReportCard-Summary').locator('dt').allInnerTexts()
    expect(terms).not.toContain('Location')
    expect(terms.indexOf('Bounds')).toBe(terms.indexOf('Units') + 1)

    // JS Heap: three decimals of MiB, on one line in the card.
    const heapRow = card.getByTestId('LoadReportCard-Heap')
    const [, start, end] = HEAP_LINE.exec(heapLines[0]) ?? []
    await expect(heapRow).toHaveText(`JS Heap${start} → ${end} MiB`)
    const total = card.getByTestId('LoadReportCard-Total')
    const heapBox = await heapRow.boundingBox()
    const totalBox = await total.boundingBox()
    if (!heapBox || !totalBox) {
      throw new Error('no box')
    }
    expect(heapBox.height).toBeLessThanOrEqual(totalBox.height + 1)
    if (SHOTS) {
      await card.screenshot({path: `${SHOTS}/report-step-desktop.png`})
    }

    // The unit is a button: MiB → the same samples in bytes → MiB.
    const heap = await storeHeap(page)
    expect(heap).not.toBeNull()
    await heapRow.getByRole('button', {name: 'MiB, show in bytes'}).click()
    const bytesText = await heapRow.innerText()
    expect(bytesText.replace(/\s+/g, ' ')).toMatch(/[\d,.\s ]+ → [\d,.\s ]+ B$/)
    const digits = bytesText.split('→').map((part) => part.replace(/\D/g, ''))
    expect(digits).toEqual([String(heap?.startBytes), String(heap?.endBytes)])
    if (SHOTS) {
      await card.screenshot({path: `${SHOTS}/report-bytes-desktop.png`})
    }
    await heapRow.getByRole('button', {name: 'B, show in MiB'}).click()
    await expect(heapRow).toHaveText(`JS Heap${start} → ${end} MiB`)
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)

    // Second open: read from the browser cache, which says when it was saved.
    await waitForGlbLog(glbLogs, 'writer: wrote', CACHE_TIMEOUT_MS)
    resetGlbLogs(glbLogs)
    const second = await openAndReadReport(page, `${STEP_MODEL}${flags}`)
    await waitForGlbLog(glbLogs, 'cache HIT', CACHE_TIMEOUT_MS)
    const sources = linesStartingWith(second, 'Source:')
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatch(HIT_SOURCE_LINE)
    await page.getByTestId('TopBar2-Format').click()
    await expect(page.getByRole('dialog', {name: 'Load report'}).getByTestId('LoadReportCard-Notes'))
      .toContainText(sources[0])
  })

  test('an IFC model: a Location line and Bounds, read in the old shell\'s dialog', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await setupVirtualPathIntercept(page, IFC_MODEL, '')
    const lines = await openAndReadReport(page, `${IFC_MODEL}${OLD_SHELL_FLAGS}`)
    expect(linesStartingWith(lines, 'Location:')).toHaveLength(1)
    expect(linesStartingWith(lines, 'Bounds:')[0]).toMatch(BOUNDS_LINE)
    expect(lines.filter((line) => HEAP_LINE.test(line))).toHaveLength(1)
    const text = await openOldShellReport(page)
    const shown = await text.innerText()
    expect(shown).toBe(lines.join('\n'))
    expect(shown).toMatch(/^Bounds: /m)
    expect(shown).toMatch(/^Location: /m)
  })

  if (!ff.isMobile) {
    test('warnings and errors: counted on one line, the messages behind Details', async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await setupVirtualPathIntercept(page, STEP_MODEL, '')
      // A warning logged while the model loads, the way an engine's reaches
      // the console: the report counts the page's console during the load.
      await page.addInitScript(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const w = window as any
        const timer = setInterval(() => {
          if (w.store?.getState().currentLoadLine) {
            console.warn('e2e: a warning logged during the load (#2550)')
            clearInterval(timer)
          }
        }, 1)
      })
      const lines = await openAndReadReport(page, `${STEP_MODEL}${SHELL2_FLAGS}`)
      const summaries = lines.filter((line) => WARNINGS_LINE.test(line))
      expect(summaries).toHaveLength(1)
      const [, warnings] = WARNINGS_LINE.exec(summaries[0]) ?? []
      expect(Number(warnings)).toBeGreaterThanOrEqual(1)
      const listed = lines.find((line) => line.endsWith('warning: e2e: a warning logged during the load (#2550)'))
      expect(listed).toMatch(/^ {2}\d+× warning: /)

      await page.getByTestId('TopBar2-Format').click()
      const card = page.getByRole('dialog', {name: 'Load report'})
      await expect(card.getByTestId('LoadReportCard-DiagnosticsSummary')).toHaveText(summaries[0])
      const toggle = card.getByRole('button', {name: 'Details'})
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await toggle.click()
      const details = card.getByRole('list', {name: 'Warnings and errors'})
      await expect(details).toBeVisible()
      await expect(details).toContainText('warning: e2e: a warning logged during the load (#2550)')
      if (SHOTS) {
        await card.screenshot({path: `${SHOTS}/report-details-desktop.png`})
      }
    })
  }
})
