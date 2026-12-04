import {Page, expect} from '@playwright/test'
import {SEARCH_BAR_PLACEHOLDER_TEXT} from '../../Components/Search/component'
import {waitForModelReady} from './models'


/**
 * Helpers for specs that switch models in one page (open-205, #2011): the
 * in-app switch (on by default since step F, `?feature=disableSpaModelNav`
 * its kill switch) and the memory checks on what a switch frees.
 *
 * The second model is a hosted test-models fixture, served end to end by
 * MSW and the test server (models.ts#setupVirtualPathIntercept), opened by
 * typing its GitHub link into the search bar: SearchBar.jsx#onSubmit opens a
 * link through `navigateToModel`, so it is in-app by default and a page
 * load with the kill switch.
 */
export const HOME_PATH = '/share/v/p/index.ifc'
export const BOX_PATH = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/box.ifc'
export const BOX_LINK = 'https://github.com/bldrs-ai/test-models/main/ifc/misc/box.ifc'
// A third hosted fixture, for A → B → C.
export const WALL_PATH = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/cut-plane-pick.ifc'
export const WALL_LINK = 'https://github.com/bldrs-ai/test-models/main/ifc/misc/cut-plane-pick.ifc'
// Long enough for a fixture-sized model on a loaded CI shard, as
// waitForModelReady's own default is for one load.
const SWITCH_TIMEOUT_MS = 30_000
// Forced GCs before giving up on a WeakRef. One usually does it; a few cover
// what a GC finalizes only on the next (V8 clears a WeakRef only after the
// task that last dereferenced it).
const GC_ROUNDS = 5
const GC_PAUSE_MS = 100
const WRITER_IDLE_TIMEOUT_MS = 30_000


/**
 * Wait until the shown model is ready and its idle GLB writer has settled.
 * The writer's closure holds the model and the viewer until it has run
 * (Loader.js), so a model counts as finished only after it.
 *
 * @param page
 */
export async function waitForModelSettled(page: Page) {
  await waitForModelReady(page, SWITCH_TIMEOUT_MS)
  await expect.poll(() => page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).store.getState().isCacheWriteInFlight), {timeout: WRITER_IDLE_TIMEOUT_MS}).toBe(false)
}


/**
 * Remember the shown model, weakly, as `name`, so a later check can tell
 * another model from it without the spec itself keeping it alive.
 *
 * @param page
 * @param name
 */
export async function rememberShownModel(page: Page, name: string) {
  await page.evaluate((key) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any
    w.__shownModels = w.__shownModels ?? {}
    // The repo's TS lib predates WeakRef; the browser has it.
    w.__shownModels[key] = new w.WeakRef(w.store.getState().model)
  }, name)
}


/**
 * Wait until a model other than the one remembered as `name` is ready.
 * `data-model-ready` alone can't say so: it is still true from the old model
 * for a moment after the route changes.
 *
 * @param page
 * @param name
 */
export async function waitForModelOtherThan(page: Page, name: string) {
  await expect.poll(() => page.evaluate((key) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any
    if (w.__shownModels?.[key] === undefined) {
      // Set in this document by rememberShownModel: gone means a page load.
      throw new Error(`no model remembered as ${key}: the page was loaded again`)
    }
    const {model, isModelReady} = w.store.getState()
    return Boolean(model) && isModelReady === true && model !== w.__shownModels[key].deref()
  }, name), {timeout: SWITCH_TIMEOUT_MS}).toBe(true)
  await waitForModelSettled(page)
}


/**
 * Open box.ifc by typing its GitHub link into the search bar.
 *
 * @param page
 */
export async function openBoxFromSearchBar(page: Page) {
  await openFromSearchBar(page, BOX_LINK, BOX_PATH)
}


/**
 * Open a hosted test-models fixture by typing its GitHub link into the
 * search bar, and wait for the route to change to it.
 *
 * @param page
 * @param link the fixture's github.com link
 * @param sharePath the share path it opens at
 * @return the URL (no origin) of the entry the open left, as a Back finds it:
 *   the page's just before Enter, less the search panel's `s:` set. The open
 *   closes the panel, so a Back to that entry finds it closed, and
 *   useHashState drops the token in place.
 */
export async function openFromSearchBar(page: Page, link: string, sharePath: string): Promise<string> {
  // The search control, or under `?feature=workspace` the TopBar's
  // (Containers/TopBar.jsx), which opens the same SearchBar.
  await page.getByTestId('control-button-search').or(page.getByTestId('topbar-search-open')).first().click()
  const searchInput = page.getByPlaceholder(SEARCH_BAR_PLACEHOLDER_TEXT)
  await searchInput.fill(link)
  const left = new URL(page.url())
  await searchInput.press('Enter')
  await expect(page).toHaveURL(new RegExp(sharePath))
  const sets = left.hash.substring(1).split(';').filter((set) => set !== '' && set !== 's:' && !set.startsWith('s:'))
  return `${left.pathname}${left.search}${sets.length > 0 ? `#${sets.join(';')}` : ''}`
}


