import {Locator, Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept} from '../../tests/e2e/models'
import {BOX_PATH, HOME_PATH, rememberShownModel, waitForModelOtherThan, waitForModelSettled} from '../../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up Z (#2551; design/new/interface-shell.md §2.5,
 * "Follow-up Z"): New sessions under `?feature=shell2`, as the owner decided
 * on 2026-12-08.
 *
 * 1. The drawer's New starts a session with no model: the empty view over
 *    the canvas, with the landing page's prompt box and ways to open a
 *    model, and a "New session" row, current, with no models.
 * 2. The first model opened joins that session.
 * 3. A message typed before any model is held: the chat keeps it and asks
 *    for a model, nothing is sent, and the model on screen behind the view
 *    is not attached; it is sent once, when the first model opened is ready.
 *    Opening that same model from the Open dialog is such an open, and
 *    joins, though no route changes (app/modelOpenSignal.js).
 * 4. A project's More menu has New session: an empty session listed there.
 * 5. A model row's menu has New session: a session with that model, which
 *    is opened in the app when it isn't on screen.
 * 6. An empty session left with nothing typed leaves no row, a reload
 *    included, and nothing stored.
 *
 * Replies come from MSW's stand-in for the hosted relay
 * (src/__mocks__/api-handlers-openrouter.ts), as in
 * SessionsDrawer.sessions.spec.ts. Every test checks the new shell is
 * mounted first, so none of them passes on a build where the flag does
 * nothing.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 120_000
// A prompt the scripted relay answers with SCRIPT.fallback.
const PROMPT = 'hello there'
// The Samples tab's Caffeine (sampleModelRoster.js), served from a fixture.
const CAFFEINE_PATH = '/share/v/gh/bldrs-ai/test-models/main/pdb/caffeine.pdb'
const NEW_SESSION = 'New session'
// assistForward.js#HELD_PROMPT_NOTICE, the chat's line under a held
// message. Copied, not imported: the spec runs in Node, outside the app.
const HELD_PROMPT_NOTICE = 'Open a model to send this: a file, GitHub, Drive or a sample.'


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
 * @return the drawer, opened from the top bar's toggle
 */
async function openDrawer(page: Page): Promise<Locator> {
  await page.getByTestId('TopBar2-Sessions').getByRole('button', {name: 'Sessions'}).click()
  await expect(page.getByRole('navigation', {name: 'Sessions'})).toBeVisible()
  return page.getByTestId('SessionsDrawer')
}


/**
 * The drawer, open: a phone's closes on a pick, a desktop's stays.
 *
 * @param page
 * @return the drawer
 */
async function drawerOpen(page: Page): Promise<Locator> {
  const drawer = page.getByTestId('SessionsDrawer')
  if (await drawer.count() === 0) {
    return await openDrawer(page)
  }
  return drawer
}


/**
 * Close the drawer if it is open, so what is under it is reachable.
 *
 * @param page
 */
async function collapseDrawerIfOpen(page: Page) {
  const drawer = page.getByTestId('SessionsDrawer')
  if (await drawer.count() > 0) {
    await drawer.getByRole('button', {name: 'Collapse sessions'}).click()
    await expect(drawer).toHaveCount(0)
  }
}


/**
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
 * @param row a session row
 * @return its model count (a button beside the row since Follow-up W)
 */
function countOf(row: Locator) {
  return row.locator('..').getByTestId('SessionsDrawer-ModelCount')
}


/**
 * Open the home model under the new shell, then New in the drawer.
 *
 * @param page
 * @return the drawer, open again on a phone (New closes it there)
 */
async function homeThenNew(page: Page): Promise<Locator> {
  await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
  await waitForModelSettled(page)
  await expectShell2(page)
  await rememberShownModel(page, 'home')
  const drawer = await openDrawer(page)
  await drawer.getByTestId('SessionsDrawer-New').click()
  await expect(page.getByTestId('EmptySession')).toBeVisible()
  return drawer
}


/**
 * Caffeine, from the empty view's "+" (the Open dialog's Samples tab).
 *
 * @param page
 */
async function openCaffeineFromEmptyView(page: Page) {
  await collapseDrawerIfOpen(page)
  await page.getByTestId('EmptySession').getByTestId('Landing-Add').click()
  await page.getByTestId('tab-samples').click()
  await page.getByTestId('dialog-open-model-samples').getByText('Caffeine').click()
  await expect(page).toHaveURL(new RegExp(CAFFEINE_PATH))
  await waitForModelOtherThan(page, 'home')
}


