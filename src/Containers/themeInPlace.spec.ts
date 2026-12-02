/* eslint-disable no-magic-numbers */
// Page-context reads of the app's dev handles (`window.store`), untyped in the
// test's TypeScript, as background.spec.ts does.
/* eslint-disable @typescript-eslint/no-explicit-any */
import {expect, Page, test} from '@playwright/test'
import {watchEngineWorkers} from '../tests/e2e/engineWorker'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {withLook} from '../tests/e2e/look'
import {setupVirtualPathIntercept, waitForModelReady} from '../tests/e2e/models'
import {
  BOX_PATH,
  dropGlbArtifacts,
  holdLoadAtIndex,
  rememberShownModel,
  toggleTheme,
  waitForHeldLoad,
  waitForModelOtherThan,
  waitForModelSettled,
} from '../tests/e2e/modelSwitch'
import {captureRenderedFrame, homepageSetup, setIsReturningUser} from '../tests/e2e/utils'


/**
 * A theme change sets the background in place and keeps the look (open-t200 slice
 * 2c, #2325; design/tracks/open-t200/layering.md §7 "2c–2e", engine-worker.md
 * §5.2a "Its slices"), with one viewer for the page, on by default since
 * slice 2e: CadView's theme listener sets the theme's colours on the live viewer
 * (Containers/viewerTheme.js#applyThemeInPlace) instead of building a viewer
 * and reloading the model into it.
 *
 *   - After a finished load: the canvas element, the viewer and the model
 *     are the same objects, no engine worker closes or starts, no "Opening
 *     model" line shows, the clear colour is the new theme's (read off the
 *     drawing buffer at a corner the model never reaches), and the look is
 *     kept: its environment map, post processor and named look.
 *   - Under the kill switch (`?feature=disableSingleViewer`), the same toggle
 *     rebuilds the viewer and reloads the model, as before 2c: a new canvas
 *     and viewer, the first run's worker closed, an "Opening model" line.
 *     That leg keeps the rollback path covered, and is also what shows the
 *     detectors above can see a rebuild.
 *   - Mid-load, held at its index: the load goes on into the same viewer and
 *     finishes there on its one worker, with and without the in-app switch.
 *     With a viewer per theme change and the switch's kill switch
 *     (`disableSpaModelNav`), the load streams on into the disposed viewer
 *     and fails in `placeModelInScene` (recorded on #2315); one viewer
 *     removes that path.
 *
 * The model is a hosted test-models fixture, not the homepage demo, whose
 * load has no snackbar line to look for. Its GLB artifact is dropped after
 * the first load, so a reload would parse again (an "Opening model" line and
 * an engine worker) rather than open the artifact quietly with neither.
 */
const LOADS_TIMEOUT_MS = 90_000
const WORKER_CLOSE_TIMEOUT_MS = 10_000
// One capture waits for two matching frames (utils.ts#captureRenderedFrame,
// up to 20 s), and on a loaded runner with the look on, one alone can outlast
// expect.poll's 5 s default: the full local pass failed that way once.
const BACKGROUND_TIMEOUT_MS = 30_000
const DAY_BACKGROUND = [255, 255, 255]
const NIGHT_BACKGROUND = [0, 0, 0]


/**
 * Hold on to what a rebuild would replace, and start recording any "Opening
 * model" line from here on (the live line, `currentLoadLine`, which each
 * stage of a load sets).
 *
 * @param page
 */
async function rememberViewer(page: Page) {
  await page.evaluate(() => {
    const w = window as any
    const viewer = w.store.getState().viewer
    w.__beforeTheme = {
      viewer,
      canvas: viewer.context.getDomElement(),
      environment: viewer.context.getScene().environment,
      postProcessor: viewer.postProcessor,
      look: viewer._currentLook,
    }
    w.__openingLines = []
    w.store.subscribe((state: any) => {
      const line = String(state.currentLoadLine ?? '')
      if (line.includes('Opening model')) {
        w.__openingLines.push(line)
      }
    })
  })
}


/** What of the viewer is the same as when {@link rememberViewer} ran. */
type ViewerState = {
  isSameViewer: boolean,
  isSameCanvas: boolean,
  isOldCanvasOnPage: boolean,
  isSameEnvironment: boolean,
  isSamePostProcessor: boolean,
  isSameLook: boolean,
  openingLines: string[],
}


/**
 * @param page
 * @return the viewer now, against the one remembered
 */
function viewerState(page: Page): Promise<ViewerState> {
  return page.evaluate(() => {
    const w = window as any
    const before = w.__beforeTheme
    const viewer = w.store.getState().viewer
    return {
      isSameViewer: viewer === before.viewer,
      isSameCanvas: viewer.context.getDomElement() === before.canvas,
      isOldCanvasOnPage: before.canvas.isConnected === true,
      isSameEnvironment: viewer.context.getScene().environment === before.environment,
      isSamePostProcessor: viewer.postProcessor === before.postProcessor,
      isSameLook: viewer._currentLook === before.look,
      openingLines: [...w.__openingLines],
    }
  })
}


