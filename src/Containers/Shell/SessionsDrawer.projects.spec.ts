import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {HOME_PATH, isSameDocument, markDocument, rememberShownModel, waitForModelSettled} from '../../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up W (#2547; design/new/interface-shell.md §2.5, §8
 * "Follow-up W"): the owner's 2026-12-08 request for the Sessions drawer
 * under `?feature=shell2`.
 *
 * 1. A session's model count is a button that shows and hides its model
 *    list, Add model with it, without opening the session.
 * 2. Projects are made and filled from a session's menu (Move to project >,
 *    a fly-out on a desktop and the menu swapped in place on a phone), with
 *    the session's project checked, Remove from <project> back to Recents,
 *    and no New project row in the drawer.
 * 3. Archive hides a session (the model on screen stays) and Delete is
 *    "Delete".
 * 4. A group's Show > Archived lists its archived sessions, marked; a search
 *    finds one whatever the toggle says; a reload keeps it archived.
 * 5. An archived row stays archived whichever record shows it: an archived
 *    model opened again, and an empty session archived and then left.
 *
 * The sessions here are the open session of the model on screen (named
 * after it, as SessionsDrawer.sessions.spec.ts explains) and workspace
 * models listed as sessions of one model: both kinds of row a menu serves.
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 90_000
const TOUCH_TARGET = 44
// Workspace models for rows of one model. Never opened here, so the paths
// only have to be model routes.
const BOX = {id: 'u1', label: 'box.ifc', path: '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/box.ifc'}
const WALL = {id: 'u2', label: 'wall.ifc', path: '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/wall.ifc'}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * Seed the workspace's Recents, as the workspace persists them
 * (workspace/persistence.ts), before the app reads it. Once only: a reload
 * must read what the app stored, not the seed again.
 *
 * @param page
 * @param ungrouped Recents' model entries
 */
async function seedRecents(page: Page, ungrouped: Array<object>) {
  await page.addInitScript((models) => {
    if (sessionStorage.getItem('seeded') === null) {
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem('bldrs:workspace-projects', JSON.stringify({version: 1, projects: [], ungrouped: models}))
    }
  }, ungrouped)
}


/**
 * Open the home model under the new shell, then the drawer.
 *
 * @param page
 * @return the drawer
 */
async function openHomeAndDrawer(page: Page): Promise<Locator> {
  await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
  await waitForModelSettled(page)
  await expectShell2(page)
  return await openDrawer(page)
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
 * @param scope the drawer, or one of its groups
 * @param label the row's label
 * @return the session row (its button) with exactly that label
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
 * Open a row's menu, then its Move to project sub-menu: flown out on a
 * desktop, in the menu's place on a phone; named the same either way.
 *
 * @param page
 * @param label the row's
 * @return the sub-menu
 */
async function openMoveTo(page: Page, label: string): Promise<Locator> {
  await page.getByRole('button', {name: `Actions for ${label}`}).click()
  await page.getByRole('menuitem', {name: 'Move to project'}).click()
  const submenu = page.getByRole('menu', {name: 'Move to project'})
  await expect(submenu).toBeVisible()
  return submenu
}


/**
 * Turn a group's Show > Archived on or off.
 *
 * @param page
 * @param group its name: a project's, or Recents
 * @param isOn what the toggle should end up saying
 */
async function setShowArchived(page: Page, group: string, isOn: boolean) {
  await page.getByRole('button', {name: `More for ${group}`}).click()
  await page.getByRole('menuitem', {name: 'Show'}).click()
  const toggle = page.getByRole('menu', {name: 'Show'}).getByRole('menuitemcheckbox', {name: 'Archived'})
  await expect(toggle).toHaveAttribute('aria-checked', isOn ? 'false' : 'true')
  await toggle.click()
  await expect(page.getByRole('menu')).toHaveCount(0)
}


/**
 * @param page
 * @return whether the model on screen is still the one remembered as 'home'
 */
function isHomeStillShown(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any
    return w.store.getState().model === w.__shownModels.home.deref()
  })
}