/**
 * @param page
 * @return every localStorage and sessionStorage entry, as `local:<key>` and
 *   `session:<key>` keys to their values
 */
async function storageEntries(page: Page): Promise<Record<string, string>> {
  return await page.evaluate(() => {
    const entries: Record<string, string> = {}
    for (const [prefix, store] of [['local', localStorage], ['session', sessionStorage]] as const) {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i) as string
        entries[`${prefix}:${key}`] = store.getItem(key) ?? ''
      }
    }
    return entries
  })
}


describeMobileAndDesktop('SessionsDrawer New sessions (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
  })


  test('New starts a session with no model: the empty view and its row', async ({page}) => {
    await homeThenNew(page)
    const view = page.getByTestId('EmptySession')
    // The landing page's prompt box and its ways to open a model.
    await expect(view.getByRole('heading', {name: NEW_SESSION})).toBeVisible()
    await expect(view.getByTestId('Landing-PromptInput')).toBeVisible()
    for (const id of ['Landing-Add', 'Landing-GitHub']) {
      await expect(view.getByTestId(id)).toBeVisible()
    }
    await expect(view.getByTestId(/^Landing-Sample-/)).toHaveCount(4)
    // No demo typing, and the keyboard never comes up on its own on a phone.
    await expect(view.getByTestId('Landing-Demo')).toHaveCount(0)
    if (ff.isMobile) {
      await expect(view.getByTestId('Landing-PromptInput')).not.toBeFocused()
    } else {
      await expect(view.getByTestId('Landing-PromptInput')).toBeFocused()
    }
    // It fits: not wider than the window.
    const box = await view.boundingBox()
    const width = page.viewportSize()?.width ?? 0
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
    // The chat isn't opened.
    await expect(chatFrame(page, ff.isMobile)).toHaveCount(0)

    const drawer = await drawerOpen(page)
    const row = sessionRow(drawer.getByRole('group', {name: 'Recents'}), NEW_SESSION)
    await expect(row).toHaveAttribute('aria-current', 'page')
    await expect(countOf(row)).toHaveAccessibleName(/\b0 models\b/)
    await expect(drawer.getByTestId('SessionsDrawer-SessionModel')).toHaveCount(0)
    // The home model behind the view is not the session's: its row is its
    // own, not current.
    await expect(sessionRow(drawer, 'index.ifc')).not.toHaveAttribute('aria-current')
  })


  test('New with the chat open closes it, so the empty view\'s prompt box is reachable', async ({page}) => {
    await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    await page.getByTestId('BldChip-Button').click()
    await expect(chatFrame(page, ff.isMobile)).toBeVisible()
    const drawer = await openDrawer(page)
    await drawer.getByTestId('SessionsDrawer-New').click()
    await expect(page.getByTestId('EmptySession')).toBeVisible()
    await expect(chatFrame(page, ff.isMobile)).toHaveCount(0)
    await collapseDrawerIfOpen(page)
    await expect(page.getByTestId('EmptySession').getByTestId('Landing-PromptInput')).toBeVisible()
  })


  test('the first model opened joins the session', async ({page}) => {
    await homeThenNew(page)
    await openCaffeineFromEmptyView(page)
    await expect(page.getByTestId('EmptySession')).toHaveCount(0)
    const drawer = await drawerOpen(page)
    const row = sessionRow(drawer, 'caffeine.pdb')
    await expect(row).toHaveAttribute('aria-current', 'page')
    await expect(countOf(row)).toHaveAccessibleName(/\b1 model\b/)
    await expect(sessionRow(drawer, NEW_SESSION)).toHaveCount(0)
  })


  test('a message typed before any model is held, then sent once the model is ready', async ({page}) => {
    await homeThenNew(page)
    await collapseDrawerIfOpen(page)
    const keysBefore = Object.keys(await storageEntries(page)).sort()
    const input = page.getByTestId('EmptySession').getByTestId('Landing-PromptInput')
    await input.fill(PROMPT)
    await input.press('Enter')
    await expect(page.getByTestId('EmptySession-Held')).toBeVisible()
    await expect(input).toHaveValue('')
    // Held in page memory only: the text is in no stored value, and holding
    // it added no key (assistEmptySessions.js stores nothing).
    const held = await storageEntries(page)
    expect(Object.entries(held).filter(([, value]) => value.includes(PROMPT)).map(([key]) => key)).toEqual([])
    expect(Object.keys(held).sort()).toEqual(keysBefore)
    // The chat holds it, asks for a model, and sends nothing.
    await page.getByTestId('BldChip-Button').click()
    const frame = chatFrame(page, ff.isMobile)
    await expect(frame).toBeVisible()
    await expect(frame.getByText(PROMPT, {exact: true})).toBeVisible()
    await expect(frame.getByText(HELD_PROMPT_NOTICE)).toBeVisible()
    await expect(frame.getByTestId('BotChat-Reply')).toHaveCount(0)
    await closeChatIfOpen(page, ff.isMobile)
    // The home model behind the view is not attached on its own.
    const drawer = await openDrawer(page)
    await expect(sessionRow(drawer, `You: ${PROMPT}`)).toHaveAttribute('aria-current', 'page')
    await expect(sessionRow(drawer, 'index.ifc')).not.toHaveAttribute('aria-current')

    // A model opened: the chat opens with the message, answered once.
    await openCaffeineFromEmptyView(page)
    await expect(frame).toBeVisible()
    await expect(frame.getByTestId('BotChat-Reply')).toHaveText([SCRIPT.fallback])
    await expect(page.getByTestId('BotChat-StopButton')).toHaveCount(0)
    await expect(frame.getByText(HELD_PROMPT_NOTICE)).toHaveCount(0)
    await expect(frame.getByTestId('HostedMessage')).toHaveCount(2)
  })


  test('the model behind the view, opened from the Open dialog, joins and sends the held message once', async ({page}) => {
    // The home model isn't in the Samples tab, so the backdrop is Caffeine.
    // Loaded cold, so its Contents API request gets the helper's fallback
    // route for when it reaches the network before MSW answers (the race
    // SessionsDrawer.sessions.spec.ts's order leg describes).
    await setupVirtualPathIntercept(page, CAFFEINE_PATH, 'caffeine.pdb')
    await page.goto(`${CAFFEINE_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    const drawer = await openDrawer(page)
    await drawer.getByTestId('SessionsDrawer-New').click()
    await expect(page.getByTestId('EmptySession')).toBeVisible()
    await collapseDrawerIfOpen(page)
    const input = page.getByTestId('EmptySession').getByTestId('Landing-PromptInput')
    await input.fill(PROMPT)
    await input.press('Enter')
    await expect(page.getByTestId('EmptySession-Held')).toBeVisible()

    // The same model again, through the view's "+": no route changes
    // (Share.jsx keeps the model path), so only the open itself can join.
    await page.getByTestId('EmptySession').getByTestId('Landing-Add').click()
    await page.getByTestId('tab-samples').click()
    await page.getByTestId('dialog-open-model-samples').getByText('Caffeine').click()
    await expect(page.getByTestId('dialog-open-model-samples')).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(CAFFEINE_PATH))
    await expect(page.getByTestId('EmptySession')).toHaveCount(0)
    // The chat opens with the message, answered once.
    const frame = chatFrame(page, ff.isMobile)
    await expect(frame).toBeVisible()
    await expect(frame.getByTestId('BotChat-Reply')).toHaveText([SCRIPT.fallback])
    await expect(page.getByTestId('BotChat-StopButton')).toHaveCount(0)
    await expect(frame.getByText(HELD_PROMPT_NOTICE)).toHaveCount(0)
    await expect(frame.getByTestId('HostedMessage')).toHaveCount(2)
    await closeChatIfOpen(page, ff.isMobile)
    const again = await drawerOpen(page)
    // The session on screen is the joined one: a stored session of one model.
    const row = again.getByTestId('SessionsDrawer-Session').and(page.locator('[aria-current="page"]'))
    await expect(row).toHaveCount(1)
    await expect(countOf(row)).toHaveAccessibleName(/\b1 model\b/)
    await expect(sessionRow(again, NEW_SESSION)).toHaveCount(0)
    await expect(sessionRow(again, `You: ${PROMPT}`)).toHaveCount(0)
  })


  test('a project\'s More menu: New session, an empty session listed in it', async ({page}) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem('seeded') === null) {
        sessionStorage.setItem('seeded', '1')
        localStorage.setItem('bldrs:workspace-projects', JSON.stringify({
          version: 1, projects: [{id: 'p1', name: 'Maple Street', models: []}], ungrouped: [],
        }))
        localStorage.setItem('bldrs:workspace-ui', JSON.stringify({expandedProjectIds: [], isDrawerCollapsed: false}))
      }
    })
    await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    const drawer = await openDrawer(page)
    await drawer.getByRole('button', {name: 'More for Maple Street'}).click()
    const items = page.getByRole('menu', {name: 'More for Maple Street'}).getByRole('menuitem')
    await expect(items.first()).toHaveText(NEW_SESSION)
    await items.first().click()
    await expect(page.getByTestId('EmptySession')).toBeVisible()
    const again = await drawerOpen(page)
    // Expanded, so its row shows; not in Recents.
    const row = sessionRow(again.getByRole('group', {name: 'Maple Street'}), NEW_SESSION)
    await expect(row).toHaveAttribute('aria-current', 'page')
    await expect(countOf(row)).toHaveAccessibleName(/\b0 models\b/)
    expect(await labelsIn(again.getByRole('group', {name: 'Recents'}))).not.toContain(NEW_SESSION)
  })


  test('a model row\'s menu: New session opens that model in the app, in a new session with it', async ({page}) => {
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    await page.addInitScript((path) => {
      if (sessionStorage.getItem('seeded') === null) {
        sessionStorage.setItem('seeded', '1')
        localStorage.setItem('bldrs:workspace-projects', JSON.stringify({
          version: 1, projects: [], ungrouped: [{id: 'u1', label: 'box.ifc', path}],
        }))
      }
    }, BOX_PATH)
    await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    await rememberShownModel(page, 'home')
    const drawer = await openDrawer(page)
    await drawer.getByRole('button', {name: 'Actions for box.ifc'}).click()
    const items = page.getByRole('menuitem')
    await expect(items.first()).toHaveText(NEW_SESSION)
    await items.first().click()
    await expect(page).toHaveURL(new RegExp(BOX_PATH))
    await waitForModelOtherThan(page, 'home')
    await closeChatIfOpen(page, ff.isMobile)
    const again = await drawerOpen(page)
    const row = sessionRow(again.getByRole('group', {name: 'Recents'}), 'box.ifc')
    await expect(row).toHaveAttribute('aria-current', 'page')
    await expect(countOf(row)).toHaveAccessibleName(/\b1 model\b/)
    await expect(sessionRow(again, NEW_SESSION)).toHaveCount(0)
    await expect(page.getByTestId('EmptySession')).toHaveCount(0)
  })


  test('an empty session left alone leaves no row, a reload included', async ({page}) => {
    await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    // A saved chat to go back to.
    await page.getByTestId('BldChip-Button').click()
    const frame = chatFrame(page, ff.isMobile)
    await frame.getByRole('textbox', {name: 'Message the assistant'}).fill(PROMPT)
    await frame.getByTestId('BotChat-SendButton').click()
    await expect(frame.getByTestId('BotChat-Reply').last()).toHaveText(SCRIPT.fallback)
    await expect(page.getByTestId('BotChat-StopButton')).toHaveCount(0)
    await closeChatIfOpen(page, ff.isMobile)

    const drawer = await openDrawer(page)
    const savedLabel = (await labelsIn(drawer))[0]
    await drawer.getByTestId('SessionsDrawer-New').click()
    await expect(page.getByTestId('EmptySession')).toBeVisible()
    let again = await drawerOpen(page)
    await expect(sessionRow(again, NEW_SESSION)).toHaveCount(1)
    // Left for the saved chat: gone.
    await sessionRow(again, savedLabel).click()
    await expect(page.getByTestId('EmptySession')).toHaveCount(0)
    await closeChatIfOpen(page, ff.isMobile)
    again = await drawerOpen(page)
    await expect(sessionRow(again, savedLabel)).toHaveAttribute('aria-current', 'page')
    await expect(sessionRow(again, NEW_SESSION)).toHaveCount(0)
    expect(Object.keys(await storageEntries(page)).filter((key) => key.includes('bldrs.assist.empty'))).toEqual([])

    await page.reload({waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    again = await openDrawer(page)
    await expect(sessionRow(again, savedLabel)).toHaveCount(1)
    await expect(sessionRow(again, NEW_SESSION)).toHaveCount(0)
  })
})