/**
 * Wait until the drawing buffer's corner shows `rgb`.
 *
 * @param page
 * @param rgb
 */
async function expectBackground(page: Page, rgb: number[]) {
  await expect.poll(async () => (await captureRenderedFrame(page)).rgb.slice(0, 3), {
    message: 'the clear colour is the theme\'s', timeout: BACKGROUND_TIMEOUT_MS,
  }).toEqual(rgb)
}


describeMobileAndDesktop('open-t200 2c: a theme change sets the background in place and keeps the look', () => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(LOADS_TIMEOUT_MS)
    await withLook(page)
    await homepageSetup(page)
    await setIsReturningUser(context)
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
  })

  test('by default, a toggle after a finished load keeps the canvas, the viewer, the model, ' +
    'its engine worker and the look, and shows the new clear colour', async ({page}) => {
    const workers = watchEngineWorkers(page)
    await page.goto(BOX_PATH, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    expect(await dropGlbArtifacts(page), 'the first run cached its artifact').toBeGreaterThan(0)
    await expectBackground(page, DAY_BACKGROUND)
    await rememberViewer(page)
    await rememberShownModel(page, 'before-theme')

    await toggleTheme(page)
    await expectBackground(page, NIGHT_BACKGROUND)

    const state = await viewerState(page)
    expect(state.isSameViewer, 'the same viewer').toBe(true)
    expect(state.isSameCanvas, 'the same canvas element').toBe(true)
    expect(state.isOldCanvasOnPage, 'still on the page').toBe(true)
    expect(state.isSameEnvironment, 'the look\'s environment map is kept').toBe(true)
    expect(state.isSamePostProcessor, 'and its post processor (tone map, AO)').toBe(true)
    expect(state.isSameLook, 'and the named look').toBe(true)
    expect(state.openingLines, 'no "Opening model" line: the model is not reloaded').toEqual([])
    expect(await page.evaluate(() => {
      const w = window as any
      return w.store.getState().model === w.__shownModels['before-theme'].deref()
    }), 'the same model object').toBe(true)
    expect(workers.length, 'no engine worker started').toBe(1)
    expect(workers[0].closed, 'and none closed').toBe(false)
  })

  test('with ?feature=disableSingleViewer, the same toggle rebuilds the viewer and reloads the model', async ({page}) => {
    const workers = watchEngineWorkers(page)
    await page.goto(`${BOX_PATH}?feature=disableSingleViewer`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    expect(await dropGlbArtifacts(page), 'the first run cached its artifact').toBeGreaterThan(0)
    await rememberViewer(page)
    await rememberShownModel(page, 'before-theme')

    await toggleTheme(page)
    await waitForModelOtherThan(page, 'before-theme')
    await waitForModelSettled(page)
    await expectBackground(page, NIGHT_BACKGROUND)

    const state = await viewerState(page)
    expect(state.isSameViewer, 'a new viewer').toBe(false)
    expect(state.isSameCanvas, 'a new canvas element').toBe(false)
    expect(state.isOldCanvasOnPage, 'the old one gone').toBe(false)
    expect(state.openingLines.length, 'the model parsed again').toBeGreaterThan(0)
    await expect.poll(() => workers[0]?.closed, {
      message: 'the first run\'s engine worker closes', timeout: WORKER_CLOSE_TIMEOUT_MS,
    }).toBe(true)
    expect(workers.length, 'the reload started one of its own').toBe(2)
  })

  for (const search of ['', '?feature=disableSpaModelNav']) {
    const when = search ? `with ${search}` : 'by default'
    test(`${when}, a toggle mid-load lets the load finish into the same viewer on its one worker`,
      async ({page}) => {
        await holdLoadAtIndex(page, 1)
        const workers = watchEngineWorkers(page)
        await page.goto(`${BOX_PATH}${search}`, {waitUntil: 'domcontentloaded'})
        await waitForHeldLoad(page)
        await rememberViewer(page)

        await toggleTheme(page)
        await page.evaluate(() => (window as any).__bldrsTestReleaseHeldPump())
        await waitForModelReady(page, LOADS_TIMEOUT_MS)
        // Past the deferred BVH builds and the GLB writer, whose frames keep
        // a capture from finding two that match.
        await waitForModelSettled(page)
        await expectBackground(page, NIGHT_BACKGROUND)

        const state = await viewerState(page)
        expect(state.isSameViewer, 'the same viewer').toBe(true)
        expect(state.isSameCanvas, 'the same canvas element').toBe(true)
        expect(workers.length, 'the load was not started again').toBe(1)
        expect(workers[0].closed, 'its engine worker was not closed').toBe(false)
        expect(await page.evaluate(() => (window as any).store.getState().alert), 'no alert').toBeNull()
      })
  }
})
