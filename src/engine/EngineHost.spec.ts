import {expect, Page, test, Worker} from '@playwright/test'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept} from '../tests/e2e/models'
import {
  BOX_LINK,
  BOX_PATH,
  HOME_PATH,
  WALL_LINK,
  WALL_PATH,
  isSameDocument,
  markDocument,
  openFromSearchBar,
  rememberShownModel,
  waitForModelOtherThan,
  waitForModelSettled,
} from '../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../tests/e2e/utils'


/**
 * The engine host owns every engine (open-t200 slice 1b, #2320;
 * design/tracks/open-t200/layering.md §4.2). Read through the test build's
 * `window.__bldrsEngineHost.snapshot()` (BaseRoutes.jsx): one row per lease
 * whose engine is up. At cap 1 a model page holds one `worker` lease, its
 * session's, beside the viewer build's idle `mainThread` lease
 * (Containers/viewer.js#initViewer), and Playwright's `worker` events count
 * the engine workers that really run.
 *
 *   - A → B → C in-app: after each open exactly one `worker` lease and one
 *     live engine worker, and A's and B's models collected. Before 1b the
 *     left model's engine was closed by the viewer's dispose; now the left
 *     session releases its lease when it closes.
 *   - A theme toggle after a finished load re-creates the viewer and reloads
 *     the model into the SAME session (CadView's theme listener): the first
 *     run's engine worker closes, and one worker and one `worker` lease are
 *     left, with the model drawn again. Without `ModelSession#beginLoad`'s
 *     release the snapshot shows two: nothing else frees that engine now that
 *     the viewer owns none.
 */
const ENGINE_WORKER_SUFFIX = '/Engine.worker.js'
// Three model loads, the GLB writer after each.
const THREE_LOADS_TIMEOUT_MS = 150_000
const WORKER_CLOSE_TIMEOUT_MS = 10_000
const GC_ROUNDS = 5
const GC_PAUSE_MS = 100


type EngineWorker = {closed: boolean}
type LeaseRow = {owner: unknown, kind: string, state: string}


/**
 * Record every engine worker the page starts, and whether it has closed.
 *
 * @param page
 * @return the list, kept current
 */
function watchEngineWorkers(page: Page): EngineWorker[] {
  const workers: EngineWorker[] = []
  page.on('worker', (worker: Worker) => {
    if (!worker.url().endsWith(ENGINE_WORKER_SUFFIX)) {
      return
    }
    const entry = {closed: false}
    workers.push(entry)
    worker.on('close', () => {
      entry.closed = true
    })
  })
  return workers
}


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
 * one live engine worker, the view build's idle lease beside it.
 *
 * @param page
 * @param workers from watchEngineWorkers
 */
async function expectOneLiveEngine(page: Page, workers: EngineWorker[]) {
  await expect.poll(() => leaseKinds(page), {
    message: 'one worker lease, beside the viewer build\'s main-thread one', timeout: WORKER_CLOSE_TIMEOUT_MS,
  }).toEqual(['mainThread', 'worker'])
  await expect.poll(() => workers.filter((w) => !w.closed).length, {
    message: 'exactly one engine worker runs', timeout: WORKER_CLOSE_TIMEOUT_MS,
  }).toBe(1)
}


/**
 * Hold the shown model weakly as `window.__leftModels[name]`.
 *
 * @param page
 * @param name
 */
async function rememberModelWeakly(page: Page, name: string) {
  await page.evaluate((key) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any
    w.__leftModels = w.__leftModels ?? {}
    w.__leftModels[key] = new w.WeakRef(w.store.getState().model)
  }, name)
}


/**
 * Force GCs until every model rememberModelWeakly held is cleared, or
 * GC_ROUNDS pass.
 *
 * @param page
 * @return the names of the ones still reachable
 */
async function stillReachableAfterGc(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Runtime.enable')
  await cdp.send('Runtime.discardConsoleEntries')
  let held: string[] = []
  for (let i = 0; i < GC_ROUNDS; i++) {
    await cdp.send('HeapProfiler.collectGarbage')
    await page.waitForTimeout(GC_PAUSE_MS)
    held = await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const refs = (window as any).__leftModels as Record<string, {deref: () => unknown}>
      return Object.keys(refs).filter((name) => refs[name].deref() !== undefined)
    })
    if (held.length === 0) {
      break
    }
  }
  await cdp.detach()
  return held
}


/**
 * Remove every `.glb` artifact from OPFS, so the theme toggle's reload parses
 * again rather than opening the first run's artifact with no engine at all (as
 * engineSidecar.spec.ts#dropGlbArtifact does).
 *
 * @param page
 * @return how many it removed
 */
function dropGlbArtifacts(page: Page): Promise<number> {
  return page.evaluate(async () => {
    let removed = 0
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walk = async (dir: any) => {
      const names: string[] = []
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === 'directory') {
          await walk(handle)
        } else if (name.includes('.glb')) {
          names.push(name)
        }
      }
      for (const name of names) {
        await dir.removeEntry(name)
        removed++
      }
    }
    await walk(await navigator.storage.getDirectory())
    return removed
  })
}


/**
 * Switch day ↔ night from the profile menu, which re-creates the viewer and
 * reloads the model into it (as openPerOpen.spec.ts does).
 *
 * @param page
 */
async function toggleTheme(page: Page) {
  await page.getByTestId('control-button-profile').click()
  const night = page.getByTestId('control-button-profile-menu-item-theme-night')
  const isNight = (await night.getAttribute('aria-checked')) === 'true'
  await (isNight ? page.getByTestId('control-button-profile-menu-item-theme-day') : night).click()
  await page.keyboard.press('Escape')
}


describeMobileAndDesktop('open-t200 1b: the engine host owns every engine', () => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(THREE_LOADS_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    await setupVirtualPathIntercept(page, WALL_PATH, '')
  })

  test('A → B → C in-app: one worker lease and one live engine worker after each open, the left models collected',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await page.goto(HOME_PATH, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await expectOneLiveEngine(page, workers)
      await rememberShownModel(page, 'A')
      await rememberModelWeakly(page, 'A')
      await markDocument(page)

      await openFromSearchBar(page, BOX_LINK, BOX_PATH)
      await waitForModelOtherThan(page, 'A')
      await waitForModelSettled(page)
      await expectOneLiveEngine(page, workers)
      await rememberShownModel(page, 'B')
      await rememberModelWeakly(page, 'B')

      await openFromSearchBar(page, WALL_LINK, WALL_PATH)
      await waitForModelOtherThan(page, 'B')
      await waitForModelSettled(page)
      await expectOneLiveEngine(page, workers)

      expect(await isSameDocument(page), 'the switches must not load a page').toBe(true)
      expect(workers.length, 'each model started an engine worker of its own').toBe(3)
      expect(await stillReachableAfterGc(page), 'A\'s and B\'s models must be garbage-collected').toEqual([])
    })

  test('a theme toggle after a finished load leaves one worker and one worker lease, and the model drawn again',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await page.goto(HOME_PATH, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await expectOneLiveEngine(page, workers)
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
      await expectOneLiveEngine(page, workers)
      const rows = await leases(page)
      expect(rows.find((row) => row.kind === 'worker')?.owner, 'the same session holds it').toBe(firstOwner)
      expect(await page.evaluate(() =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).store.getState().model?.engine?.kind ?? null), 'the model is drawn again, on its worker').toBe('worker')
    })
})
