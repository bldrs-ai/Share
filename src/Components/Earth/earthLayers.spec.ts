import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {withLook} from '../../tests/e2e/look'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * The Earth's layers control (view-310, #2403): a located model loads the
 * Earth under it, the layers button shows after Properties' place with a blue
 * badge, and its pop-out says the map can be hidden and hides it.
 *
 * The guest page is celestiary's, at pmy.party: here a stand-in at the same
 * URL answers the two messages Share needs to keep the layer (portal-netgl's
 * `netgl:ready` and a v10 `cesium:status` with a free-tier credit) and
 * draws nothing. What the Earth looks like is checked on the deploy preview,
 * not here; this checks the user's control over it, asserted on the viewer's
 * own Earth state and its pass in the composer, not pixels. (The contact-shadow
 * ground that comes back while the Earth is hidden isn't built on a software
 * rasteriser, so ShareViewer.test.js checks it.)
 */


// index.ifc's IfcSite is placed (Sarnen), so its load stamps an Earth frame.
const MODEL = '/share/v/p/index.ifc'
const GUEST = 'https://pmy.party/cesium-portal/v10/cesium-guest.html'
const CREDIT = 'NASA Blue Marble'
const TEST_TIMEOUT_MS = 60_000
// What the stand-in guest says, with `host` the page's origin: ready, and a
// v10 status with its credit.
const READY_GUEST = `
  parent.postMessage({type: 'netgl:ready'}, host)
  parent.postMessage({type: 'cesium:status', guest: 10, tilesLoaded: true,
    credits: [{text: ${JSON.stringify(CREDIT)}, href: 'https://visibleearth.nasa.gov/'}]}, host)`


/**
 * Serve the stand-in guest page, then open the model with the Earth on.
 *
 * @param page
 * @param features the `?feature=` list
 */
async function openLocatedModel(page: Page, features = 'earth', guestScript = READY_GUEST) {
  test.setTimeout(TEST_TIMEOUT_MS)
  await homepageSetup(page)
  await setIsReturningUser(page.context())
  // The Earth composes before the look's tone mapping, so it needs the look,
  // which the Playwright build leaves off unless a spec opts in.
  await withLook(page)
  await page.route(`${GUEST}**`, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta charset='utf-8'><script>
      const host = new URL(location.href).searchParams.get('host')
      ${guestScript}
    </script>`,
  }))
  await page.goto(`${MODEL}?feature=${features}`)
  await waitForModelReady(page)
}


/**
 * @param page
 * @return the viewer's Earth state, and whether its pass is in the composer and runs
 */
function earthOf(page: Page): Promise<{available: boolean, shown: boolean, isPassOn: boolean | null}> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const viewer = (window as any).store.getState().viewer
    const {available, shown} = viewer.earthState()
    const pass = viewer.postProcessor.getComposer.passes.find((p: {name: string}) => p.name === 'EarthPass')
    return {available, shown, isPassOn: pass ? pass.enabled : null}
  })
}


describeMobileAndDesktop('View 310: Earth layers control', () => {
  test('a located model shows the Earth, badges Layers, and its pop-out hides the map', async ({page}) => {
    await openLocatedModel(page)
    const button = page.getByTestId('control-button-layers')
    await expect(button).toBeVisible()
    await expect.poll(() => earthOf(page)).toMatchObject({available: true, shown: true, isPassOn: true})
    // The credit is on the canvas while the map shows.
    await expect(page.getByTestId('earth-credits')).toContainText(CREDIT)
    const badgeDot = page.getByTestId('earth-layers-badge').locator('.MuiBadge-badge')
    await expect(badgeDot).not.toHaveClass(/MuiBadge-invisible/)

    await button.click()
    await expect(badgeDot).toHaveClass(/MuiBadge-invisible/)
    const popover = page.getByTestId('earth-layers-popover')
    await expect(popover).toContainText('Turn it off here')
    // index.ifc is one of Share's own public files: no providers' notice.
    await expect(page.getByTestId('earth-provider-notice')).toHaveCount(0)

    await page.getByTestId('earth-layer-switch').click()
    await expect.poll(() => earthOf(page)).toMatchObject({available: true, shown: false, isPassOn: false})
    await expect(page.getByTestId('earth-credits')).toHaveCount(0)

    await page.getByTestId('earth-layer-switch').click()
    await expect.poll(() => earthOf(page)).toMatchObject({shown: true, isPassOn: true})

    // Seen once, the badge stays off on the next visit.
    await page.reload()
    await waitForModelReady(page)
    await expect(page.getByTestId('control-button-layers')).toBeVisible()
    await expect(page.getByTestId('earth-layers-badge').locator('.MuiBadge-badge')).toHaveClass(/MuiBadge-invisible/)
  })

  // The new shell (interface-200) hosts the same control and credits in its
  // own bars (TopBar2, BottomBar2).
  test('under the new shell, Layers and the credits are in its bars, and hide the map', async ({page}) => {
    await openLocatedModel(page, 'earth,shell2')
    const button = page.getByTestId('TopBar2').getByTestId('control-button-layers')
    await expect(button).toBeVisible()
    await expect(page.getByTestId('BottomBar2').getByTestId('earth-credits')).toContainText(CREDIT)
    await button.click()
    await page.getByTestId('earth-layer-switch').click()
    await expect.poll(() => earthOf(page)).toMatchObject({available: true, shown: false, isPassOn: false})
    await expect(page.getByTestId('earth-credits')).toHaveCount(0)
  })

  test('without the flag, no Layers button', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await withLook(page)
    await page.goto(MODEL)
    await waitForModelReady(page)
    await expect(page.getByTestId('control-button-layers')).toHaveCount(0)
  })

  // The kill switch (viewer/earth/earthMode.js): a session reloaded with it
  // makes no guest page, even with the Earth asked for.
  test('with ?feature=disableEarth, no guest page and no Layers button', async ({page}) => {
    const guestAsks: string[] = []
    page.on('request', (request) => {
      if (request.url().startsWith(GUEST)) {
        guestAsks.push(request.url())
      }
    })
    await openLocatedModel(page, 'earth,disableEarth')
    await expect(page.getByTestId('control-button-layers')).toHaveCount(0)
    expect(await earthOf(page)).toMatchObject({available: false, isPassOn: null})
    expect(guestAsks).toHaveLength(0)
  })

  // A guest that fails (here it says so, as one without WebGL2 does): the
  // viewer drops the layer and the model shows as it does without the Earth.
  // The Sentry report it files is checked in earthLayer.test.js.
  test('a guest page that fails leaves the model without the Earth', async ({page}) => {
    await openLocatedModel(page, 'earth', `
      parent.postMessage({type: 'netgl:ready'}, host)
      parent.postMessage({type: 'cesium:error', message: 'no WebGL2'}, host)`)
    await expect.poll(() => earthOf(page)).toMatchObject({available: false, isPassOn: null})
    await expect(page.getByTestId('control-button-layers')).toHaveCount(0)
    await expect(page.getByTestId('earth-credits')).toHaveCount(0)
  })
})
