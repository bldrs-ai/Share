import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-ups N and Q (#2519, #2522; design/new/interface-shell.md
 * §2.2, "Follow-up N", "Follow-up Q"): the path dropdown's search.
 *
 * - N: Enter in an element's scope selects only the hits under the element,
 *   the ones its list shows, and the link it writes (`?q=…&in=<element>`)
 *   gives a recipient the same selection; the same query from the model
 *   crumb selects the whole model's.
 * - Q: a fresh open is the structure tree on a desktop too; results show as
 *   the text is typed, in the list and as a filtered tree, from either
 *   crumb, and go when it is cleared; the mode switch draws no outline of
 *   its own; "Up to parent" only below the model's root; the element crumb
 *   stays while a `#sel:` link's tree is open.
 *
 * Every test checks the new shell is mounted first.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
const TOGETHER_ID = 396
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/154/${TOGETHER_ID}`
// The home model's seven 'Together' proxies, all on its one storey.
const TOGETHER_COUNT = 7
// The start of 'Together' (#2532): nothing else in the home model starts so.
const PARTIAL_QUERY = 'tog'
// Momentum has three storeys, each holding building element proxies: 9 on
// the lower one (175, 'Untergeschoss'), 63 in the model. A type query
// matches them on every storey, so the lower storey's scope tells them apart.
const MOMENTUM = '/share/v/p/__test_fixtures__/Momentum.ifc'
const LOWER_STOREY_ID = 175
const LOWER_STOREY_PATH = `${MOMENTUM}/88/111/153/${LOWER_STOREY_ID}`
const PROXY_QUERY = 'buildingelementproxy'
const PROXIES_ON_LOWER_STOREY = 9
const PROXIES_IN_MODEL = 63
// Momentum is a large fixture; its load takes longer than the home model's.
const MOMENTUM_TIMEOUT_MS = 180000
const SEARCH_HASH = /[#;]s:/
// Back or Forward steps to try before a URL is reached: the dropdown's hash
// writers (`#s:`, `#n:`) are history steps of their own.
const MAX_HISTORY_STEPS = 4


type ShellWindow = Window & {
  store?: {
    getState: () => {
      selectedAnchorIds: string[]
      selectedElements: string[]
      viewer?: {getSelectedIds?: () => number[]}
    }
  }
}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/** @return the ids the store and the scene hold as selected, sorted */
async function selection(page: Page): Promise<{anchors: string[], sceneSelected: string[]}> {
  return await page.evaluate(() => {
    const state = (window as unknown as ShellWindow).store?.getState()
    const anchors = state?.selectedAnchorIds ?? []
    return {
      anchors: [...(anchors.length > 0 ? anchors : (state?.selectedElements ?? []))].map(String).sort(),
      sceneSelected: (state?.viewer?.getSelectedIds?.() ?? []).map(String).sort(),
    }
  })
}


