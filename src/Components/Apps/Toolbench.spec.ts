import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {
  homepageSetup,
  setIsReturningUser,
  visitHomepageWaitForModel,
} from '../../tests/e2e/utils'
import {visitWithWorkspace} from '../../tests/e2e/workspace'


/**
 * Toolbench apps (design/tracks/apps-t300.md §"Toolbench sources"): Share
 * lists the apps a toolbench publishes in `<base>apps.json` and runs each in
 * a sandboxed frame, in both shells. bio-tools' Xenobot is the first.
 *
 * Nothing leaves the machine: the toolbench's apps.json and the app's page
 * are answered by `page.route`, at the real URLs, so the frame is genuinely
 * cross-origin to the test server (which is what turns the sandbox on).
 *
 * The app's page does two things only a working frame can show, in script:
 * it writes its own origin into the document (the sandbox kept
 * `allow-scripts` and `allow-same-origin`), and it renders `bridge port` once
 * Share's `init` message arrives with a port (the bridge posted to the app's
 * exact origin: a wrong target origin makes the browser drop it).
 */

const TOOLBENCH = 'https://bldrs-ai.github.io'
const APP = 'Xenobot'
const APP_DESCRIPTION = 'Xenobot viewer (test)'
const APP_URL = `${TOOLBENCH}/bio-tools/xenobot/index.html`
const SANDBOX = 'allow-scripts allow-same-origin allow-downloads'
const SHELL2 = '?feature=shell2'

const APPS_JSON = [{
  id: 'xenobot',
  name: APP,
  description: APP_DESCRIPTION,
  entry: 'index.html',
  bridge: 1,
  permissions: [],
}]

const APP_HTML = `<!doctype html>
<html><body>
<h1>Xenobot app</h1>
<p id="origin"></p>
<p id="bridge">no bridge</p>
<script>
  document.getElementById('origin').textContent = 'origin ' + location.origin
  window.addEventListener('message', (e) => {
    if (e.data === 'init' && e.ports.length === 1) {
      document.getElementById('bridge').textContent = 'bridge port'
    }
  })
</script>
</body></html>`


/**
 * Answer the toolbench's two URLs from here, with the CORS header GitHub
 * Pages sends, so Share's fetch of apps.json passes as it does for real.
 *
 * @param page
 * @param appsJson What apps.json answers
 */
async function mockToolbench(page: Page, appsJson: unknown = APPS_JSON) {
  await page.route(`${TOOLBENCH}/bio-tools/apps.json`, (route) => route.fulfill({
    contentType: 'application/json',
    headers: {'access-control-allow-origin': '*'},
    body: JSON.stringify(appsJson),
  }))
  await page.route(APP_URL, (route) => route.fulfill({contentType: 'text/html', body: APP_HTML}))
}


/**
 * The frame is sandboxed, shows the app's own origin and got the bridge port.
 *
 * @param page
 * @param testId The frame wrapper's test id, or null for the frame on the page
 */
async function expectSandboxedAppRunning(page: Page, testId: string | null) {
  const frameSelector = testId ? `[data-testid="${testId}"] iframe` : 'iframe[src*="bio-tools"]'
  await expect(page.locator(frameSelector)).toHaveAttribute('sandbox', SANDBOX)
  await expect(page.locator(frameSelector)).toHaveAttribute('src', APP_URL)
  const app = page.frameLocator(frameSelector)
  await expect(app.locator('#origin')).toHaveText(`origin ${TOOLBENCH}`)
  await expect(app.locator('#bridge')).toHaveText('bridge port')
}


describeMobileAndDesktop('Toolbench apps, old shell (?feature=workspace)', () => {
  test.beforeEach(async ({page, context}) => {
    await homepageSetup(page)
    await setIsReturningUser(context)
    await mockToolbench(page)
  })

  test('the toolbench app is listed and runs sandboxed', async ({page}) => {
    await visitWithWorkspace(page)
    await page.getByTestId('control-button-apps').click()
    // Both the built-in and the toolbench app are listed.
    await expect(page.getByText('Events Logger')).toBeVisible()
    await page.getByText(APP_DESCRIPTION).click()
    await expect(page.getByTestId('AppPanel')).toBeVisible()
    await expectSandboxedAppRunning(page, null)
  })

  test('an unreachable toolbench lists only the built-in app', async ({page}) => {
    await page.route(`${TOOLBENCH}/bio-tools/apps.json`, (route) => route.abort('failed'))
    await visitWithWorkspace(page)
    await page.getByTestId('control-button-apps').click()
    await expect(page.getByText('Events Logger')).toBeVisible()
    await expect(page.getByText(APP_DESCRIPTION)).toHaveCount(0)
  })
})


describeMobileAndDesktop('Toolbench apps, new shell (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page, context}) => {
    await homepageSetup(page)
    await setIsReturningUser(context)
    await mockToolbench(page)
  })

  /**
   * @param page
   */
  async function openApps(page: Page) {
    await visitHomepageWaitForModel(page, {search: SHELL2, pauseRenderer: true})
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
    if (ff.isMobile) {
      await page.getByRole('button', {name: 'More'}).click()
      await page.getByRole('menuitem', {name: 'Apps'}).click()
    } else {
      await page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true}).click()
    }
  }

  test('the toolbench app is listed and runs sandboxed', async ({page}) => {
    await openApps(page)
    const row = page.getByTestId(`AppsDrawer-Available-${APP}`)
    await expect(row).toBeVisible()
    await expect(page.getByTestId('AppsDrawer-Available-ExampleApp')).toBeVisible()
    await row.getByRole('button', {name: APP, exact: true}).click()
    await expectSandboxedAppRunning(page, `AppFrame-${APP}`)
  })

  test('the built-in app stays unsandboxed', async ({page}) => {
    await openApps(page)
    await page.getByTestId('AppsDrawer-Available-ExampleApp').getByRole('button', {name: 'ExampleApp', exact: true}).click()
    const frame = page.locator('[data-testid="AppFrame-ExampleApp"] iframe')
    await expect(frame).toBeVisible()
    await expect(frame).not.toHaveAttribute('sandbox', /.*/)
  })

  test('a manifest with an unknown bridge version is not listed', async ({page}) => {
    await mockToolbench(page, [{...APPS_JSON[0], bridge: 2}])
    await openApps(page)
    await expect(page.getByTestId('AppsDrawer-Available-ExampleApp')).toBeVisible()
    await expect(page.getByTestId(`AppsDrawer-Available-${APP}`)).toHaveCount(0)
  })
})
