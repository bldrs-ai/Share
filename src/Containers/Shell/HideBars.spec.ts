import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, returningUserVisitsHomepageWaitForModel, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 slice 9 (#2469; design/new/interface-shell.md §2.8, §8
 * "Slice 9"; the owner's D1): under `?feature=shell2` the Vision menu's
 * Present mode hides both bars by a transform, so the canvas keeps its box.
 * A desktop peeks a bar with the pointer at its edge and Escape brings both
 * back, leaving the selection alone; a phone peeks a bar with its handle, a
 * tap on the scene sends it away, and the Vision menu on a peeked bar turns
 * Present mode off.
 *
 * "Hidden" is measured, not read off an attribute: a bar is hidden when its
 * box is outside the viewport, and back when it is inside it.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 120_000
// From inside the 20px edge zone (shellLayout.js#PEEK_EDGE_ZONE).
const EDGE_OFFSET = 5
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
// Tabs pressed to look for a stop inside a hidden bar: more than the
// page's controls outside the bars.
const TAB_PRESSES = 12
const APP = 'ExampleApp'
const APP_TITLE = 'Events Logger'
const TYPED = 'still here'
// Longer than a bar's slide back (presentModeState.js, 280ms).
const SAMPLE_MS = 400
// Enough frames in SAMPLE_MS to have seen the slide, on a slow runner.
const MIN_SAMPLES = 5


type MarkedFrame = HTMLIFrameElement & {
  contentWindow: (Window & {appMark?: string}) | null
  loadCount?: number
}

type Sample = {scroll: number, drift: number | null}


type Box = {x: number, y: number, width: number, height: number}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * @param locator
 * @return its box, which must exist
 */
async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box as Box
}


/**
 * @param page
 * @param id A bar's test id
 * @return where the bar is against the viewport, once its slide is done
 */
async function barPlace(page: Page, id: string): Promise<'inside' | 'outside' | 'partly'> {
  const box = await page.getByTestId(id).boundingBox()
  const viewport = page.viewportSize()
  if (!box || !viewport) {
    return 'outside'
  }
  if (box.y >= viewport.height - BOX_TOLERANCE || box.y + box.height <= BOX_TOLERANCE) {
    return 'outside'
  }
  if (box.y >= -BOX_TOLERANCE && box.y + box.height <= viewport.height + BOX_TOLERANCE) {
    return 'inside'
  }
  return 'partly'
}


/**
 * @param page
 * @param top Where the top bar must be
 * @param bottom Where the bottom bar must be
 */
async function expectBars(page: Page, top: string, bottom: string) {
  await expect.poll(() => barPlace(page, 'TopBar2')).toBe(top)
  await expect.poll(() => barPlace(page, 'BottomBar2')).toBe(bottom)
}


/** @return the store's selection size */
function selectedCount(page: Page): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.evaluate(() => (window as any).store.getState().selectedElements.length)
}


/**
 * Pick at the canvas centre as the user does: a double click, or a double
 * tap on a phone (BottomBar2.spec.ts#pickAtCentre).
 *
 * @param page
 * @param isMobile
 */
async function pickAtCentre(page: Page, isMobile: boolean) {
  const point = await canvasCentre(page)
  if (isMobile) {
    await page.touchscreen.tap(point.x, point.y)
    await page.touchscreen.tap(point.x, point.y)
  } else {
    await page.mouse.dblclick(point.x, point.y)
  }
}


/** @return the canvas's centre, checked to be uncovered */
async function canvasCentre(page: Page): Promise<{x: number, y: number}> {
  const point = await page.evaluate(() => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    const x = Math.round(rect.left + (rect.width / 2))
    const y = Math.round(rect.top + (rect.height / 2))
    return {x, y, isCanvas: document.elementFromPoint(x, y) === canvas}
  })
  expect(point.isCanvas, 'the canvas centre is not covered').toBe(true)
  return point
}


/**
 * A point on the scene clear of a phone's half-height sheet: centred
 * across, a third of the way down.
 *
 * @param page
 * @return the point, checked to be uncovered
 */
