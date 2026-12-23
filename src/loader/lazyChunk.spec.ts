import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {waitForModelReady} from '../tests/e2e/models'
import {homepageSetup, setIsReturningUser} from '../tests/e2e/utils'


/**
 * The page is code-split (tools/esbuild/pageBuilds.js): Spark, 5 MB of splat
 * viewer, is fetched when a splat opens and not before. A tab left open across
 * a deploy asks for a chunk that is gone, and must say what to do about it.
 */
const SPARK_CHUNK = /\/spark\.module-[^/]+\.js$/
const SPLAT = '/share/v/p/four.splat'


// One splat in the .splat layout: position and scale as three
// float32 each, then colour (RGBA) and rotation (a quaternion) as bytes.
const SPLAT_BYTES = 32
const SPLAT_SCALE = [0.1, 0.1, 0.1] // eslint-disable-line no-magic-numbers
const ORANGE = [255, 128, 0, 255] // eslint-disable-line no-magic-numbers
const NO_ROTATION = [255, 128, 128, 128] // eslint-disable-line no-magic-numbers
const CORNERS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]


/**
 * Serve a `.splat` model of four splats at SPLAT's file path.
 *
 * @param page
 */
async function serveSplat(page: Page) {
  const body = Buffer.alloc(CORNERS.length * SPLAT_BYTES)
  let at = 0
  for (const corner of CORNERS) {
    for (const value of [...corner, ...SPLAT_SCALE]) {
      at = body.writeFloatLE(value, at)
    }
    for (const value of [...ORANGE, ...NO_ROTATION]) {
      at = body.writeUInt8(value, at)
    }
  }
  // The page's own address ends in the same file name, so let navigations by.
  await page.context().route('**/four.splat', (route) => route.request().isNavigationRequest() ?
    route.fallback() :
    route.fulfill({status: 200, contentType: 'application/octet-stream', body}))
}


describeMobileAndDesktop('Code that loads on demand', () => {
  // The service worker (MSW) re-issues the page's requests, past these routes.
  test.use({serviceWorkers: 'block'})

  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })

  test('an IFC model opens without the splat viewer; a splat fetches it once', async ({page}) => {
    const requests: string[] = []
    page.on('request', (request) => {
      if (SPARK_CHUNK.test(request.url())) {
        requests.push(request.url())
      }
    })
    await page.goto('/share/v/p/index.ifc')
    await waitForModelReady(page)
    expect(requests).toHaveLength(0)

    await serveSplat(page)
    await page.goto(SPLAT)
    await waitForModelReady(page)
    expect(requests).toHaveLength(1)
  })

  test('a splat whose viewer is gone asks for a refresh, which opens it', async ({page}) => {
    await serveSplat(page)
    await page.context().route(SPARK_CHUNK, (route) => route.fulfill({status: 404, body: 'Not found'}))
    await page.goto(SPLAT)
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Refresh needed')).toBeVisible()

    await page.context().unroute(SPARK_CHUNK)
    await dialog.getByTestId('button-dialog-main-action').click()
    await waitForModelReady(page)
  })
})
