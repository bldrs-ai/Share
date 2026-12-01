import {Page, expect, test} from '@playwright/test'
import {SAME_FRAME_TOLERANCE, frameDifference} from '../../tests/e2e/canvasFrame'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {captureGlbLogs, waitForGlbLog} from '../../tests/e2e/glbLogs'
import {captureRenderedFrame, clearOpfs, homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * The Display menu's Grid switch (view-140, Share#2421): the model's IfcGrid
 * axes, read from the engine on demand (conway's `GetGridAxes`) and drawn as
 * lines beside the model (viewer/display/gridMode.js), off by default, and
 * carried in the link as `#d:grid=1`.
 *
 * Asserted against the scene and the screen, per `residencySlider.spec.ts`:
 * the overlay's segments are read off the scene the renderer draws, and the
 * frame must change when the grid turns on and come back when it turns off.
 *
 * Model: `grid-axes.ifc`, a 1 m proxy box and an IfcGrid of three two-point
 * polyline axes around it (A, B and 1), with no placement of its own.
 */

const MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/grid-axes.ifc'
const TEST_TIMEOUT_MS = 120_000
const CACHE_TIMEOUT_MS = 30_000
// Three two-point axes: three segments, six points.
const GRID_POINTS = 6


/**
 * @param page Playwright page
 * @return the grid overlay's point count, or null when none is in the scene
 */
function gridPointsInScene(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const store = (window as any).store
    const scene = store?.getState().viewer?.context?.getScene?.()
    const overlay = scene?.children?.find((child: any) => child.userData?.isGridOverlay === true)
    return overlay ? overlay.geometry.attributes.position.count : null
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * @param page Playwright page
 * @return the page's `#d:` token, or null
 */
function displayToken(page: Page): Promise<string | null> {
  return page.evaluate(() =>
    window.location.hash.substring(1).split(';').find((set) => set.startsWith('d:')) ?? null)
}


describeMobileAndDesktop('Display menu: grid', () => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    // A fresh parse, not a GLB cache hit: only a parse keeps the engine the
    // grid is read from. Each test's context has its own OPFS already; this
    // is the insurance Properties.cacheHit.spec.ts describes.
    await clearOpfs(page)
    await setupVirtualPathIntercept(page, MODEL, '')
  })

  test('turns the model\'s grid on and off, on screen and in the link', async ({page}) => {
    await page.goto(MODEL)
    await waitForModelReady(page)
    expect(await gridPointsInScene(page)).toBeNull()
    const before = await captureRenderedFrame(page)

    await page.getByTestId('control-button-residency').click()
    const toggle = page.getByTestId('grid-toggle').locator('input')
    await expect(toggle).not.toBeChecked()
    await toggle.check()
    await page.keyboard.press('Escape')
    await expect.poll(() => gridPointsInScene(page)).toBe(GRID_POINTS)
    await expect.poll(() => displayToken(page)).toBe('d:grid=1')
    expect(frameDifference(before, await captureRenderedFrame(page))).toBeGreaterThan(SAME_FRAME_TOLERANCE)

    await page.getByTestId('control-button-residency').click()
    await expect(toggle).toBeChecked()
    await toggle.uncheck()
    await page.keyboard.press('Escape')
    await expect.poll(() => gridPointsInScene(page)).toBeNull()
    await expect.poll(() => displayToken(page)).toBeNull()
    expect(frameDifference(before, await captureRenderedFrame(page))).toBeLessThanOrEqual(SAME_FRAME_TOLERANCE)
  })

  test('a #d:grid=1 link opens with the grid drawn and the switch on', async ({page}) => {
    await page.goto(`${MODEL}#d:grid=1`)
    await waitForModelReady(page)
    await expect.poll(() => gridPointsInScene(page)).toBe(GRID_POINTS)
    await page.getByTestId('control-button-residency').click()
    await expect(page.getByTestId('grid-toggle').locator('input')).toBeChecked()
    // Opening it isn't a change of the user's: the token stays as given.
    await page.keyboard.press('Escape')
    expect(await displayToken(page)).toBe('d:grid=1')
  })

  // The decision for a GLB cache hit (gridMode.js header): the artifact
  // carries no grid and the engine is gone, so there is no switch, and a
  // link's term draws nothing rather than failing.
  test('a GLB cache hit offers no grid switch', async ({page}) => {
    const glbLogs = captureGlbLogs(page)
    await page.goto(`${MODEL}?feature=glbVerbose`)
    await waitForModelReady(page)
    await waitForGlbLog(glbLogs, 'writer: wrote', CACHE_TIMEOUT_MS)

    await page.goto(`${MODEL}?feature=glbVerbose#d:grid=1`)
    await waitForModelReady(page)
    await waitForGlbLog(glbLogs, 'cache HIT', CACHE_TIMEOUT_MS)
    await page.getByTestId('control-button-residency').click()
    // The menu is open (the residency section is there), and has no Grid.
    await expect(page.getByTestId('residency-slider')).toBeVisible()
    await expect(page.getByTestId('grid-toggle')).toHaveCount(0)
    expect(await gridPointsInScene(page)).toBeNull()
  })
})
