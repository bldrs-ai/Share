import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, pauseViewerRendering, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * #2531: a search in an element's scope on a STEP model selects exactly the
 * occurrences its list shows (design/new/step-occurrence-selection.md,
 * "A multi-selection carries its occurrences"; interface-shell.md §2.2,
 * "Follow-up N").
 *
 * A STEP tree repeats a reused part's ids under each occurrence of the
 * sub-assembly that holds it. NIST `as1-oc-214.stp` places its
 * l-bracket-assembly twice under `as1`, so every part inside it has one id
 * at two paths, one under each copy. A search scoped to the first copy lists
 * the part once; its Enter used to select it under both copies, as the ids
 * were resolved back to occurrences over the whole tree.
 *
 * Checked through the scene, not only the store: the highlight's painted
 * instances (the batch's selection set), what Isolate and Hide leave drawn,
 * and the selected rows of the model-wide list and filtered tree. Live and
 * from the `?q=…&in=…` link opened cold.
 */

const AS1_PATH = '/share/v/gh/bldrs-ai/test-models/main/step/nist/as1-oc-214.stp'
const SHELL2 = '?feature=shell2'
// STEP parse + BREP tessellation of as1 is heavier than the home model's.
const READY_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = 300_000


/** The reused part this test searches for, read from the loaded tree. */
type Reused = {
  rootId: number
  id: number
  scopeTop: number
  inScope: string[]
  outOfScope: string[]
}


describeMobileAndDesktop('Path search on a reused STEP part (#2531, ?feature=shell2)', () => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })


  test('a scoped search selects, highlights, isolates and hides only the occurrences under its element, live and cold',
    async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await setupVirtualPathIntercept(page, AS1_PATH, '')
      await openLinkCold(page, `${AS1_PATH}${SHELL2}`)
      await waitForModelReady(page, READY_TIMEOUT_MS)
      await expect(page.getByTestId('ShellRoot')).toBeVisible()
      const reused = await findReusedPart(page)
      const total = await visibleInstances(page)

      // The first copy selected by its element link, so its crumb is the scope.
      await openLinkCold(page, `${AS1_PATH}/${reused.rootId}/${reused.scopeTop}${SHELL2}`)
      await waitForModelReady(page, READY_TIMEOUT_MS)
      await pauseViewerRendering(page)
      const dropdown = page.getByTestId('PathDropdown')
      await page.getByTestId('TopBar2-PathButton-element').click()
      await dropdown.getByTestId('PathDropdown-ShowList').click()
      const field = dropdown.getByRole('combobox')
      await expect(field).toHaveAttribute('placeholder', 'Search in this element')
      await field.fill(String(reused.id))
      await expect.poll(() => listedPaths(dropdown)).toEqual(expect.arrayContaining(reused.inScope))
      const listed = await listedPaths(dropdown)
      for (const path of reused.outOfScope) {
        expect(listed, `${path} is outside the scope`).not.toContain(path)
      }
      await field.press('Enter')
      await expect.poll(() => new URL(page.url()).searchParams.get('in')).toBe(`o:${reused.scopeTop}`)
      const link = page.url()
      await expectSelectedExactly(page, listed, reused)

      // Every hit, from the model's crumb: only the scoped ones are selected,
      // in the list and in the filtered tree.
      await page.getByTestId('TopBar2-PathButton-model').click()
      const modelField = dropdown.getByRole('combobox')
      await expect(modelField).toHaveAttribute('placeholder', 'Search in this model')
      await modelField.fill(String(reused.id))
      await expect.poll(async () => (await hitStates(dropdown, reused.id)).length)
        .toBe(reused.inScope.length + reused.outOfScope.length)
      const states = await hitStates(dropdown, reused.id)
      expect(states.filter(({selected}) => selected).map(({path}) => path).sort()).toEqual([...reused.inScope].sort())
      await dropdown.getByTestId('PathDropdown-ShowTree').click()
      // The tree is paged, so a phone's shorter sheet draws only some of the
      // part's rows: each drawn row is selected exactly when it is in scope.
      const rows = dropdown.getByTestId('NavTreePanel').locator(`[data-express-id="${reused.id}"]`)
      await expect(rows.first()).toBeVisible()
      await expect(dropdown.getByTestId('NavTreePanel')
        .locator(`[data-express-id="${reused.id}"][data-is-selected="true"]`).first()).toBeVisible()
      const drawn = await rows.evaluateAll((elts) => elts.map((elt) => ({
        path: elt.getAttribute('data-occurrence-path'),
        selected: elt.getAttribute('data-is-selected') === 'true',
      })))
      for (const {path, selected} of drawn) {
        expect(selected, `the tree row at ${path}`).toBe(reused.inScope.includes(String(path)))
      }
      // The model's crumb again closes its dropdown (togglePathScope).
      await page.getByTestId('TopBar2-PathButton-model').click()
      await expect(dropdown).toBeHidden()

      await expectIsolateAndHideExactly(page, listed, total)

      // The link, opened cold: the same occurrences, and only those.
      await openLinkCold(page, link)
      await waitForModelReady(page, READY_TIMEOUT_MS)
      await pauseViewerRendering(page)
      await expectSelectedExactly(page, listed, reused)
      await expectIsolateAndHideExactly(page, listed, total)
    })
})


