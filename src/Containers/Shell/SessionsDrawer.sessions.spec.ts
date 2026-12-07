import {Locator, Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept} from '../../tests/e2e/models'
import {
  BOX_PATH,
  HOME_PATH,
  isSameDocument,
  markDocument,
  rememberShownModel,
  waitForModelOtherThan,
  waitForModelSettled,
} from '../../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-ups E and F (#2494, #2497; design/new/interface-shell.md
 * §2.5, §8): under `?feature=shell2` a session is a saved chat holding one or
 * more models, and the Sessions drawer lists sessions grouped by project and
 * Recents. A model opened with no chat is a session named after it; its row
 * takes the bld chip's summary once there is a reply. Add model under the
 * open session joins the next opened model to it, keeping the chat; a click
 * on one of its models shows that model with the chat kept. New, the body's
 * first row, starts an empty chat on the model on screen, in the same group;
 * a session moves to a project from its row menu. A click on a saved chat
 * about another model opens that model first. The chat's own header has no
 * New chat.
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
// The Samples tab's Caffeine (sampleModelRoster.js), a hosted test-models
// path served from a fixture (SessionsDrawer.spec.ts picked it before).
const CAFFEINE_PATH = '/share/v/gh/bldrs-ai/test-models/main/pdb/caffeine.pdb'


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
 * @param scope the drawer, or one of its groups
 * @param label the row's label
 * @return the session row with exactly that label
 */
function sessionRow(scope: Locator, label: string) {
  return scope.getByTestId('SessionsDrawer-Session')
    .filter({has: scope.page().getByTestId('SessionsDrawer-RowLabel').getByText(label, {exact: true})})
}


/**
 * @param scope the drawer, or one of its groups
 * @return the labels of its session rows, in order
 */
async function labelsIn(scope: Locator): Promise<Array<string>> {
  return await scope.getByTestId('SessionsDrawer-Session').getByTestId('SessionsDrawer-RowLabel').allTextContents()
}


/**
 * A project holding nothing yet, as the workspace persists them
 * (workspace/persistence.ts), seeded before the app reads it.
 *
 * @param page
 */
async function seedEmptyProject(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('bldrs:workspace-projects', JSON.stringify({
      version: 1,
      projects: [{id: 'p1', name: 'Maple Street', models: []}],
      ungrouped: [],
    }))
    localStorage.setItem('bldrs:workspace-ui', JSON.stringify({expandedProjectIds: ['p1'], isDrawerCollapsed: false}))
  })
}


/**
 * On a phone the drawer closes on a pick: open it again.
 *
 * @param page
 * @param isMobile
 */
async function reopenDrawerOnPhone(page: Page, isMobile: boolean) {
  if (isMobile) {
    await expect(page.getByTestId('SessionsDrawer')).toHaveCount(0)
    await openDrawer(page)
  }
}


/**
 * Close the chat if it is open, so the drawer and the chip are reachable.
 *
 * @param page
 * @param isMobile
 */
async function closeChatIfOpen(page: Page, isMobile: boolean) {
  const frame = chatFrame(page, isMobile)
  if (await frame.count() > 0) {
    await frame.getByRole('button', {name: 'Close bld'}).click()
    await expect(frame).toHaveCount(0)
  }
}


