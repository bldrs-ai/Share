import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {
  homepageSetup,
  openLinkCold,
  returningUserVisitsHomepageWaitForModel,
  setIsReturningUser,
} from '../../tests/e2e/utils'


/**
 * interface-200 slice 4 (#2464; design/new/interface-shell.md §2.3, §8
 * "Slice 4"): under `?feature=shell2` the bottom bar holds the selection
 * chip, a chip per view tool that is on, and the Vision eye with its menu
 * (Isolate, Hide, Cut, Walk, Display). A phone has no room for the tool
 * chips: the eye's badge counts them and the menu ticks them.
 *
 * Asserted against the store the old shell's controls write (isolation,
 * hidden elements, cut planes, walk mode) and the link, not only the chrome:
 * a chip that showed but drove nothing would pass a visibility check alone.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// 'Together' (IfcBuildingElementProxy, expressID 396) in the home model, as
// TopBar2.spec.ts selects it.
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/154/396`
// The grid fixture of gridDisplay.spec.ts: a box and three IfcGrid axes.
const GRID_MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/grid-axes.ifc'
const GRID_POINTS = 6
const TEST_TIMEOUT_MS = 120_000
// The live view link's debounced write, with room for a slow CI paint.
const LINK_TIMEOUT_MS = 10_000
const TOUCH_TARGET = 44
// A model with several materials: displayPermalink.spec.ts's fixture, whose
// `#d:wire=1` cold link puts every material in wireframe.
const AS1_PATH = '/share/v/gh/bldrs-ai/test-models/main/step/nist/as1-colorless.stp'


type BarState = {
  selectedCount: number,
  isIsolated: boolean,
  hiddenCount: number,
  cutPlanes: string[],
  walkMode: string,
  viewCard: string | null,
  clipperDirections: string[],
}


/** @return what the bottom bar's controls drive, read off the store */
function barState(page: Page): Promise<BarState> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (window as any).store.getState()
    return {
      selectedCount: s.selectedElements.length,
      isIsolated: s.isTempIsolationModeOn,
      hiddenCount: Object.values(s.hiddenElements).filter(Boolean).length,
      cutPlanes: s.cutPlanes.map((plane: {direction: string}) => plane.direction),
      walkMode: s.walkMode,
      viewCard: s.viewCard,
      // The scene's planes (the clipper's), as backgroundSessions.spec.ts
      // reads them: a store entry alone would pass with no plane drawn.
      clipperDirections: (s.viewer?.clipper?.planes ?? []).map((plane: {direction: string}) => plane.direction).sort(),
    }
  })
}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * Open the Vision menu from the eye.
 *
 * @param page
 * @return the menu
 */
async function openVision(page: Page) {
  await page.getByTestId('BottomBar2-VisionButton').click()
  const menu = page.getByRole('menu', {name: 'Vision'})
  await expect(menu).toBeVisible()
  return menu
}


/**
 * Pick at the canvas centre as the user does: a double click, or a double
 * tap on a phone (liveCameraLink.spec.ts#pickAtCentre).
 *
 * @param page
 * @param isMobile
 */
async function pickAtCentre(page: Page, isMobile: boolean) {
  const point = await page.evaluate(() => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    const x = Math.round(rect.left + (rect.width / 2))
    const y = Math.round(rect.top + (rect.height / 2))
    return {x, y, isCanvas: document.elementFromPoint(x, y) === canvas}
  })
  expect(point.isCanvas, 'the canvas centre is not covered').toBe(true)
  if (isMobile) {
    await page.touchscreen.tap(point.x, point.y)
    await page.touchscreen.tap(point.x, point.y)
  } else {
    await page.mouse.dblclick(point.x, point.y)
  }
}


/**
 * @param page
 * @return the grid overlay's point count in the scene, or null with no overlay
 */
