import {Page, expect, test} from '@playwright/test'
import {setupVirtualPathIntercept, waitForModelReady} from './models'
import {homepageSetup, setIsReturningUser} from './utils'


/**
 * Edit.spec.ts's fixture: a wall (express id 1000) and a box (2000).
 */
export const EDIT_MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/edit-pick.ifc'

const DUMMY_KEY = 'sk-or-v1-playwright-dummy'
const TEST_TIMEOUT_MS = 90_000


/**
 * Open {@link EDIT_MODEL} with the assistant and editing on
 * (`?feature=assist,edit`), and the chat ready to send to MSW's scripted
 * model (assist/openrouterSse.fixture.ts). Shared by the specs of the
 * assistant's write tools.
 *
 * @param page
 * @param features the `?feature=` list; cadTools.spec.ts asks for `assist,cad`
 */
export async function openEditChat(page: Page, features = 'assist,edit') {
  test.setTimeout(TEST_TIMEOUT_MS)
  await homepageSetup(page)
  await setIsReturningUser(page.context())
  await setupVirtualPathIntercept(page, EDIT_MODEL, '')
  await page.goto(`${EDIT_MODEL}?feature=${features}`)
  await waitForModelReady(page)
  await page.getByTestId('control-button-ai-assistant').click()
  await expect(page.getByTestId('BotChat')).toBeVisible()
  await page.getByTestId('BotSettings-OpenButton').click()
  await page.getByLabel('Open Router API Key').fill(DUMMY_KEY)
  await page.getByTestId('BotSettings-OkButton').click()
  await expect(page.getByTestId('BotSettings')).not.toBeVisible()
}
