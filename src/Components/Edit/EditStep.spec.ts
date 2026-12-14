import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * Editing a STEP model (create-300 L2, model-edit.md §5.2 and §6c): an
 * element is an occurrence, named by its NAUO path, because a STEP row's id
 * is its product's and every use of a reused part shares it.
 *
 * `index.step` is the Bldrs logo as an assembly: seven `Together` leaf
 * occurrences under Build / Every / Thing, made of two products used four
 * and three times (tools/models/README.md). So deleting one leaf is exactly
 * the case an element keyed by product id would get wrong: it would take
 * every use of that product with it.
 */
const STEP_PATH = '/share/v/p/index.step'
const LEAF = 'Together'
const LEAF_COUNT = 7
const TEST_TIMEOUT_MS = 90_000
const TWO_LOADS_TIMEOUT_MS = 150_000


/**
 * Open the hosted STEP model with editing on and its tree open down to the
 * leaf occurrences.
 *
 * @param page
 * @return the leaf rows
 */
async function openStepTree(page: Page) {
  await page.goto(`${STEP_PATH}?feature=edit`)
  await waitForModelReady(page)
  await expect(page.getByTestId('control-button-edit')).toBeVisible()
  return await leafRows(page)
}


/**
 * @param page
 * @return the NavTree's leaf occurrence rows, the tree opened down to them
 */
async function leafRows(page: Page) {
  const panel = page.getByTestId('NavTreePanel')
  if (!await panel.isVisible()) {
    await page.getByTestId('control-button-navigation').click()
  }
  await expect(panel).toBeVisible()
  for (const label of ['Bldrs', 'Build', 'Every', 'Thing']) {
    const row = panel.locator(`[data-node-label="${label}"]`).first()
    if (await row.getAttribute('data-is-expanded') === 'false') {
      await row.getByTestId('NavTreeNodeToggle').click()
    }
  }
  return panel.locator(`[data-node-label="${LEAF}"]`)
}


/**
 * @param page
 */
async function closeTree(page: Page) {
  if (await page.getByTestId('NavTreePanel').isVisible()) {
    await page.getByTestId('control-button-navigation').click()
  }
  await expect(page.getByTestId('NavTreePanel')).not.toBeVisible()
}


/**
 * @param page
 * @return the occurrence path of every live instance in the scene, sorted,
 *   read from the batches' own tables
 */
async function liveOccurrences(page: Page): Promise<string[]> {
  return await page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const paths: string[] = []
    ;(window as any).store.getState().model.traverse((o: any) => {
      if (!o.isBatchedMesh) {
        return
      }
      // three's own record of which instance ids are in use.
      o._instanceInfo.forEach((info: any, batchId: number) => {
        if (info.active) {
          paths.push((o.instanceOccurrencePaths?.[batchId] ?? []).join('/'))
        }
      })
    })
    return paths.sort()
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * @param page
 * @return the occurrence path the selection holds, joined
 */
async function selectedOccurrence(page: Page): Promise<string> {
  return await page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((window as any).store.getState().selectedOccurrencePath ?? []).join('/'))
}


/**
 * Pick an item of the Edit menu, as a pointer or a finger does.
 *
 * @param page
 * @param item the item's test id
 */
async function editMenu(page: Page, item: string) {
  await page.getByTestId('control-button-edit').click()
  await page.getByTestId(item).click()
  await expect(page.getByTestId('menu-edit')).toBeHidden()
}


describeMobileAndDesktop('Edit: a STEP model, by occurrence', () => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })

  test('deletes the one occurrence selected, not every use of its part, and undo brings it back', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    const leaves = await openStepTree(page)
    await expect(leaves).toHaveCount(LEAF_COUNT)
    const before = await liveOccurrences(page)
    expect(before).toHaveLength(LEAF_COUNT)

    await leaves.nth(0).getByTestId('NavTreeNodeLabel').click()
    await expect.poll(() => selectedOccurrence(page)).not.toBe('')
    const deleted = await selectedOccurrence(page)
    await closeTree(page)
    await editMenu(page, 'edit-delete')

    // Just that occurrence: its part's other uses are still drawn.
    await expect.poll(() => liveOccurrences(page)).toEqual(before.filter((path) => path !== deleted))
    expect(await selectedOccurrence(page)).toBe('')
    await expect(await leafRows(page)).toHaveCount(LEAF_COUNT - 1)

    await closeTree(page)
    await editMenu(page, 'edit-undo')
    await expect.poll(() => liveOccurrences(page)).toEqual(before)
    await expect(await leafRows(page)).toHaveCount(LEAF_COUNT)
  })

  test('a saved delete is replayed when the model is opened again', async ({page}) => {
    // The second load is a cache hit, which must carry the same source
    // hash as the first for the saved `o` ref to be replayed over it
    // (model/sourceHash.js).
    test.setTimeout(TWO_LOADS_TIMEOUT_MS)
    const leaves = await openStepTree(page)
    const before = await liveOccurrences(page)
    await leaves.nth(2).getByTestId('NavTreeNodeLabel').click()
    await expect.poll(() => selectedOccurrence(page)).not.toBe('')
    const deleted = await selectedOccurrence(page)
    await closeTree(page)
    await editMenu(page, 'edit-delete')
    const after = before.filter((path) => path !== deleted)
    await expect.poll(() => liveOccurrences(page)).toEqual(after)

    await page.reload()
    await waitForModelReady(page)
    await expect.poll(() => liveOccurrences(page)).toEqual(after)
    // Replayed into the log, so it can be undone.
    await editMenu(page, 'edit-undo')
    await expect.poll(() => liveOccurrences(page)).toEqual(before)
  })
})
