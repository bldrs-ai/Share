import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {HOME_PATH, waitForModelSettled} from '../../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up O (#2520; design/new/interface-shell.md §2.5, §8
 * "Follow-up O"): the Sessions drawer under `?feature=shell2` takes the
 * mock's type and spacing.
 *
 * - Each row kind has the mock's text size and weight and its row height; a
 *   phone's rows are touch targets.
 * - A group's caret is on the left of its name, and a click on the heading
 *   still collapses the group.
 * - A session's model row draws its box icon in the name's colour, at the
 *   mock's small size, and the count's box is the count's size.
 *
 * The numbers are shellLayout.js#sessionsDrawerMetrics's. Every test checks
 * the new shell is mounted first, so none of them passes on a build where
 * the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 90_000
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
const TOUCH_TARGET = 44
// How often to re-read a box while waiting for the drawer to stop moving.
const SETTLE_POLL_MS = 100
// shellLayout.js#sessionsDrawerMetrics, per form factor.
const METRICS = {
  desktop: {
    text: 15, title: 15, small: 12,
    actionRow: 28, groupRow: 26, sessionRow: 28, modelRow: 26,
    modelIcon: 14, countIcon: 12, caret: 16,
  },
  phone: {
    text: 14, title: 16, small: 12,
    actionRow: TOUCH_TARGET, groupRow: TOUCH_TARGET, sessionRow: TOUCH_TARGET, modelRow: TOUCH_TARGET,
    modelIcon: 16, countIcon: 12, caret: 18,
  },
}
const MEDIUM = '500'
const LIGHT = '300'
const REGULAR = '400'


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * Open the home model under the new shell and the Sessions drawer. With no
 * chat, the model on screen is the open session, in Recents, with its model
 * and Add model under it.
 *
 * @param page
 * @return the drawer
 */
async function openDrawer(page: Page): Promise<Locator> {
  await page.goto(`${HOME_PATH}${SHELL2}`, {waitUntil: 'domcontentloaded'})
  await waitForModelSettled(page)
  await expectShell2(page)
  await page.getByTestId('TopBar2-Sessions').getByRole('button', {name: 'Sessions'}).click()
  const drawer = page.getByTestId('SessionsDrawer')
  await expect(drawer).toBeVisible()
  // A desktop's drawer opens by a 280ms width tween (interface-shell.md
  // §2.5): measure once its rows have stopped moving.
  const toggle = drawer.getByTestId('SessionsDrawer-Recents-Toggle')
  let last = NaN
  await expect.poll(async () => {
    const box = await toggle.boundingBox()
    const x = box?.x ?? NaN
    const isStill = x === last
    last = x
    return isStill
  }, {intervals: [SETTLE_POLL_MS]}).toBe(true)
  return drawer
}


/**
 * @param locator
 * @return its box's height, in px
 */
async function heightOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox()
  expect(box, 'the element has a box').not.toBeNull()
  return box?.height ?? NaN
}


/**
 * @param locator
 * @param px the expected height
 */
async function expectHeight(locator: Locator, px: number) {
  expect(Math.abs(await heightOf(locator) - px)).toBeLessThanOrEqual(BOX_TOLERANCE)
}


