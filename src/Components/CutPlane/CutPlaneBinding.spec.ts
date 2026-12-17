import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, returningUserVisitsHomepageWaitForModel, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * #2612: the cut planes' actions and the clipper's binding live outside the
 * Section menu (Components/CutPlane/cutPlaneActions.js, useClipperBinding.js),
 * so the same user actions work in both shells:
 *
 * - a plane added from the menu is in the `#cp:` link, and the Delete key
 *   takes it out of the scene, the menu and the link together (the key used
 *   to go to the clipper alone);
 * - a cold `#cp:` link is applied, and a drag on its plane still reaches the
 *   link while an element is isolated (the menu, and with it the binding,
 *   used to go when isolation began).
 */
const SHELLS = [
  {name: 'old shell', search: ''},
  {name: 'new shell', search: '?feature=shell2'},
]
// The home model with one element selected: isolation needs a selection.
const SELECTED_ELEMENT_PATH = '/share/v/p/index.ifc/81/621'
const TEST_TIMEOUT_MS = 120_000
const LINK_TIMEOUT_MS = 10_000
const DRAG_OFFSET = 0.5


/**
 * @param page
 * @return the menu's cut planes
 *   (the store's) and the clipper's, by direction
 */
function planes(page: Page): Promise<{store: string[], scene: string[]}> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const s = (window as any).store.getState()
    return {
      store: s.cutPlanes.map((plane: {direction: string}) => plane.direction),
      scene: (s.viewer?.clipper?.planes ?? []).map((plane: {direction: string}) => plane.direction),
    }
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * Add the Plan (y) plane from the menu of whichever shell is showing.
 *
 * @param page
 * @param isShell2
 */
async function addPlanFromMenu(page: Page, isShell2: boolean) {
  if (isShell2) {
    await page.getByTestId('BottomBar2-VisionButton').click()
    await page.getByRole('menu', {name: 'Vision'}).getByTestId('VisionMenu-Cut').click()
    await page.getByRole('region', {name: 'Cut planes'}).getByTestId('menu-item-plan').click()
  } else {
    await page.getByTestId('control-button-cut-plane').click()
    await page.getByTestId('menu-item-plan').click()
  }
}


/**
 * Put the pointer on the first plane's arrow and press Delete on the canvas,
 * as the user does.
 *
 * @param page
 */
async function deleteWithKey(page: Page) {
  const point = await page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const viewer = (window as any).store.getState().viewer
    const arrow = viewer.context.getScene().children.find((o: any) => o.userData?.isClippingControl)
    const ndc = arrow.position.clone().project(viewer.context.getCamera())
    const canvas = viewer.context.getDomElement() as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    canvas.focus()
    return {
      x: Math.round(rect.left + (((ndc.x + 1) / 2) * rect.width)),
      y: Math.round(rect.top + (((1 - ndc.y) / 2) * rect.height)),
    }
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
  await page.mouse.move(point.x - 10, point.y - 10)
  await page.mouse.move(point.x, point.y, {steps: 5})
  await page.keyboard.press('Delete')
}


describeMobileAndDesktop('Cut planes, in either shell', () => {
  for (const shell of SHELLS) {
    const isShell2 = shell.search !== ''

    test.describe(shell.name, () => {
      test.beforeEach(async ({page}) => {
        test.setTimeout(TEST_TIMEOUT_MS)
        await homepageSetup(page)
      })

      test('a plane added from the menu is in the link, and Delete takes it out of all three', async ({page}) => {
        await returningUserVisitsHomepageWaitForModel(page, shell.search)
        await addPlanFromMenu(page, isShell2)
        await expect.poll(async () => await planes(page)).toEqual({store: ['y'], scene: ['y']})
        await expect(page).toHaveURL(/[#;]cp:y/)

        await deleteWithKey(page)
        await expect.poll(async () => await planes(page), {timeout: LINK_TIMEOUT_MS}).toEqual({store: [], scene: []})
        await expect(page).not.toHaveURL(/[#;]cp:/)
      })

      test('a cold #cp: link is applied, and a drag on it still follows into the link while isolated', async ({page}) => {
        await setIsReturningUser(page.context())
        await openLinkCold(page, `${SELECTED_ELEMENT_PATH}${shell.search}#cp:x=1`)
        await waitForModelReady(page)
        await expect.poll(async () => await planes(page)).toEqual({store: ['x'], scene: ['x']})

        // Isolation unmounted the old shell's menu, and the binding with it.
        await page.evaluate(() => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const s = (window as any).store.getState()
          s.viewer.isolator.toggleIsolationMode()
        })
        await expect.poll(() => page.evaluate(() =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).store.getState().isTempIsolationModeOn)).toBe(true)
        expect(await planes(page)).toEqual({store: ['x'], scene: ['x']})

        // A drag: the plane moves, and the clipper reports it.
        await page.evaluate((delta) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const clipper = (window as any).store.getState().viewer.clipper
          clipper.planes[0].plane.constant += delta
          clipper.onPlaneMoved?.()
        }, DRAG_OFFSET)
        await expect.poll(() => new URL(page.url()).hash, {timeout: LINK_TIMEOUT_MS}).toMatch(/cp:x=1\.5/)
      })
    })
  }
})
