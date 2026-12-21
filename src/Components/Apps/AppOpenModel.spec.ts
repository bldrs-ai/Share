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
 * An app hands the viewer a model it made (the Apps bridge's `openModel`,
 * AppsMessagesHandler.js; design/new/app-packaging.md). The in-repo example
 * app stands in for any app: apps outside this repo use the same message.
 */
describeMobileAndDesktop('An app opens a model it made', () => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await returningUserVisitsHomepageWaitForModel(page)
    await page.getByTestId('control-button-apps').click()
    await page.getByText('Events Logger').click()
  })

  test('the model replaces the open one and the app hears back', async ({page}) => {
    const app = page.frameLocator('iframe[src="/widgets/event-logger.html"]')
    await app.getByRole('button', {name: 'Open a sample model'}).click()
    await expect(page).toHaveURL(/\/v\/local-only\/.+\.obj/)
    await waitForModel(page)
    await expect(app.locator('#message-from-parent')).toHaveText('Model opened')
    // What is on screen is the app's own pyramid, 80 units high.
    const PYRAMID_HEIGHT = 80
    await expect.poll(() => page.evaluate(modelHeight)).toBe(PYRAMID_HEIGHT)
  })

  // The reply is the load's outcome, not the navigation's (codex on #2656).
  test('a model the viewer cannot open is reported to the app as not opened', async ({page}) => {
    const app = page.frameLocator('iframe[src="/widgets/event-logger.html"]')
    await app.getByRole('button', {name: 'Open a broken model'}).click()
    await expect(app.locator('#message-from-parent')).toHaveText('Model not opened: the viewer could not open it')
  })
})
