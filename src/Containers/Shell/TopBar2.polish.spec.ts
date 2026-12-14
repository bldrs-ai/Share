import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up J (#2507; design/new/interface-shell.md §2.1,
 * "Follow-up J"): the top bar's polish.
 *
 * - A drawer's button is not drawn while its drawer is open (Sessions, with
 *   its capsule; Apps), and is back, with focus, when the drawer closes.
 * - The path capsule ends at its content: the same pad after the magnifier
 *   as before its first chip, with a long model name too, and on a narrow
 *   window, where the model crumb still ellipsizes.
 * - An Active control's wash is inset evenly from its capsule's hairline on
 *   all four sides, for a first, a last and a lone control.
 *
 * Notes as its own capsule with the placemark icon is in TopBar2.spec.ts.
 * Every test checks the new shell is mounted first.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// 'Together' in the home model, as TopBar2.spec.ts selects it.
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/154/396`
// shellLayout.js, mirrored: CAPSULE_WASH_INSET, CAPSULE_BORDER,
// PATH_CAPSULE_PAD; and the theme's radius (Theme.jsx `shape`).
const WASH_INSET = 2
const CAPSULE_BORDER = 1
const PATH_PAD = 8
const THEME_RADIUS = 10
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
// A model name long enough to be cut by the crumb's cap on a narrow window
// (the owner's was a GitHub model, "Momentum /…").
const LONG_NAME = 'Momentum / Building A, a long project name that goes on'
// A desktop window narrow enough that the long name is cut.
const NARROW_DESKTOP = {width: 720, height: 800}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * Where a control's wash is drawn, against its capsule's hairline: the
 * control's box less its border where its background is clipped to the
 * padding box (Capsule.jsx#capsuleControlSx), else its whole box; against
 * the capsule's box less its hairline.
 *
 * @return the four insets in px, the wash's colour, and its corner radii
 */
async function washOf(control: Locator, capsule: Locator) {
  const capsuleHandle = await capsule.elementHandle()
  return await control.evaluate((el, cap) => {
    const px = (value: string) => parseFloat(value) || 0
    const style = getComputedStyle(el)
    const box = el.getBoundingClientRect()
    const isClipped = style.backgroundClip === 'padding-box'
    const wash = {
      left: box.left + (isClipped ? px(style.borderLeftWidth) : 0),
      right: box.right - (isClipped ? px(style.borderRightWidth) : 0),
      top: box.top + (isClipped ? px(style.borderTopWidth) : 0),
      bottom: box.bottom - (isClipped ? px(style.borderBottomWidth) : 0),
    }
    const capStyle = getComputedStyle(cap as Element)
    const capBox = (cap as Element).getBoundingClientRect()
    const inner = {
      left: capBox.left + px(capStyle.borderLeftWidth),
      right: capBox.right - px(capStyle.borderRightWidth),
      top: capBox.top + px(capStyle.borderTopWidth),
      bottom: capBox.bottom - px(capStyle.borderBottomWidth),
    }
    // A corner's radii, `9px 10px` or one value for both, less the border
    // on each side: the clipped fill's own corner.
    const [rx, ry = rx] = style.borderTopLeftRadius.split(' ').map(px)
    return {
      left: wash.left - inner.left,
      right: inner.right - wash.right,
      top: wash.top - inner.top,
      bottom: inner.bottom - wash.bottom,
      color: style.backgroundColor,
      radiusX: rx - (isClipped ? px(style.borderLeftWidth) : 0),
      radiusY: ry - (isClipped ? px(style.borderTopWidth) : 0),
    }
  }, capsuleHandle)
}


/**
 * Fail unless the control's wash is painted and inset WASH_INSET from the
 * hairline on all four sides, curved as the hairline's inner edge less that.
 * `sides` names the sides that face the capsule's hairline: a first control
 * faces it at its left, top and bottom, a lone one on all four.
 */
async function expectEvenWash(control: Locator, capsule: Locator, sides: Array<'left' | 'right' | 'top' | 'bottom'>) {
  // Painted, once the fill's transition has started.
  await expect.poll(async () => (await washOf(control, capsule)).color, {message: 'the wash is painted'})
    .not.toMatch(/rgba\(\d+, \d+, \d+, 0\)|transparent/)
  const wash = await washOf(control, capsule)
  for (const side of sides) {
    expect({side, inset: Math.abs(wash[side] - WASH_INSET) <= BOX_TOLERANCE ? WASH_INSET : wash[side]})
      .toEqual({side, inset: WASH_INSET})
  }
  const radius = THEME_RADIUS - CAPSULE_BORDER - WASH_INSET
  expect(Math.abs(wash.radiusX - radius)).toBeLessThanOrEqual(BOX_TOLERANCE)
  expect(Math.abs(wash.radiusY - radius)).toBeLessThanOrEqual(BOX_TOLERANCE)
}


/**
 * The path capsule's pads on a desktop: from its hairline to its first
 * chip, and from the last magnifier to its hairline. A phone's path starts
 * and ends at capsule controls, measured by their washes (washOf).
 *
 * @return the left and right pads, in px
 */
async function pathPads(page: Page, isMobile: boolean) {
  return await page.getByTestId('TopBar2-Path').evaluate((cap, mobile) => {
    const px = (value: string) => parseFloat(value) || 0
    const style = getComputedStyle(cap)
    const box = cap.getBoundingClientRect()
    const first = mobile ?
      cap.querySelector('[data-testid="TopBar2-Crumb-model"]') :
      cap.querySelector('[data-testid="TopBar2-Source"]')
    // The last crumb's magnifier (Follow-up M: one per crumb on a desktop,
    // none on a phone, whose path ends at Properties).
    const searches = cap.querySelectorAll('[data-testid^="TopBar2-CrumbSearch-"]')
    const search = searches.length > 0 ? searches[searches.length - 1] : null
    if (!first || (!mobile && !search)) {
      return {left: NaN, right: NaN}
    }
    return {
      left: first.getBoundingClientRect().left - (box.left + px(style.borderLeftWidth)),
      right: search ? (box.right - px(style.borderRightWidth)) - search.getBoundingClientRect().right : NaN,
    }
  }, isMobile)
}


/**
 * Make the open model's name long, as a GitHub model's can be: the crumb
 * reads the store's model name (pathCrumbs.js#modelCrumb).
 */
async function setLongModelName(page: Page) {
  await page.evaluate((name) => {
    type Store = {getState: () => {model: {name: string}, selectedElement: object}, setState: (s: object) => void}
    const store = (window as unknown as {store: Store}).store
    const state = store.getState()
    state.model.name = name
    // A new selection object re-renders the path with the new name.
    store.setState({selectedElement: {...state.selectedElement}})
  }, LONG_NAME)
  await expect(page.getByTestId('TopBar2-Crumb-model')).toHaveText(LONG_NAME)
}


describeMobileAndDesktop('TopBar2 polish (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  test('the Sessions button is gone while its drawer is open, and back with focus as it closes', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const toggle = page.getByTestId('TopBar2-SessionsToggle')
    await toggle.click()
    const drawer = page.getByRole('navigation', {name: 'Sessions'})
    await expect(drawer).toBeVisible()
    if (ff.isMobile) {
      // The drawer is a sheet over the whole screen, the bar included: the
      // toggle stays under it, out of sight, so there is nothing to hide.
      const box = await toggle.boundingBox()
      const covered = await page.evaluate(([x, y]) => (
        document.elementFromPoint(x, y)?.closest('[data-testid="SessionsDrawer"]') !== null
      ), [(box?.x ?? 0) + ((box?.width ?? 0) / 2), (box?.y ?? 0) + ((box?.height ?? 0) / 2)])
      expect(covered).toBe(true)
    } else {
      await expect(toggle).toHaveCount(0)
      // No empty capsule: the path is the bar's first capsule now.
      await expect(page.getByTestId('TopBar2-Sessions')).toHaveCount(0)
      const drawerBox = await drawer.boundingBox()
      const pathBox = await page.getByTestId('TopBar2-Path').boundingBox()
      expect(pathBox?.x ?? 0).toBeGreaterThan((drawerBox?.x ?? 0) + (drawerBox?.width ?? 0))
    }
    await drawer.getByRole('button', {name: 'Collapse sessions'}).click()
    await expect(drawer).toHaveCount(0)
    await expect(toggle).toBeVisible()
    await expect(toggle).toBeFocused()
  })


  test('the Apps button is gone while its drawer is open, and back with focus as it closes', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const bar = page.getByTestId('TopBar2')
    if (ff.isMobile) {
      // A phone has Apps in More, never in the bar, open or closed.
      await expect(bar.getByRole('button', {name: 'Apps', exact: true})).toHaveCount(0)
      await page.getByRole('button', {name: 'More'}).click()
      await page.getByRole('menuitem', {name: 'Apps', exact: true}).click()
      await expect(page.getByTestId('PanelSheet')).toHaveAttribute('data-panel', 'apps')
      await expect(bar.getByRole('button', {name: 'Apps', exact: true})).toHaveCount(0)
      return
    }
    const apps = page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true})
    await apps.click()
    const drawer = page.getByRole('region', {name: 'Apps'})
    await expect(drawer).toBeVisible()
    await expect(bar.getByRole('button', {name: 'Apps', exact: true})).toHaveCount(0)
    // The rest of the right group stays.
    await expect(page.getByTestId('TopBar2-Actions').getByTestId('control-button-share')).toBeVisible()
    await expect(page.getByTestId('TopBar2-Actions').getByTestId('control-button-profile')).toBeVisible()
    // Pinned open, still gone.
    await drawer.getByRole('button', {name: 'Pin Apps'}).click()
    await expect(drawer).toHaveAttribute('data-pinned', 'true')
    await expect(bar.getByRole('button', {name: 'Apps', exact: true})).toHaveCount(0)
    await drawer.getByRole('button', {name: 'Unpin Apps'}).click()
    await drawer.getByRole('button', {name: 'Close Apps'}).click()
    await expect(drawer).toHaveCount(0)
    await expect(apps).toBeVisible()
    await expect(apps).toBeFocused()
  })


  test('the path capsule ends at its content, with the same pad at both ends', async ({page}) => {
    // A returning user first, so no welcome dialog covers the bars.
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText('Together')
    const expectEvenPads = async (step: string) => {
      const pads = await pathPads(page, ff.isMobile)
      if (ff.isMobile) {
        // The phone's path starts at the tree icon (Follow-up AF, #2594)
        // and stretches to the actions, ending at Properties: capsule
        // controls both, whose washes meet the hairline as every one does.
        const path = page.getByTestId('TopBar2-Path')
        const tree = await washOf(page.getByTestId('TopBar2-TreeButton'), path)
        expect({step, left: Math.round(tree.left)}).toEqual({step, left: WASH_INSET})
        const properties = await washOf(page.getByTestId('TopBar2-Properties'), path)
        expect({step, right: Math.round(properties.right)}).toEqual({step, right: WASH_INSET})
      } else {
        expect({step, left: Math.round(pads.left)}).toEqual({step, left: PATH_PAD})
        expect({step, right: Math.round(pads.right)}).toEqual({step, right: PATH_PAD})
      }
    }
    await expectEvenPads('short name')
    await setLongModelName(page)
    await expectEvenPads('long name')
    if (!ff.isMobile) {
      // A narrow window: the crumb is cut with an ellipsis, and the capsule
      // still ends at the magnifier.
      await page.setViewportSize(NARROW_DESKTOP)
      const model = page.getByTestId('TopBar2-Crumb-model')
      await expect.poll(async () => await model.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
      await expectEvenPads('narrow window')
    }
  })


  test('an Active control\'s wash is inset evenly from its capsule\'s hairline: first, last and alone', async ({page}) => {
    // A returning user first, so no welcome dialog covers the bars.
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    const vision = page.getByTestId('BottomBar2-Vision')
    const visionButton = page.getByTestId('BottomBar2-VisionButton')
    if (ff.isMobile) {
      // Alone: the Vision eye, open, is a phone's capsule's only control.
      await visionButton.click()
      await expect(visionButton).toHaveAttribute('aria-expanded', 'true')
      await expectEvenWash(visionButton, vision, ['left', 'right', 'top', 'bottom'])
      await page.keyboard.press('Escape')
      // Last: More, open, at the right end of the top bar's right capsule.
      const more = page.getByRole('button', {name: 'More'})
      await more.click()
      await expect(more).toHaveAttribute('aria-expanded', 'true')
      await expectEvenWash(more, page.getByTestId('TopBar2-Actions'), ['right', 'top', 'bottom'])
      await page.keyboard.press('Escape')
      // First: Share (a hosted toggle), selected while its dialog is open.
      const share = page.getByTestId('TopBar2-Actions').getByTestId('control-button-share')
      await share.click()
      await expect(page.getByTestId('textfield-link')).toBeVisible()
      await expectEvenWash(share, page.getByTestId('TopBar2-Actions'), ['left', 'top', 'bottom'])
      return
    }
    // First: the Isolate tool chip, first in the Vision capsule once on.
    await visionButton.click()
    await page.getByTestId('VisionMenu-Isolate').click()
    await page.keyboard.press('Escape')
    const isolate = page.getByTestId('ToolChip-isolate')
    await expect(isolate).toBeVisible()
    await expectEvenWash(isolate, vision, ['left', 'top', 'bottom'])
    // Last: the Vision eye, open, after the chip.
    await visionButton.click()
    await expect(visionButton).toHaveAttribute('aria-expanded', 'true')
    await expectEvenWash(visionButton, vision, ['right', 'top', 'bottom'])
    await page.keyboard.press('Escape')
    // Alone: Properties, open, the only control in its capsule.
    const properties = page.getByTestId('TopBar2-Properties')
    await properties.click()
    await expect(page.getByRole('dialog', {name: 'Properties'})).toBeVisible()
    await expectEvenWash(properties, page.getByTestId('TopBar2-PropertiesCapsule'), ['left', 'right', 'top', 'bottom'])
  })
})
