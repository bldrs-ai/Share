import {expect, test, Page} from '@playwright/test'
import {
  homepageSetup,
  setIsReturningUser,
  visitHomepageWaitForModel,
} from '../../tests/e2e/utils'
import {waitForModelReady} from '../../tests/e2e/models'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {SEARCH_BAR_PLACEHOLDER_TEXT} from './component'


const {beforeEach} = test

// index.ifc: `together` matches the "Together" leaves; 396 is one of them
// (the issue's own example), under Bldrs > Build > Every > Thing.
const QUERY = 'together'
const HIT_ID = '396'
const HIT_LINK = `/share/v/p/index.ifc/89/112/139/154/${HIT_ID}`
// A row that is no hit: "Every" (139), an ancestor of the hits.
const NON_HIT_LABEL = 'Every'
// A second search whose one hit is "Every" (#2479's second case).
const SECOND_QUERY = 'every'
const SECOND_QUERY_HIT_ID = '139'
// Open the search panel, search, open the tree panel, click the hit.
const STEPS_SEARCH_THEN_CLICK = 4


type Selection = {
  selectedElements: string[]
  anchors: string[]
  sceneSelected: number[]
}
type WindowWithStore = Window & {
  store?: {
    getState: () => {
      selectedElements: string[]
      selectedAnchorIds: string[]
      viewer?: {getSelectedIds?: () => number[]}
    }
  }
}


/**
 * The selection as the store and the scene hold it.
 *
 * @param page
 * @return the store's selected and anchor ids, and the viewer's selected ids
 */
function selection(page: Page): Promise<Selection> {
  return page.evaluate(() => {
    const st = (window as unknown as WindowWithStore).store?.getState()
    return {
      selectedElements: [...(st?.selectedElements ?? [])].sort(),
      anchors: [...(st?.selectedAnchorIds ?? [])].sort(),
      sceneSelected: [...(st?.viewer?.getSelectedIds?.() ?? [])].sort((a, b) => a - b),
    }
  })
}


/**
 * Search the way a user does: the Search control, the query, Enter.
 *
 * @param page
 * @return the search's hits (the anchors it selected), sorted
 */
async function searchFor(page: Page): Promise<string[]> {
  await page.getByTestId('control-button-search').click()
  const searchInput = page.getByPlaceholder(SEARCH_BAR_PLACEHOLDER_TEXT)
  await expect(searchInput).toBeVisible()
  await searchInput.fill(QUERY)
  await searchInput.press('Enter')
  await expect(page).toHaveURL(new RegExp(`[?&]q=${QUERY}`))
  await expect.poll(async () => (await selection(page)).anchors).toContain(HIT_ID)
  return (await selection(page)).anchors
}


/**
 * Step Back until the URL is the one wanted. A step can land on a duplicate
 * of the entry it left: the app pushes some hash and search writes as their
 * own entries (e.g. the search bar re-writing a query-less URL, the `#n:`
 * term), so the count of steps to a URL is not part of what is tested.
 *
 * @param page
 * @param isThere whether the URL is the wanted one
 */
async function goBackUntil(page: Page, isThere: (url: URL) => boolean) {
  for (let step = 0; step < MAX_BACK_STEPS && !isThere(await pageUrl(page)); step++) {
    await page.goBack()
  }
  await expect.poll(async () => isThere(await pageUrl(page))).toBe(true)
}
const MAX_BACK_STEPS = 4


/**
 * Step Forward until the URL is the one wanted (goBackUntil's twin).
 *
 * @param page
 * @param isThere whether the URL is the wanted one
 */
async function goForwardUntil(page: Page, isThere: (url: URL) => boolean) {
  for (let step = 0; step < MAX_BACK_STEPS && !isThere(await pageUrl(page)); step++) {
    await page.goForward()
  }
  await expect.poll(async () => isThere(await pageUrl(page))).toBe(true)
}


/**
 * The page's own URL: `page.url()` can lag a same-document Back or Forward,
 * and a loop stepping by it can step past the URL it wants.
 *
 * @param page
 * @return window.location
 */
async function pageUrl(page: Page): Promise<URL> {
  return new URL(await page.evaluate(() => window.location.href))
}


/** @return the tab's session history length */
function historyLength(page: Page): Promise<number> {
  return page.evaluate(() => window.history.length)
}


/**
 * Search, then click the hit row for HIT_ID, the issue's (#2479) first
 * steps.
 *
 * @param page
 * @return the hits, the URL the click left, and the history length before
 *   the search
 */
async function searchThenClickHit(page: Page): Promise<{hits: string[], hitUrl: string, entriesBefore: number}> {
  await visitHomepageWaitForModel(page)
  const entriesBefore = await historyLength(page)
  const hits = await searchFor(page)
  const panel = await navTree(page)
  await panel.locator(`[data-express-id="${HIT_ID}"]`).getByTestId('NavTreeNodeLabel').click()
  await expect(page).toHaveURL(new RegExp(`/index\\.ifc/(\\d+/)*${HIT_ID}(\\?|#|$)`))
  await expectSelectionSettledOn(page, [HIT_ID])
  return {hits, hitUrl: (await pageUrl(page)).href, entriesBefore}
}


