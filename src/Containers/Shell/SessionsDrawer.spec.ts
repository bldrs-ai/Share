import {Locator, Page, expect, test} from '@playwright/test'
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
import {homepageSetup, openLinkCold, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 slice 6 (#2466; design/new/interface-shell.md §2.5, §8
 * "Slice 6", "Follow-up F"): under `?feature=shell2` the Sessions drawer
 * opens from the top bar's toggle and lists sessions grouped by the
 * workspace's projects and Recents; a model with no chat is listed as a
 * session of one model named after it. Its foot is the Bldrs menu. Sessions
 * with chats, Add model and New are SessionsDrawer.sessions.spec.ts's.
 *
 * - A model opened from the drawer opens in-app: the same document, the
 *   flag kept (spaModelNavSurfaces.spec.ts checks ProjectsDrawer the same
 *   way). A phone's drawer closes on that pick; a desktop's stays.
 * - A collapsed group stays collapsed when the drawer is closed and opened.
 * - Add model, under the open session, opens the Open dialog.
 * - Deleting the session of the model on screen goes to the home model.
 * - The Bldrs menu opens About, Help and Shortcuts, each dialog's close
 *   taking its own hash term out and leaving the others; cold `#about:` and
 *   `#help:` links open About and Help with the drawer closed.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const SWITCH_TEST_TIMEOUT_MS = 90_000
const DRAWER_WIDTH = 264
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
const TOUCH_TARGET = 44
// A camera term, as navToDefault writes one: a link term that stays in the
// URL until the user moves the camera, so a dialog's close must leave it.
const CAMERA_TERM = 'c:-57.022,131.828,173.3,37.922,22.64,9.136'


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * A project holding box.ifc, opened (expanded), as the workspace persists
 * them (workspace/persistence.ts), seeded before the app reads it: the same
 * seed spaModelNavSurfaces.spec.ts gives ProjectsDrawer.
 *
 * @param page
 */
async function seedProject(page: Page) {
  await page.addInitScript((boxPath) => {
    localStorage.setItem('bldrs:workspace-projects', JSON.stringify({
      version: 1,
      projects: [{id: 'p1', name: 'Maple Street', models: [{id: 'm1', label: 'box.ifc', path: boxPath}]}],
      ungrouped: [],
    }))
    localStorage.setItem('bldrs:workspace-ui', JSON.stringify({expandedProjectIds: ['p1'], isDrawerCollapsed: false}))
  }, BOX_PATH)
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


describeMobileAndDesktop('SessionsDrawer (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(SWITCH_TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
  })


  test('opens from the top bar, and a model opened from it opens in-app', async ({page}) => {
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    await seedProject(page)
    await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    await rememberShownModel(page, 'start')
    await markDocument(page)
    await expect(page.getByTestId('SessionsDrawer')).toHaveCount(0)

    await openDrawer(page)
    const drawer = page.getByTestId('SessionsDrawer')
    const viewport = page.viewportSize()
    const drawerBox = await drawer.boundingBox()
    if (ff.isMobile) {
      // The whole screen.
      expect(Math.abs((drawerBox?.width ?? 0) - (viewport?.width ?? 0))).toBeLessThanOrEqual(BOX_TOLERANCE)
      expect(Math.abs((drawerBox?.height ?? 0) - (viewport?.height ?? 0))).toBeLessThanOrEqual(BOX_TOLERANCE)
    } else {
      // A 264px column, with the top bar starting right of it. Its first
      // capsule is the path: the Sessions toggle is not drawn while the
      // drawer is open (Follow-up J, #2507).
      expect(Math.abs((drawerBox?.width ?? 0) - DRAWER_WIDTH)).toBeLessThanOrEqual(BOX_TOLERANCE)
      await expect(page.getByTestId('TopBar2-Sessions')).toHaveCount(0)
      // Polled: the column opens by a tween of its width, and the top bar
      // slides over with it (interface-shell.md §2.5).
      await expect.poll(async () => (await page.getByTestId('TopBar2-Path').boundingBox())?.x ?? 0)
        .toBeGreaterThanOrEqual(DRAWER_WIDTH)
    }
    // The model on screen, recorded under Recents by ShellMounts' recorder,
    // is the open session, named after it.
    await expect(sessionRow(drawer.getByRole('group', {name: 'Recents'}), 'index.ifc'))
      .toHaveAttribute('aria-current', 'page')

    const row = sessionRow(drawer.getByRole('group', {name: 'Maple Street'}), 'box.ifc')
    if (ff.isMobile) {
      const rowBox = await row.boundingBox()
      expect(rowBox?.height ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET)
    }
    await row.click()
    await expect(page).toHaveURL(new RegExp(BOX_PATH))
    await waitForModelOtherThan(page, 'start')
    expect(await isSameDocument(page), 'the open must not load a page').toBe(true)
    expect(new URL(page.url()).searchParams.get('feature')).toBe('shell2')
    await expectShell2(page)
    if (ff.isMobile) {
      // A phone's drawer closes on a pick.
      await expect(drawer).toHaveCount(0)
    } else {
      await expect(row).toHaveAttribute('aria-current', 'page')
    }
  })

  test('a collapsed group stays collapsed when the drawer closes and opens', async ({page}) => {
    await seedProject(page)
    await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    await openDrawer(page)
    const drawer = page.getByTestId('SessionsDrawer')
    await expect(sessionRow(drawer, 'box.ifc')).toBeVisible()

    await drawer.getByRole('button', {name: 'Collapse Maple Street'}).click()
    await expect(sessionRow(drawer, 'box.ifc')).toHaveCount(0)
    await expect(drawer.getByRole('button', {name: 'Expand Maple Street'})).toHaveAttribute('aria-expanded', 'false')

    await drawer.getByRole('button', {name: 'Collapse sessions'}).click()
    await expect(drawer).toHaveCount(0)
    await expect(page.getByRole('button', {name: 'Sessions'})).toBeFocused()
    await openDrawer(page)
    await expect(drawer.getByRole('button', {name: 'Expand Maple Street'})).toBeVisible()
    await expect(sessionRow(drawer, 'box.ifc')).toHaveCount(0)
  })

  test('Add model opens the Open dialog', async ({page}) => {
    await seedProject(page)
    await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    await openDrawer(page)
    await page.getByTestId('SessionsDrawer-AddModel').click()
    await expect(page.getByTestId('dialog-open-model-tabs-stack')).toBeVisible()
    await expect(page).toHaveURL(/[#;]open:/)
    if (ff.isMobile) {
      await expect(page.getByTestId('SessionsDrawer')).toHaveCount(0)
    }
  })

  test('deleting the session of the model on screen, with no chat, goes to the home model', async ({page}) => {
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    // box.ifc in Recents, as the recorder lists a model opened outside a
    // project.
    await page.addInitScript((boxPath) => {
      localStorage.setItem('bldrs:workspace-projects', JSON.stringify({
        version: 1,
        projects: [],
        ungrouped: [{id: 'u1', label: 'box.ifc', path: boxPath}],
      }))
    }, BOX_PATH)
    await page.goto(`${BOX_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    await rememberShownModel(page, 'start')
    await openDrawer(page)
    const drawer = page.getByTestId('SessionsDrawer')
    const recents = drawer.getByRole('group', {name: 'Recents'})
    await expect(sessionRow(recents, 'box.ifc')).toHaveAttribute('aria-current', 'page')

    await recents.getByRole('button', {name: 'Actions for box.ifc'}).click()
    await page.getByRole('menuitem', {name: 'Delete', exact: true}).click()
    await expect(page).toHaveURL(new RegExp(`${HOME_PATH}\\?feature=shell2`))
    await waitForModelOtherThan(page, 'start')
    await expectShell2(page)
    // The deleted row is gone, and the home model, recorded as it opens, is
    // the one Recents row, the open session.
    await expect(sessionRow(drawer, 'box.ifc')).toHaveCount(0)
    const rows = recents.getByTestId('SessionsDrawer-Session')
    await expect(rows).toHaveCount(1)
    await expect(rows.getByTestId('SessionsDrawer-RowLabel')).toHaveText('index.ifc')
    await expect(rows).toHaveAttribute('aria-current', 'page')
  })

  test('the Bldrs menu opens About, Help and Shortcuts', async ({page}) => {
    await page.goto(`${HOME_PATH}${SHELL2}#${CAMERA_TERM}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await expectShell2(page)
    await openDrawer(page)
    const mark = page.getByTestId('SessionsDrawer-Foot').getByRole('button', {name: 'Bldrs menu'})
    if (ff.isMobile) {
      const markBox = await mark.boundingBox()
      expect(Math.min(markBox?.width ?? 0, markBox?.height ?? 0)).toBeGreaterThanOrEqual(TOUCH_TARGET)
    }

    await mark.click()
    await page.getByRole('menu', {name: 'Bldrs'}).getByRole('menuitem', {name: 'About'}).click()
    await expect(page.getByTestId('about-privacy')).toBeVisible()
    await expect(page).toHaveURL(/[#;]about:/)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('about-privacy')).toHaveCount(0)
    await expect(page).not.toHaveURL(/about:/)
    expect(new URL(page.url()).hash).toContain(CAMERA_TERM)

    await mark.click()
    await page.getByRole('menuitem', {name: 'Help'}).click()
    await expect(page.getByRole('dialog').getByText('Multi-select')).toBeVisible()
    await expect(page).toHaveURL(/[#;]help:/)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).not.toHaveURL(/help:/)
    expect(new URL(page.url()).hash).toContain(CAMERA_TERM)

    await mark.click()
    await page.getByRole('menuitem', {name: 'Shortcuts'}).click()
    await expect(page.getByRole('dialog').getByText('To walk through the model:')).toBeVisible()
  })

  test('cold #about: and #help: links open About and Help with the drawer closed', async ({page}) => {
    await openLinkCold(page, `${HOME_PATH}${SHELL2}#about:`)
    await expectShell2(page)
    await expect(page.getByTestId('SessionsDrawer')).toHaveCount(0)
    await expect(page.getByTestId('about-privacy')).toBeVisible()

    await openLinkCold(page, `${HOME_PATH}${SHELL2}#help:`)
    await expectShell2(page)
    await expect(page.getByTestId('SessionsDrawer')).toHaveCount(0)
    await expect(page.getByRole('dialog').getByText('Multi-select')).toBeVisible()
  })
})
