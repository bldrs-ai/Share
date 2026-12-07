import {Locator, Page, expect, test} from '@playwright/test'
import {CanvasFrame} from '../../tests/e2e/canvasFrame'
import {DESKTOP_VIEWPORT, MOBILE_VIEWPORT, describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {withLook} from '../../tests/e2e/look'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {
  captureRenderedFrame,
  homepageSetup,
  openLinkCold,
  returningUserVisitsHomepageWaitForModel,
  setIsReturningUser,
  waitForModel,
} from '../../tests/e2e/utils'


/**
 * The view menu (#2535; design/new/interface-shell.md "Follow-up U"), under
 * `?feature=shell2`:
 *
 * - The ViewCube, with every control around it, moves to the left of the
 *   open Display card and back to the right edge when it closes; on a phone
 *   it moves up above the Display sheet, and is hidden under a full one.
 *   Asserted by bounding boxes: no part of the cube overlaps the card.
 * - The IfcGrid is off by default: no lines, its switch off; turning it on
 *   draws them and writes `#d:grid=1`, and that link opened cold draws them.
 * - The Display card's first two rows are View cube and Grid.
 * - Neutral / Flat render is chosen in the Display card (moved from the
 *   Profile menu): the viewer's look changes and the frame with it, the
 *   choice survives a reload, and the Profile menu no longer has the items.
 */

const SHELL2 = '?feature=shell2'
// gridDisplay.spec.ts's fixture: a box and three IfcGrid axes.
const GRID_MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/grid-axes.ifc'
const GRID_POINTS = 6
const TEST_TIMEOUT_MS = 120_000
const LINK_TIMEOUT_MS = 10_000
// The cube's distance from the window's edges (ViewCube/viewCubePlacement.js).
const CUBE_MARGIN = 20
const CUBE_VERTICAL_INSET = 80
const BOX_TOLERANCE = 1
const TOUCH_TARGET = 44
// Polls a frame or more apart, past the cube's 280ms slide.
const FRAME_POLL_MS = 100
const SETTLE_INTERVALS_MS = [FRAME_POLL_MS, FRAME_POLL_MS, FRAME_POLL_MS, 2 * FRAME_POLL_MS]


type Box = {x: number, y: number, width: number, height: number}


/** Fail unless the new shell is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * Open the Display card (a desktop) or sheet (a phone) from the Vision menu.
 *
 * @param page
 * @return the card or sheet
 */
async function openDisplay(page: Page): Promise<Locator> {
  await page.getByTestId('BottomBar2-VisionButton').click()
  await page.getByRole('menu', {name: 'Vision'}).getByTestId('VisionMenu-Display').click()
  const card = page.getByRole('region', {name: 'Display'})
  await expect(card).toBeVisible()
  return card
}


/**
 * @param a
 * @param b
 * @return whether the two boxes share any area
 */
function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}


/**
 * Every part of the cube a user sees: the widget's box, its cube canvas and
 * each of its ring buttons (close, rotate, tilt, home).
 *
 * @param page
 * @return their boxes
 */
async function cubeParts(page: Page): Promise<Box[]> {
  const cube = page.getByTestId('view-cube')
  const parts = [cube, cube.getByTestId('view-cube-canvas'), ...await cube.getByRole('button').all()]
  const boxes = await Promise.all(parts.map((part) => part.boundingBox()))
  return boxes.filter((box): box is Box => box !== null)
}


/**
 * @param page
 * @return the cube widget's box, once it has stopped moving (its slide is
 *   280ms: two reads a poll interval apart agree). The first read is only a
 *   baseline: expect.poll calls at once, so comparing it with a read just
 *   before would match within one frame of a slide still running.
 */
async function settledCubeBox(page: Page): Promise<Box> {
  const cube = page.getByTestId('view-cube')
  // A holder, not a `let`: TypeScript doesn't follow assignments made in the
  // poll's callback.
  const reads: {last?: Box | null} = {}
  await expect.poll(async () => {
    const now = await cube.boundingBox()
    if (!('last' in reads)) {
      reads.last = now
      return false
    }
    const isStill = JSON.stringify(now) === JSON.stringify(reads.last)
    reads.last = now
    return isStill
  }, {intervals: SETTLE_INTERVALS_MS}).toBe(true)
  return reads.last as Box
}