async function scenePoint(page: Page): Promise<{x: number, y: number}> {
  const point = await page.evaluate(() => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    const x = Math.round(rect.left + (rect.width / 2))
    const y = Math.round(rect.top + (rect.height / 3))
    return {x, y, isCanvas: document.elementFromPoint(x, y) === canvas}
  })
  expect(point.isCanvas, 'the scene point is not covered').toBe(true)
  return point
}


/**
 * Press Escape and watch the next SAMPLE_MS of frames from inside the page:
 * the shell root's scroll, and, with an app running, how far its frame is
 * from its slot. A focus that scrolls the root (overflow: hidden, but still
 * scrolled by focus) to show a bar still sliding back shows up as a
 * non-zero scroll on the first frames, gone by the end of the slide, so a
 * check after the slide would miss it.
 *
 * @param page
 * @return the samples, one per frame
 */
async function pressEscapeAndSample(page: Page): Promise<Sample[]> {
  await page.evaluate((sampleMs) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any
    w.escapeSamples = {samples: [], isDone: false}
    const root = document.querySelector('[data-testid="ShellRoot"]') as HTMLElement
    const drift = () => {
      const frame = document.querySelector('[data-testid^="AppFrame-"]')
      const slot = document.querySelector('[data-testid="AppsDrawer-AppSlot"]')
      if (!frame || !slot) {
        return null
      }
      const [f, s] = [frame.getBoundingClientRect(), slot.getBoundingClientRect()]
      return Math.max(Math.abs(f.x - s.x), Math.abs(f.y - s.y), Math.abs(f.width - s.width), Math.abs(f.height - s.height))
    }
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') {
        return
      }
      const start = performance.now()
      const tick = () => {
        w.escapeSamples.samples.push({scroll: root.scrollTop, drift: drift()})
        if (performance.now() - start < sampleMs) {
          requestAnimationFrame(tick)
        } else {
          w.escapeSamples.isDone = true
        }
      }
      requestAnimationFrame(tick)
    }, {capture: true, once: true})
  }, SAMPLE_MS)
  await page.keyboard.press('Escape')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.waitForFunction(() => (window as any).escapeSamples.isDone)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const samples: Sample[] = await page.evaluate(() => (window as any).escapeSamples.samples)
  expect(samples.length).toBeGreaterThanOrEqual(MIN_SAMPLES)
  return samples
}


/**
 * @param page
 * @return the running app's frame element
 */
function frameEl(page: Page): Locator {
  return page.getByTestId(`AppFrame-${APP}`).locator('iframe')
}


/**
 * Mark the running app's document three ways (AppsDrawer.spec.ts): a value
 * typed into its form, a property on its window, and a counter of the
 * frame's later loads.
 *
 * @param page
 */
async function startAndMarkApp(page: Page) {
  const app = page.frameLocator(`[data-testid="AppFrame-${APP}"] iframe`)
  await expect(app.getByRole('heading', {name: 'Event Logger'})).toBeVisible()
  await app.locator('#iframe-message').fill(TYPED)
  await frameEl(page).evaluate((el: MarkedFrame) => {
    if (el.contentWindow) {
      el.contentWindow.appMark = 'set before'
    }
    el.loadCount = 0
    el.addEventListener('load', () => {
      el.loadCount = (el.loadCount ?? 0) + 1
    })
  })
}


/**
 * The app's document is the one marked: not reloaded, not replaced.
 *
 * @param page
 * @param step What just happened, for the failure message
 */
async function expectAppKept(page: Page, step: string) {
  const state = await frameEl(page).evaluate((el: MarkedFrame) => ({
    mark: el.contentWindow?.appMark,
    loads: el.loadCount,
    typed: (el.contentDocument?.getElementById('iframe-message') as HTMLInputElement | null)?.value,
  }))
  expect({step, ...state}).toEqual({step, mark: 'set before', loads: 0, typed: TYPED})
}


/**
 * Open the Vision menu from the eye and pick Present mode.
 *
 * @param page
 * @param isChecked Whether the row must be ticked before the pick
 */
async function pickPresentMode(page: Page, isChecked: boolean) {
  await page.getByTestId('BottomBar2-VisionButton').click()
  const row = page.getByRole('menu', {name: 'Vision'}).getByRole('menuitemcheckbox', {name: 'Present mode'})
  await expect(row).toHaveAttribute('aria-checked', String(isChecked))
  await row.click()
  await expect(page.getByRole('menu', {name: 'Vision'})).toHaveCount(0)
}