/**
 * Mark this document, so `isSameDocument` can later tell an in-app switch
 * from a page load: the marker lives on `window`, which a page load replaces.
 *
 * @param page
 */
export async function markDocument(page: Page) {
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__sameDocument = true
  })
}


/**
 * @param page
 * @return whether the document `markDocument` marked is still the page's
 */
export function isSameDocument(page: Page): Promise<boolean> {
  return page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__sameDocument === true)
}


/**
 * Hold the `nth` load's geometry pump (1 = the page's first) at its index
 * until the test lets it go (`window.__bldrsTestReleaseHeldPump`); every
 * other load passes straight through. The conway loaders await
 * `__bldrsTestHoldGeometryPump` between the deferred open and the first
 * batch, in the worker load too, whose engine then starts paused
 * (engine/engineModelLoad.js). Call before `page.goto`.
 *
 * @param page
 * @param nth
 */
export async function holdLoadAtIndex(page: Page, nth: number) {
  await page.addInitScript((heldLoad) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any
    let loads = 0
    w.__bldrsTestHoldGeometryPump = () => {
      loads++
      if (loads !== heldLoad) {
        return Promise.resolve()
      }
      return new Promise<void>((resolve) => {
        w.__bldrsTestReleaseHeldPump = resolve
      })
    }
  }, nth)
}


/**
 * Hold the `nth` GLB cache write (1 = the page's first) until the test lets
 * it go (`window.__bldrsTestReleaseCacheWrite`); every other write runs as
 * usual. Loader.js's writer awaits `__bldrsTestHoldCacheWrite` after its idle
 * slot, so the load has resolved and the write is still to come. Call
 * before `page.goto`.
 *
 * @param page
 * @param nth
 */
export async function holdCacheWrite(page: Page, nth: number) {
  await page.addInitScript((heldWrite) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any
    let writes = 0
    w.__bldrsTestHoldCacheWrite = () => {
      writes++
      if (writes !== heldWrite) {
        return Promise.resolve()
      }
      return new Promise<void>((resolve) => {
        w.__bldrsTestReleaseCacheWrite = resolve
      })
    }
  }, nth)
}


/**
 * Wait until the held load is parked at its index.
 *
 * @param page
 */
export async function waitForHeldLoad(page: Page) {
  await page.waitForFunction(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    typeof (window as any).__bldrsTestReleaseHeldPump === 'function')
}


/**
 * Switch day ↔ night from the profile menu. With one viewer for the page (the
 * default since open-t200 slice 2e) it sets the colours in place; with a
 * viewer per theme change (`?feature=disableSingleViewer`) it re-creates the
 * viewer and reloads the model into it (CadView#onModelPath's theme
 * listener).
 *
 * @param page
 */
export async function toggleTheme(page: Page) {
  await page.getByTestId('control-button-profile').click()
  const night = page.getByTestId('control-button-profile-menu-item-theme-night')
  const isNight = (await night.getAttribute('aria-checked')) === 'true'
  await (isNight ? page.getByTestId('control-button-profile-menu-item-theme-day') : night).click()
  await page.keyboard.press('Escape')
}


/**
 * Remove every `.glb` artifact from OPFS, so a reload of the same model
 * parses again rather than opening the first run's artifact with no engine
 * at all (as engineSidecar.spec.ts#dropGlbArtifact does).
 *
 * @param page
 * @return how many it removed
 */
export function dropGlbArtifacts(page: Page): Promise<number> {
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
 * Hold the shown model weakly as `window.__leftModels[name]`, for
 * {@link modelsStillReachableAfterGc}.
 *
 * @param page
 * @param name
 */
export async function rememberModelWeakly(page: Page, name: string) {
  await page.evaluate((key) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any
    w.__leftModels = w.__leftModels ?? {}
    // The repo's TS lib predates WeakRef; the browser has it.
    w.__leftModels[key] = new w.WeakRef(w.store.getState().model)
  }, name)
}


/**
 * Force GCs (CDP `HeapProfiler.collectGarbage`) until every model
 * {@link rememberModelWeakly} held is cleared, or GC_ROUNDS pass.
 *
 * @param page
 * @return the names of the ones still reachable
 */
export async function modelsStillReachableAfterGc(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page)
  // DevTools' console store keeps whatever the page logged, and the load
  // logs the model; that would be a retainer only while CDP is attached.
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
