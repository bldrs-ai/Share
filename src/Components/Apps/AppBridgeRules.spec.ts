import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, openLinkCold, setIsReturningUser, visitHomepageWaitForModel, waitForModel} from '../../tests/e2e/utils'


/**
 * What the bridge refuses (design/new/app-packaging.md §"Permissions",
 * §"When an open is refused"): a live update from a hidden app past its
 * grace, and a live model again from an app the user said no to. With them,
 * that a granted app still reads. In both shells and on both form factors,
 * with the in-repo Events Logger as the app.
 */

const HOME_MODEL = '/share/v/p/index.ifc'
const APP_FRAME = 'iframe[src="/widgets/event-logger.html"]'
const HIDDEN_HEIGHT = 200
const LATE_HEIGHT = 120
// Comfortably past openModelGate.js#LIVE_HIDDEN_GRACE_MS (2 s), written out
// because importing it would pull the app's store into the typecheck.
const PAST_GRACE_MS = 2500
const SHELLS = [
  {name: 'old shell', search: ''},
  {name: 'new shell', search: '?feature=shell2'},
]


/**
 * Runs in the page.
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
 * Runs in the page: edit the app's height, as typing in it would, in the
 * same task as whatever the caller did first. The Events Logger is on
 * Share's own origin, so its document is in reach, hidden or not.
 *
 * @param args.height The new height
 * @param args.isHiding Close Apps first
 */
function editHeight({height, isHiding}: {height: number, isHiding: boolean}): void {
  const frame = document.querySelector('iframe[src="/widgets/event-logger.html"]') as HTMLIFrameElement
  const doc = frame.contentDocument as Document
  if (isHiding) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).store.getState().setIsAppsVisible(false)
  }
  (doc.getElementById('message-from-parent') as HTMLElement).textContent = ''
  const input = doc.getElementById('height') as HTMLInputElement
  input.value = String(height)
  input.dispatchEvent(new Event('input'))
}


for (const shell of SHELLS) {
  describeMobileAndDesktop(`Apps: what the bridge refuses (${shell.name})`, (ff) => {
    // The old shell's phone drawer unmounts a closed panel, the frame with
    // it, so there a hidden app has no way to send anything.
    const isFrameKept = !(ff.isMobile && shell.search === '')

    test.beforeEach(async ({page, context}) => {
      await homepageSetup(page)
      await setIsReturningUser(context)
      await visitHomepageWaitForModel(page, {search: shell.search})
      await openLinkCold(page, `${HOME_MODEL}${shell.search}#apps:events`)
    })

    /** @return the app's own document */
    const appDocument = (page: Page) => page.frameLocator(APP_FRAME)


    test('the Events Logger, granted readModel, reads the selection', async ({page}) => {
      const app = appDocument(page)
      await app.getByLabel('Send message to the parent').fill('getSelectedElements')
      await app.getByRole('button', {name: 'Send'}).click()
      await expect(app.locator('#message-from-parent')).toHaveText('Selected:')
    })


    test('hidden mid-edit, the edit still lands; a later one is refused', async ({page}) => {
      const app = appDocument(page)
      await app.getByRole('checkbox', {name: 'Live in viewer'}).check()
      await page.getByRole('dialog').getByTestId('button-dialog-main-action').click()
      await expect(app.locator('#message-from-parent')).toHaveText('Model opened')
      await waitForModel(page)

      if (!isFrameKept) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await page.evaluate(() => (window as any).store.getState().setIsAppsVisible(false))
        await expect(page.locator(APP_FRAME)).toHaveCount(0)
        return
      }

      await page.evaluate(editHeight, {height: HIDDEN_HEIGHT, isHiding: true})
      await expect(page.locator(APP_FRAME)).toBeHidden()
      await expect.poll(() => page.evaluate(modelHeight)).toBe(HIDDEN_HEIGHT)
      await expect(app.locator('#message-from-parent')).toHaveText('Model opened')

      // Past the grace, the hidden app changes nothing.
      await page.waitForTimeout(PAST_GRACE_MS)
      await page.evaluate(editHeight, {height: LATE_HEIGHT, isHiding: false})
      await expect(app.locator('#message-from-parent')).toHaveText('Model not opened: the app is not showing')
      expect(await page.evaluate(modelHeight)).toBe(HIDDEN_HEIGHT)
    })


    test('declined, later live edits are refused without asking again, until a reload', async ({page}) => {
      const app = appDocument(page)
      await app.getByRole('checkbox', {name: 'Live in viewer'}).check()
      const dialog = page.getByRole('dialog')
      await dialog.getByTestId(/^button-close-dialog-/).click()
      await expect(app.locator('#message-from-parent')).toHaveText('Model not opened: you declined')
      await expect(dialog).toHaveCount(0)

      await page.evaluate(editHeight, {height: HIDDEN_HEIGHT, isHiding: false})
      await expect(app.locator('#message-from-parent')).toHaveText('Model not opened: you declined')
      await expect(dialog).toHaveCount(0)
      await expect(page).toHaveURL(/\/v\/p\/index\.ifc/)

      // The app menu's Reload, by its action.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await page.evaluate(() => (window as any).store.getState().reloadApp('ExampleApp'))
      // The new frame has its bridge once it is handed the app's state back.
      await expect(app.getByLabel('Pyramid height')).toHaveValue(String(HIDDEN_HEIGHT))
      await app.getByRole('checkbox', {name: 'Live in viewer'}).check()
      await expect(dialog).toContainText('wants to open its model in the viewer.')
    })
  })
}