describeMobileAndDesktop('SessionsDrawer saved chats (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
  })


  test('a model with no chat is a session named after it; ask, Add model, show a model, New, and move', async ({page}) => {
    await seedEmptyProject(page)
    await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    await rememberShownModel(page, 'home')
    await markDocument(page)

    await openDrawer(page)
    const drawer = page.getByTestId('SessionsDrawer')
    // New and Search are the body's first rows, under the header; the
    // header has no New of its own.
    const header = await drawer.getByRole('button', {name: 'Collapse sessions'}).boundingBox()
    const newBox = await drawer.getByTestId('SessionsDrawer-New').boundingBox()
    const searchBox = await drawer.getByTestId('SessionsDrawer-Search').boundingBox()
    const listBox = await drawer.getByTestId('SessionsDrawer-List').boundingBox()
    expect(newBox?.y ?? 0).toBeGreaterThan(header?.y ?? 0)
    expect(searchBox?.y ?? 0).toBeGreaterThan(newBox?.y ?? 0)
    expect(listBox?.y ?? 0).toBeGreaterThan(searchBox?.y ?? 0)
    await expect(drawer.getByRole('button', {name: 'New session'})).toHaveCount(1)
    await expect(drawer.getByTestId('SessionsDrawer-New')).toHaveText('New')

    // The model on screen, no chat yet: the open session, named after it,
    // in Recents, no icon, one model.
    const recents = drawer.getByRole('group', {name: 'Recents'})
    const project = drawer.getByRole('group', {name: 'Maple Street'})
    const home = sessionRow(recents, 'index.ifc')
    await expect(home).toHaveAttribute('aria-current', 'page')
    await expect(home.getByTestId('SessionsDrawer-RowLabel')).toHaveCSS('font-weight', '500')
    await expect(home.locator(':scope > svg')).toHaveCount(0)
    await expect(home.getByTestId('SessionsDrawer-ModelCount')).toHaveAccessibleName('1 model')
    // No Add model directly under a project: the empty project says so.
    await expect(project.getByText('Add model')).toHaveCount(0)
    await expect(project.getByText('No sessions yet.')).toBeVisible()

    // Ask: the row takes the chip's summary.
    await drawer.getByRole('button', {name: 'Collapse sessions'}).click()
    const chipSummary = await askAndClose(page, ff.isMobile, 'hello', SCRIPT.fallback)
    await openDrawer(page)
    const label = chipSummary ?? SCRIPT.fallback
    const session = sessionRow(recents, label)
    await expect(session).toHaveAttribute('aria-current', 'page')
    await expect(sessionRow(drawer, 'index.ifc')).toHaveCount(0)

    // Add model: the model picked in the Open dialog joins this session.
    await drawer.getByTestId('SessionsDrawer-AddModel').click()
    await page.getByTestId('tab-samples').click()
    await page.getByTestId('dialog-open-model-samples').getByText('Caffeine').click()
    await expect(page).toHaveURL(new RegExp(CAFFEINE_PATH))
    await waitForModelOtherThan(page, 'home')
    expect(await isSameDocument(page), 'the open must not load a page').toBe(true)
    await rememberShownModel(page, 'caffeine')
    await reopenDrawerOnPhone(page, ff.isMobile)
    await expect(session.getByTestId('SessionsDrawer-ModelCount')).toHaveAccessibleName('2 models')
    const models = drawer.getByTestId('SessionsDrawer-SessionModel')
    await expect(models.getByTestId('SessionsDrawer-RowLabel')).toHaveText(['index.ifc', 'caffeine.pdb'])
    for (const model of await models.all()) {
      await expect(model.locator('svg')).toHaveCount(1)
    }
    await expect(models.nth(1)).toHaveAttribute('aria-current', 'page')
    // The model on screen is only marked; the other one is a button that
    // shows it (Follow-up I).
    expect(await models.nth(1).evaluate((el) => el.tagName)).not.toBe('BUTTON')
    expect(await models.first().evaluate((el) => el.tagName)).toBe('BUTTON')
    // Not listed on its own.
    await expect(sessionRow(drawer, 'caffeine.pdb')).toHaveCount(0)
    // The same chat, on the new model.
    await drawer.getByRole('button', {name: 'Collapse sessions'}).click()
    await page.getByTestId('BldChip-Button').click()
    await expect(chatFrame(page, ff.isMobile).getByTestId('HostedMessage')).toHaveCount(2)
    await closeChatIfOpen(page, ff.isMobile)

    // The first model, clicked: the view goes back, the chat stays.
    await openDrawer(page)
    await models.first().click()
    await expect(page).toHaveURL(new RegExp(`${HOME_PATH}\\?feature=shell2`))
    await waitForModelOtherThan(page, 'caffeine')
    await reopenDrawerOnPhone(page, ff.isMobile)
    await expect(session).toHaveAttribute('aria-current', 'page')
    await expect(models.first()).toHaveAttribute('aria-current', 'page')
    await drawer.getByRole('button', {name: 'Collapse sessions'}).click()
    await page.getByTestId('BldChip-Button').click()
    await expect(chatFrame(page, ff.isMobile).getByTestId('HostedMessage')).toHaveCount(2)
    await closeChatIfOpen(page, ff.isMobile)

    // New: a second session, in the same group.
    await openDrawer(page)
    await drawer.getByTestId('SessionsDrawer-New').click()
    await expect(chatFrame(page, ff.isMobile).getByTestId('BotChat-Empty')).toBeVisible()
    await closeChatIfOpen(page, ff.isMobile)
    if (ff.isMobile) {
      await openDrawer(page)
    }
    expect(await labelsIn(recents)).toEqual(['index.ifc', label])
    await expect(sessionRow(recents, 'index.ifc')).toHaveAttribute('aria-current', 'page')

    // Move the first session to the project, and find it there.
    await recents.getByRole('button', {name: `Actions for ${label}`}).click()
    await page.getByRole('menuitem', {name: 'Move to Maple Street'}).click()
    await expect(sessionRow(project, label)).toHaveCount(1)
    await expect(sessionRow(recents, label)).toHaveCount(0)
    await expect(project.getByText('No sessions yet.')).toHaveCount(0)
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
    const row = sessionRow(page.getByTestId('SessionsDrawer'), chipSummary ?? MARKDOWN_SUMMARY)
    await expect(row).toHaveCount(1)
    await expect(row.getByTestId('SessionsDrawer-ModelCount')).toHaveAccessibleName('1 model')
    await row.click()

    await expect(page).toHaveURL(new RegExp(BOX_PATH))
    await waitForModelOtherThan(page, 'home')
    expect(new URL(page.url()).searchParams.get('feature')).toBe('shell2')
    const frame = chatFrame(page, ff.isMobile)
    await expect(frame).toBeVisible()
    await expect(frame.getByTestId('HostedMessage')).toHaveCount(2)
    await expect(frame.getByTestId('HostedMessage').first()).toContainText(SCRIPT.markdownPrompt)
  })

  test('a saved chat on the home model opens it from another model, with no "Open … to see this chat"', async ({page}) => {
    // The owner's report: from another model, a chat started on the home
    // model said "Open index.ifc to see this chat" instead of opening it.
    await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    const chipSummary = await askAndClose(page, ff.isMobile, SCRIPT.markdownPrompt, /Project/)

    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    await page.goto(`${BOX_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    await rememberShownModel(page, 'box')

    await openDrawer(page)
    const row = sessionRow(page.getByTestId('SessionsDrawer'), chipSummary ?? MARKDOWN_SUMMARY)
    await expect(row).toHaveCount(1)
    await row.click()

    await expect(page).toHaveURL(new RegExp(`${HOME_PATH}(\\?|$)`))
    await waitForModelOtherThan(page, 'box')
    await expect(page.getByText(/to see this chat/)).toHaveCount(0)
    const frame = chatFrame(page, ff.isMobile)
    await expect(frame).toBeVisible()
    await expect(frame.getByTestId('HostedMessage')).toHaveCount(2)
    await expect(frame.getByTestId('HostedMessage').first()).toContainText(SCRIPT.markdownPrompt)
  })
})