/**
 * The part the tree repeats most across the root's children: one id at
 * several paths, some under the first child that holds it (the scope) and
 * some under another.
 *
 * @param page Playwright page
 * @return the part and its occurrence paths on each side of the scope
 */
async function findReusedPart(page: Page): Promise<Reused> {
  const reused = await page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const root = (window as any).useStore.getState().rootElement
    const pathsById = new Map<number, number[][]>()
    const visit = (node: any) => {
      if (Array.isArray(node.occurrencePath) && node.occurrencePath.length > 1 && node.ephemeral !== true) {
        pathsById.set(node.expressID, [...(pathsById.get(node.expressID) ?? []), node.occurrencePath])
      }
      (node.children ?? []).forEach(visit)
    }
    /* eslint-enable @typescript-eslint/no-explicit-any */
    visit(root)
    let best = null
    for (const [id, paths] of pathsById) {
      const tops = new Set(paths.map((path) => path[0]))
      if (tops.size > 1 && (best === null || paths.length > best.paths.length)) {
        best = {id, paths}
      }
    }
    if (best === null) {
      return null
    }
    const scopeTop = best.paths[0][0]
    return {
      rootId: root.expressID,
      id: best.id,
      scopeTop,
      inScope: best.paths.filter((path) => path[0] === scopeTop).map((path) => path.join('/')),
      outOfScope: best.paths.filter((path) => path[0] !== scopeTop).map((path) => path.join('/')),
    }
  })
  expect(reused, 'as1 reuses a part under two of its children').not.toBeNull()
  return reused as Reused
}


/**
 * The selection is the listed occurrences: in the store's rows, in its
 * instances, and in what the scene paints; none of the twins outside the
 * scope.
 *
 * @param page Playwright page
 * @param listed the occurrence paths the scoped list showed (and so Enter selects)
 * @param reused the part, for its twins outside the scope
 */
async function expectSelectedExactly(page: Page, listed: string[], reused: Reused) {
  const expected = await instancesOf(page, listed)
  const twins = await instancesOf(page, reused.outOfScope)
  expect(expected.length, 'the listed occurrences have geometry').toBeGreaterThan(0)
  expect(twins.length, 'the twins have geometry').toBeGreaterThan(0)
  await expect.poll(() => selectionState(page)).toEqual({
    rows: [...listed].sort(),
    instances: expected,
  })
  await expect.poll(() => paintedInstances(page)).toBe(expected.length)
  const {instances} = await selectionState(page)
  expect(instances.filter((id) => twins.includes(id)), 'no twin outside the scope is selected').toEqual([])
}


/**
 * Isolate leaves exactly the selection drawn; Hide removes exactly it.
 *
 * @param page Playwright page
 * @param listed the selected occurrence paths
 * @param total instances drawn with nothing hidden
 */