/**
 * @param page
 * @return the grid overlay's point count in the scene, or null with none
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
 * @return the page's `#d:` token, or null
 */
function displayToken(page: Page): Promise<string | null> {
  return page.evaluate(() =>
    window.location.hash.substring(1).split(';').find((set) => set.startsWith('d:')) ?? null)
}


/**
 * @param page
 * @return the viewer's current look (ShareViewer#applyLook)
 */
function currentLook(page: Page): Promise<string | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.evaluate(() => (window as any).store.getState().viewer?._currentLook ?? null)
}


/**
 * Cells whose colour moved at all between two frames of one canvas
 * (gridDisplay.spec.ts's measure: one scene from one camera re-renders
 * exactly, so any change is a real one).
 *
 * @param a
 * @param b
 * @return how many cells differ in some channel by more than 1
 */
function changedCells(a: CanvasFrame, b: CanvasFrame): number {
  let changed = 0
  for (let cell = 0; cell < a.cols * a.rows; cell++) {
    for (let channel = 0; channel < 3; channel++) {
      if (Math.abs(a.rgb[(cell * 3) + channel] - b.rgb[(cell * 3) + channel]) > 1) {
        changed++
        break
      }
    }
  }
  return changed
}


describeMobileAndDesktop('The view menu (?feature=shell2)', (ff) => {
  const viewport = ff.isMobile ? MOBILE_VIEWPORT : DESKTOP_VIEWPORT

  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })


  test('the view cube moves clear of the open Display menu, and back to the edge when it closes', async ({page}) => {
    // The cube is shown (ViewCubeSlice's stored switch) before the app reads it.
    await page.addInitScript(() => localStorage.setItem('bldrs-viewcube-visible', 'true'))
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const cube = page.getByTestId('view-cube')
    await expect(cube).toBeVisible()
    const atEdge = await settledCubeBox(page)
    expect(Math.abs((atEdge.x + atEdge.width) - (viewport.width - CUBE_MARGIN))).toBeLessThanOrEqual(BOX_TOLERANCE)
    expect(Math.abs((atEdge.y + atEdge.height) - (viewport.height - CUBE_VERTICAL_INSET))).toBeLessThanOrEqual(BOX_TOLERANCE)

    const card = await openDisplay(page)
    await settledCubeBox(page)
    const cardBox = await card.boundingBox() as Box
    await expect(cube).toBeVisible()
    for (const part of await cubeParts(page)) {
      expect(overlaps(part, cardBox), `a part of the cube at ${JSON.stringify(part)} overlaps the menu`).toBe(false)
    }
    const beside = await settledCubeBox(page)
    if (ff.isMobile) {
      // Above the sheet, at the edge's distance from it.
      expect(beside.y + beside.height).toBeLessThanOrEqual(cardBox.y)
      expect(Math.abs((beside.x + beside.width) - atEdge.x - atEdge.width)).toBeLessThanOrEqual(BOX_TOLERANCE)
      // A full-height sheet leaves no room: the cube is hidden, not under it.
      await card.getByRole('button', {name: 'Full height'}).click()
      await expect(cube).toBeHidden()
      await card.getByRole('button', {name: 'Close Display'}).click()
    } else {
      // Left of the card, at its usual height.
      expect(beside.x + beside.width).toBeLessThanOrEqual(cardBox.x)
      expect(Math.abs(beside.y - atEdge.y)).toBeLessThanOrEqual(BOX_TOLERANCE)
      await card.getByRole('button', {name: 'Close Display'}).click()
    }
    await expect(card).toHaveCount(0)
    await expect(cube).toBeVisible()
    const back = await settledCubeBox(page)
    expect(Math.abs(back.x - atEdge.x)).toBeLessThanOrEqual(BOX_TOLERANCE)
    expect(Math.abs(back.y - atEdge.y)).toBeLessThanOrEqual(BOX_TOLERANCE)
  })


  test('a model with an IfcGrid opens with the grid off; on draws it and links grid=1, which opens cold with it',
    async ({page, browser, baseURL}) => {
      await setupVirtualPathIntercept(page, GRID_MODEL, '')
      await openLinkCold(page, `${GRID_MODEL}${SHELL2}`)
      await waitForModelReady(page)
      await expectShell2(page)
      const card = await openDisplay(page)
      const toggle = card.getByTestId('grid-toggle').locator('input')
      // The switch is offered (the model has a grid) and off; nothing drawn.
      await expect(toggle).toBeEnabled()
      await expect(toggle).not.toBeChecked()
      expect(await gridPoints(page)).toBeNull()
      expect(await displayToken(page)).toBeNull()

      await toggle.check()
      await expect.poll(() => gridPoints(page)).toBe(GRID_POINTS)
      await expect.poll(() => displayToken(page), {timeout: LINK_TIMEOUT_MS}).toBe('d:grid=1')
      const link = page.url()

      // Cold, in a context of its own: a second load in this one would be a
      // GLB cache hit, which has no engine to read a grid from.
      const context = await browser.newContext({baseURL, viewport, hasTouch: ff.isMobile})
      try {
        const recipient = await context.newPage()
        await homepageSetup(recipient)
        await setIsReturningUser(context)
        await setupVirtualPathIntercept(recipient, GRID_MODEL, '')
        await openLinkCold(recipient, link)
        await waitForModelReady(recipient)
        await expectShell2(recipient)
        await expect.poll(() => gridPoints(recipient)).toBe(GRID_POINTS)
        const recipientCard = await openDisplay(recipient)
        await expect(recipientCard.getByTestId('grid-toggle').locator('input')).toBeChecked()
      } finally {
        await context.close()
      }
    })


  test('the Display menu\'s first two rows are View cube and Grid', async ({page}) => {
    await setupVirtualPathIntercept(page, GRID_MODEL, '')
    await openLinkCold(page, `${GRID_MODEL}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    const card = await openDisplay(page)
    const viewCube = card.getByTestId('ViewCard-ViewCube')
    const grid = card.getByTestId('grid-toggle')
    await expect(grid.locator('input')).toBeEnabled()
    // Every other row of the menu: its other sections' controls.
    const rest = card.getByTestId('ViewCard-DisplayBody').locator('.MuiRadio-root, .MuiSlider-root, button')
    const cubeTop = (await viewCube.boundingBox() as Box).y
    const gridTop = (await grid.boundingBox() as Box).y
    expect(cubeTop).toBeLessThan(gridTop)
    const others = await rest.all()
    expect(others.length).toBeGreaterThan(0)
    for (const other of others) {
      if (await other.isVisible()) {
        expect((await other.boundingBox() as Box).y).toBeGreaterThan(gridTop)
      }
    }
  })


  test('Neutral and Flat render are chosen in the Display menu, survive a reload, and are gone from Profile', async ({page}) => {
    await withLook(page)
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    expect(await currentLook(page)).toBe('neutral')
    const neutralFrame = await captureRenderedFrame(page)

    const card = await openDisplay(page)
    const group = card.getByRole('radiogroup', {name: 'Render'})
    await expect(group.getByRole('radio', {name: 'Neutral'})).toBeChecked()
    // Grouped with Render...: the look's rows sit right above it.
    const renderButton = card.getByTestId('display-render')
    expect((await group.boundingBox() as Box).y).toBeLessThan((await renderButton.boundingBox() as Box).y)
    if (ff.isMobile) {
      for (const row of await group.locator('label').all()) {
        expect((await row.boundingBox() as Box).height).toBeGreaterThanOrEqual(TOUCH_TARGET)
      }
    }
    await group.getByRole('radio', {name: 'Flat'}).check()
    await expect.poll(() => currentLook(page)).toBe('flat')
    expect(changedCells(neutralFrame, await captureRenderedFrame(page))).toBeGreaterThan(0)

    await page.reload()
    await waitForModel(page)
    await expectShell2(page)
    await expect.poll(() => currentLook(page)).toBe('flat')
    const reloaded = await openDisplay(page)
    await expect(reloaded.getByRole('radiogroup', {name: 'Render'}).getByRole('radio', {name: 'Flat'})).toBeChecked()
    await reloaded.getByRole('button', {name: 'Close Display'}).click()

    await page.getByTestId('control-button-profile').click()
    await expect(page.getByText('Night theme')).toBeVisible()
    await expect(page.getByText('Neutral render')).toHaveCount(0)
    await expect(page.getByText('Flat render')).toHaveCount(0)
  })
})