/** @return the express ids of the results list's rows, sorted */
async function resultIds(dropdown: Locator): Promise<string[]> {
  return (await dropdown.getByTestId('PathDropdown-Result')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-express-id') ?? ''))).sort()
}


/** @return the labels of the dropdown tree's rows, in order */
async function treeRows(page: Page): Promise<string[]> {
  return await page.getByTestId('PathDropdown').getByTestId('NavTreeNode')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-node-label') ?? ''))
}


/**
 * @return the labels of every row of the dropdown's tree, drawn or not: the
 *   tree is paged (Follow-up T, #2533), so its list is scrolled through and
 *   each row read by its index
 */
async function allTreeRows(page: Page): Promise<string[]> {
  return await page.getByTestId('PathDropdown').getByTestId('NavTreePanel').evaluate(async (tree) => {
    const scroller = tree.firstElementChild as HTMLElement
    const rows = new Map<number, string>()
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    for (let top = 0; ; top += scroller.clientHeight) {
      scroller.scrollTop = top
      await frame()
      tree.querySelectorAll('[data-row-index]').forEach((row) => {
        rows.set(Number(row.getAttribute('data-row-index')),
          row.querySelector('[data-node-label]')?.getAttribute('data-node-label') ?? '')
      })
      if (top + scroller.clientHeight >= scroller.scrollHeight) {
        break
      }
    }
    scroller.scrollTop = 0
    return [...rows.keys()].sort((a, b) => a - b).map((index) => rows.get(index) ?? '')
  })
}


/** Open Momentum on its lower storey, cold. */
async function openOnLowerStorey(page: Page) {
  await returningUserVisitsHomepageWaitForModel(page, SHELL2)
  await openLinkCold(page, `${LOWER_STOREY_PATH}${SHELL2}`)
  await waitForModelReady(page, MOMENTUM_TIMEOUT_MS)
  await expectShell2(page)
  await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText('Untergeschoss')
}


describeMobileAndDesktop('Path search: scoped Enter, live results (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  // Follow-up N (#2519).
  test('Enter in an element\'s scope selects only its hits, and its link gives the same', async ({page}) => {
    test.setTimeout(MOMENTUM_TIMEOUT_MS * 3)
    await openOnLowerStorey(page)
    const dropdown = page.getByTestId('PathDropdown')
    await page.getByTestId('TopBar2-PathButton-element').click()
    await dropdown.getByTestId('PathDropdown-ShowList').click()
    const field = dropdown.getByRole('combobox')
    await expect(field).toHaveAttribute('placeholder', 'Search in this element')
    await field.fill(PROXY_QUERY)
    // Live: the storey's proxies are listed before Enter.
    await expect.poll(async () => (await resultIds(dropdown)).length).toBe(PROXIES_ON_LOWER_STOREY)
    const listed = await resultIds(dropdown)
    await field.press('Enter')
    await expect(page).toHaveURL(new RegExp(`q=${PROXY_QUERY}`))
    const url = new URL(page.url())
    expect(url.searchParams.get('in')).toBe(`${LOWER_STOREY_ID}`)
    // The element path goes: a cold load would select it over the search.
    expect(url.pathname).toBe(MOMENTUM)
    // The selection is the list's, in the store and the scene.
    await expect.poll(async () => (await selection(page)).anchors).toEqual(listed)
    await expect.poll(async () => (await selection(page)).sceneSelected).toEqual(listed)
    // The open scope stays on the storey, its list unchanged.
    await expect(field).toHaveAttribute('placeholder', 'Search in this element')
    expect(await resultIds(dropdown)).toEqual(listed)

    // The link, opened cold, selects the same, and its `#s:` reopens the
    // list on the storey's scope.
    const link = page.url()
    expect(link).toMatch(SEARCH_HASH)
    await openLinkCold(page, link)
    await waitForModelReady(page, MOMENTUM_TIMEOUT_MS)
    await expectShell2(page)
    await expect.poll(async () => (await selection(page)).anchors, {timeout: MOMENTUM_TIMEOUT_MS}).toEqual(listed)
    await expect.poll(async () => (await selection(page)).sceneSelected).toEqual(listed)
    await expect(dropdown).toBeVisible()
    await expect(dropdown.getByRole('combobox')).toHaveAttribute('placeholder', 'Search in this element')
    await expect.poll(() => resultIds(dropdown)).toEqual(listed)

    // The same query from the model crumb selects the whole model's.
    await page.getByTestId('TopBar2-PathButton-model').click()
    await expect(page.getByTestId('TopBar2-PathButton-model')).toHaveAttribute('aria-expanded', 'true')
    const modelField = dropdown.getByRole('combobox')
    await expect(modelField).toHaveAttribute('placeholder', 'Search in this model')
    await modelField.fill(PROXY_QUERY)
    await modelField.press('Enter')
    await expect.poll(() => new URL(page.url()).searchParams.has('in')).toBe(false)
    await expect.poll(async () => (await selection(page)).anchors.length).toBeGreaterThanOrEqual(PROXIES_IN_MODEL)
  })


  // Follow-up Q (#2522).
  test('a fresh open is the tree; typing lists and filters live from either crumb, clearing takes it away',
    async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
      await waitForModelReady(page)
      await expectShell2(page)
      const model = page.getByTestId('TopBar2-PathButton-model')
      const dropdown = page.getByTestId('PathDropdown')
      await model.click()
      await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
      await expect(dropdown.getByTestId('NavTreePanel')).toBeVisible()
      const field = dropdown.getByRole('combobox')
      // A desktop's field is focused, so typing filters at once; a phone's
      // isn't, so its keyboard doesn't cover the tree.
      if (ff.isMobile) {
        await expect(field).not.toBeFocused()
      } else {
        await expect(field).toBeFocused()
      }
      // Collapsed to the model's root first: the home model's storey holds
      // only the Togethers, so its expanded tree would already show them all,
      // filtered or not. The filter's own expansion is what shows them here.
      await dropdown.getByTestId('NavTreeNodeToggle').first().click()
      await expect.poll(() => treeRows(page)).toEqual(['Bldrs'])
      const unfiltered = await treeRows(page)

      // The tree, filtered as the text is typed: the matches and the nodes
      // down to them, expanded, without Enter.
      await field.fill('together')
      await expect.poll(async () => (await allTreeRows(page)).filter((row) => row === 'Together').length)
        .toBe(TOGETHER_COUNT)
      expect(new URL(page.url()).searchParams.get('q')).toBeNull()
      await field.fill('nothingmatches')
      await expect(dropdown.getByTestId('PathDropdown-Note')).toHaveText('No matches for “nothingmatches”.')
      await expect.poll(() => treeRows(page)).toEqual([])
      await dropdown.getByTestId('PathDropdown-Close').click()
      await expect.poll(() => treeRows(page)).toEqual(unfiltered)

      // The list, live, from the model crumb...
      await dropdown.getByTestId('PathDropdown-ShowList').click()
      await expect(dropdown.getByTestId('PathDropdown-Note')).toHaveText('Type the start of a name or type, or an ID.')
      await field.fill('together')
      await expect.poll(async () => (await resultIds(dropdown)).length).toBe(TOGETHER_COUNT)
      await expect(dropdown.getByTestId('PathDropdown-Note').first()).toHaveText('7 matches. Enter selects them all.')
      expect(new URL(page.url()).searchParams.get('q')).toBeNull()
      // ...and from the element crumb, its own.
      await page.getByTestId('TopBar2-PathButton-element').click()
      await expect(page.getByTestId('TopBar2-PathButton-element')).toHaveAttribute('aria-expanded', 'true')
      await expect.poll(() => resultIds(dropdown)).toEqual(['396'])
      // Clearing takes the hits away.
      await dropdown.getByTestId('PathDropdown-Close').click()
      await expect(field).toHaveValue('')
      await expect(dropdown.getByTestId('PathDropdown-Result')).toHaveCount(0)
      await expect(dropdown.getByTestId('PathDropdown-Note')).toHaveText('Type the start of a name or type, or an ID.')
    })


  test('the mode switch has no outline of its own; a focused button keeps its ring', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton-model').click()
    const dropdown = page.getByTestId('PathDropdown')
    const group = dropdown.getByTestId('PathDropdown-ShowAs')
    await expect(group).toBeVisible()
    const outlineOf = (locator: Locator) => locator.evaluate((el) => {
      const style = getComputedStyle(el)
      return {boxShadow: style.boxShadow, border: style.borderTopStyle, outline: style.outlineStyle}
    })
    expect(await outlineOf(group)).toEqual({boxShadow: 'none', border: 'none', outline: 'none'})
    // Only the field row draws a border round the switch.
    for (const id of ['PathDropdown-ShowTree', 'PathDropdown-ShowList']) {
      expect((await outlineOf(dropdown.getByTestId(id))).boxShadow).toBe('none')
    }
    const list = dropdown.getByTestId('PathDropdown-ShowList')
    await list.focus()
    // A keyboard focus, as Tab gives it.
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(list).toBeFocused()
    expect((await outlineOf(list)).outline).toBe('solid')
  })


  test('"Up to parent" is not drawn at the model\'s root, and is below it', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    const dropdown = page.getByTestId('PathDropdown')
    const up = dropdown.getByTestId('PathDropdown-Up')
    await page.getByTestId('TopBar2-PathButton-model').click()
    await expect(dropdown.getByTestId('NavTreePanel')).toBeVisible()
    await expect(up).toHaveCount(0)
    // No gap where it was: the tabs sit right on the tree.
    const tabsBottom = await dropdown.getByRole('tablist').evaluate((el) => el.getBoundingClientRect().bottom)
    const treeTop = await dropdown.getByTestId('NavTreePanel').evaluate((el) => el.getBoundingClientRect().top)
    expect(treeTop - tabsBottom).toBeLessThan(10)
    // Rooted below the root, from the element crumb: there, and it works.
    await page.getByTestId('TopBar2-PathButton-element').click()
    await expect.poll(() => treeRows(page)).toEqual(['Together'])
    await expect(up).toBeVisible()
    while (await up.count() > 0) {
      await up.click()
    }
    // The tree keeps the selection in view, so on a phone, whose dropdown
    // starts with the source and format chips (Follow-up AG, #2595), the
    // root's row can be scrolled just above the box: read from its top.
    await dropdown.getByRole('tree').evaluate((tree) => {
      const scroller = [tree, ...Array.from(tree.querySelectorAll('*'))]
        .find((el) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY !== 'visible')
      if (scroller) {
        scroller.scrollTop = 0
      }
    })
    await expect.poll(async () => (await treeRows(page))[0]).toBe('Bldrs')
    // The row's focus didn't go with it: Escape still closes.
    await page.keyboard.press('Escape')
    await expect(dropdown).toHaveCount(0)
  })


  // Follow-up S (#2532): the start of a word is enough, in the list, the
  // tree, Enter and the link alike; a scope still holds it in.
  test('a partial word lists, filters, selects and links by its prefix; in a scope it stays inside', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    const dropdown = page.getByTestId('PathDropdown')
    await page.getByTestId('TopBar2-PathButton-model').click()
    await expect(dropdown.getByTestId('NavTreePanel')).toBeVisible()
    const field = dropdown.getByRole('combobox')

    // The tree, filtered to the Togethers by their start: an exact match
    // would find nothing and say so instead. Counted over every row, as the
    // tree is paged (Follow-up T).
    await field.fill(PARTIAL_QUERY)
    await expect.poll(async () => (await allTreeRows(page)).filter((row) => row === 'Together').length)
      .toBe(TOGETHER_COUNT)
    await expect(dropdown.getByTestId('PathDropdown-Note')).toHaveCount(0)
    expect((await allTreeRows(page))[0]).toBe('Bldrs')
    expect(new URL(page.url()).searchParams.get('q')).toBeNull()

    // The list, the same hits, before Enter.
    await dropdown.getByTestId('PathDropdown-ShowList').click()
    await expect.poll(async () => (await resultIds(dropdown)).length).toBe(TOGETHER_COUNT)
    await expect(dropdown.getByTestId('PathDropdown-Note').first())
      .toHaveText(`${TOGETHER_COUNT} matches. Enter selects them all.`)
    const listed = await resultIds(dropdown)

    // Enter selects exactly them, and its link, opened cold, the same.
    await field.press('Enter')
    await expect(page).toHaveURL(new RegExp(`q=${PARTIAL_QUERY}`))
    await expect.poll(async () => (await selection(page)).anchors).toEqual(listed)
    await expect.poll(async () => (await selection(page)).sceneSelected).toEqual(listed)
    const link = page.url()
    await openLinkCold(page, link)
    await waitForModelReady(page)
    await expectShell2(page)
    await expect.poll(async () => (await selection(page)).anchors).toEqual(listed)
    await expect.poll(async () => (await selection(page)).sceneSelected).toEqual(listed)

    // In one Together's scope, the same start finds that one only.
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    await page.getByTestId('TopBar2-PathButton-element').click()
    await dropdown.getByTestId('PathDropdown-ShowList').click()
    await dropdown.getByRole('combobox').fill(PARTIAL_QUERY)
    await expect.poll(() => resultIds(dropdown)).toEqual([`${TOGETHER_ID}`])
    await dropdown.getByRole('combobox').press('Enter')
    await expect.poll(() => new URL(page.url()).searchParams.get('in')).toBe(`${TOGETHER_ID}`)
    await expect.poll(async () => (await selection(page)).anchors).toEqual([`${TOGETHER_ID}`])
    await openLinkCold(page, page.url())
    await waitForModelReady(page)
    await expect.poll(async () => (await selection(page)).anchors).toEqual([`${TOGETHER_ID}`])
  })


  // Follow-up S (#2532): the old shell is untouched until the owner flips
  // it: the same `?q=` link without `shell2` still matches whole words.
  test('without the new shell a `?q=` link still matches whole words only', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, '')
    await openLinkCold(page, `${HOME_MODEL}?q=${PARTIAL_QUERY}`)
    await waitForModelReady(page)
    await expect(page.getByTestId('RootLandscape-RootStack')).toBeVisible()
    await expect(page.getByTestId('ShellRoot')).toHaveCount(0)
    // The whole word selects them, so an empty selection below is the
    // match's, not a link that never applied.
    await openLinkCold(page, `${HOME_MODEL}?q=together`)
    await waitForModelReady(page)
    await expect.poll(async () => (await selection(page)).anchors.length).toBe(TOGETHER_COUNT)
    await openLinkCold(page, `${HOME_MODEL}?q=${PARTIAL_QUERY}`)
    await waitForModelReady(page)
    await expect(page.getByTestId('RootLandscape-RootStack')).toBeVisible()
    await expect.poll(async () => (await selection(page)).anchors).toEqual([])
    expect((await selection(page)).sceneSelected).toEqual([])
  })


  // Follow-up Q item 5 (#2522, the owner's 18.png): a `#sel:` link whose
  // tree is open still shows the element crumb.
  test('the element crumb shows with a `#sel:` link\'s tree open', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}#sel:e621;n:`)
    await waitForModelReady(page)
    await expectShell2(page)
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText('Together')
    await expect.poll(async () => (await selection(page)).anchors).toEqual(['621'])
  })


  // #2479 in this shell: its search is the same SearchBar and its hit the
  // tree's funnel, so a Back to the search and a Forward to the hit is the
  // URL speaking, and the hit's entry is not rewritten with the search's
  // hits as `#sel:`.
  test('Back to a search and Forward to a picked hit selects just the hit', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const dropdown = page.getByTestId('PathDropdown')
    await page.getByTestId('TopBar2-PathButton-model').click()
    await dropdown.getByTestId('PathDropdown-ShowList').click()
    const field = dropdown.getByRole('combobox')
    await field.fill('together')
    await field.press('Enter')
    await expect(page).toHaveURL(/[?&]q=together/)
    await expect.poll(async () => (await selection(page)).anchors.length).toBe(TOGETHER_COUNT)
    const hits = (await selection(page)).anchors
    await dropdown.locator(`[data-testid="PathDropdown-Result"][data-express-id="${TOGETHER_ID}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/${TOGETHER_ID}(\\?|#|$)`))
    await expect.poll(async () => (await selection(page)).anchors).toEqual([`${TOGETHER_ID}`])
    const hitUrl = page.url()
    expect(new URL(hitUrl).hash).not.toMatch(/sel:/)
    const entries = await page.evaluate(() => window.history.length)

    // The page's own URL: `page.url()` can lag a same-document Back, and a
    // loop reading it stepped past the search.
    const pageUrl = async () => new URL(await page.evaluate(() => window.location.href))
    const isSearch = async () => (await pageUrl()).searchParams.get('q') === 'together'
    for (let step = 0; step < MAX_HISTORY_STEPS && !await isSearch(); step++) {
      await page.goBack()
    }
    await expect.poll(isSearch).toBe(true)
    await expect.poll(async () => (await selection(page)).anchors).toEqual(hits)

    const isHit = async () => (await pageUrl()).pathname.endsWith(`/${TOGETHER_ID}`)
    for (let step = 0; step < MAX_HISTORY_STEPS && !await isHit(); step++) {
      await page.goForward()
    }
    await expect.poll(isHit).toBe(true)
    await expect.poll(async () => (await selection(page)).anchors).toEqual([`${TOGETHER_ID}`])
    await expect.poll(async () => (await selection(page)).sceneSelected).toEqual([`${TOGETHER_ID}`])
    expect((await pageUrl()).href, 'the entry is not rewritten').toBe(hitUrl)
    expect(await page.evaluate(() => window.history.length), 'Back and Forward add no entry').toBe(entries)
  })
})
