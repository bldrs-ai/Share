import {Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import {sceneElements} from '../../tests/e2e/editScene'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * create-310 (#2570): a write tool asks before it runs. The real chat, with
 * MSW's scripted model (assist/openrouterSse.fixture.ts `boxPrompt`), which
 * calls `edit.createBox` and answers from what the REAL tool reported. What
 * each answer did is read off the scene (tests/e2e/editScene.ts).
 *
 * The fixture is Edit.spec.ts's: a wall (express id 1000) and a box (2000).
 */
const IFC_MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/edit-pick.ifc'
const DUMMY_KEY = 'sk-or-v1-playwright-dummy'
const QUESTION = 'Add a 1 × 1 × 2 box at (4, 5, 6)?'
const TEST_TIMEOUT_MS = 90_000


/**
 * Open the model with the assistant and editing on, and the chat ready to send.
 *
 * @param page
 */
async function openChat(page: Page) {
  test.setTimeout(TEST_TIMEOUT_MS)
  await homepageSetup(page)
  await setIsReturningUser(page.context())
  await setupVirtualPathIntercept(page, IFC_MODEL, '')
  await page.goto(`${IFC_MODEL}?feature=assist,edit`)
  await waitForModelReady(page)
  await page.getByTestId('control-button-ai-assistant').click()
  await expect(page.getByTestId('BotChat')).toBeVisible()
  await page.getByTestId('BotSettings-OpenButton').click()
  await page.getByLabel('Open Router API Key').fill(DUMMY_KEY)
  await page.getByTestId('BotSettings-OkButton').click()
  await expect(page.getByTestId('BotSettings')).not.toBeVisible()
}


/**
 * Ask for the box and wait for the card.
 *
 * @param page
 */
async function askForBox(page: Page) {
  await page.getByRole('textbox', {name: 'Message the assistant'}).fill(SCRIPT.boxPrompt)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('group', {name: QUESTION})).toBeVisible()
}


describeMobileAndDesktop('Assistant approval card', () => {
  test('Decline leaves the model alone; Approve adds the box, and Undo takes it out', async ({page}) => {
    await openChat(page)
    const source = await sceneElements(page)

    // Asked, and nothing has changed while the question stands.
    await askForBox(page)
    expect(await sceneElements(page)).toEqual(source)

    await page.getByRole('button', {name: 'Decline'}).click()
    await expect(page.getByText(SCRIPT.boxNotAddedAnswer('denied'))).toBeVisible()
    await expect(page.getByTestId('BotChat-Action').last()).toContainText(`Declined: ${QUESTION}`)
    await expect(page.getByTestId('BotChat-Approval')).toHaveCount(0)
    expect(await sceneElements(page)).toEqual(source)

    await askForBox(page)
    await page.getByRole('button', {name: 'Approve'}).click()
    await expect(page.getByText(SCRIPT.boxAddedText)).toBeVisible()
    // The reply's mention of the new element is live: the element is in
    // the model, though in no index of its source.
    await expect(page.getByTestId('BotChat-RefChip')).toHaveText(SCRIPT.boxLabel)
    await expect(page.getByTestId('BotChat-RefChip-Disabled')).toHaveCount(0)
    await expect(page.getByTestId('BotChat-Action').last()).toContainText('Added Plinth')
    const withBox = await sceneElements(page)
    const added = Object.keys(withBox).filter((id) => !(id in source))
    expect(added).toHaveLength(1)
    // The placement is the profile's origin: the centre, half the depth back.
    expect(withBox[added[0]]).toEqual([[4, 5, 5]])

    await page.getByRole('button', {name: 'Undo: Added Plinth'}).click()
    await expect(page.getByTestId('BotChat-Undone')).toBeVisible()
    expect(await sceneElements(page)).toEqual(source)
  })

  test('stopping the reply takes the question down and nothing runs', async ({page}) => {
    await openChat(page)
    const source = await sceneElements(page)
    await askForBox(page)

    await page.getByRole('button', {name: 'Stop the reply'}).click()
    await expect(page.getByTestId('BotChat-Approval')).toHaveCount(0)
    await expect(page.getByRole('textbox', {name: 'Message the assistant'})).toBeEnabled()
    expect(await sceneElements(page)).toEqual(source)
  })
})
