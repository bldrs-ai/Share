import {readFileSync} from 'fs'
import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {
  homepageSetup,
  returningUserVisitsHomepageWaitForModel,
  setIsReturningUser,
} from '../../tests/e2e/utils'


/**
 * The new shell's landing page (design/new/interface-shell.md §2.9):
 * opening the bare root under `?feature=shell2` shows it over the home
 * model, and a sample, a dropped file or a typed prompt each leave it for
 * the workspace. A link to a model, and the root without the flag, never
 * show it.
 */

const SHELL2 = '?feature=shell2'
const DROPPED_FILE = 'public/index.ifc'
const MODEL_TIMEOUT_MS = 60_000
// Long enough for the sweep to have moved the camera many frames.
const SWEEP_SAMPLE_MS = 1000


/**
 * Open the bare root and wait for the landing page with its model loaded.
 *
 * @param page Playwright page
 */
async function openLanding(page: Page) {
  await setIsReturningUser(page.context())
  await page.goto(`/${SHELL2}`, {waitUntil: 'domcontentloaded'})
  await expect(page.getByTestId('Landing')).toBeVisible()
  await expect(page.getByTestId('cadview-dropzone'))
    .toHaveAttribute('data-model-ready', 'true', {timeout: MODEL_TIMEOUT_MS})
  await expect(page).toHaveURL(/\/share\/v\/p\/index\.ifc\?feature=shell2/)
}


/**
 * The page is gone and the workspace's chrome is what the user sees.
 *
 * @param page Playwright page
 * @param isMobile Phone form factor
 */
async function expectWorkspace(page: Page, isMobile: boolean) {
  await expect(page.getByTestId('Landing')).toHaveCount(0)
  await expect(page.getByTestId('TopBar2')).toBeVisible()
  await expect(page.getByTestId('BottomBar2')).toBeVisible()
  // The drawer opens to show the first session, on a desktop only: a
  // phone's drawer is the whole screen and would hide the model.
  if (isMobile) {
    await expect(page.getByTestId('SessionsDrawer')).toHaveCount(0)
  } else {
    await expect(page.getByTestId('SessionsDrawer')).toBeVisible()
  }
}


/**
 * @param page Playwright page
 * @return Whether the first-visit cookie has been set
 */
async function hasVisitedCookie(page: Page): Promise<boolean> {
  const cookies = await page.context().cookies()
  return cookies.some((cookie) => cookie.name === 'isFirstTime')
}


