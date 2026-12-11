import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 #2487 (design/new/interface-shell.md §2.3, "Follow-up AC"):
 * under `?feature=shell2` a selection chip can be pinned from its menu. A
 * pinned chip stays in the bottom bar when the selection moves on, shows
 * its name alone, and selects its element again when pressed; the
 * selection's chip carries the active mark. A phone shows one chip, so the
 * pin goes into the `+N` chip's menu, whose row selects it.
 *
 * The return goes through the one selection path: the crumb, the link and
 * the store all follow. A STEP pin comes back as its own occurrence of a
 * part placed twice, not both copies.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
// 'Together' (IfcBuildingElementProxy, expressID 396) in the home model, on
// storey 154 (PathDropdownTree.spec.ts).
const TOGETHER = 'Together'
const TOGETHER_ID = '396'
const STOREY_ID = '154'
const TOGETHER_PATH = `/share/v/p/index.ifc/89/112/139/154/${TOGETHER_ID}`
// A board with a chip and a three-body header placed twice (J1, J2)
// (navTreeSolidRow.spec.ts).
const STEP_MODEL = '/share/v/gh/bldrs-ai/test-models/main/step/multibodyBoard.step'
const STEP_ROOT = 676
const J1 = 688
const BODY_2 = 485
const READY_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = 180_000


/** The selection as the store holds it. */
interface Selection {
  anchors: string[]
  occurrencePath: number[] | null
  solid: number | null
  instances: number[]
}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * @param page
 * @return the store's selection
 */
function selection(page: Page): Promise<Selection> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = (window as any).store.getState()
    return {
      anchors: [...(state.selectedAnchorIds ?? [])].map(String),
      occurrencePath: state.selectedOccurrencePath ?? null,
      solid: state.selectedSolidExpressId ?? null,
      instances: [...(state.selectedInstanceIds ?? [])].map(Number).sort((a, b) => a - b),
    }
  })
}


/**
 * Open the path dropdown's tree from the element's crumb.
 *
 * @param page
 * @return the dropdown
 */
async function openTree(page: Page): Promise<Locator> {
  await page.getByTestId('TopBar2-PathButton-element').click()
  const dropdown = page.getByTestId('PathDropdown')
  await expect(dropdown).toBeVisible()
  const showTree = dropdown.getByTestId('PathDropdown-ShowTree')
  if (await showTree.getAttribute('aria-pressed') !== 'true') {
    await showTree.click()
  }
  await expect(dropdown.getByTestId('NavTreePanel')).toBeVisible()
  return dropdown
}


/**
 * Pin the selection on screen from its chip's menu.
 *
 * @param page
 */
async function pinSelection(page: Page) {
  await page.getByTestId('SelectionChip-Button').click()
  const pin = page.getByTestId('SelectionMenu-Pin')
  await expect(pin).toHaveAttribute('aria-checked', 'false')
  await pin.click()
  // A toggle: the menu stays open, ticked.
  await expect(pin).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('SelectionMenu')).toHaveCount(0)
}


/**
 * The pin is in the bar, not the selection: on a desktop its own chip, its
 * name alone; on a phone, which shows one chip, in the `+1` menu. Selects
 * it again.
 *
 * @param page
 * @param isMobile
 * @param label the pinned chip's name
 */
async function returnThroughPin(page: Page, isMobile: boolean, label: string) {
  if (isMobile) {
    await expect(page.getByTestId('SelectionChip-Pinned')).toHaveCount(0)
    const more = page.getByTestId('SelectionChip-Overflow')
    await expect(more).toHaveText('+1')
    await more.click()
    const row = page.getByTestId('SelectionChip-OverflowRow')
    await expect(row).toHaveCount(1)
    await expect(row).toHaveText(label)
    await row.click()
  } else {
    const pinned = page.getByTestId('SelectionChip-Pinned')
    await expect(pinned).toHaveCount(1)
    await expect(pinned).toHaveText(label)
    // An unselected chip shows the name alone: no active mark.
    await expect(pinned.getByTestId('SelectionChip-ActiveMark')).toHaveCount(0)
    await pinned.click()
  }
}


