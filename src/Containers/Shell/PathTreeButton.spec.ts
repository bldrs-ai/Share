import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up AF (#2594; design/new/interface-shell.md §2.1,
 * §8 "Follow-up AF"): under `?feature=shell2` the path starts with a tree
 * icon, after the format chip where that chip is drawn and first on a
 * phone, so the user sees there is a tree behind the path. It opens the
 * path dropdown on the model's tree, as the model crumb does, and shows
 * the same open state. It is a named button with a tooltip, reached by
 * Tab, and a 44px target on a phone, whose top bar still fits with an
 * element selected.
 *
 * Every test checks the new shell is mounted first.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// 'Together' in the home model, as PathCrumbs.spec.ts selects it.
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/154/396`
const LABEL = 'Browse the model tree'
const TOUCH_TARGET = 44
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/** @return the locator's box, failing the test if it has none */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) {
    throw new Error('no box')
  }
  return box
}


describeMobileAndDesktop('Path tree icon (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  test('starts the path and opens the model\'s tree, as the model crumb does', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const path = page.getByTestId('TopBar2-Path')
    const button = path.getByRole('button', {name: LABEL})
    const crumb = page.getByTestId('TopBar2-PathButton-model')
    await expect(button).toBeVisible()
    await expect(button).toHaveAttribute('title', LABEL)
    await expect(button.getByTestId('AccountTreeIcon')).toBeVisible()
    const buttonBox = await boxOf(button)
    const crumbBox = await boxOf(crumb)
    // Before the root element's crumb.
    expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(crumbBox.x + BOX_TOLERANCE)
    if (ff.isMobile) {
      // The first thing in the path, a full touch target.
      const pathBox = await boxOf(path)
      expect(buttonBox.x - pathBox.x).toBeLessThanOrEqual(TOUCH_TARGET / 2)
      expect(buttonBox.width).toBeGreaterThanOrEqual(TOUCH_TARGET - BOX_TOLERANCE)
      expect(buttonBox.height).toBeGreaterThanOrEqual(TOUCH_TARGET - BOX_TOLERANCE)
      await expect(path.getByTestId('TopBar2-Format')).toHaveCount(0)
    } else {
      // After the format chip.
      const formatBox = await boxOf(path.getByTestId('TopBar2-Format'))
      expect(buttonBox.x).toBeGreaterThanOrEqual(formatBox.x + formatBox.width - BOX_TOLERANCE)
    }

    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await button.click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    // The model's tree, from its root, as the model crumb opens it.
    await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
    await expect(dropdown.getByTestId('NavTreeNode').first()).toHaveAttribute('data-node-label', 'Bldrs')
    await expect(page).toHaveURL(/#n:/)
    // The open state the crumb shows, on both.
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await expect(crumb).toHaveAttribute('aria-expanded', 'true')
    // Hanging from the icon that opened it.
    const dropdownBox = await boxOf(dropdown)
    expect(dropdownBox.y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height - BOX_TOLERANCE)

    // Using it again closes, as the crumb does.
    await button.click()
    await expect(dropdown).toHaveCount(0)
    await expect(button).toHaveAttribute('aria-expanded', 'false')
  })


  test('is reached by Tab, opens on Enter and takes focus back on Escape', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const button = page.getByRole('button', {name: LABEL})
    const crumb = page.getByTestId('TopBar2-PathButton-model')
    // The control before the model crumb in Tab order.
    await crumb.focus()
    await page.keyboard.press('Shift+Tab')
    await expect(button).toBeFocused()
    await page.keyboard.press('Enter')
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Escape')
    await expect(dropdown).toHaveCount(0)
    await expect(button).toBeFocused()
  })


  if (ff.isMobile) {
    test('a phone\'s top bar still fits with an element selected', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
      await waitForModelReady(page)
      await expectShell2(page)
      await expect(page.getByTestId('TopBar2-Crumb-element')).toHaveText('Together')
      const viewport = page.viewportSize()
      if (!viewport) {
        throw new Error('no viewport')
      }
      const path = await boxOf(page.getByTestId('TopBar2-Path'))
      const actions = await boxOf(page.getByTestId('TopBar2-Actions'))
      const button = await boxOf(page.getByTestId('TopBar2-TreeButton'))
      const properties = await boxOf(page.getByTestId('TopBar2-Properties'))
      const element = await boxOf(page.getByTestId('TopBar2-PathButton-element'))
      // Nothing overlaps or leaves the screen.
      expect(path.x).toBeGreaterThanOrEqual(0)
      expect(path.x + path.width).toBeLessThanOrEqual(actions.x + BOX_TOLERANCE)
      expect(actions.x + actions.width).toBeLessThanOrEqual(viewport.width + BOX_TOLERANCE)
      expect(properties.x + properties.width).toBeLessThanOrEqual(path.x + path.width + BOX_TOLERANCE)
      expect(button.x).toBeGreaterThanOrEqual(path.x)
      // The element crumb keeps some room for its name.
      expect(element.width).toBeGreaterThanOrEqual(TOUCH_TARGET)
      expect(element.x + element.width).toBeLessThanOrEqual(properties.x + BOX_TOLERANCE)
    })
  }
})
