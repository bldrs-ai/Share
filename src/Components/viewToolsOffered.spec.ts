import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {waitForModelReady} from '../tests/e2e/models'
import {homepageSetup, setIsReturningUser} from '../tests/e2e/utils'


/**
 * #2616: "isolation hides Cut and the view cube" is one condition
 * (elementsActions.js#viewToolsOffered), read by both shells. The user
 * isolates an element, then finds Cut and the view cube gone (the old
 * shell) or Cut disabled with the reason and the view cube switch and
 * widget gone (`?feature=shell2`), with Hide still live (#2546), and leaving
 * isolation brings them back.
 *
 * Asserted on what the user sees, with the store read only for the
 * isolation flag, so a condition read from the wrong place fails here.
 */

const TEST_TIMEOUT_MS = 90_000
// An IfcProduct in index.ifc under its root: opening it selects it (the same
// element viewCube.spec.ts and IfcIsolator.spec.ts isolate).
const ISOLATE_PATH = '/share/v/p/index.ifc/81/621'


/** @return whether the store says an isolation is on */
function isIsolated(page: Page): Promise<boolean> {
  return page.evaluate(() => Boolean(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).store.getState().isTempIsolationModeOn))
}


/**
 * Open the model at a selected element, as a returning user.
 *
 * @param page
 * @param query a feature query string, or ''
 */
async function openSelected(page: Page, query: string) {
  await homepageSetup(page)
  await setIsReturningUser(page.context())
  await page.goto(`${ISOLATE_PATH}${query}`)
  await waitForModelReady(page)
}


describeMobileAndDesktop('View tools offered (old shell)', () => {
  test('isolating hides Cut and the view cube, Hide stays; leaving brings them back', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await openSelected(page, '')
    await expect(page.getByTestId('RootLandscape-RootStack')).toBeVisible()

    const cut = page.getByTestId('control-button-cut-plane')
    // By test id: a button's name goes while its tooltip is open under the pointer.
    const hide = page.getByTestId('Hide')
    const cubeToggle = page.getByTestId('control-button-view-cube')
    const cube = page.getByTestId('view-cube')
    await cubeToggle.click()
    await expect(cube).toBeVisible()
    await expect(cut).toBeVisible()
    await expect(hide).toBeVisible()

    await page.getByRole('button', {name: 'Isolate', exact: true}).click()
    await expect.poll(() => isIsolated(page)).toBe(true)
    await expect(cut).toHaveCount(0)
    await expect(hide).toBeVisible()
    await expect(cubeToggle).toHaveCount(0)
    await expect(cube).toHaveCount(0)

    await page.getByRole('button', {name: 'Isolate', exact: true}).click()
    await expect.poll(() => isIsolated(page)).toBe(false)
    await expect(cut).toBeVisible()
    await expect(hide).toBeVisible()
    await expect(cubeToggle).toBeVisible()
    await expect(cube).toBeVisible()
  })
})


describeMobileAndDesktop('View tools offered (?feature=shell2)', () => {
  test('isolating disables Cut and drops the view cube, Hide stays; leaving brings them back', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await openSelected(page, '?feature=shell2')
    await expect(page.getByTestId('ShellRoot')).toBeVisible()

    const eye = page.getByTestId('BottomBar2-VisionButton')
    const vision = page.getByRole('menu', {name: 'Vision'})
    const openVision = async () => {
      await eye.click()
      await expect(vision).toBeVisible()
    }
    const cut = vision.getByTestId('VisionMenu-Cut')
    const hide = vision.getByTestId('VisionMenu-Hide')
    const cube = page.getByTestId('view-cube')
    const cubeSwitch = page.getByTestId('ViewCard-ViewCube')

    // Turn the cube on from the Display card, where the new shell has its switch.
    await openVision()
    await expect(cut).not.toHaveAttribute('aria-disabled', 'true')
    await expect(hide).not.toHaveAttribute('aria-disabled', 'true')
    await vision.getByTestId('VisionMenu-Display').click()
    await cubeSwitch.click()
    await expect(cube).toBeVisible()
    await page.keyboard.press('Escape')

    await openVision()
    await vision.getByTestId('VisionMenu-Isolate').click()
    await expect.poll(() => isIsolated(page)).toBe(true)
    await expect(cut).toHaveAttribute('aria-disabled', 'true')
    await expect(cut).toContainText('Leave isolation first')
    await expect(hide).not.toHaveAttribute('aria-disabled', 'true')
    await expect(cube).toHaveCount(0)
    await vision.getByTestId('VisionMenu-Display').click()
    await expect(page.getByTestId('ViewCard-DisplayBody')).toBeAttached()
    await expect(cubeSwitch).toHaveCount(0)
    await page.keyboard.press('Escape')

    await openVision()
    await vision.getByTestId('VisionMenu-Isolate').click()
    await expect.poll(() => isIsolated(page)).toBe(false)
    await expect(cut).not.toHaveAttribute('aria-disabled', 'true')
    await expect(hide).not.toHaveAttribute('aria-disabled', 'true')
    await expect(cube).toBeVisible()
    await vision.getByTestId('VisionMenu-Display').click()
    await expect(cubeSwitch).toBeVisible()
  })
})
