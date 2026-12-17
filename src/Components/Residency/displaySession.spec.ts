import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * The model's display is the model session's, not the Display menu's (#2613;
 * session/display/modelDisplay.js, design/new/model-display-controls.md §6.5).
 * In both shells, on a desktop and a phone:
 *
 * - A display axis changed by hand in the Display menu reaches the scene and
 *   the link's `#d:` term.
 * - A cold `#d:` link is applied by the restore step, with no Display menu
 *   mounted: wireframe on every material, and half the model evicted, which
 *   only the model's own residency controller can do. In the new shell the
 *   Display card, the only place the menu is drawn, stays closed throughout;
 *   in the old shell the menu's popover is never opened.
 *
 * Fixture: the colorless NIST as1 variant (displayPermalink.spec.ts's).
 */

const AS1_PATH = '/share/v/gh/bldrs-ai/test-models/main/step/nist/as1-colorless.stp'
const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 120_000
const LINK_TIMEOUT_MS = 10_000
const HALF_RESIDENCY = 50


/**
 * @param page
 * @return wireframe and total material counts on the store's model
 */
function wireframeState(page: Page): Promise<{wireframe: number, total: number}> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const model = (window as any).store?.getState().model
    let wireframe = 0
    let total = 0
    model?.traverse?.((obj: any) => {
      if (!obj.isMesh && !obj.isBatchedMesh) {
        return
      }
      const mats = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : [])
      for (const mat of mats) {
        total++
        if (mat.wireframe) {
          wireframe++
        }
      }
    })
    return {wireframe, total}
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * @param page
 * @return visible and total batched instances, as the renderer draws them
 */
function batchedVisibility(page: Page): Promise<{visible: number, total: number}> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const model = (window as any).store?.getState().model
    let visible = 0
    let total = 0
    model?.traverse?.((obj: any) => {
      if (!obj.isBatchedMesh) {
        return
      }
      const count = obj.instanceParents?.length ?? 0
      for (let index = 0; index < count; index++) {
        total++
        if (obj.getVisibleAt(index)) {
          visible++
        }
      }
    })
    return {visible, total}
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * @param page
 * @return the page's `#d:` token, or null
 */
function displayToken(page: Page): Promise<string | null> {
  return page.evaluate(() =>
    window.location.hash.substring(1).split(';').find((set) => set.startsWith('d:')) ?? null)
}


/**
 * Open AS1 cold at `suffix` (query and/or hash) and wait for it to be ready.
 *
 * @param page
 * @param suffix
 */
async function openCold(page: Page, suffix: string) {
  await homepageSetup(page)
  await setIsReturningUser(page.context())
  const {waitForModelResponse} = await setupVirtualPathIntercept(page, AS1_PATH, '')
  await Promise.all([
    waitForModelResponse(),
    page.goto(`${AS1_PATH}${suffix}`, {waitUntil: 'domcontentloaded'}),
  ])
  await waitForModelReady(page)
}


/**
 * Open the Display menu: the old shell's button, or the new shell's Vision
 * menu row and its card.
 *
 * @param page
 * @param isShell2
 */
async function openDisplay(page: Page, isShell2: boolean) {
  if (isShell2) {
    await page.getByTestId('BottomBar2-VisionButton').click()
    await page.getByRole('menu', {name: 'Vision'}).getByTestId('VisionMenu-Display').click()
    await expect(page.getByRole('region', {name: 'Display'})).toBeVisible()
  } else {
    await page.getByTestId('control-button-residency').click()
  }
  await expect(page.getByTestId('shading-mode-group')).toBeVisible()
}


const SHELLS = [
  {name: 'old shell', query: '', isShell2: false},
  {name: 'new shell', query: SHELL2, isShell2: true},
]


describeMobileAndDesktop('The model\'s display, owned by its session', () => {
  for (const {name, query, isShell2} of SHELLS) {
    test.describe(name, () => {
      test('a hand change in the Display menu reaches the scene and the link', async ({page}) => {
        test.setTimeout(TEST_TIMEOUT_MS)
        await openCold(page, query)
        const initial = await wireframeState(page)
        expect(initial.total).toBeGreaterThan(0)
        expect(initial.wireframe).toBe(0)
        expect(await displayToken(page)).toBeNull()

        await openDisplay(page, isShell2)
        await page.getByTestId('shading-mode-wireframe').click()
        await expect.poll(async () => (await wireframeState(page)).wireframe).toBe(initial.total)
        await expect.poll(() => displayToken(page), {timeout: LINK_TIMEOUT_MS}).toBe('d:wire=1')
      })


      test('a cold #d: link is applied with no Display menu mounted', async ({page}) => {
        test.setTimeout(TEST_TIMEOUT_MS)
        await openCold(page, `${query}#d:wire=1,res=${HALF_RESIDENCY}`)

        // Nothing has drawn the menu: its sections are absent from the page,
        // and in the new shell so is the card that hosts them.
        await expect(page.getByTestId('shading-mode-group')).toHaveCount(0)
        await expect(page.getByTestId('residency-slider')).toHaveCount(0)
        if (isShell2) {
          await expect(page.getByRole('region', {name: 'Display'})).toHaveCount(0)
        }

        await expect.poll(async () => {
          const {wireframe, total} = await wireframeState(page)
          return total > 0 && wireframe === total
        }).toBe(true)
        // Eviction is the residency controller's alone, so a partial scene
        // shows the model session built it without the menu.
        await expect.poll(async () => {
          const {visible, total} = await batchedVisibility(page)
          return total > 0 && visible > 0 && visible < total
        }).toBe(true)

        // Opening the menu afterwards shows what the link applied.
        await openDisplay(page, isShell2)
        await expect(page.getByTestId('shading-mode-wireframe').locator('input')).toBeChecked()
        await expect(page.getByTestId('residency-slider').getByRole('slider'))
          .toHaveAttribute('aria-valuenow', `${HALF_RESIDENCY}`)
      })
    })
  }
})
