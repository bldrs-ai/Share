import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, pauseViewerRendering, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * #2531: a shift-click multi-selection on a STEP model holds occurrences,
 * not ids (design/new/step-occurrence-selection.md, "A multi-selection
 * carries its occurrences"). For every user, no flag.
 *
 * NIST `as1-oc-214.stp` places its l-bracket-assembly twice under `as1`, so
 * the `l-bracket` part inside it has one id at two paths. A shift-click on
 * the second copy's row used to toggle the id: with the first copy already
 * selected it read as "selected" and emptied the selection; and a
 * multi-selection holding the id lit, hid and linked both copies.
 *
 * Checked through the scene (the batch's painted selection set, what Hide
 * leaves drawn), the NavTree rows, and the `#sel:` link reopened.
 */

const AS1_PATH = '/share/v/gh/bldrs-ai/test-models/main/step/nist/as1-oc-214.stp'
const ASSEMBLY = 'l-bracket-assembly'
const PART = 'l-bracket'
const READY_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = 240_000


describeMobileAndDesktop('NavTree multi-selection of a reused STEP part (#2531)', () => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })


  test('shift-clicks add and remove one occurrence at a time; highlight, Hide and the link follow', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    const {navigateAndWaitForModel} = await setupVirtualPathIntercept(page, AS1_PATH, '')
    await navigateAndWaitForModel()
    await waitForModelReady(page, READY_TIMEOUT_MS)
    await pauseViewerRendering(page)
    const total = await visibleInstances(page)
    const parts = await openBothCopies(page)

    // One copy, then the other added: two occurrences of one id.
    await parts.nth(0).getByTestId('NavTreeNodeLabel').click()
    const first = await selectedInstances(page)
    expect(first.length).toBeGreaterThan(0)
    await parts.nth(1).getByTestId('NavTreeNodeLabel').click({modifiers: ['Shift']})
    await expect(parts.nth(0)).toHaveAttribute('data-is-selected', 'true')
    await expect(parts.nth(1)).toHaveAttribute('data-is-selected', 'true')
    await expect.poll(async () => (await selectedInstances(page)).length).toBe(2 * first.length)
    await expect.poll(() => paintedInstances(page)).toBe(2 * first.length)
    await expect.poll(() => hashToken(page, 'sel')).toMatch(/^o[\d.]+,o[\d.]+$/)

    // The first copy taken out: the second stays, alone.
    await parts.nth(0).getByTestId('NavTreeNodeLabel').click({modifiers: ['Shift']})
    await expect(parts.nth(0)).toHaveAttribute('data-is-selected', 'false')
    await expect(parts.nth(1)).toHaveAttribute('data-is-selected', 'true')
    await expect.poll(async () => (await selectedInstances(page)).length).toBe(first.length)
    const second = await selectedInstances(page)
    expect(second.filter((id) => first.includes(id)), 'the copy taken out is not lit').toEqual([])
    await expect.poll(() => paintedInstances(page)).toBe(first.length)
    // One occurrence, but not the path's (the first click's): the link says which.
    await expect.poll(() => hashToken(page, 'sel')).toMatch(/^o[\d.]+$/)

    // The link reopens the second copy alone.
    await page.reload()
    await waitForModelReady(page, READY_TIMEOUT_MS)
    await pauseViewerRendering(page)
    await expect.poll(async () => (await selectedInstances(page)).join(',')).toBe(second.join(','))
    await expect.poll(() => paintedInstances(page)).toBe(first.length)
    const reopened = await openBothCopies(page)
    await expect(reopened.nth(0)).toHaveAttribute('data-is-selected', 'false')
    await expect(reopened.nth(1)).toHaveAttribute('data-is-selected', 'true')

    // Hide takes that copy only.
    await closeTree(page)
    await page.getByTestId('Hide').click()
    await expect.poll(() => visibleInstances(page)).toBe(total - first.length)
  })
})


/**
 * Open the NavTree down to the part under both copies of the assembly.
 *
 * @param page Playwright page
 * @return the part's two rows
 */
async function openBothCopies(page: Page) {
  const panel = page.getByTestId('NavTreePanel')
  if (!await panel.isVisible()) {
    await page.getByTestId('control-button-navigation').click()
  }
  await expect(panel).toBeVisible()
  const expand = async (row: ReturnType<Page['locator']>) => {
    if (await row.getAttribute('data-is-expanded') === 'false') {
      await row.getByTestId('NavTreeNodeToggle').click()
    }
  }
  await expand(panel.locator('[data-node-label="as1"]').first())
  const assemblies = panel.locator(`[data-node-label="${ASSEMBLY}"]`)
  await expect(assemblies).toHaveCount(2)
  await expand(assemblies.nth(0))
  await expand(assemblies.nth(1))
  const parts = panel.locator(`[data-node-label="${PART}"]`)
  await expect(parts).toHaveCount(2)
  return parts
}


/**
 * Close the NavTree, which covers the element controls on a phone.
 *
 * @param page Playwright page
 */
async function closeTree(page: Page) {
  if (await page.getByTestId('NavTreePanel').isVisible()) {
    await page.getByTestId('control-button-navigation').click()
  }
  await expect(page.getByTestId('NavTreePanel')).not.toBeVisible()
}


/**
 * @param page Playwright page
 * @param name the hash term
 * @return the term's value, or null
 */
function hashToken(page: Page, name: string): string | null {
  const hash = new URL(page.url()).hash.replace(/^#/, '')
  const term = hash.split(';').find((part) => part.startsWith(`${name}:`))
  return term === undefined ? null : term.substring(name.length + 1)
}


/**
 * @param page Playwright page
 * @return the store's selected instances, sorted
 */
function selectedInstances(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [...((window as any).useStore.getState().selectedInstanceIds ?? [])].map(Number).sort((a, b) => a - b))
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
