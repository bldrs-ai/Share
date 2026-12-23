import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {
  homepageSetup,
  setIsReturningUser,
  waitForModel,
} from '../../tests/e2e/utils'
import {HOME_MODEL, WORKSPACE_FLAG, visitWithWorkspace} from '../../tests/e2e/workspace'


/**
 * Toolbench apps (design/tracks/apps-t300.md §"Toolbench sources"): Share
 * lists the apps a toolbench publishes in `<base>apps.json` and runs each in
 * a sandboxed frame, in both shells. bio-tools' Xenobot is the first.
 *
 * Lazy: the toolbench is a third-party host, so apps.json is requested only
 * once the Apps UI opens (or a cold `#apps:<name>` link or a pinned
 * toolbench app needs it), never on a plain page load.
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

// The service worker (MSW) is blocked in every describe below: a request the
// page makes after the worker controls it is re-issued from the worker,
// where `page.route` can't answer it, and the toolbench is fetched lazily,
// so after. The home model needs no MSW.
const HOME = '/share/v/p/index.ifc'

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
<p id="read"></p>
<button id="load">Read the loaded file</button>
<script>
  document.getElementById('origin').textContent = 'origin ' + location.origin
  let port
  window.addEventListener('message', (e) => {
    if (e.data === 'init' && e.ports.length === 1) {
      port = e.ports[0]
      port.onmessage = ({data}) => {
        if (data.action === 'getLoadedFile') {
          document.getElementById('read').textContent = JSON.stringify(data.response)
        }
      }
      document.getElementById('bridge').textContent = 'bridge port'
    }
  })
  // A bare name, as the aec-tools kit sends it.
  document.getElementById('load').addEventListener('click', () => port.postMessage('getLoadedFile'))
</script>
</body></html>`


/**
 * Answer the toolbench's two URLs from here, with the CORS header GitHub
 * Pages sends, so Share's fetch of apps.json passes as it does for real.
 *
 * @param page
 * @param appsJson What apps.json answers
 * @return How many times apps.json was requested, as `hits.appsJson`
 */
async function mockToolbench(page: Page, appsJson: unknown = APPS_JSON) {
  const hits = {appsJson: 0}
  await page.route(`${TOOLBENCH}/bio-tools/apps.json`, (route) => {
    // The count is what makes "nothing is fetched until Apps opens" able
    // to fail: a fetch on page load makes it 1 before any click.
    hits.appsJson++
    return route.fulfill({
      contentType: 'application/json',
      headers: {'access-control-allow-origin': '*'},
      body: JSON.stringify(appsJson),
    })
  })
  await page.route(APP_URL, (route) => route.fulfill({contentType: 'text/html', body: APP_HTML}))
  return hits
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


/**
 * The toolbench app is granted no `readModel`, so a read of the open model's
 * file is answered with a refusal, under the read's own name.
 *
 * @param page With the app running
 * @param testId Its frame wrapper's test id, or null for the frame on the page
 */
async function expectReadRefused(page: Page, testId: string | null) {
  // Something to leak, so the refusal is not just an empty answer.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).store.setState({loadedFileInfo: {source: 'share', info: {url: 'https://example.test/private.ifc'}}})
  })
  const app = page.frameLocator(testId ? `[data-testid="${testId}"] iframe` : 'iframe[src*="bio-tools"]')
  await app.getByRole('button', {name: 'Read the loaded file'}).click()
  await expect(app.locator('#read')).toContainText('"reason":"notGranted"')
  await expect(app.locator('#read')).not.toContainText('private.ifc')
}


/**
 * Land on the home model with the new shell on, optionally with a hash.
 *
 * @param page
 * @param hash e.g. `#apps:Xenobot`
 */
async function visitShell2(page: Page, hash = '') {
  await page.goto(`${HOME}${SHELL2}${hash}`, {waitUntil: 'domcontentloaded'})
  await waitForModel(page, {pauseRenderer: true})
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
}


