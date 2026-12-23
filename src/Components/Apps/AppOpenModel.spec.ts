import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {
  homepageSetup,
  returningUserVisitsHomepageWaitForModel,
  setIsReturningUser,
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


const RAILING_URL = 'https://bldrs-ai.github.io/aec-tools/railing/'
const SIBLING_URL = 'https://bldrs-ai.github.io/some-other-repo/page.html'
const SANDBOX = 'allow-scripts allow-same-origin allow-downloads'
const HOME = '/share/v/p/index.ifc'

// Stands in for the Railing app: it asks Share to open a model the way its
// kit does, with a request id, and shows the answer.
const RAILING_HTML = `<!doctype html>
<html><body>
<p id="bridge">no bridge</p>
<p id="reply"></p>
<button id="show">Show in viewer</button>
<button id="load">Read the loaded file</button>
<p id="read"></p>
<a href="${SIBLING_URL}">Elsewhere</a>
<script>
  let port
  window.addEventListener('message', (e) => {
    if (e.data === 'init' && e.ports.length === 1) {
      port = e.ports[0]
      port.onmessage = ({data}) => {
        if (data.action === 'getLoadedFile') {
          document.getElementById('read').textContent = JSON.stringify(data.response)
        }
        if (data.action === 'openModel') {
          document.getElementById('reply').textContent =
            data.requestId + ' ' + (data.response.ok ? 'opened' : data.response.reason)
        }
      }
      document.getElementById('bridge').textContent = 'bridge port'
    }
  })
  document.getElementById('load').addEventListener('click', () => port.postMessage('getLoadedFile'))
  document.getElementById('show').addEventListener('click', () => port.postMessage({
    action: 'openModel', requestId: 'r1', name: 'piece.obj', type: 'obj',
    text: 'o p\\nv 0 0 0\\nv 10 0 0\\nv 0 10 0\\nf 1 2 3\\n',
  }))
</script>
</body></html>`

// Another page of the same origin, as another repo's Pages would be.
const SIBLING_HTML = `<!doctype html>
<html><body>
<p id="sibling">no port</p>
<script>
  window.addEventListener('message', (e) => {
    if (e.ports.length) {
      document.getElementById('sibling').textContent = 'got a port'
    }
  })
</script>
</body></html>`


/**
 * @param page Answers the app's question with yes
 */
async function confirmReplace(page: Page) {
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('wants to open its model in the viewer.')
  await dialog.getByTestId('button-dialog-main-action').click()
}


/**
 * @param page On the home model, with the Railing app open
 * @param isShell2
 * @param isMobile
 * @return The app's frame
 */
async function openRailing(page: Page, isShell2: boolean, isMobile: boolean) {
  await page.goto(isShell2 ? `${HOME}?feature=shell2` : HOME, {waitUntil: 'domcontentloaded'})
  await waitForModel(page, {pauseRenderer: true})
  if (!isShell2) {
    await page.getByTestId('control-button-apps').click()
  } else if (isMobile) {
    await page.getByRole('button', {name: 'More'}).click()
    await page.getByRole('menuitem', {name: 'Apps', exact: true}).click()
  } else {
    await page.getByRole('button', {name: 'Apps', exact: true}).click()
  }
  const rows = isShell2 ? 'AppsDrawer' : 'AppsListing'
  await page.getByTestId(`${rows}-App-Railing`).getByRole('button', {name: 'Railing', exact: true}).click()
  const frame = page.locator(`iframe[src="${RAILING_URL}"]`)
  await expect(frame).toHaveAttribute('sandbox', SANDBOX)
  const app = page.frameLocator(`iframe[src="${RAILING_URL}"]`)
  await expect(app.locator('#bridge')).toHaveText('bridge port')
  return app
}


for (const isShell2 of [false, true]) {
  describeMobileAndDesktop(`An app on another origin opens a model, ${isShell2 ? 'new' : 'old'} shell`, (ff) => {
    // The routed pages must answer, not Share's service worker.
    test.use({serviceWorkers: 'block'})

    test.beforeEach(async ({page, context}) => {
      await homepageSetup(page)
      await setIsReturningUser(context)
      await page.route(RAILING_URL, (route) => route.fulfill({contentType: 'text/html', body: RAILING_HTML}))
      await page.route(SIBLING_URL, (route) => route.fulfill({contentType: 'text/html', body: SIBLING_HTML}))
    })

    test('once the user says yes, its model opens', async ({page}) => {
      const app = await openRailing(page, isShell2, ff.isMobile)
      await app.getByRole('button', {name: 'Show in viewer'}).click()
      await expect(page).toHaveURL(/\/v\/p\/index\.ifc/)
      await confirmReplace(page)
      await expect(page).toHaveURL(/\/v\/local-only\/.+\.obj/)
      await expect(app.locator('#reply')).toHaveText('r1 opened')
    })

    test('declined, the open model stays', async ({page}) => {
      const app = await openRailing(page, isShell2, ff.isMobile)
      await app.getByRole('button', {name: 'Show in viewer'}).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('Railing wants to open its model in the viewer.')
      await dialog.getByTestId(/^button-close-dialog-/).click()
      await expect(app.locator('#reply')).toHaveText('r1 declined')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page).toHaveURL(/\/v\/p\/index\.ifc/)
    })

    test('granted readModel, it reads what is open', async ({page}) => {
      const app = await openRailing(page, isShell2, ff.isMobile)
      await page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).store.setState({loadedFileInfo: {source: 'share', info: {url: 'https://example.test/m.ifc'}}})
      })
      await app.getByRole('button', {name: 'Read the loaded file'}).click()
      await expect(app.locator('#read')).toHaveText('{"source":"share","info":{"url":"https://example.test/m.ifc"}}')
    })

    // The port is posted to an origin, which every bldrs-ai Pages site shares.
    test('a frame that navigates to another page of that origin gets no port', async ({page}) => {
      const app = await openRailing(page, isShell2, ff.isMobile)
      const closed = page.waitForEvent('console', (message) => message.text().includes('frame navigated'))
      await app.getByRole('link', {name: 'Elsewhere'}).click()
      await closed
      await expect(app.locator('#sibling')).toHaveText('no port')
    })
  })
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
    // The open model is not this app's, so the user is asked first.
    await confirmReplace(page)
    await expect(page).toHaveURL(/\/v\/local-only\/.+\.obj/)
    await waitForModel(page)
    await expect(app.locator('#message-from-parent')).toHaveText('Model opened')
    // What is on screen is the app's own pyramid, 80 units high.
    const PYRAMID_HEIGHT = 80
    await expect.poll(() => page.evaluate(modelHeight)).toBe(PYRAMID_HEIGHT)

    // Replacing its own model asks nothing.
    const firstUrl = page.url()
    await app.getByRole('button', {name: 'Open a sample model'}).click()
    await expect.poll(() => page.url()).not.toBe(firstUrl)
    await waitForModel(page)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  // The reply is the load's outcome, not the navigation's (codex on #2656).
  test('a model the viewer cannot open is reported to the app as not opened', async ({page}) => {
    const app = page.frameLocator('iframe[src="/widgets/event-logger.html"]')
    await app.getByRole('button', {name: 'Open a broken model'}).click()
    await confirmReplace(page)
    await expect(app.locator('#message-from-parent')).toHaveText('Model not opened: the viewer could not open it')
  })
})