function gridPoints(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const scene = (window as any).store.getState().viewer.context.getScene()
    const overlay = scene.children.find((child: any) => child.userData?.isGridOverlay === true)
    return overlay ? overlay.geometry.attributes.position.count : null
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * @param page
 * @return how many of the model's materials are wireframe, and how many there are
 */
function wireframeState(page: Page): Promise<{wireframe: number, total: number}> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const model = (window as any).store.getState().model
    let wireframe = 0
    let total = 0
    const visit = (obj: any) => {
      const mat = obj?.material
      for (const m of (Array.isArray(mat) ? mat : (mat ? [mat] : []))) {
        total++
        if (m.wireframe) {
          wireframe++
        }
      }
    }
    if (model?.isMesh || model?.isBatchedMesh) {
      visit(model)
    }
    model?.traverse?.((obj: any) => {
      if (obj !== model && (obj.isMesh || obj.isBatchedMesh)) {
        visit(obj)
      }
    })
    return {wireframe, total}
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * @param page
 * @return the page's `#d:` token, or null
 */
function displayToken(page: Page): Promise<string | null> {
  return page.evaluate(() =>
    window.location.hash.substring(1).split(';').find((set) => set.startsWith('d:')) ?? null)
}


describeMobileAndDesktop('BottomBar2 (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    // A first visit opens About over everything; the links below are a
    // returning user's.
    await setIsReturningUser(page.context())
  })


  test('a pick shows the selection; Isolate from its chip turns isolation on, shown in the bar, and off again', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    await expect(page.getByTestId('SelectionChip')).toHaveCount(0)

    await pickAtCentre(page, ff.isMobile)
    await expect.poll(async () => (await barState(page)).selectedCount).toBeGreaterThan(0)
    const chip = page.getByTestId('SelectionChip-Button')
    await expect(chip).toBeVisible()
    if (ff.isMobile) {
      expect((await chip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET)
    } else {
      // One element picked: the chip reads its name, the same name its
      // tooltip carries (Follow-up G, #2498), not the old "Selected 1".
      await expect(chip).not.toContainText('Selected')
      const title = await chip.getAttribute('title')
      expect(title).toMatch(/^The selection: .+/)
      await expect(chip).toHaveText((title ?? '').replace('The selection: ', ''))
    }

    await chip.click()
    await page.getByRole('menu', {name: 'The selection'}).getByRole('menuitemcheckbox', {name: /Isolate/}).click()
    await expect.poll(async () => (await barState(page)).isIsolated).toBe(true)
    // The user's own display change: the live link follows it (#d:iso=).
    await expect.poll(() => displayToken(page), {timeout: LINK_TIMEOUT_MS}).toMatch(/iso=/)
    await page.keyboard.press('Escape')

    if (ff.isMobile) {
      await expect(page.getByTestId('BottomBar2-VisionBadge')).toHaveText('1')
      await expect(page.getByTestId('ToolChip-isolate')).toHaveCount(0)
      const menu = await openVision(page)
      const isolate = menu.getByTestId('VisionMenu-Isolate')
      await expect(isolate).toHaveAttribute('aria-checked', 'true')
      // The row under it ends the isolation; the row itself would switch it
      // off and keep it (#2609, ToolChipToggle.spec.ts).
      await menu.getByTestId('VisionMenu-Isolate-remove').click()
    } else {
      await page.getByRole('button', {name: 'Leave isolation'}).click()
    }
    await expect.poll(async () => (await barState(page)).isIsolated).toBe(false)
    await expect(page.getByTestId('ToolChip-isolate')).toHaveCount(0)
    await expect.poll(() => displayToken(page), {timeout: LINK_TIMEOUT_MS}).toBeNull()
  })


  test('Hide from the Vision menu hides the selection, and it comes back', async ({page}) => {
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    const menu = await openVision(page)
    await menu.getByTestId('VisionMenu-Hide').click()
    await expect.poll(async () => (await barState(page)).hiddenCount).toBe(1)
    await expect(menu.getByTestId('VisionMenu-Hide')).toHaveAttribute('aria-checked', 'true')

    if (ff.isMobile) {
      await expect(page.getByTestId('BottomBar2-VisionBadge')).toHaveText('1')
      // The row under Hide shows every hidden element (Show all).
      await menu.getByTestId('VisionMenu-Hide-remove').click()
    } else {
      await page.keyboard.press('Escape')
      await page.getByRole('button', {name: 'Show hidden elements'}).click()
    }
    await expect.poll(async () => (await barState(page)).hiddenCount).toBe(0)
    await expect(page.getByTestId('ToolChip-hide')).toHaveCount(0)
  })


  // #2609: the ticked Hide switches the hides off (kept), whatever is
  // selected, and hides nothing more.
  test('with something hidden and another element selected, the ticked Hide switches the hides off', async ({page}) => {
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    // Hide the selection, then select another element.
    let menu = await openVision(page)
    await menu.getByTestId('VisionMenu-Hide').click()
    await expect.poll(async () => (await barState(page)).hiddenCount).toBe(1)
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await pickAtCentre(page, ff.isMobile)
    await expect.poll(async () => (await barState(page)).selectedCount).toBeGreaterThan(0)

    menu = await openVision(page)
    const hide = menu.getByTestId('VisionMenu-Hide')
    await expect(hide).toHaveAttribute('aria-checked', 'true')
    await hide.click()
    await expect.poll(async () => (await barState(page)).hiddenCount).toBe(0)
    await expect(hide).toHaveAttribute('aria-checked', 'false')
    await expect(hide).toContainText('Off')
  })


  test('a cut plane added from the Cut card shows in the bar and the link, and clears', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const menu = await openVision(page)
    await menu.getByTestId('VisionMenu-Cut').click()
    await expect(menu).toHaveCount(0)
    // A card above the bar on a desktop, a sheet on a phone: one region.
    const card = page.getByRole('region', {name: 'Cut planes'})
    await expect(card).toBeVisible()

    await card.getByTestId('menu-item-plan').click()
    await expect.poll(async () => (await barState(page)).cutPlanes).toEqual(['y'])
    await expect(page).toHaveURL(/[#;]cp:y/)
    // The card stays open for another plane.
    await expect(card.getByTestId('menu-item-plan')).toHaveAttribute('aria-checked', 'true')

    if (ff.isMobile) {
      await expect(page.getByTestId('BottomBar2-VisionBadge')).toHaveText('1')
      await card.getByTestId('menu-item-clear-all').click()
    } else {
      await expect(page.getByTestId('ToolChip-cut')).toContainText('Cut1')
      await page.getByTestId('ToolChip-cut-toggle').click()
    }
    await expect.poll(async () => (await barState(page)).cutPlanes).toEqual([])
    await expect(page).not.toHaveURL(/[#;]cp:/)
    await expect(page.getByTestId('ToolChip-cut')).toHaveCount(0)
  })


  test('a cold #cp: link shows its cut in the bar', async ({page}) => {
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}#cp:x=1,z=-2`)
    await waitForModelReady(page)
    await expectShell2(page)
    await expect.poll(async () => (await barState(page)).cutPlanes).toEqual(['x', 'z'])
    await expect.poll(async () => (await barState(page)).clipperDirections).toEqual(['x', 'z'])
    if (ff.isMobile) {
      await expect(page.getByTestId('BottomBar2-VisionBadge')).toHaveText('1')
      const menu = await openVision(page)
      await expect(menu.getByTestId('VisionMenu-Cut')).toContainText('2 on')
    } else {
      await expect(page.getByTestId('ToolChip-cut')).toContainText('Cut2')
    }
  })


  test('the Display card holds the Display menu, whose grid switch works as it does today', async ({page}) => {
    await setupVirtualPathIntercept(page, GRID_MODEL, '')
    await openLinkCold(page, `${GRID_MODEL}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    // Off by default since #2535: nothing drawn with no card ever opened.
    expect(await gridPoints(page)).toBeNull()

    const menu = await openVision(page)
    await menu.getByTestId('VisionMenu-Display').click()
    const card = page.getByRole('region', {name: 'Display'})
    await expect(card).toBeVisible()
    const toggle = card.getByTestId('grid-toggle').locator('input')
    await expect(toggle).toBeEnabled()
    await expect(toggle).not.toBeChecked()
    await toggle.check()
    await expect.poll(() => gridPoints(page)).toBe(GRID_POINTS)
    await expect.poll(() => displayToken(page), {timeout: LINK_TIMEOUT_MS}).toBe('d:grid=1')
    await toggle.uncheck()
    await expect.poll(() => gridPoints(page)).toBeNull()
    await expect.poll(async () => (await barState(page)).viewCard).toBe('display')
  })


  test('a cold #d:wire=1 link draws the model in wireframe', async ({page}) => {
    await setupVirtualPathIntercept(page, AS1_PATH, '')
    await openLinkCold(page, `${AS1_PATH}${SHELL2}#d:wire=1`)
    await waitForModelReady(page)
    await expectShell2(page)
    // The scene's materials, as displayPermalink.spec.ts asserts under the
    // old shell; nothing opened a card.
    await expect.poll(async () => {
      const {wireframe, total} = await wireframeState(page)
      return total > 0 && wireframe === total
    }).toBe(true)
    expect(await barState(page)).toEqual(expect.objectContaining({viewCard: null}))
  })


  // A link written while the grid was on by default (before #2535).
  test('a cold #d:grid=0 link opens with no grid drawn and the Display switch off', async ({page}) => {
    await setupVirtualPathIntercept(page, GRID_MODEL, '')
    await openLinkCold(page, `${GRID_MODEL}${SHELL2}#d:grid=0`)
    await waitForModelReady(page)
    await expectShell2(page)
    expect(await gridPoints(page)).toBeNull()
    const menu = await openVision(page)
    await menu.getByTestId('VisionMenu-Display').click()
    const card = page.getByRole('region', {name: 'Display'})
    await expect(card.getByTestId('grid-toggle').locator('input')).not.toBeChecked()
    // Opening the card isn't a change of the user's: the token stays as given.
    expect(await displayToken(page)).toBe('d:grid=0')
  })


  test('Walk from the Vision menu starts placing a walker, and its chip or row stops it', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const menu = await openVision(page)
    await menu.getByTestId('VisionMenu-Walk').click()
    await expect.poll(async () => (await barState(page)).walkMode).toBe('placing')
    await expect(page.getByTestId('walk-hint')).toBeVisible()
    await expect(menu.getByTestId('VisionMenu-Walk')).toHaveAttribute('aria-checked', 'true')

    if (ff.isMobile) {
      await expect(page.getByTestId('BottomBar2-VisionBadge')).toHaveText('1')
      await menu.getByTestId('VisionMenu-Walk').click()
    } else {
      await page.getByRole('button', {name: 'Stop walking'}).click()
    }
    await expect.poll(async () => (await barState(page)).walkMode).toBe('off')
    await expect(page.getByTestId('ToolChip-walk')).toHaveCount(0)
  })
})