/** @return whether the URL path ends at HIT_ID and has no query */
function isHitUrl(url: URL): boolean {
  return url.pathname.endsWith(`/${HIT_ID}`) && url.searchParams.get('q') === null
}


/**
 * The NavTree panel, opened if it isn't. On a phone the panels share one
 * tabbed drawer, so the tree's tab is brought to the front.
 *
 * @param page
 * @return the panel locator
 */
async function navTree(page: Page) {
  const panel = page.getByTestId('NavTreePanel')
  if (!await panel.isVisible()) {
    const tab = page.getByRole('tab', {name: 'Nav'})
    if (await tab.isVisible()) {
      await tab.click()
    } else {
      await page.getByTestId('control-button-navigation').click()
    }
  }
  await expect(panel).toBeVisible()
  return panel
}


/**
 * Wait until the store holds exactly `ids` as anchors and the scene shows
 * the same selection (the viewer is updated by a later async effect).
 *
 * @param page
 * @param ids the expected anchors
 */
async function expectSelectionSettledOn(page: Page, ids: string[]) {
  await expect.poll(async () => (await selection(page)).anchors).toEqual([...ids].sort())
  await expect.poll(async () => {
    const sel = await selection(page)
    return sel.sceneSelected.map(String).sort()
  }).toEqual((await selection(page)).selectedElements)
}


/**
 * Selection after a search, through the NavTree (#2476). A search selects
 * its hits; clicking a row that is one of them must make that row the
 * selection, as a click on any other row does. Before the fix the row's own
 * navigation dropped `?q=`, the search effect read that as the user taking
 * the query away and cleared the selection, and the path watcher skipped
 * re-selecting because the viewer still held the search's ids.
 */
