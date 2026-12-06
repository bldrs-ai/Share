import {Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept} from '../../tests/e2e/models'
import {BOX_PATH, HOME_PATH, rememberShownModel, waitForModelOtherThan, waitForModelSettled} from '../../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up E (#2494; design/new/interface-shell.md §2.5,
 * §8 "Follow-up E"): under `?feature=shell2` a session is a saved chat. The
 * Sessions drawer lists them at its top, each labelled with the summary the
 * bld chip shows for it and its model's name; New session in the drawer's
 * header starts an empty chat on the model on screen, keeping the old one;
 * a click on a saved chat puts it back in the chat, opening its model first
 * when it is about another one. The chat's own header has no New chat.
 *
 * Replies come from MSW's stand-in for the hosted relay
 * (src/__mocks__/api-handlers-openrouter.ts), as in the Bot specs and
 * ChatPanel.spec.ts.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 120_000
// The chip's summary of SCRIPT.markdownReply: its first line with the
// Markdown taken out (chatState.js#replySummary, unit-tested there). Read
// from the chip itself on a desktop, where it shows; a phone's chip shows
// only "bld".
const MARKDOWN_SUMMARY = 'Project: Bldrs'


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * @param page
 * @param isMobile
 * @return the chat's frame: the desktop panel, or the phone's sheet
 */
function chatFrame(page: Page, isMobile: boolean) {
  return isMobile ? page.locator('[data-testid="PanelSheet"][data-panel="chat"]') : page.getByTestId('ChatPanel')
}


/**
 * @param page
 * @return the chat's message input
 */
function chatInput(page: Page) {
  return page.getByRole('textbox', {name: 'Message the assistant'})
}


/**
 * Open the chat from the chip, send a message the way the form factor does,
 * wait for its reply, and close the chat again.
 *
 * @param page
 * @param isMobile
 * @param text
 * @param reply the reply's text, as the chat shows it
 * @return the chip's summary after the reply (a desktop's; `null` on a phone)
 */
async function askAndClose(page: Page, isMobile: boolean, text: string, reply: string | RegExp): Promise<string | null> {
  await page.getByTestId('BldChip-Button').click()
  await expect(chatFrame(page, isMobile)).toBeVisible()
  await chatInput(page).fill(text)
  if (isMobile) {
    await page.getByTestId('BotChat-SendButton').click()
  } else {
    await chatInput(page).press('Enter')
  }
  await expect(page.getByTestId('BotChat-Reply').last()).toHaveText(reply)
  await expect(page.getByTestId('BotChat-StopButton')).toHaveCount(0)
  // No New chat in the chat's header on either form factor: New session,
  // in the drawer, starts a chat.
  await expect(chatFrame(page, isMobile).getByRole('button', {name: 'New chat'})).toHaveCount(0)
  await chatFrame(page, isMobile).getByRole('button', {name: 'Close bld'}).click()
  await expect(chatFrame(page, isMobile)).toHaveCount(0)
  return isMobile ? null : await page.getByTestId('BldChip-Summary').textContent()
}


/**
 * Open the drawer from the top bar's toggle.
 *
 * @param page
 */
async function openDrawer(page: Page) {
  await page.getByTestId('TopBar2-Sessions').getByRole('button', {name: 'Sessions'}).click()
  await expect(page.getByRole('navigation', {name: 'Sessions'})).toBeVisible()
}


/**
 * @param page
 * @return the drawer's saved-chat rows
 */
function sessionRows(page: Page) {
  return page.getByRole('group', {name: 'Sessions'}).getByTestId('SessionsDrawer-Session')
}


describeMobileAndDesktop('SessionsDrawer saved chats (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
  })


  test('New session gives an empty chat, the drawer lists the first under the chip\'s summary, and a click brings it back',
    async ({page}) => {
      await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await expectShell2(page)
      const chipSummary = await askAndClose(page, ff.isMobile, 'hello', SCRIPT.fallback)
      if (chipSummary !== null) {
        expect(chipSummary).toBe(SCRIPT.fallback)
      }

      await openDrawer(page)
      const drawer = page.getByTestId('SessionsDrawer')
      // The open chat, listed and marked current.
      await expect(sessionRows(page)).toHaveCount(1)
      await expect(sessionRows(page).first()).toHaveAttribute('aria-current', 'page')

      await drawer.getByRole('button', {name: 'New session'}).click()
      const frame = chatFrame(page, ff.isMobile)
      await expect(frame).toBeVisible()
      await expect(frame.getByTestId('BotChat-Empty')).toBeVisible()
      await expect(frame.getByTestId('HostedMessage')).toHaveCount(0)
      await expect(chatInput(page)).toBeFocused()
      if (ff.isMobile) {
        // A phone's drawer closes.
        await expect(drawer).toHaveCount(0)
        await frame.getByRole('button', {name: 'Close bld'}).click()
        await openDrawer(page)
      }

      // The first chat, saved under the chip's summary and its model's name.
      // The new one is empty, so it isn't listed: no row is current.
      const row = sessionRows(page)
      await expect(row).toHaveCount(1)
      await expect(row.getByTestId('SessionsDrawer-RowLabel')).toHaveText(chipSummary ?? SCRIPT.fallback)
      await expect(row.getByTestId('SessionsDrawer-RowDetail')).toHaveText('index.ifc')
      await expect(row).not.toHaveAttribute('aria-current', 'page')

      await row.click()
      await expect(frame).toBeVisible()
      await expect(frame.getByTestId('HostedMessage')).toHaveCount(2)
      await expect(page.getByTestId('BotChat-Reply').last()).toHaveText(SCRIPT.fallback)
      if (ff.isMobile) {
        await expect(drawer).toHaveCount(0)
      } else {
        await expect(row).toHaveAttribute('aria-current', 'page')
      }
    })


  test('a saved chat about another model opens that model and shows its chat', async ({page}) => {
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    await page.goto(`${BOX_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    const chipSummary = await askAndClose(page, ff.isMobile, SCRIPT.markdownPrompt, /Project/)

    // Another model, with no chat of its own.
    await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    await rememberShownModel(page, 'home')

    await openDrawer(page)
    const row = sessionRows(page)
    await expect(row).toHaveCount(1)
    await expect(row.getByTestId('SessionsDrawer-RowLabel')).toHaveText(chipSummary ?? MARKDOWN_SUMMARY)
    await expect(row.getByTestId('SessionsDrawer-RowDetail')).toHaveText('box.ifc')
    await row.click()

    await expect(page).toHaveURL(new RegExp(BOX_PATH))
    await waitForModelOtherThan(page, 'home')
    expect(new URL(page.url()).searchParams.get('feature')).toBe('shell2')
    const frame = chatFrame(page, ff.isMobile)
    await expect(frame).toBeVisible()
    await expect(frame.getByTestId('HostedMessage')).toHaveCount(2)
    await expect(frame.getByTestId('HostedMessage').first()).toContainText(SCRIPT.markdownPrompt)
  })
})