async function expectIsolateAndHideExactly(page: Page, listed: string[], total: number) {
  const count = (await instancesOf(page, listed)).length
  await selectionAction(page, 'SelectionMenu-Isolate')
  await expect.poll(() => visibleInstances(page)).toBe(count)
  await selectionAction(page, 'SelectionMenu-Isolate')
  await expect.poll(() => visibleInstances(page)).toBe(total)
  await selectionAction(page, 'SelectionMenu-Hide')
  await expect.poll(() => visibleInstances(page)).toBe(total - count)
}


/**
 * @param page Playwright page
 * @param item the selection menu's item
 */
async function selectionAction(page: Page, item: string) {
  await page.getByTestId('SelectionChip-Button').click()
  await page.getByTestId(item).click()
  // The menu stays open for Isolate (a toggle); close it for the next action.
  if (await page.getByTestId('SelectionMenu').isVisible()) {
    await page.keyboard.press('Escape')
  }
  await expect(page.getByTestId('SelectionMenu')).toBeHidden()
}


/**
 * @param dropdown the path dropdown
 * @return the occurrence paths of the results list's rows, sorted
 */
async function listedPaths(dropdown: Locator): Promise<string[]> {
  return (await dropdown.getByTestId('PathDropdown-Result')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-occurrence-path') ?? ''))).sort()
}


/**
 * @param dropdown the path dropdown
 * @param id the part's express id
 * @return each of the part's result rows: its path and whether it shows selected
 */
async function hitStates(dropdown: Locator, id: number): Promise<Array<{path: string, selected: boolean}>> {
  return await dropdown.locator(`[data-testid="PathDropdown-Result"][data-express-id="${id}"]`)
    .evaluateAll((rows) => rows.map((row) => ({
      path: row.getAttribute('data-occurrence-path') ?? '',
      selected: row.getAttribute('aria-selected') === 'true',
    })))
}


/**
 * @param page Playwright page
 * @return the store's occurrence rows (as paths) and selected instances, sorted
 */
function selectionState(page: Page): Promise<{rows: string[], instances: number[]}> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const state = (window as any).useStore.getState()
    return {
      rows: (state.selectedOccurrenceRows ?? []).map((row: any) => row.occurrencePath.join('/')).sort(),
      instances: [...(state.selectedInstanceIds ?? [])].map(Number).sort((a, b) => a - b),
    }
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * @param page Playwright page
 * @param paths occurrence paths, `/`-joined
 * @return the instances at and below them, as the viewer resolves them, sorted
 */
function instancesOf(page: Page, paths: string[]): Promise<number[]> {
  return page.evaluate((wanted) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const viewer = (window as any).useStore.getState().viewer
    const out = new Set<number>()
    for (const path of wanted) {
      viewer.getInstanceIdsForOccurrencePath(0, path.split('/').map(Number), {includeDescendants: true})
        .forEach((id: number) => out.add(Number(id)))
    }
    return [...out].sort((a, b) => a - b)
  }, paths)
}


/**
 * @param page Playwright page
 * @return how many batched instances carry the selection's paint
 */
function paintedInstances(page: Page): Promise<number> {
  return page.evaluate(() => {
    let painted = 0
    /* eslint-disable @typescript-eslint/no-explicit-any */
    ;(window as any).useStore.getState().viewer.isolator.ifcModel.traverse((obj: any) => {
      painted += obj.userData?.batchedHighlight?.selSet?.size ?? 0
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return painted
  })
}


/**
 * @param page Playwright page
 * @return how many batched instances are drawn
 */
function visibleInstances(page: Page): Promise<number> {
  return page.evaluate(() => {
    let visible = 0
    /* eslint-disable @typescript-eslint/no-explicit-any */
    ;(window as any).useStore.getState().viewer.isolator.ifcModel.traverse((obj: any) => {
      if (obj.isBatchedMesh && obj.instanceParents) {
        for (let batchId = 0; batchId < obj.instanceParents.length; batchId++) {
          visible += obj.getVisibleAt(batchId) ? 1 : 0
        }
      }
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return visible
  })
}