describeMobileAndDesktop('Sessions drawer type and spacing (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
  })


  test('each row kind has the mock\'s text and height; a phone\'s rows are touch targets', async ({page}) => {
    const drawer = await openDrawer(page)
    const m = METRICS[ff.isMobile ? 'phone' : 'desktop']
    const recents = drawer.getByRole('group', {name: 'Recents'})
    const session = recents.getByTestId('SessionsDrawer-Session').first()
    const model = drawer.getByTestId('SessionsDrawer-SessionModel').first()
    const add = drawer.getByTestId('SessionsDrawer-AddModel')

    // The header's title: medium weight, the mock's size.
    const title = drawer.getByTestId('SessionsDrawer-Title')
    await expect(title).toHaveCSS('font-size', `${m.title}px`)
    await expect(title).toHaveCSS('font-weight', MEDIUM)

    // New and Search.
    const newRow = drawer.getByTestId('SessionsDrawer-New')
    await expectHeight(newRow, m.actionRow)
    await expect(newRow.getByTestId('SessionsDrawer-RowLabel')).toHaveCSS('font-size', `${m.text}px`)
    await expectHeight(drawer.getByTestId('SessionsDrawer-SearchRow'), m.actionRow)
    await expect(drawer.getByTestId('SessionsDrawer-Search')).toHaveCSS('font-size', `${m.text}px`)

    // A group heading: small, regular, uppercase.
    await expectHeight(drawer.getByTestId('SessionsDrawer-Recents-Toggle'), m.groupRow)
    const groupLabel = recents.getByTestId('SessionsDrawer-GroupLabel')
    await expect(groupLabel).toHaveCSS('font-size', `${m.small}px`)
    await expect(groupLabel).toHaveCSS('font-weight', REGULAR)
    await expect(groupLabel).toHaveCSS('text-transform', 'uppercase')

    // The open session: the mock's text, medium weight; its count small.
    await expectHeight(session, m.sessionRow)
    await expect(session).toHaveAttribute('aria-current', 'page')
    const sessionLabel = session.getByTestId('SessionsDrawer-RowLabel')
    await expect(sessionLabel).toHaveCSS('font-size', `${m.text}px`)
    await expect(sessionLabel).toHaveCSS('font-weight', MEDIUM)
    // A session's count is a button beside its row's (Follow-up W, #2547).
    await expect(session.locator('..').getByTestId('SessionsDrawer-CountNumber'))
      .toHaveCSS('font-size', `${m.small}px`)

    // Its model and Add model: the mock's text; the model's name light.
    await expectHeight(model, m.modelRow)
    const modelLabel = model.getByTestId('SessionsDrawer-RowLabel')
    await expect(modelLabel).toHaveCSS('font-size', `${m.text}px`)
    await expect(modelLabel).toHaveCSS('font-weight', LIGHT)
    await expectHeight(add, m.modelRow)
    await expect(add.getByTestId('SessionsDrawer-RowLabel')).toHaveCSS('font-size', `${m.text}px`)

    if (ff.isMobile) {
      for (const row of [newRow, drawer.getByTestId('SessionsDrawer-Recents-Toggle'), session, model, add]) {
        expect(await heightOf(row)).toBeGreaterThanOrEqual(TOUCH_TARGET - BOX_TOLERANCE)
      }
    }
  })


  test('a group\'s caret is left of its name, and a click on the heading still collapses it', async ({page}) => {
    const drawer = await openDrawer(page)
    const m = METRICS[ff.isMobile ? 'phone' : 'desktop']
    const toggle = drawer.getByTestId('SessionsDrawer-Recents-Toggle')
    const caret = toggle.getByTestId('SessionsDrawer-GroupCaret')
    const label = toggle.getByTestId('SessionsDrawer-GroupLabel')
    const caretBox = await caret.boundingBox()
    const labelBox = await label.boundingBox()
    expect(caretBox).not.toBeNull()
    expect(labelBox).not.toBeNull()
    expect((caretBox?.x ?? 0) + (caretBox?.width ?? 0)).toBeLessThanOrEqual((labelBox?.x ?? 0) + BOX_TOLERANCE)
    expect(Math.abs((caretBox?.width ?? 0) - m.caret)).toBeLessThanOrEqual(BOX_TOLERANCE)

    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle).toHaveAccessibleName('Collapse Recents')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toHaveAccessibleName('Expand Recents')
    await expect(drawer.getByRole('group', {name: 'Recents'}).getByTestId('SessionsDrawer-Session')).toHaveCount(0)
    // Still on the left once collapsed (the collapsed caret is another icon).
    const after = await caret.boundingBox()
    const labelAfter = await label.boundingBox()
    expect((after?.x ?? 0) + (after?.width ?? 0)).toBeLessThanOrEqual((labelAfter?.x ?? 0) + BOX_TOLERANCE)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(drawer.getByRole('group', {name: 'Recents'}).getByTestId('SessionsDrawer-Session')).not.toHaveCount(0)
  })


  test('a model row\'s box is the name\'s colour at the mock\'s size; the count\'s box is the count\'s', async ({page}) => {
    const drawer = await openDrawer(page)
    const m = METRICS[ff.isMobile ? 'phone' : 'desktop']
    const model = drawer.getByTestId('SessionsDrawer-SessionModel').first()
    const icon = model.getByTestId('SessionsDrawer-ModelIcon')
    const name = model.getByTestId('SessionsDrawer-RowLabel')
    const nameColor = await name.evaluate((el) => getComputedStyle(el).color)
    await expect(icon).toHaveCSS('color', nameColor)
    await expect(icon).toHaveCSS('opacity', '1')
    expect(Math.abs(await heightOf(icon) - m.modelIcon)).toBeLessThanOrEqual(BOX_TOLERANCE)

    // A session's count is a button beside its row's (Follow-up W, #2547).
    const count = drawer.getByTestId('SessionsDrawer-Session').first().locator('..').getByTestId('SessionsDrawer-ModelCount')
    const countIcon = count.getByTestId('SessionsDrawer-CountIcon')
    expect(Math.abs(await heightOf(countIcon) - m.countIcon)).toBeLessThanOrEqual(BOX_TOLERANCE)
    const number = count.getByTestId('SessionsDrawer-CountNumber')
    await expect(countIcon).toHaveCSS('color', await number.evaluate((el) => getComputedStyle(el).color))
    // The box before the number, as the mock draws it.
    const iconBox = await countIcon.boundingBox()
    const numberBox = await number.boundingBox()
    expect((iconBox?.x ?? 0)).toBeLessThan(numberBox?.x ?? 0)
  })
})
