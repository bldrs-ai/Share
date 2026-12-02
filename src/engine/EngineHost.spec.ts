import {expect, Page, test} from '@playwright/test'
import {EngineWorker, watchEngineWorkers} from '../tests/e2e/engineWorker'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept} from '../tests/e2e/models'
import {
  BOX_LINK,
  BOX_PATH,
  HOME_PATH,
  WALL_LINK,
  WALL_PATH,
  dropGlbArtifacts,
  isSameDocument,
  markDocument,
  openFromSearchBar,
  modelsStillReachableAfterGc,
  rememberModelWeakly,
  rememberShownModel,
  toggleTheme,
  waitForModelOtherThan,
  waitForModelSettled,
} from '../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../tests/e2e/utils'


/**
 * The engine host owns every engine (open-t200 slice 1b, #2320;
 * design/tracks/open-t200/layering.md §4.2). Read through the test build's
 * `window.__bldrsEngineHost.snapshot()` (BaseRoutes.jsx): one row per lease
 * whose engine is up. At cap 1 a model page holds one `worker` lease, its
 * session's; with a viewer per open (`?feature=disableSingleViewer` since
 * open-t200 slice 2e) the viewer build's idle `mainThread` lease is beside it
 * (Containers/viewer.js#initViewer), and with one viewer for the page there
 * is none. Playwright's `worker` events count the engine workers that really
 * run.
 *
 *   - A → B → C in-app: after each open exactly one `worker` lease and one
 *     live engine worker, and A's and B's models collected. Before 1b the
 *     left model's engine was closed by the viewer's dispose; now the left
 *     session releases its lease when it closes.
 *   - A theme toggle after a finished load, under the kill switch, re-creates
 *     the viewer and reloads the model into the SAME session (CadView's theme
 *     listener; one viewer sets the theme in place, themeInPlace.spec.ts,
 *     and its context-loss rebuild takes this path): the first
 *     run's engine worker closes, and one worker and one `worker` lease are
 *     left, with the model drawn again. Without `ModelSession#beginLoad`'s
 *     release the snapshot shows two: nothing else frees that engine now that
 *     the viewer owns none.
 */
// Three model loads, the GLB writer after each.
const THREE_LOADS_TIMEOUT_MS = 150_000
const WORKER_CLOSE_TIMEOUT_MS = 10_000


type LeaseRow = {owner: unknown, kind: string, state: string}


/**
 * @param page
 * @return the host's live leases
 */
function leases(page: Page): Promise<LeaseRow[]> {
  return page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__bldrsEngineHost.snapshot())
}


/**
 * @param page
 * @return the kinds of the live leases, sorted
 */
async function leaseKinds(page: Page): Promise<string[]> {
  return (await leases(page)).map((row) => row.kind).sort()
}


/**
 * The shown model is A, B, … and its engine settles to one worker lease and
 * one live engine worker, with a viewer per open the viewer build's idle
 * lease beside it.
 *
 * @param page
 * @param workers from watchEngineWorkers
 * @param isViewerPerOpen whether the page builds a viewer per open
 */
async function expectOneLiveEngine(page: Page, workers: EngineWorker[], isViewerPerOpen: boolean) {
  await expect.poll(() => leaseKinds(page), {
    message: isViewerPerOpen ? 'one worker lease, beside the viewer build\'s main-thread one' :
      'one worker lease, and no idle main-thread engine', timeout: WORKER_CLOSE_TIMEOUT_MS,
  }).toEqual(isViewerPerOpen ? ['mainThread', 'worker'] : ['worker'])
  await expect.poll(() => workers.filter((w) => !w.closed).length, {
    message: 'exactly one engine worker runs', timeout: WORKER_CLOSE_TIMEOUT_MS,
  }).toBe(1)
}


describeMobileAndDesktop('open-t200 1b: the engine host owns every engine', () => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(THREE_LOADS_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    await setupVirtualPathIntercept(page, WALL_PATH, '')
  })

  for (const query of ['', '?feature=disableSingleViewer']) {
    const isViewerPerOpen = query !== ''
    test(`A → B → C in-app: one worker lease and one live engine worker after each open, the left models collected${
      isViewerPerOpen ? ' (a viewer per open)' : ''}`, async ({page}) => {
      const workers = watchEngineWorkers(page)
      await page.goto(`${HOME_PATH}${query}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await expectOneLiveEngine(page, workers, isViewerPerOpen)
      await rememberShownModel(page, 'A')
      await rememberModelWeakly(page, 'A')
      await markDocument(page)

      await openFromSearchBar(page, BOX_LINK, BOX_PATH)
      await waitForModelOtherThan(page, 'A')
      await waitForModelSettled(page)
      await expectOneLiveEngine(page, workers, isViewerPerOpen)
      await rememberShownModel(page, 'B')
      await rememberModelWeakly(page, 'B')

      await openFromSearchBar(page, WALL_LINK, WALL_PATH)
      await waitForModelOtherThan(page, 'B')
      await waitForModelSettled(page)
      await expectOneLiveEngine(page, workers, isViewerPerOpen)

      expect(await isSameDocument(page), 'the switches must not load a page').toBe(true)
      expect(workers.length, 'each model started an engine worker of its own').toBe(3)
      expect(await modelsStillReachableAfterGc(page), 'A\'s and B\'s models must be garbage-collected').toEqual([])
    })
  }

  test('a theme toggle after a finished load leaves one worker and one worker lease, and the model drawn again (disableSingleViewer)',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await page.goto(`${HOME_PATH}?feature=disableSingleViewer`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await expectOneLiveEngine(page, workers, true)
      await rememberShownModel(page, 'first run')
      const firstOwner = (await leases(page)).find((row) => row.kind === 'worker')?.owner
      expect(await dropGlbArtifacts(page), 'the first run cached its artifact').toBeGreaterThan(0)

      await toggleTheme(page)
      // The same model, reloaded into the same session: a new model object.
      await waitForModelOtherThan(page, 'first run')
      await waitForModelSettled(page)

      await expect.poll(() => workers[0]?.closed, {
        message: 'the first run\'s engine worker must close', timeout: WORKER_CLOSE_TIMEOUT_MS,
      }).toBe(true)
      expect(workers.length, 'the reload started one engine worker').toBe(2)
      await expectOneLiveEngine(page, workers, true)
      const rows = await leases(page)
      expect(rows.find((row) => row.kind === 'worker')?.owner, 'the same session holds it').toBe(firstOwner)
      expect(await page.evaluate(() =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).store.getState().model?.engine?.kind ?? null), 'the model is drawn again, on its worker').toBe('worker')
    })
})
