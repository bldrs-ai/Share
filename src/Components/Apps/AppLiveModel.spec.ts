import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, openLinkCold, setIsReturningUser, visitHomepageWaitForModel, waitForModel} from '../../tests/e2e/utils'


/**
 * An app's live model (Share#2665; Components/Apps/appModels.js,
 * design/new/app-packaging.md §"An app's live model"): the viewer shows what
 * the app makes at an address of the app's own, follows each change in
 * place, and the address opens cold for anyone. In both shells and on both
 * form factors; the shells differ here only in their query, since the app is
 * opened by its link.
 *
 * The in-repo Events Logger stands in for any app: its "Live in viewer"
 * switch sends a pyramid whose height is one of its inputs.
 */

const HOME_MODEL = '/share/v/p/index.ifc'
const APP_MODEL = '/share/v/app/events/pyramid.obj'
const APP_MODEL_URL = /\/share\/v\/app\/events\/pyramid\.obj(\?[^#]*)?#(.*;)?apps:events(~[^;,]*)?(;|$)/
const FIRST_HEIGHT = 80
const NEXT_HEIGHT = 200
const LATER_HEIGHT = 120
const SHELLS = [
  {name: 'old shell', search: ''},
  {name: 'new shell', search: '?feature=shell2'},
]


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
 * Runs in the page.
 *
 * @return the camera's position and what it looks at, rounded, as one string
 */
function cameraPose(): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const controls = (window as any).store.getState().viewer.context.getCameraControls()
  const PLACES = 3
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const text = (v: any) => [v.x, v.y, v.z].map((n: number) => n.toFixed(PLACES)).join(',')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const three = (window as any).store.getState().viewer.context.getCamera()
  return `${text(three.position)} -> ${text(controls.getTarget(three.position.clone()))}`
}


/**
 * Runs in the page: from now until `stopWatchingView`, note every animation
 * frame on which the view shows no model and no held frame of one
 * (viewer/heldFrame.js), or the loading dimmer is up.
 */
function watchView(): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = window as any
  w.viewGaps = {blank: 0, dimmed: 0, frames: 0, isOn: true}
  const tick = () => {
    if (!w.viewGaps.isOn) {
      return
    }
    let vertices = 0
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    w.store.getState().viewer.context.getScene().traverse((node: any) => {
      vertices += node.isMesh && node.visible ? node.geometry?.attributes?.position?.count ?? 0 : 0
    })
    const isHeld = document.querySelector('[data-testid="held-frame"]') !== null
    const dimmer = document.querySelector('[data-testid="LoadingBackdrop"]') as HTMLElement | null
    w.viewGaps.frames++
    w.viewGaps.blank += vertices === 0 && !isHeld ? 1 : 0
    w.viewGaps.dimmed += dimmer !== null && getComputedStyle(dimmer).visibility !== 'hidden' ? 1 : 0
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}


/**
 * Runs in the page.
 *
 * @return what `watchView` counted
 */
function stopWatchingView(): {blank: number, dimmed: number, frames: number} {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gaps = (window as any).viewGaps
  gaps.isOn = false
  return {blank: gaps.blank, dimmed: gaps.dimmed, frames: gaps.frames}
}


/** @param page Answers the app's question with yes */
async function confirmReplace(page: Page) {
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('wants to open its model in the viewer.')
  await dialog.getByTestId('button-dialog-main-action').click()
  await expect(dialog).toHaveCount(0)
}


/** @return the app's own document, in whichever shell frames it */
function appDocument(page: Page) {
  return page.frameLocator('iframe[src="/widgets/event-logger.html"]')
}


for (const shell of SHELLS) {
  describeMobileAndDesktop(`Apps: an app's live model (${shell.name})`, () => {
    test.beforeEach(async ({page, context}) => {
      await homepageSetup(page)
      await setIsReturningUser(context)
      await visitHomepageWaitForModel(page, {search: shell.search})
    })


    test('switched on, the viewer shows the app\'s model and follows a change in place', async ({page}) => {
      await openLinkCold(page, `${HOME_MODEL}${shell.search}#apps:events`)
      const app = appDocument(page)
      const live = app.getByRole('checkbox', {name: 'Live in viewer'})
      // Off to start: the model the user had open stays.
      await expect(live).not.toBeChecked()
      await expect(page).toHaveURL(/\/v\/p\/index\.ifc/)

      await live.check()
      // The user's own model is up, so the first showing is asked about.
      await confirmReplace(page)
      await expect(page).toHaveURL(APP_MODEL_URL)
      await waitForModel(page)
      await expect(app.locator('#message-from-parent')).toHaveText('Model opened')
      await expect.poll(() => page.evaluate(modelHeight)).toBe(FIRST_HEIGHT)

      // A change: the same address and the same history entry, a new model.
      // And the same view: an edit is watched as it changes the model, so
      // the camera stays where the user has it, never framed again.
      const entries = await page.evaluate(() => window.history.length)
      const pose = await page.evaluate(cameraPose)
      await page.evaluate(watchView)
      await app.getByLabel('Pyramid height').fill(String(NEXT_HEIGHT))
      await expect.poll(() => page.evaluate(modelHeight)).toBe(NEXT_HEIGHT)
      expect(await page.evaluate(cameraPose)).toBe(pose)
      // And nothing between the two models: the old one's frame is held
      // until the new one is drawn, with no dimmer over it.
      const gaps = await page.evaluate(stopWatchingView)
      expect(gaps.frames).toBeGreaterThan(0)
      expect({blank: gaps.blank, dimmed: gaps.dimmed}).toEqual({blank: 0, dimmed: 0})
      await expect(page.getByTestId('held-frame')).toHaveCount(0)
      await expect(page).toHaveURL(APP_MODEL_URL)
      expect(await page.evaluate(() => window.history.length)).toBe(entries)

      // One step back is the model that was open before the app's.
      await page.goBack()
      await expect(page).toHaveURL(/\/v\/p\/index\.ifc/)
      await waitForModel(page)

      // A change made while another model shows: the app's address again,
      // with the new model, never a kept session's scene of the one before
      // (the workspace keeps the model just left; codex on #2667, round 2).
      await app.getByLabel('Pyramid height').fill(String(LATER_HEIGHT))
      await confirmReplace(page)
      await expect(page).toHaveURL(APP_MODEL_URL)
      await expect.poll(() => page.evaluate(modelHeight)).toBe(LATER_HEIGHT)
    })


    // The model is made from the app's state, which the term holds (codex
    // on #2667): closing Apps must not drop it from a link then copied.
    test('with Apps closed, the link still names the app and its state', async ({page}) => {
      await openLinkCold(page, `${HOME_MODEL}${shell.search}#apps:events`)
      const app = appDocument(page)
      await app.getByLabel('Note (kept in the link)').fill('kept')
      await app.getByRole('checkbox', {name: 'Live in viewer'}).check()
      await confirmReplace(page)
      await expect(page).toHaveURL(/apps:events~kept/)
      await waitForModel(page)

      // The store's own action, as each shell's close control calls it.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await page.evaluate(() => (window as any).store.getState().setIsAppsVisible(false))
      await expect(page.locator('iframe[src="/widgets/event-logger.html"]')).toBeHidden()
      await expect(page).toHaveURL(/\/v\/app\/events\/pyramid\.obj(\?[^#]*)?#(.*;)?apps:events~kept(;|$)/)

      // Stopped, the app is still named with its state: the model on screen
      // is made from it (codex on #2667, round 3).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await page.evaluate(() => (window as any).store.getState().closeRunningApp('ExampleApp'))
      await expect(page).toHaveURL(/\/v\/app\/events\/pyramid\.obj(\?[^#]*)?#(.*;)?apps:,events~kept(;|$)/)

      // Off the app's model, a closed Apps takes its term with it, as before.
      // Two steps back: stopping the app Apps was open on is one of its own
      // (appsListState.js#appsHashStep).
      await page.goBack()
      await expect(page).toHaveURL(/\/v\/app\/events\/pyramid\.obj/)
      await page.goBack()
      await expect(page).toHaveURL(/\/v\/p\/index\.ifc/)
      await expect(page).not.toHaveURL(/apps:/)
    })


    test('its address opens cold: the app starts and makes the model again', async ({page}) => {
      await openLinkCold(page, `${APP_MODEL}${shell.search}#apps:events`)
      await expect.poll(() => page.evaluate(modelHeight)).toBe(FIRST_HEIGHT)
      await expect(appDocument(page).getByRole('checkbox', {name: 'Live in viewer'})).toBeChecked()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    })


    // The model is made from the app's state: a link that holds a height
    // makes that pyramid, not the default one (codex on #2667, round 2).
    test('its address with the app\'s state makes the same model for a recipient', async ({page}) => {
      await openLinkCold(page, `${APP_MODEL}${shell.search}#apps:events~kept@${NEXT_HEIGHT}`)
      await expect.poll(() => page.evaluate(modelHeight)).toBe(NEXT_HEIGHT)
      const app = appDocument(page)
      await expect(app.getByLabel('Note (kept in the link)')).toHaveValue('kept')
      await expect(app.getByLabel('Pyramid height')).toHaveValue(String(NEXT_HEIGHT))
    })


    test('the address alone, with no app in the link, still starts its app', async ({page}) => {
      await openLinkCold(page, `${APP_MODEL}${shell.search}`)
      await expect.poll(() => page.evaluate(modelHeight)).toBe(FIRST_HEIGHT)
      await expect(page).toHaveURL(APP_MODEL_URL)
    })


    test('an address for an app that is not listed says so', async ({page}) => {
      await page.goto('about:blank')
      await page.goto(`/share/v/app/nope/thing.obj${shell.search}`)
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('App model not shown')
      await expect(dialog).toContainText('made by an app that is not listed here')
    })
  })
}