describeMobileAndDesktop('Landing (?feature=shell2)', ({isMobile}) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  test('the bare root shows the landing page over the home model, with the shell hidden', async ({page}) => {
    await openLanding(page)
    await expect(page.getByTestId('Landing-Prompt')).toBeVisible()
    await expect(page.getByTestId('Landing-PromptInput')).toBeVisible()
    for (const name of ['Momentum', 'Jetengine', 'Arty', 'Robot_hand']) {
      await expect(page.getByTestId(`Landing-Sample-${name}`)).toBeVisible()
    }
    await expect(page.getByTestId('ShellRoot-Main')).toBeHidden()
    // The sweep is the page's own: it must not write a camera into the link.
    const hash = new URL(page.url()).hash
    await page.waitForTimeout(SWEEP_SAMPLE_MS)
    expect(new URL(page.url()).hash).toBe(hash)
  })

  test('a sample opens in the workspace', async ({page}) => {
    await openLanding(page)
    await page.getByTestId('Landing-Sample-Momentum').click()
    // The veil closes over the canvas before the model is replaced.
    await expect(page.getByTestId('Landing')).toHaveAttribute('data-stage', 'covering')
    await expect(page).toHaveURL(/\/share\/v\/gh\/Swiss-Property-AG\/Momentum-Public\/main\/Momentum\.ifc/)
    // The route and the chrome are the page's part and what is checked
    // here. The sample's own load is not: the test build's GitHub mock
    // answers Momentum with a stub that is not a model. The dropped-file
    // case below follows a real load through to ready.
    await expectWorkspace(page, isMobile)
  })

  test('a dropped file opens in the workspace', async ({page}) => {
    await openLanding(page)
    const bytes = [...readFileSync(DROPPED_FILE)]
    await page.evaluate((bytesArg) => {
      const landing = document.querySelector('[data-testid="Landing"]')
      if (!landing) {
        throw new Error('Landing not found')
      }
      const dt = new DataTransfer()
      dt.items.add(new File([new Uint8Array(bytesArg)], 'index.ifc'))
      landing.dispatchEvent(new DragEvent('drop', {bubbles: true, cancelable: true, dataTransfer: dt}))
    }, bytes)
    await expect(page).toHaveURL(/\/share\/v\/local-only\//)
    await expectWorkspace(page, isMobile)
    await expect(page.getByTestId('cadview-dropzone'))
      .toHaveAttribute('data-model-ready', 'true', {timeout: MODEL_TIMEOUT_MS})
  })

  test('a typed prompt is sent to the assistant about the home model', async ({page}) => {
    await openLanding(page)
    const input = page.getByTestId('Landing-PromptInput')
    await input.fill('How many parts are there?')
    await input.press('Enter')
    await expectWorkspace(page, isMobile)
    await expect(page.getByTestId('HostedMessage-Bubble').getByText('How many parts are there?')).toBeVisible()
    if (!isMobile) {
      // The turn is saved under the home model's chat, not only in the
      // page's memory: the drawer the page opens lists it as a session
      // (labelled by the question, then by the reply once it lands).
      await expect(page.getByTestId('SessionsDrawer-Session')).toHaveCount(1)
    }
    await expect(page).toHaveURL(/\/share\/v\/p\/index\.ifc/)
  })

  // Every other test here is a returning visitor. A first-time one has no
  // `isFirstTime` cookie, so the store starts with About open, and the page
  // is where About must not open (§2.9, "Other rules"). When the page closed
  // it after it had mounted open, the dialog's invisible root stayed over
  // the whole screen and took every click.
  test('a first visit can use the page: About does not open over it and waits for a model link', async ({page}) => {
    await page.goto(`/${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await expect(page.getByTestId('Landing')).toBeVisible()
    await expect(page.getByTestId('cadview-dropzone'))
      .toHaveAttribute('data-model-ready', 'true', {timeout: MODEL_TIMEOUT_MS})
    await expect(page.locator('.MuiDialog-root')).toHaveCount(0)
    expect(page.url()).not.toContain('about:')
    // A real pointer click: it times out if anything lies over the box.
    const input = page.getByTestId('Landing-PromptInput')
    await input.click()
    await expect(input).toBeFocused()
    await page.keyboard.type('Hello')
    await expect(input).toHaveValue('Hello')
    await input.fill('')
    // About has not been seen, so the visit is still a first one.
    expect(await hasVisitedCookie(page)).toBe(false)
    await page.getByTestId('Landing-Sample-Momentum').click()
    await expectWorkspace(page, isMobile)
    // The next visit that opens on a model is greeted by About.
    await page.goto(`/share/v/p/index.ifc${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByTestId('Landing')).toHaveCount(0)
  })

  test('a link to a model shows no landing page', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expect(page.getByTestId('TopBar2')).toBeVisible()
    await expect(page.getByTestId('Landing')).toHaveCount(0)
  })

  test('the root without the flag shows no landing page', async ({page}) => {
    await setIsReturningUser(page.context())
    await page.goto('/', {waitUntil: 'domcontentloaded'})
    await expect(page.getByTestId('cadview-dropzone'))
      .toHaveAttribute('data-model-ready', 'true', {timeout: MODEL_TIMEOUT_MS})
    await expect(page.getByTestId('Landing')).toHaveCount(0)
  })
})