describeMobileAndDesktop('Toolbench apps, old shell (?feature=workspace)', () => {
  test.use({serviceWorkers: 'block'})

  let hits: {appsJson: number}

  test.beforeEach(async ({page, context}) => {
    await homepageSetup(page)
    await setIsReturningUser(context)
    hits = await mockToolbench(page)
  })

  test('apps.json is requested only once Apps opens', async ({page}) => {
    await visitWithWorkspace(page)
    expect(hits.appsJson).toBe(0)
    await page.getByTestId('control-button-apps').click()
    await expect(page.getByText(APP_DESCRIPTION)).toBeVisible()
    expect(hits.appsJson).toBe(1)
  })

  test('a cold #apps: link to the toolbench app opens it', async ({page}) => {
    await page.goto(`${HOME_MODEL}${WORKSPACE_FLAG}#apps:${APP}`, {waitUntil: 'domcontentloaded'})
    // The list arrives while the home model is still parsing, which holds
    // the main thread past the default 5 s on a loaded machine.
    await expect(page.getByTestId('AppPanel')).toBeVisible({timeout: 30_000})
    await expectSandboxedAppRunning(page, null)
    expect(hits.appsJson).toBe(1)
  })

  test('the toolbench app is listed and runs sandboxed', async ({page}) => {
    await visitWithWorkspace(page)
    await page.getByTestId('control-button-apps').click()
    // Both the built-in and the toolbench app are listed.
    await expect(page.getByText('Events Logger')).toBeVisible()
    await page.getByText(APP_DESCRIPTION).click()
    await expect(page.getByTestId('AppPanel')).toBeVisible()
    await expectSandboxedAppRunning(page, null)
    await expectReadRefused(page, null)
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
  test.use({serviceWorkers: 'block'})

  let hits: {appsJson: number}

  test.beforeEach(async ({page, context}) => {
    await homepageSetup(page)
    await setIsReturningUser(context)
    hits = await mockToolbench(page)
  })

  /**
   * @param page
   * @param isVisiting Land on the page first (false: already there)
   */
  async function openApps(page: Page, isVisiting = true) {
    if (isVisiting) {
      await visitShell2(page)
    }
    if (ff.isMobile) {
      await page.getByRole('button', {name: 'More'}).click()
      await page.getByRole('menuitem', {name: 'Apps'}).click()
    } else {
      await page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true}).click()
    }
  }

  test('apps.json is requested only once the drawer opens', async ({page}) => {
    await visitShell2(page)
    expect(hits.appsJson).toBe(0)
    await openApps(page, false)
    await expect(page.getByTestId(`AppsDrawer-App-${APP}`)).toBeVisible()
    expect(hits.appsJson).toBe(1)
  })

  test('a cold #apps: link to the toolbench app opens it', async ({page}) => {
    await visitShell2(page, `#apps:${APP}`)
    await expectSandboxedAppRunning(page, `AppFrame-${APP}`)
    expect(hits.appsJson).toBe(1)
  })

  test('the toolbench app is listed and runs sandboxed', async ({page}) => {
    await openApps(page)
    const row = page.getByTestId(`AppsDrawer-App-${APP}`)
    await expect(row).toBeVisible()
    await expect(page.getByTestId('AppsDrawer-App-ExampleApp')).toBeVisible()
    await row.getByRole('button', {name: APP, exact: true}).click()
    await expectSandboxedAppRunning(page, `AppFrame-${APP}`)
    await expectReadRefused(page, `AppFrame-${APP}`)
  })

  test('the built-in app stays unsandboxed', async ({page}) => {
    await openApps(page)
    await page.getByTestId('AppsDrawer-App-ExampleApp').getByRole('button', {name: 'Events Logger', exact: true}).click()
    const frame = page.locator('[data-testid="AppFrame-ExampleApp"] iframe')
    await expect(frame).toBeVisible()
    await expect(frame).not.toHaveAttribute('sandbox', /.*/)
  })

  test('a manifest with an unknown bridge version is not listed', async ({page}) => {
    await mockToolbench(page, [{...APPS_JSON[0], bridge: 2}])
    await openApps(page)
    await expect(page.getByTestId('AppsDrawer-App-ExampleApp')).toBeVisible()
    await expect(page.getByTestId(`AppsDrawer-App-${APP}`)).toHaveCount(0)
  })
})
