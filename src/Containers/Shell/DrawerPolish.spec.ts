import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {HOME_PATH, waitForModelSettled} from '../../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up I (#2506; design/new/interface-shell.md §2.5,
 * §2.7, §8 "Follow-up I"): the Sessions and Apps drawers' polish under
 * `?feature=shell2`.
 *
 * - The Sessions header's title is drawn in the theme's text colour, light
 *   on the night theme's dark green header.
 * - Session rows start at the list's edge (Follow-up O moved a group's
 *   caret before its name, and took the mock's padding: SessionsSpacing.spec.ts);
 *   a session's own models are indented under it.
 * - A model row under the open session is subdued (light, italic, the
 *   secondary text colour), drawn with the box icon, as the session row's
 *   count is; the model on screen is not a button.
 * - On a desktop each drawer resizes by dragging its inner edge, and the
 *   bars and the panel slot follow; a phone has no handle.
 * - The Events Logger is a compact row in the Apps drawer, and opens in a
 *   shell-styled frame: a panel header's height, the app's frame inset and
 *   without the browser's iframe border, edge to edge under one header.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 90_000
const APP = 'ExampleApp'
const APP_TITLE = 'Events Logger'
// MUI's dark palette's text.primary (#fff), which the night theme keeps.
const NIGHT_TEXT_PRIMARY = 'rgb(255, 255, 255)'
// The day theme's text.primary, which the page's body has whatever the
// theme (BaseRoutes' CssBaseline is outside the ThemeProvider).
const DAY_TEXT_PRIMARY = 'rgba(0, 0, 0, 0.87)'
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
// shellLayout.js#sessionsDrawerMetrics (Follow-up O, #2520): how far in
// from the list's edge a session's text and its models' icons start, per
// form factor.
const SESSION_PAD = {desktop: 8, phone: 12}
const MODEL_PAD = {desktop: 22, phone: 40}
const DRAG = 64
// How often to re-read a box while waiting for the drawer to stop moving.
const SETTLE_POLL_MS = 100
const SESSIONS_WIDTH = 264
const APPS_WIDTH = 280
// shellLayout.js's BAR_INSET: the floating Apps drawer's gap to main's edge.
const BAR_INSET = 4
const HAIRLINE = 1
// The old shell's Apps drawer width (AppsSlice appsDrawerWidth), which the
// ViewCube kept clear for Apps before Follow-up I's review.
const OLD_APPS_DRAWER_WIDTH = 370
// The old shell's app card: a 140px image over its text. A row is far shorter.
const OLD_CARD_IMAGE_HEIGHT = 140


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * Open the home model under the new shell and wait for it.
 *
 * @param page
 */
async function openHome(page: Page) {
  await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
  await waitForModelSettled(page)
  await expectShell2(page)
}


/**
 * Open the Sessions drawer from the top bar's toggle.
 *
 * @param page
 * @return the drawer
 */
async function openSessions(page: Page): Promise<Locator> {
  await page.getByTestId('TopBar2-Sessions').getByRole('button', {name: 'Sessions'}).click()
  const drawer = page.getByTestId('SessionsDrawer')
  await expect(drawer).toBeVisible()
  // A desktop's drawer opens by a 280ms width tween (interface-shell.md
  // §2.5) that moves its rows: measure once its box has stopped changing.
  let last = ''
  await expect.poll(async () => {
    const box = await drawer.boundingBox()
    const now = JSON.stringify(box)
    const isStill = now === last
    last = now
    return isStill
  }, {intervals: [SETTLE_POLL_MS]}).toBe(true)
  return drawer
}


/**
 * Open Apps: the top bar's Apps button on a desktop, the More menu's row on
 * a phone.
 *
 * @param page
 * @param isMobile
 * @return the drawer or the sheet
 */
async function openApps(page: Page, isMobile: boolean): Promise<Locator> {
  if (isMobile) {
    await page.getByRole('button', {name: 'More'}).click()
    await page.getByRole('menuitem', {name: 'Apps', exact: true}).click()
    const sheet = page.getByTestId('PanelSheet')
    await expect(sheet).toHaveAttribute('data-panel', 'apps')
    return sheet
  }
  await page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true}).click()
  const drawer = page.getByRole('region', {name: 'Apps'})
  await expect(drawer).toBeVisible()
  return drawer
}


