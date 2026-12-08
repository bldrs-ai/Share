import {Page, expect, test} from '@playwright/test'
import {CanvasFrame} from '../../tests/e2e/canvasFrame'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {captureGlbLogs, waitForGlbLog} from '../../tests/e2e/glbLogs'
import {captureRenderedFrame, clearOpfs, homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * The Display menu's Grid switch (view-140, Share#2421): the model's IfcGrid
 * axes, read from the engine on demand (conway's `GetGridAxes`) and drawn as
 * lines beside the model (viewer/display/gridMode.js), off by default since
 * #2535, and carried in the link as `#d:grid=1` once the user turns it on.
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
 * Cells whose colour moved at all between two frames. Not
 * `canvasFrame.ts#frameDifference`: its 16-level cell threshold is sized for
 * a model shown or hidden, and a one-pixel grid line moves a cell's mean by
 * less than that. Re-rendering one scene from one camera is exact, so any
 * change here is a real one.
 *
 * @param a a captured frame
 * @param b another, of the same canvas
 * @return how many cells differ in some channel by more than 1
 */
function changedCells(a: CanvasFrame, b: CanvasFrame): number {
  let changed = 0
  for (let cell = 0; cell < a.cols * a.rows; cell++) {
    for (let channel = 0; channel < 3; channel++) {
      if (Math.abs(a.rgb[(cell * 3) + channel] - b.rgb[(cell * 3) + channel]) > 1) {
        changed++
        break
      }
    }
  }
  return changed
}


/**
 * Open the Display menu, close it again with Escape, and park the pointer
 * back on the menu's button. The switch sits over the canvas, so with the
 * menu gone the pointer left on it is over the model and hovers whatever is
 * there, which tints the frame; the button is a control, and a pointer on a
 * control hovers nothing (viewer/hoverPick.js, "Off when the pointer leaves
 * the canvas"; Share#2425). Every frame compared below is taken from there.
 *
 * @param page Playwright page
 * @param inside what to do with it open
 */
async function withDisplayMenu(page: Page, inside: () => Promise<void> = () => Promise.resolve()) {
  const button = page.getByTestId('control-button-residency')
  await button.click()
  await inside()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('grid-toggle')).toBeHidden()
  await button.hover()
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

  test('opens with the grid off, and turns it on and off again, on screen and in the link', async ({page}) => {
    await page.goto(MODEL)
    await waitForModelReady(page)
    // Off by default (#2535): nothing drawn, nothing in the link.
    expect(await gridPointsInScene(page)).toBeNull()
    expect(await displayToken(page)).toBeNull()

    const toggle = page.getByTestId('grid-toggle').locator('input')
    // The baseline after one open and close of the menu, so every capture
    // below is taken as this one is: the menu closed, the pointer parked on
    // its button (withDisplayMenu).
    await withDisplayMenu(page, async () => {
      await expect(toggle).toBeEnabled()
      await expect(toggle).not.toBeChecked()
    })
    const withoutGrid = await captureRenderedFrame(page)

    await withDisplayMenu(page, () => toggle.check())
    await expect.poll(() => gridPointsInScene(page)).toBe(GRID_POINTS)
    await expect.poll(() => displayToken(page)).toBe('d:grid=1')
    // The lines are on the screen.
    expect(changedCells(withoutGrid, await captureRenderedFrame(page))).toBeGreaterThan(0)

    await withDisplayMenu(page, () => toggle.uncheck())
    await expect.poll(() => gridPointsInScene(page)).toBeNull()
    await expect.poll(() => displayToken(page)).toBeNull()
    // And back: the frame is the one without the grid, exactly.
    expect(changedCells(withoutGrid, await captureRenderedFrame(page))).toBe(0)
  })

  test('a #d:grid=0 link opens with the grid off and the switch off', async ({page}) => {
    await page.goto(`${MODEL}#d:grid=0`)
    await waitForModelReady(page)
    await page.getByTestId('control-button-residency').click()
    await expect(page.getByTestId('grid-toggle').locator('input')).not.toBeChecked()
    expect(await gridPointsInScene(page)).toBeNull()
    // Opening it isn't a change of the user's: the token stays as given.
    await page.keyboard.press('Escape')
    expect(await displayToken(page)).toBe('d:grid=0')
  })

  // Its own test, so it is a fresh parse: a second load in one context is a
  // GLB cache hit, which offers no grid (the test below).
  test('a grid=1 link opens with the grid', async ({page}) => {
    await page.goto(`${MODEL}#d:grid=1`)
    await waitForModelReady(page)
    await expect.poll(() => gridPointsInScene(page)).toBe(GRID_POINTS)
  })

  // The decision for a GLB cache hit (gridMode.js header): the artifact
  // carries no grid and the engine is gone, so there is no switch and nothing
  // is drawn (#2426 is the follow-up).
  test('a GLB cache hit offers no grid switch', async ({page}) => {
    const glbLogs = captureGlbLogs(page)
    await page.goto(`${MODEL}?feature=glbVerbose`)
    await waitForModelReady(page)
    await waitForGlbLog(glbLogs, 'writer: wrote', CACHE_TIMEOUT_MS)

    // Through a blank page, so the same URL loads again.
    await page.goto('about:blank')
    await page.goto(`${MODEL}?feature=glbVerbose`)
    await waitForModelReady(page)
    await waitForGlbLog(glbLogs, 'cache HIT', CACHE_TIMEOUT_MS)
    await page.getByTestId('control-button-residency').click()
    // The menu is open (the residency section is there), and has no Grid.
    await expect(page.getByTestId('residency-slider')).toBeVisible()
    await expect(page.getByTestId('grid-toggle')).toHaveCount(0)
    expect(await gridPointsInScene(page)).toBeNull()
  })
})
