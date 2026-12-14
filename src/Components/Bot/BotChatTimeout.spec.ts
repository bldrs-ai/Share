import {Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import type {MockAiRelay} from '../../__mocks__/api-handlers-openrouter'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, pauseViewerRendering, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * A slow or stuck turn (assist/turnClock.ts, ai-workspace.md §9 "Timeouts"),
 * through MSW's stand-in for the hosted relay
 * (src/__mocks__/api-handlers-openrouter.ts): `window.__mockAiRelay =
 * {stall: true}` answers 200 with SSE headers and then never sends a byte,
 * the connection that died quietly under an owner's 25-hour turn.
 *
 * `page.clock` is installed before the page loads and left running, so the
 * model loads and replies stream in real time, and a test jumps ahead past
 * the clock's marks (30 s notice, 45 s stall) instead of waiting them out.
 * Restated marks, not imports: a runtime import of src/assist would pull the
 * AI SDK into the spec (BotChatPause.spec.ts says why the shards can't).
 */
const IFC_PATH = '/share/v/p/index.ifc?feature=assist'
const NOTICE_AFTER_MS = 30_000
const STREAM_STALL_MS = 45_000
const STEP_MS = 1_000
// How far past a mark the clock may be stepped while the runtime loads.
const STEP_SLACK_MS = 20_000


describeMobileAndDesktop('Assistant timeouts', () => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await page.clock.install()
    await page.goto(IFC_PATH)
    await waitForModelReady(page)
    await pauseViewerRendering(page)
    await page.getByTestId('control-button-ai-assistant').click()
    await expect(page.getByTestId('BotChat')).toBeVisible()
  })

  test('a reply that goes silent says it is still working, stops itself, and the next message is answered', async ({page}) => {
    await setRelay(page, {stall: true})
    await send(page, 'hello')
    await expect(page.getByRole('button', {name: 'Stop the reply'})).toBeVisible()
    await expect(page.getByTestId('BotChat-Waiting')).toHaveCount(0)

    // The turn's clock starts once the lazy runtime has loaded and the
    // request has gone, in real time: step past each mark a second at a time.
    const waiting = page.getByTestId('BotChat-Waiting')
    await stepUntil(page, () => waiting.isVisible(), NOTICE_AFTER_MS + STEP_SLACK_MS)
    await expect(waiting).toHaveText('Still working: waiting on the model…')

    const error = page.getByTestId('BotChat-Error')
    await stepUntil(page, () => error.isVisible(), STREAM_STALL_MS)
    await expect(error)
      .toHaveText('Bldrs AI stopped responding, so the reply was stopped. Check your connection and ask again.')
    await expect(page.getByTestId('BotChat-Waiting')).toHaveCount(0)

    // The connection is back: the next message goes, and is answered.
    await setRelay(page, {})
    await send(page, 'hello again')
    await expect(page.getByText(SCRIPT.fallback)).toBeVisible()
  })

  test('a message typed while a reply runs stops it and is sent', async ({page}) => {
    await send(page, SCRIPT.longPrompt)
    await expect(page.getByTestId('BotChat-Reply')).toContainText(SCRIPT.longWord.trim())
    await page.getByRole('textbox', {name: 'Message the assistant'}).fill('please try again')
    await expect(page.getByRole('button', {name: 'Stop the reply and send'})).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByText('Stopped.')).toBeVisible()
    await expect(page.getByTestId('BotChat-Messages').getByText('please try again')).toBeVisible()
    await expect(page.getByText(SCRIPT.fallback)).toBeVisible()
    await expect(page.getByRole('button', {name: 'Stop the reply'})).toHaveCount(0)
  })
})


/**
 * Move the page's clock on a second at a time until `isDone`, so a mark the
 * app arms late (after a lazy load) is still reached, and none is skipped.
 *
 * @param page
 * @param isDone
 * @param maxMs how far the clock may be moved in all
 */
async function stepUntil(page: Page, isDone: () => Promise<boolean>, maxMs: number) {
  for (let moved = 0; moved <= maxMs; moved += STEP_MS) {
    if (await isDone()) {
      return
    }
    await page.clock.fastForward(STEP_MS)
  }
}


/**
 * @param page
 * @param relay what the mock relay does from now on
 */
async function setRelay(page: Page, relay: MockAiRelay) {
  await page.evaluate((r) => {
    (window as unknown as {__mockAiRelay?: unknown}).__mockAiRelay = r
  }, relay)
}


/**
 * @param page
 * @param text
 */
async function send(page: Page, text: string) {
  await page.getByRole('textbox', {name: 'Message the assistant'}).fill(text)
  await page.keyboard.press('Enter')
}