/**
 * @param locator
 * @return its left edge, in px
 */
async function leftOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox()
  expect(box, 'the element has a box').not.toBeNull()
  return box?.x ?? NaN
}


/**
 * Drag a resize handle sideways by `dx` with the mouse.
 *
 * @param page
 * @param handle
 * @param dx px, positive to the right
 */
async function dragBy(page: Page, handle: Locator, dx: number) {
  const box = await handle.boundingBox()
  expect(box, 'the handle has a box').not.toBeNull()
  const x = (box?.x ?? 0) + ((box?.width ?? 0) / 2)
  const y = (box?.y ?? 0) + ((box?.height ?? 0) / 2)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + (dx / 2), y)
  await page.mouse.move(x + dx, y)
  await page.mouse.up()
}


describeMobileAndDesktop('Sessions and Apps drawers polish (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
  })


  test('the Sessions header\'s title is the theme\'s text colour, light on the night theme', async ({page}) => {
    await page.emulateMedia({colorScheme: 'dark'})
    await openHome(page)
    const drawer = await openSessions(page)
    // The page's own text colour stays the day theme's: the title must not
    // inherit it.
    expect(await page.evaluate(() => getComputedStyle(document.body).color)).toBe(DAY_TEXT_PRIMARY)
    await expect(drawer.getByTestId('SessionsDrawer-Title')).toHaveCSS('color', NIGHT_TEXT_PRIMARY)
    // And the rows' labels read on the night list too.
    await expect(drawer.getByTestId('SessionsDrawer-Session').first().getByTestId('SessionsDrawer-RowLabel'))
      .toHaveCSS('color', NIGHT_TEXT_PRIMARY)
  })


  test('sessions start at the list\'s edge; the open session\'s model is indented, subdued and boxed', async ({page}) => {
    await openHome(page)
    const drawer = await openSessions(page)
    const factor = ff.isMobile ? 'phone' : 'desktop'
    const edge = await leftOf(drawer.getByTestId('SessionsDrawer-Session').first().locator('..'))
    const recents = drawer.getByRole('group', {name: 'Recents'})
    const groupLabel = recents.getByTestId('SessionsDrawer-GroupLabel')
    const session = recents.getByTestId('SessionsDrawer-Session').first()
    const sessionLabel = session.getByTestId('SessionsDrawer-RowLabel')
    // The row's own box is the list's edge, as New's and the group's are.
    expect(Math.abs(await leftOf(recents) - edge)).toBeLessThanOrEqual(BOX_TOLERANCE)
    expect(Math.abs(await leftOf(sessionLabel) - (edge + SESSION_PAD[factor]))).toBeLessThanOrEqual(BOX_TOLERANCE)

    // The model on screen, under its open session: indented, the box icon,
    // light, italic and the secondary colour (the group label's), and not a
    // button.
    const model = drawer.getByTestId('SessionsDrawer-SessionModel').first()
    await expect(model).toHaveAttribute('aria-current', 'page')
    const modelIcon = model.locator('svg[data-testid="SessionsDrawer-ModelIcon"]')
    await expect(modelIcon).toHaveCount(1)
    expect(Math.abs(await leftOf(modelIcon) - (edge + MODEL_PAD[factor]))).toBeLessThanOrEqual(BOX_TOLERANCE)
    expect(await model.evaluate((el) => el.tagName)).not.toBe('BUTTON')
    await expect(model).not.toHaveAttribute('role', 'button')
    await expect(model).toHaveCSS('cursor', 'default')
    const modelLabel = model.getByTestId('SessionsDrawer-RowLabel')
    await expect(modelLabel).toHaveCSS('font-style', 'italic')
    await expect(modelLabel).toHaveCSS('font-weight', '300')
    const secondary = await groupLabel.evaluate((el) => getComputedStyle(el).color)
    const primary = await sessionLabel.evaluate((el) => getComputedStyle(el).color)
    expect(secondary).not.toBe(primary)
    await expect(modelLabel).toHaveCSS('color', secondary)
    // The session row's count uses the same box.
    // Beside the row's button since Follow-up W (#2547): the count is a button.
    await expect(session.locator('..').getByTestId('SessionsDrawer-CountIcon')).toHaveCount(1)
    await expect(drawer.locator('svg[data-testid="InsertDriveFileOutlinedIcon"]')).toHaveCount(0)
  })


  test('each drawer resizes from its inner edge on a desktop, the bars and panels following; no handle on a phone', async ({page}) => {
    await openHome(page)
    const sessions = await openSessions(page)
    const sessionsHandle = sessions.getByRole('separator', {name: 'Resize Sessions'})
    if (ff.isMobile) {
      await expect(sessionsHandle).toHaveCount(0)
      await sessions.getByRole('button', {name: 'Collapse sessions'}).click()
      const sheet = await openApps(page, true)
      await expect(sheet.getByRole('separator')).toHaveCount(0)
      return
    }
    const main = page.getByTestId('ShellRoot-Main')
    // The top bar's first capsule beside the open drawer is the path: since
    // Follow-up J (#2512) the Sessions toggle is not drawn while it is open.
    const path = page.getByTestId('TopBar2-Path')
    // Polled: the column opens by a tween of its width (interface-shell.md §2.5).
    await expect.poll(async () => Math.abs(await leftOf(main) - SESSIONS_WIDTH)).toBeLessThanOrEqual(BOX_TOLERANCE)
    const pathBefore = await leftOf(path)
    await dragBy(page, sessionsHandle, DRAG)
    await expect.poll(async () => (await sessions.boundingBox())?.width).toBe(SESSIONS_WIDTH + DRAG)
    // Main, and the top bar in it, start at the drawer's new edge.
    expect(Math.abs(await leftOf(main) - (SESSIONS_WIDTH + DRAG))).toBeLessThanOrEqual(BOX_TOLERANCE)
    expect(Math.abs(await leftOf(path) - (pathBefore + DRAG))).toBeLessThanOrEqual(BOX_TOLERANCE)
    // Kept across a close and an open.
    await sessions.getByRole('button', {name: 'Collapse sessions'}).click()
    await openSessions(page)
    expect((await sessions.boundingBox())?.width).toBe(SESSIONS_WIDTH + DRAG)

    const apps = await openApps(page, false)
    const panelSlot = page.getByTestId('ShellRoot-PanelSlot')
    const mainBox = await main.boundingBox()
    const mainRight = (mainBox?.x ?? 0) + (mainBox?.width ?? 0)
    const slotRight = async () => {
      const box = await panelSlot.boundingBox()
      return (box?.x ?? 0) + (box?.width ?? 0)
    }
    expect(Math.abs(await slotRight() - (mainRight - APPS_WIDTH - BAR_INSET))).toBeLessThanOrEqual(BOX_TOLERANCE)
    // A left edge: dragging it left widens the drawer.
    await dragBy(page, apps.getByRole('separator', {name: 'Resize Apps'}), -DRAG)
    await expect.poll(async () => (await apps.boundingBox())?.width).toBe(APPS_WIDTH + DRAG)
    // The panel slot moves left with it, so panels sit beside the drawer.
    expect(Math.abs(await slotRight() - (mainRight - APPS_WIDTH - DRAG - BAR_INSET))).toBeLessThanOrEqual(BOX_TOLERANCE)
    // Pinned, the same width, and main ends at its edge.
    await apps.getByRole('button', {name: 'Pin Apps'}).click()
    await expect(apps).toHaveAttribute('data-pinned', 'true')
    expect((await apps.boundingBox())?.width).toBe(APPS_WIDTH + DRAG)
    const pinnedMain = await main.boundingBox()
    const pinnedMainRight = (pinnedMain?.x ?? 0) + (pinnedMain?.width ?? 0)
    expect(Math.abs(pinnedMainRight - await leftOf(apps))).toBeLessThanOrEqual(BOX_TOLERANCE)
  })


  if (!ff.isMobile) {
    test('the ViewCube stays clear of an Apps drawer dragged wider than the old shell\'s, floating and pinned', async ({page}) => {
      // The cube is shown (ViewCubeSlice's stored switch) before the app reads it.
      await page.addInitScript(() => localStorage.setItem('bldrs-viewcube-visible', 'true'))
      await openHome(page)
      const cube = page.getByTestId('view-cube')
      await expect(cube).toBeVisible()
      const apps = await openApps(page, false)
      await dragBy(page, apps.getByRole('separator', {name: 'Resize Apps'}), -(OLD_APPS_DRAWER_WIDTH + DRAG - APPS_WIDTH))
      await expect.poll(async () => (await apps.boundingBox())?.width).toBe(OLD_APPS_DRAWER_WIDTH + DRAG)
      const cubeRight = async () => {
        const box = await cube.boundingBox()
        return (box?.x ?? 0) + (box?.width ?? 0)
      }
      await expect.poll(async () => await leftOf(apps) - await cubeRight()).toBeGreaterThan(0)
      await apps.getByRole('button', {name: 'Pin Apps'}).click()
      await expect(apps).toHaveAttribute('data-pinned', 'true')
      await expect.poll(async () => await leftOf(apps) - await cubeRight()).toBeGreaterThan(0)
    })
  }


  test('the Events Logger is a compact row, and opens edge to edge under one header', async ({page}) => {
    await openHome(page)
    const apps = await openApps(page, ff.isMobile)
    const row = apps.getByTestId(`AppsDrawer-App-${APP}`)
    await expect(row).toBeVisible()
    await expect(row.getByText(APP_TITLE, {exact: true})).toBeVisible()
    expect((await row.boundingBox())?.height ?? Infinity).toBeLessThan(OLD_CARD_IMAGE_HEIGHT)
    await expect(row.locator('img[src*="LogoBWithDomain"]')).toHaveCount(0)
    await expect(row.getByRole('button', {name: `Pin ${APP_TITLE} to the Apps bar`})).toBeVisible()

    await row.getByRole('button', {name: APP_TITLE, exact: true}).click()
    // One header: on a desktop the drawer's own becomes the app's, with no
    // second band under it; a phone's sheet keeps its header and the app's
    // is a row under it. Either is set off from the app by the hairline,
    // its title in the header's medium weight.
    const header = ff.isMobile ? apps.getByTestId('AppsDrawer-AppHeader') : apps.getByTestId('ShellAppsDrawer-Header')
    await expect(header).toBeVisible()
    if (!ff.isMobile) {
      await expect(apps.getByTestId('AppsDrawer-AppHeader')).toHaveCount(0)
    } else {
      await expect(header).toHaveCSS('border-bottom-width', `${HAIRLINE}px`)
    }
    await expect(header.getByRole('heading', {name: APP_TITLE})).toHaveCSS('font-weight', '500')

    const frame = page.getByTestId(`AppFrame-${APP}`)
    const iframe = frame.locator('iframe')
    await expect(iframe).toBeVisible()
    await expect(page.frameLocator(`[data-testid="AppFrame-${APP}"] iframe`).getByRole('heading', {name: 'Event Logger'}))
      .toBeVisible()
    await expect(iframe).toHaveCSS('border-top-width', '0px')
    await expect(frame).toHaveCSS('border-top-width', '0px')
    // Against the drawer's sides (inside its own 1px border), and straight
    // under the header: no card around the app.
    const appsBox = await apps.boundingBox()
    const frameBox = await frame.boundingBox()
    const headerBox = await header.boundingBox()
    expect((frameBox?.x ?? 0) - (appsBox?.x ?? 0)).toBeLessThanOrEqual(HAIRLINE + BOX_TOLERANCE)
    expect(((appsBox?.x ?? 0) + (appsBox?.width ?? 0)) - ((frameBox?.x ?? 0) + (frameBox?.width ?? 0)))
      .toBeLessThanOrEqual(HAIRLINE + BOX_TOLERANCE)
    expect(Math.abs((frameBox?.y ?? 0) - ((headerBox?.y ?? 0) + (headerBox?.height ?? 0)))).toBeLessThanOrEqual(BOX_TOLERANCE)
  })
})