/**
 * The bottom bar still holds the bld chip and the Vision eye inside the
 * window, with the selection chips between them.
 *
 * @param page
 */
async function expectBarFits(page: Page) {
  const viewport = page.viewportSize()
  const chips = await page.getByTestId('SelectionChips').boundingBox()
  const vision = await page.getByTestId('BottomBar2-Vision').boundingBox()
  const bld = await page.getByTestId('BldChip').boundingBox()
  expect(chips && vision && bld && viewport).toBeTruthy()
  if (!chips || !vision || !bld || !viewport) {
    return
  }
  expect(vision.x + vision.width).toBeLessThanOrEqual(viewport.width)
  expect(bld.x).toBeGreaterThanOrEqual(0)
  expect(bld.x + bld.width).toBeLessThanOrEqual(chips.x)
  expect(chips.x + chips.width).toBeLessThanOrEqual(vision.x)
}


describeMobileAndDesktop('Pinned selection chips (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })


  test('pin a selection, select something else, return through the pin, unpin', async ({page}) => {
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page, READY_TIMEOUT_MS)
    await expectShell2(page)
    const chip = page.getByTestId('SelectionChip-Button')
    await expect(chip).toHaveText(TOGETHER)
    await pinSelection(page)
    await expect(chip).toHaveAttribute('data-pin-key', /^[eg]/)

    // Select the storey from the tree: the pin stays, the storey is active.
    const dropdown = await openTree(page)
    await dropdown.getByTestId('PathDropdown-Up').click()
    await dropdown.locator(`[data-testid="NavTreeNode"][data-express-id="${STOREY_ID}"]`)
      .getByTestId('NavTreeNodeLabel').click()
    await expect(dropdown).toHaveCount(0)
    await expect.poll(async () => (await selection(page)).anchors).toEqual([STOREY_ID])
    await expect(chip).not.toHaveText(TOGETHER)
    await expect(chip.getByTestId('SelectionChip-ActiveMark')).toBeVisible()
    await expect(chip).not.toHaveAttribute('data-pin-key')
    await expectBarFits(page)

    await returnThroughPin(page, ff.isMobile, TOGETHER)
    // The selection, the crumb and the link follow; the chip is the active one.
    await expect.poll(async () => (await selection(page)).anchors).toEqual([TOGETHER_ID])
    await expect(page.getByTestId('TopBar2-PathButton-element')).toContainText(TOGETHER)
    await expect.poll(() => new URL(page.url()).pathname).toBe(TOGETHER_PATH)
    await expect(chip).toHaveText(TOGETHER)
    await expect(chip).toHaveAttribute('aria-current', 'true')
    await expect(chip.getByTestId('SelectionChip-ActiveMark')).toBeVisible()
    await expect(page.getByTestId('SelectionChip-Pinned')).toHaveCount(0)
    await expect(page.getByTestId('SelectionChip-Overflow')).toHaveCount(0)
    // No pin in the link.
    expect(page.url()).not.toContain('pin')

    // Unpin: once the selection moves on, nothing is left of it.
    await chip.click()
    await page.getByTestId('SelectionMenu-Pin').click()
    await expect(page.getByTestId('SelectionMenu-Pin')).toHaveAttribute('aria-checked', 'false')
    await page.keyboard.press('Escape')
    const again = await openTree(page)
    await again.getByTestId('PathDropdown-Up').click()
    await again.locator(`[data-testid="NavTreeNode"][data-express-id="${STOREY_ID}"]`)
      .getByTestId('NavTreeNodeLabel').click()
    await expect.poll(async () => (await selection(page)).anchors).toEqual([STOREY_ID])
    await expect(page.getByTestId('SelectionChip-Pinned')).toHaveCount(0)
    await expect(page.getByTestId('SelectionChip-Overflow')).toHaveCount(0)
  })


  // Review of #2592: CadView keeps the selection before's properties in the
  // store until the read for the new one lands. Holding that read makes the
  // window last until the test lets it go, so no wait decides it.
  test('while the new selection\'s name loads, the chip and Pin do not take the one before\'s', async ({page}) => {
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page, READY_TIMEOUT_MS)
    await expectShell2(page)
    const chip = page.getByTestId('SelectionChip-Button')
    await expect(chip).toHaveText(TOGETHER)
    const isHeld = await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const win = window as any
      const model = win.store.getState().model
      if (typeof model?.getItemProperties !== 'function') {
        return false
      }
      const read = model.getItemProperties.bind(model)
      const gate = new Promise<void>((resolve) => {
        win.__releaseProperties = resolve
      })
      model.getItemProperties = async (...args: unknown[]) => {
        await gate
        return read(...args)
      }
      return true
    })
    expect(isHeld, 'CadView reads properties from the model').toBe(true)

    const dropdown = await openTree(page)
    await dropdown.getByTestId('PathDropdown-Up').click()
    await dropdown.locator(`[data-testid="NavTreeNode"][data-express-id="${STOREY_ID}"]`)
      .getByTestId('NavTreeNodeLabel').click()
    await expect(dropdown).toHaveCount(0)
    await expect.poll(async () => (await selection(page)).anchors).toEqual([STOREY_ID])
    // The store still holds Together's properties: the chip counts, and Pin
    // waits for the storey's name.
    await expect(chip).toHaveText(ff.isMobile ? '1' : 'Selected 1')
    await chip.click()
    const pin = page.getByTestId('SelectionMenu-Pin')
    await expect(pin).toHaveAttribute('aria-disabled', 'true')
    await expect(pin).toContainText('Once its name has loaded')
    await expect(page.getByTestId('SelectionMenu-Mention')).toHaveCount(0)
    await expect(page.getByTestId('SelectionMenu')).not.toContainText(TOGETHER)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('SelectionMenu')).toHaveCount(0)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await page.evaluate(() => (window as any).__releaseProperties())
    await expect(chip).not.toHaveText(ff.isMobile ? '1' : 'Selected 1')
    await expect(chip).not.toHaveText(TOGETHER)
    // Pin takes the storey's name now that it is here.
    const storeyName = (await chip.innerText()).trim()
    expect(storeyName).not.toBe('')
    await pinSelection(page)
    await expect(chip).toHaveText(storeyName)
  })


  test('a STEP pin comes back as its own occurrence', async ({page}) => {
    await setupVirtualPathIntercept(page, STEP_MODEL, '')
    await openLinkCold(page, `${STEP_MODEL}/${STEP_ROOT}/${J1}${SHELL2}`)
    await waitForModelReady(page, READY_TIMEOUT_MS)
    await expectShell2(page)
    const chip = page.getByTestId('SelectionChip-Button')
    await expect(chip).toBeVisible()
    await expect.poll(async () => (await selection(page)).occurrencePath).toEqual([J1])
    const part = await selection(page)
    // The header is placed twice; J1's occurrence is three bodies, not six.
    expect(part.instances, 'J1 is one of the header\'s two copies').toHaveLength(3)
    await pinSelection(page)
    const pinKey = await chip.getAttribute('data-pin-key')
    expect(pinKey, 'a STEP pin is an occurrence ref').toMatch(/^o/)
    const label = await chip.innerText()

    // Select one of its bodies instead.
    const dropdown = await openTree(page)
    await dropdown.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${J1}/${BODY_2}"]`)
      .getByTestId('NavTreeNodeLabel').click()
    await expect(dropdown).toHaveCount(0)
    await expect.poll(async () => (await selection(page)).solid).toBe(BODY_2)

    await returnThroughPin(page, ff.isMobile, label)
    await expect.poll(() => selection(page)).toEqual(part)
    await expect(chip).toHaveAttribute('data-pin-key', pinKey ?? '')
    await expect(chip).toHaveAttribute('aria-current', 'true')
    await expect.poll(() => new URL(page.url()).pathname).toBe(`${STEP_MODEL}/${STEP_ROOT}/${J1}`)
  })
})