describeMobileAndDesktop('Search: selecting a row after a search', () => {
  beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })

  test('clicking a search hit\'s row selects it and drops the query', async ({page}) => {
    await visitHomepageWaitForModel(page)
    const hits = await searchFor(page)
    expect(hits.length, 'the search selects several hits').toBeGreaterThan(1)

    const panel = await navTree(page)
    const row = panel.locator(`[data-express-id="${HIT_ID}"]`)
    await expect(row).toHaveCount(1)
    await row.getByTestId('NavTreeNodeLabel').click()

    await expect(page).toHaveURL(new RegExp(`/index\\.ifc/(\\d+/)*${HIT_ID}(\\?|#|$)`))
    expect(new URL(page.url()).searchParams.get('q')).toBeNull()
    await expectSelectionSettledOn(page, [HIT_ID])
    expect((await selection(page)).selectedElements).toContain(HIT_ID)
    expect((await selection(page)).sceneSelected).toContain(Number(HIT_ID))
    await expect(row).toHaveAttribute('data-is-selected', 'true')
  })

  // Before the fix this row was cleared too, then re-selected by the path
  // watcher as its bare id: the row, without the descendants a click on it
  // lights in the scene (elementSelection), so a container went dark.
  test('clicking a row that is no hit selects it with its descendants', async ({page}) => {
    await visitHomepageWaitForModel(page)
    await searchFor(page)
    const panel = await navTree(page)
    const row = panel.locator(`[data-node-label="${NON_HIT_LABEL}"]`)
    await expect(row).toHaveCount(1)
    const id = await row.getAttribute('data-express-id')
    await row.getByTestId('NavTreeNodeLabel').click()

    expect(new URL(page.url()).searchParams.get('q')).toBeNull()
    await expect(page).toHaveURL(new RegExp(`/index\\.ifc/(\\d+/)*${id}(\\?|#|$)`))
    await expectSelectionSettledOn(page, [id as string])
    // "Every" holds "Thing" (154), which holds the hits.
    expect((await selection(page)).selectedElements).toEqual(
      expect.arrayContaining([id as string, '154', HIT_ID]))
  })

  test('taking the query away (Back) clears the search\'s selection', async ({page}) => {
    await visitHomepageWaitForModel(page)
    await searchFor(page)
    await page.goBack()
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBeNull()
    await expectSelectionSettledOn(page, [])
    expect((await selection(page)).selectedElements).toEqual([])
  })

  // The click's flag (useSearchQueryFollow#markQueryDropped) is for its own
  // navigation only: each step Back after it shows that URL's state, as a
  // cold link to it does. The last step is the user taking the query away,
  // which clears the selection; a flag left up by the click would swallow it
  // and keep the hits.
  test('Back after clicking a hit restores the search, then clears it', async ({page}) => {
    await visitHomepageWaitForModel(page)
    const hits = await searchFor(page)
    const panel = await navTree(page)
    await panel.locator(`[data-express-id="${HIT_ID}"]`).getByTestId('NavTreeNodeLabel').click()
    await expect(page).toHaveURL(new RegExp(`/index\\.ifc/(\\d+/)*${HIT_ID}(\\?|#|$)`))
    await expectSelectionSettledOn(page, [HIT_ID])

    await goBackUntil(page, (url) => url.searchParams.get('q') === QUERY)
    await expectSelectionSettledOn(page, hits)

    await goBackUntil(page, (url) => url.searchParams.get('q') === null)
    await expect(page).toHaveURL(/\/index\.ifc(#|$)/)
    await expectSelectionSettledOn(page, [])
    expect((await selection(page)).selectedElements).toEqual([])
  })

  // #2479: a Back or Forward that takes the query away and changes the path
  // is the URL speaking. Before the fix the `#sel:` writer, a child of
  // CadView whose effects run first, saw the search's hits still in the
  // store with no `?q=` in the URL, wrote them into the entry it had just
  // landed on as `#sel:`, and the path watcher then restored them from it.
  test('Forward to a clicked hit selects just that hit and leaves its entry as it was', async ({page}) => {
    const {hits, hitUrl} = await searchThenClickHit(page)
    expect(new URL(hitUrl).hash).not.toMatch(/sel:/)
    const entries = await historyLength(page)

    await goBackUntil(page, (url) => url.searchParams.get('q') === QUERY)
    await expectSelectionSettledOn(page, hits)

    await goForwardUntil(page, isHitUrl)
    await expectSelectionSettledOn(page, [HIT_ID])
    expect((await pageUrl(page)).href, 'the entry is not rewritten').toBe(hitUrl)
    expect(await historyLength(page), 'Back and Forward add no entry').toBe(entries)
  })

  test('Back from a second search to a clicked hit selects just that hit', async ({page}) => {
    await searchThenClickHit(page)

    // `every` matches only "Every" (139), an ancestor of the hit.
    const searchInput = page.getByPlaceholder(SEARCH_BAR_PLACEHOLDER_TEXT)
    if (!await searchInput.isVisible()) {
      await page.getByTestId('control-button-search').click()
    }
    // Opening the search panel may be an entry of its own (`#s:`): the
    // entry the second search leaves is this one.
    await expect(searchInput).toBeVisible()
    const hitUrl = (await pageUrl(page)).href
    await searchInput.fill(SECOND_QUERY)
    await searchInput.press('Enter')
    await expect(page).toHaveURL(new RegExp(`[?&]q=${SECOND_QUERY}`))
    await expect.poll(async () => (await selection(page)).anchors).toEqual([SECOND_QUERY_HIT_ID])
    const searchUrl = (await pageUrl(page)).href

    await goBackUntil(page, isHitUrl)
    await expectSelectionSettledOn(page, [HIT_ID])
    expect((await pageUrl(page)).href, 'the entry is not rewritten').toBe(hitUrl)
    // A write on landing was a new entry, which dropped the second search
    // from Forward.
    await goForwardUntil(page, (url) => url.searchParams.get('q') === SECOND_QUERY)
    expect((await pageUrl(page)).href).toBe(searchUrl)
    await expect.poll(async () => (await selection(page)).anchors).toEqual([SECOND_QUERY_HIT_ID])
  })

  // One entry per step the user took, so each Back undoes one: opening the
  // search panel (`#s:`) and the tree panel (`#n:`) are steps of their own
  // (hooks/useHashState.js), as are the search and the click. The `#sel:`
  // writer adds none here: the hit's path names it.
  test('a search and a hit click add one history entry per step', async ({page}) => {
    const {entriesBefore} = await searchThenClickHit(page)
    expect(await historyLength(page) - entriesBefore).toBe(STEPS_SEARCH_THEN_CLICK)
  })

  test('shift-clicking a row after a search adds it to the hits', async ({page}) => {
    await visitHomepageWaitForModel(page)
    const hits = await searchFor(page)
    const panel = await navTree(page)
    const row = panel.locator(`[data-node-label="${NON_HIT_LABEL}"]`)
    const id = await row.getAttribute('data-express-id') as string
    await row.getByTestId('NavTreeNodeLabel').click({modifiers: ['Shift']})

    // A shift-click writes no element path, so the query stays, and the
    // row joins the search's hits.
    await expect.poll(async () => (await selection(page)).anchors).toEqual([...hits, id].sort())
    expect(new URL(page.url()).searchParams.get('q')).toBe(QUERY)
  })

  test('a cold `?q=` link selects the hits', async ({page}) => {
    await page.goto(`/share/v/p/index.ifc?q=${QUERY}`)
    await waitForModelReady(page)
    await expect.poll(async () => (await selection(page)).anchors).toContain(HIT_ID)
    expect((await selection(page)).anchors.length).toBeGreaterThan(1)
  })

  test('a cold element link selects that element', async ({page}) => {
    await page.goto(HIT_LINK)
    await waitForModelReady(page)
    await expectSelectionSettledOn(page, [HIT_ID])
  })
})
