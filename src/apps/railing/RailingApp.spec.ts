import {expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {
  homepageSetup,
  returningUserVisitsHomepageWaitForModel,
  waitForModel,
} from '../../tests/e2e/utils'


/**
 * Runs in the page. `window.store` is the test build's dev handle
 * (BaseRoutes.jsx), untyped here.
 *
 * @return the loaded model's extent along the viewer's up axis, 0 with none
 */
function modelHeight(): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const model = (window as any).store.getState().model
  let low = Infinity
  let high = -Infinity
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model?.traverse?.((node: any) => {
    const position = node.geometry?.attributes?.position
    for (let i = 0; position && i < position.count; i++) {
      low = Math.min(low, position.getY(i))
      high = Math.max(high, position.getY(i))
    }
  })
  return high > low ? high - low : 0
}


/**
 * The Railing app (public/widgets/railing.html, src/apps/railing/): open it
 * from the Apps drawer, solve a curved handrail piece from measurements,
 * and hand the piece to the viewer as a model.
 */
describeMobileAndDesktop('Railing app', () => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await returningUserVisitsHomepageWaitForModel(page)
    await page.getByTestId('control-button-apps').click()
    await page.getByText('Solve the curved handrail piece').click()
  })

  test('solves the piece from the measurements and follows a change', async ({page}) => {
    const app = page.frameLocator('iframe[title="Railing"]')
    // The defaults are the site's turn: 9" up over a 6-1/2" half turn.
    await expect(app.locator('#summary')).toContainText('38.5°')
    const lastStation = app.locator('#stations tr').last()
    await expect(lastStation).toContainText('9"')
    await expect(lastStation).toContainText('180°')

    await app.locator('input[name="up"]').fill('12')
    await expect(lastStation).toContainText('12"')

    // A rail wider than the turn can't be built: the app says why and
    // shows no numbers.
    await app.locator('input[name="width"]').fill('7')
    await expect(app.getByRole('alert')).toContainText('across must be more than the rail width')
    await expect(app.locator('#results')).toBeHidden()
  })

  test('shows the piece in the viewer as a local model', async ({page}) => {
    const app = page.frameLocator('iframe[title="Railing"]')
    await app.getByRole('button', {name: 'Show in viewer'}).click()
    await expect(page).toHaveURL(/\/v\/local-only\/.+\.obj/)
    await waitForModel(page)
    // The app is still there with its numbers, and heard back from the host.
    await expect(app.locator('#status')).toHaveText('Shown in the viewer.')
    // What is on screen is the piece itself: the default measurements make
    // a piece 11" high, and the app writes millimetres.
    const PIECE_HEIGHT_MM = 279.4
    const WITHIN_MM = 2
    await expect.poll(() => page.evaluate(modelHeight)).toBeGreaterThan(PIECE_HEIGHT_MM - WITHIN_MM)
    expect(await page.evaluate(modelHeight)).toBeLessThan(PIECE_HEIGHT_MM + WITHIN_MM)
  })
})