describeMobileAndDesktop('SessionsDrawer projects, archive and model lists (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
  })


  test('the model count shows and hides a session\'s models and Add model, opening nothing', async ({page}) => {
    const drawer = await openHomeAndDrawer(page)
    const url = page.url()
    const home = sessionRow(drawer.getByRole('group', {name: 'Recents'}), 'index.ifc')
    await expect(home).toHaveAttribute('aria-current', 'page')
    // The open session's list is open by default.
    const count = drawer.getByRole('button', {name: 'Hide 1 model of index.ifc'})
    await expect(count).toHaveAttribute('aria-expanded', 'true')
    await expect(drawer.getByTestId('SessionsDrawer-SessionModel')).toHaveCount(1)
    await expect(drawer.getByTestId('SessionsDrawer-AddModel')).toBeVisible()
    if (ff.isMobile) {
      expect((await count.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET)
    }

    await count.click()
    await expect(drawer.getByTestId('SessionsDrawer-SessionModel')).toHaveCount(0)
    await expect(drawer.getByTestId('SessionsDrawer-AddModel')).toHaveCount(0)
    const closed = drawer.getByRole('button', {name: 'Show 1 model of index.ifc'})
    await expect(closed).toHaveAttribute('aria-expanded', 'false')
    // The session wasn't opened: no chat, the same address, and a phone's
    // drawer, which closes on a pick, still open.
    await expect(page.getByTestId('ChatPanel')).toHaveCount(0)
    await expect(page.locator('[data-testid="PanelSheet"][data-panel="chat"]')).toHaveCount(0)
    await expect(drawer).toBeVisible()
    expect(page.url()).toBe(url)

    await closed.click()
    await expect(drawer.getByTestId('SessionsDrawer-SessionModel')).toHaveCount(1)
    await expect(drawer.getByTestId('SessionsDrawer-AddModel')).toBeVisible()
  })


  test('Move to project > New project makes a project with the session in it; Remove from takes it out', async ({page}) => {
    await seedRecents(page, [BOX, WALL])
    const drawer = await openHomeAndDrawer(page)
    const recents = drawer.getByRole('group', {name: 'Recents'})
    // No New project row: a project is made from a session's menu.
    await expect(drawer.getByTestId('SessionsDrawer-NewProject')).toHaveCount(0)
    await expect(drawer.getByText('New project')).toHaveCount(0)

    // No projects yet: the sub-menu has only New project.
    const first = await openMoveTo(page, 'box.ifc')
    await expect(first.getByRole('menuitemradio')).toHaveCount(0)
    await first.getByRole('menuitem', {name: 'New project'}).click()
    await page.getByTestId('projects-new-name').fill('Maple Street')
    await page.getByTestId('projects-new-create').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const project = drawer.getByRole('group', {name: 'Maple Street'})
    expect(await labelsIn(project)).toEqual(['box.ifc'])
    await expect(sessionRow(recents, 'box.ifc')).toHaveCount(0)

    // A second row moved in by the list, and the open session too.
    await (await openMoveTo(page, 'wall.ifc')).getByRole('menuitemradio', {name: 'Maple Street'}).click()
    await (await openMoveTo(page, 'index.ifc')).getByRole('menuitemradio', {name: 'Maple Street'}).click()
    await expect(sessionRow(project, 'index.ifc')).toHaveCount(1)
    await expect(sessionRow(project, 'wall.ifc')).toHaveCount(1)
    await expect(sessionRow(project, 'box.ifc')).toHaveCount(1)

    // Its project checked, then Remove from it, back to Recents.
    const inProject = await openMoveTo(page, 'box.ifc')
    const checked = inProject.getByRole('menuitemradio', {name: 'Maple Street'})
    await expect(checked).toHaveAttribute('aria-checked', 'true')
    await expect(checked.getByTestId('SessionsDrawer-MenuCheck')).toBeVisible()
    await inProject.getByRole('menuitem', {name: 'Remove from Maple Street'}).click()
    await expect(sessionRow(recents, 'box.ifc')).toHaveCount(1)
    await expect(sessionRow(project, 'box.ifc')).toHaveCount(0)
  })


  test('Archive hides the session, the model on screen stays; Show > Archived lists it marked; Unarchive', async ({page}) => {
    await seedRecents(page, [BOX])
    const drawer = await openHomeAndDrawer(page)
    await rememberShownModel(page, 'home')
    await markDocument(page)
    const url = page.url()
    const recents = drawer.getByRole('group', {name: 'Recents'})

    // The menu: a model's New session (Follow-up Z), Export GLB… for the
    // model on screen (Follow-up AJ), Move to project, Archive, then Delete
    // (no longer "Delete session").
    await page.getByRole('button', {name: 'Actions for index.ifc'}).click()
    const menu = page.getByRole('menu', {name: 'Actions for index.ifc'})
    await expect(menu.getByRole('menuitem'))
      .toHaveText(['New session', 'Export GLB…', 'Move to project', 'Archive', 'Delete'])
    await menu.getByRole('menuitem', {name: 'Archive'}).click()

    // Hidden, and nothing else: the same model, document and address.
    await expect(sessionRow(drawer, 'index.ifc')).toHaveCount(0)
    expect(await labelsIn(recents)).toEqual(['box.ifc'])
    expect(await isHomeStillShown(page)).toBe(true)
    expect(await isSameDocument(page)).toBe(true)
    expect(page.url()).toBe(url)

    // A model row archives too.
    await page.getByRole('button', {name: 'Actions for box.ifc'}).click()
    await page.getByRole('menuitem', {name: 'Archive'}).click()
    await expect(sessionRow(drawer, 'box.ifc')).toHaveCount(0)
    // Recents stays, to show them again.
    await expect(recents.getByText('Only archived sessions.')).toBeVisible()

    await setShowArchived(page, 'Recents', true)
    const archived = sessionRow(recents, 'index.ifc')
    await expect(archived).toHaveAttribute('data-archived', 'true')
    await expect(archived.getByTestId('SessionsDrawer-ArchivedHint')).toHaveText('Archived')
    await expect(sessionRow(recents, 'box.ifc')).toHaveAttribute('data-archived', 'true')

    // Unarchive, from its menu.
    await page.getByRole('button', {name: 'Actions for index.ifc'}).click()
    await page.getByRole('menuitem', {name: 'Unarchive'}).click()
    await expect(sessionRow(recents, 'index.ifc')).not.toHaveAttribute('data-archived')
    await setShowArchived(page, 'Recents', false)
    expect(await labelsIn(recents)).toEqual(['index.ifc'])
    expect(await isHomeStillShown(page)).toBe(true)
  })


  test('a search finds an archived session with Show > Archived off; a reload keeps it archived', async ({page}) => {
    // Archived in storage already, as a reload finds it.
    await seedRecents(page, [{...BOX, archived: true}, WALL])
    const drawer = await openHomeAndDrawer(page)
    const recents = drawer.getByRole('group', {name: 'Recents'})
    await expect(sessionRow(drawer, 'box.ifc')).toHaveCount(0)
    expect(await labelsIn(recents)).toEqual(['index.ifc', 'wall.ifc'])

    // Archive wall.ifc here: its flag is stored for the reload.
    await page.getByRole('button', {name: 'Actions for wall.ifc'}).click()
    await page.getByRole('menuitem', {name: 'Archive'}).click()
    await expect(sessionRow(drawer, 'wall.ifc')).toHaveCount(0)

    const search = drawer.getByRole('textbox', {name: 'Search sessions'})
    await search.fill('box')
    const found = sessionRow(drawer, 'box.ifc')
    await expect(found).toHaveCount(1)
    await expect(found).toHaveAttribute('data-archived', 'true')
    await expect(found.getByTestId('SessionsDrawer-ArchivedHint')).toBeVisible()
    await search.fill('')
    await expect(sessionRow(drawer, 'box.ifc')).toHaveCount(0)

    await page.reload({waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    const again = await openDrawer(page)
    expect(await labelsIn(again.getByRole('group', {name: 'Recents'}))).toEqual(['index.ifc'])
    await again.getByRole('textbox', {name: 'Search sessions'}).fill('wall')
    await expect(sessionRow(again, 'wall.ifc')).toHaveAttribute('data-archived', 'true')
  })


  test('an archived model opened again stays archived: a search finds it, Unarchive brings it back', async ({page}) => {
    // index.ifc archived as a model row (its workspace entry), then opened:
    // the session on screen stands in its row's place, still archived.
    await seedRecents(page, [{id: 'u0', label: 'index.ifc', path: HOME_PATH, archived: true}, BOX])
    const drawer = await openHomeAndDrawer(page)
    const recents = drawer.getByRole('group', {name: 'Recents'})
    expect(await labelsIn(recents)).toEqual(['box.ifc'])
    await expect(sessionRow(drawer, 'index.ifc')).toHaveCount(0)

    const search = drawer.getByRole('textbox', {name: 'Search sessions'})
    await search.fill('index')
    const found = sessionRow(drawer, 'index.ifc')
    await expect(found).toHaveAttribute('data-archived', 'true')
    await expect(found).toHaveAttribute('aria-current', 'page')
    await page.getByRole('button', {name: 'Actions for index.ifc'}).click()
    await page.getByRole('menuitem', {name: 'Unarchive'}).click()
    await expect(found).not.toHaveAttribute('data-archived')
    await search.fill('')
    expect(await labelsIn(recents)).toEqual(['box.ifc', 'index.ifc'])
  })


  test('an empty session archived stays listed, archived, once another is open; Unarchive', async ({page}) => {
    const drawer = await openHomeAndDrawer(page)
    const recents = drawer.getByRole('group', {name: 'Recents'})
    const chat = ff.isMobile ? page.locator('[data-testid="PanelSheet"][data-panel="chat"]') : page.getByTestId('ChatPanel')
    // The model's own New session (the drawer's New starts a session with no
    // model since Follow-up Z), then the chat closed and the drawer back (a
    // phone's closed on it).
    const newSession = async () => {
      await drawer.getByRole('button', {name: 'Actions for index.ifc'}).click()
      await page.getByRole('menuitem', {name: 'New session'}).click()
      await expect(chat.getByTestId('BotChat-Empty')).toBeVisible()
      await chat.getByRole('button', {name: 'Close bld'}).click()
      await expect(chat).toHaveCount(0)
      if (ff.isMobile) {
        await openDrawer(page)
      }
    }
    // An empty session, stored by New session, archived while it is on screen.
    await newSession()
    await page.getByRole('button', {name: 'Actions for index.ifc'}).click()
    await page.getByRole('menuitem', {name: 'Archive'}).click()
    await expect(sessionRow(drawer, 'index.ifc')).toHaveCount(0)

    // Another session open, from the archived one's own New session (a
    // search finds it): the archived one is still there, hidden.
    const search = drawer.getByRole('textbox', {name: 'Search sessions'})
    await search.fill('index')
    await newSession()
    await search.fill('')
    await expect(sessionRow(recents, 'index.ifc')).toHaveCount(1)
    await expect(sessionRow(recents, 'index.ifc')).not.toHaveAttribute('data-archived')
    await setShowArchived(page, 'Recents', true)
    const archived = sessionRow(recents, 'index.ifc').and(drawer.locator('[data-archived="true"]'))
    await expect(sessionRow(recents, 'index.ifc')).toHaveCount(2)
    await expect(archived).toHaveCount(1)
    await expect(archived).not.toHaveAttribute('aria-current')

    // Unarchived, an empty chat not on screen is no session: gone, and the
    // open one is the model's only row.
    const at = await sessionRow(recents, 'index.ifc')
      .evaluateAll((rows) => rows.findIndex((row) => (row as HTMLElement).dataset.archived === 'true'))
    await recents.getByRole('button', {name: 'Actions for index.ifc'}).nth(at).click()
    await page.getByRole('menuitem', {name: 'Unarchive'}).click()
    await expect(sessionRow(recents, 'index.ifc')).toHaveCount(1)
    await expect(sessionRow(recents, 'index.ifc')).toHaveAttribute('aria-current', 'page')
  })
})