describeMobileAndDesktop('Present mode (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })


  test('Present mode hides both bars without moving the canvas', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    await expectBars(page, 'inside', 'inside')
    // The canvas is outside the shell's layout and follows the window, so
    // its box holding guards only against a 3D re-render (a resize of the
    // renderer); the panel's and the chat's boxes are what would move if
    // hiding a bar took it out of the layout.
    const canvas = page.locator('#viewer-container canvas').first()
    const before = await boxOf(canvas)
    let panel: Locator
    if (ff.isMobile) {
      await page.getByTestId('TopBar2-More').click()
      await page.getByRole('menuitem', {name: 'Notes'}).click()
      panel = page.getByTestId('PanelSheet')
    } else {
      await page.getByTestId('TopBar2-Notes').click()
      panel = page.getByRole('region', {name: 'Notes'})
    }
    await expect(panel).toBeVisible()
    const panels = [panel]
    if (!ff.isMobile) {
      await page.getByTestId('BldChip-Button').click()
      panels.push(page.getByTestId('ChatPanel'))
      await expect(panels[1]).toBeVisible()
    }
    const panelBoxes = () => Promise.all(panels.map(boxOf))
    const panelsBefore = await panelBoxes()

    await pickPresentMode(page, false)
    await expectBars(page, 'outside', 'outside')
    expect(await boxOf(canvas)).toEqual(before)
    expect(await panelBoxes()).toEqual(panelsBefore)
    // The cue, once, through the app's snackbar.
    const snackbar = page.getByTestId('snackbar')
    await expect(snackbar).toContainText(ff.isMobile ? 'Tap a handle to bring the bars back' : 'Press Esc to leave Present mode')

    if (ff.isMobile) {
      // The snackbar sits over the bottom handle while it shows (found,
      // not changed: the app's snackbar is bottom-centre on a phone).
      await snackbar.getByRole('button', {name: 'Close'}).tap()
      await expect(snackbar).toBeHidden()
      // The phone's way out: the bottom handle peeks the bar, a tap on the
      // scene sends it away, and Present mode off from a peeked bar brings
      // both back.
      const bottomHandle = page.getByRole('button', {name: 'Show the bottom bar'})
      await expect(page.getByRole('button', {name: 'Show the top bar'})).toBeVisible()
      await bottomHandle.tap()
      await expectBars(page, 'outside', 'inside')
      const scene = await scenePoint(page)
      await page.touchscreen.tap(scene.x, scene.y)
      await expectBars(page, 'outside', 'outside')
      await bottomHandle.tap()
      await expectBars(page, 'outside', 'inside')
      expect(await panelBoxes()).toEqual(panelsBefore)
      // The phone leaves from the menu, which gives focus to nothing in a
      // bar, so there is no focus scroll to sample here.
      await pickPresentMode(page, true)
      await expectBars(page, 'inside', 'inside')
      await expect(bottomHandle).toHaveCount(0)
    } else {
      // A hidden bar is out of the tab order: no Tab lands in either.
      await page.locator('body').focus()
      for (let i = 0; i < TAB_PRESSES; i++) {
        await page.keyboard.press('Tab')
        const isInBar = await page.evaluate(() => Boolean(document.activeElement?.closest('[data-shell-bar]')))
        expect(isInBar, `Tab ${i + 1} landed in a hidden bar`).toBe(false)
      }
      // Leave from the canvas: an Escape in the chat's input would close
      // the chat first.
      await canvas.focus()
      const samples = await pressEscapeAndSample(page)
      expect(samples.map((sample) => sample.scroll)).toEqual(samples.map(() => 0))
      await expectBars(page, 'inside', 'inside')
    }
    expect(await boxOf(canvas)).toEqual(before)
    expect(await panelBoxes()).toEqual(panelsBefore)
  })

  if (!ff.isMobile) {
    test('the pointer at an edge peeks its bar, which works, then leaves; Escape restores both, keeping the selection', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await pickAtCentre(page, false)
      await expect.poll(() => selectedCount(page)).toBeGreaterThan(0)
      const selected = await selectedCount(page)

      await pickPresentMode(page, false)
      await expectBars(page, 'outside', 'outside')

      const viewport = page.viewportSize() as {width: number, height: number}
      await page.mouse.move(viewport.width / 2, viewport.height - EDGE_OFFSET)
      await expectBars(page, 'outside', 'inside')
      // A peeked bar works: its menu opens, and holds the peek open.
      await page.getByTestId('BottomBar2-VisionButton').click()
      const menu = page.getByRole('menu', {name: 'Vision'})
      await expect(menu).toBeVisible()
      await expect(menu.getByRole('menuitemcheckbox', {name: 'Present mode'})).toHaveAttribute('aria-checked', 'true')
      // The menu takes this Escape, not Present mode.
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await expectBars(page, 'outside', 'inside')

      await page.mouse.move(viewport.width / 2, viewport.height / 2)
      await expectBars(page, 'outside', 'outside')

      // On the canvas, where its own handler would deselect on Escape
      // (app/shortcutKeys.js). Focused without a click, which would pick.
      await page.locator('#viewer-container canvas').first().focus()
      // The eye gets focus while it is still sliding back from below the
      // root's edge; focusing it must not scroll the root to show it.
      const samples = await pressEscapeAndSample(page)
      expect(samples.map((sample) => sample.scroll)).toEqual(samples.map(() => 0))
      await expectBars(page, 'inside', 'inside')
      // Escape left Present mode and went no further: the canvas's own
      // Escape (deselect) did not also run.
      expect(await selectedCount(page)).toBe(selected)
      await expect(page.getByTestId('BottomBar2-VisionButton')).toBeFocused()
    })

    // An app's frame is fixed over its slot (AppFrames.jsx); a transform on
    // any ancestor of either would move it. Only the bars are transformed.
    test('a running app\'s frame stays over its slot, and its document loaded, through Present mode', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await page.getByTestId('TopBar2-Actions').getByRole('button', {name: 'Apps', exact: true}).click()
      // The available row's button is named by the app's name alone; its
      // row is named by the app's title.
      await page.getByRole('region', {name: 'Apps'}).getByRole('button', {name: APP_TITLE, exact: true}).click()
      const frame = page.getByTestId(`AppFrame-${APP}`)
      const slot = page.getByTestId('AppsDrawer-AppSlot')
      await expect(frame.locator('iframe')).toBeVisible()
      const expectFrameOverSlot = async () => {
        await expect.poll(async () => {
          const [s, f] = [await slot.boundingBox(), await frame.boundingBox()]
          if (!s || !f) {
            return Infinity
          }
          return Math.max(
            Math.abs(s.x - f.x), Math.abs(s.y - f.y), Math.abs(s.width - f.width), Math.abs(s.height - f.height))
        }).toBeLessThanOrEqual(BOX_TOLERANCE)
      }
      await expectFrameOverSlot()
      await startAndMarkApp(page)
      const before = await boxOf(frame)

      await pickPresentMode(page, false)
      await expectBars(page, 'outside', 'outside')
      await expectFrameOverSlot()
      expect(await boxOf(frame)).toEqual(before)
      await expectAppKept(page, 'entered')

      // A peek and its leave, from the middle of main (left of the drawer).
      const viewport = page.viewportSize() as {width: number, height: number}
      const mainBox = await boxOf(page.getByTestId('ShellRoot-Main'))
      const midX = mainBox.x + (mainBox.width / 2)
      await page.mouse.move(midX, viewport.height - EDGE_OFFSET)
      await expectBars(page, 'outside', 'inside')
      await page.mouse.move(midX, viewport.height / 2)
      await expectBars(page, 'outside', 'outside')
      await expectAppKept(page, 'peeked')

      // From the canvas: focus is in the app's form, whose Escape is the
      // app's document's.
      await page.locator('#viewer-container canvas').first().focus()
      const samples = await pressEscapeAndSample(page)
      // Every frame of the slide back, not just its end.
      expect(samples.map((sample) => (sample.drift ?? Infinity) <= BOX_TOLERANCE)).toEqual(samples.map(() => true))
      expect(samples.map((sample) => sample.scroll)).toEqual(samples.map(() => 0))
      await expectBars(page, 'inside', 'inside')
      await expectFrameOverSlot()
      expect(await boxOf(frame)).toEqual(before)
      await expectAppKept(page, 'left')
    })
  }
})
