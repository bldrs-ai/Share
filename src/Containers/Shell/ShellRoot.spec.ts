import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {
  clearState,
  homepageSetup,
  returningUserVisitsHomepageWaitForModel,
  setIsReturningUser,
  visitHomepageWaitForModel,
  waitForModel,
} from '../../tests/e2e/utils'


/**
 * interface-200 slice 1 (#2461; design/new/interface-shell.md §8 "Slice 1"):
 * `?feature=shell2` swaps RootLandscape for the new shell's empty frame,
 * and everything a feature needs from the old shell still runs under it:
 * the model loads, alerts and the loading backdrop show, a `#c:` link
 * restores the camera, a placemark link puts its marker down, and a first
 * visit gets About. Without the flag the old shell is untouched.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
const FRAME_IDS = [
  'ShellRoot',
  'TopBar2',
  'TopBar2-Sessions',
  'TopBar2-Path',
  'TopBar2-Actions',
  'BottomBar2',
  'BottomBar2-Vision',
]
// A pose unlike the index model's auto-fit: camera (-30,20,40) → target (1,2,3).
const CAM = {px: -30, py: 20, pz: 40, tx: 1, ty: 2, tz: 3}
const CAM_HASH = `c:${CAM.px},${CAM.py},${CAM.pz},${CAM.tx},${CAM.ty},${CAM.tz}`
// The pose is applied exactly; this only absorbs the tween settle + rounding.
const POSE_TOLERANCE = 0.6
const SETTLE_TIMEOUT_MS = 15_000
// A placemark that matches none of the fixture notes' placemarks, so the
// notes sync makes it the link's own ("temporary") marker
// (useNotesSync#parseTempMarker). `i:` opens Notes, whose fetch is what
// puts markers down (Notes/hashState.js#isVisibleInitially).
const MARK = {x: 1.5, y: 2.5, z: 3.5}
const MARK_HASH = `m:${MARK.x},${MARK.y},${MARK.z},0,0,1;i:`
const MARK_TOLERANCE = 0.001


type Vec3 = {x: number, y: number, z: number}
type ShellWindow = Window & {
  store?: {
    getState: () => {
      viewer?: {context?: {getCameraControls?: () => {getPosition: () => Vec3, getTarget: () => Vec3} | null}}
      placeMark?: {getPlacemarks: () => {position: Vec3}[]} | null
      setAlert: (alert: unknown) => void
    }
    setState: (partial: object) => void
  }
}


describeMobileAndDesktop('ShellRoot (?feature=shell2)', () => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  test('the flag shows the new frame instead of RootLandscape, and the model loads', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    for (const id of FRAME_IDS) {
      await expect(page.getByTestId(id)).toBeVisible()
    }
    await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
    await expect(page.getByTestId('cadview-dropzone')).toHaveAttribute('data-model-ready', 'true')
  })

  // The bars are rows of capsules over the canvas, and the rows themselves
  // must not take the pointer (interface-shell.md §2.1).
  test('the canvas takes the pointer between capsules, a capsule on itself', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, {search: SHELL2, pauseRenderer: true})
    const left = await page.getByTestId('TopBar2-Sessions').boundingBox()
    const centre = await page.getByTestId('TopBar2-Path').boundingBox()
    if (!left || !centre) {
      throw new Error('top bar capsules have no box')
    }
    const gap = {x: (left.x + left.width + centre.x) / 2, y: left.y + (left.height / 2)}
    const onCapsule = {x: centre.x + (centre.width / 2), y: centre.y + (centre.height / 2)}
    const hits = await page.evaluate(([a, b]) => ({
      gap: document.elementFromPoint(a.x, a.y)?.tagName,
      capsule: document.elementFromPoint(b.x, b.y)?.closest('[data-testid]')?.getAttribute('data-testid'),
    }), [gap, onCapsule])
    expect(hits).toEqual({gap: 'CANVAS', capsule: 'TopBar2-Path'})
  })

  test('alerts and the loading backdrop show under the new shell', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, {search: SHELL2, pauseRenderer: true})
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
    await page.evaluate(() => (window as unknown as ShellWindow).store?.getState().setAlert('Shell alert'))
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Shell alert')).toBeVisible()
    await page.getByTestId('button-close-dialog-error').click()
    await expect(dialog).toBeHidden()

    // LoadingBackdrop's own condition (LoadingBackdrop.jsx): a load that has
    // shown nothing yet. A real load passes it too briefly to catch.
    await page.evaluate(() => (window as unknown as ShellWindow).store?.setState({
      isModelLoading: true, indexedModel: null, isFirstMeshShown: false,
    }))
    await expect(page.getByTestId('LoadingBackdrop')).toBeVisible()
  })

  test('a #c: link restores the camera', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}#${CAM_HASH}`)
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
    await expectCameraAtPose(page)
  })

  // A cold link's `#c:` is applied as the model's root is bound
  // (CadView#bindRoot), shell or no shell. A `#c:` reached without a load
  // (Back, Forward, a link followed on the same page) is CameraControl's
  // location effect, which the old shell mounted in OperationsGroup.
  test('a #c: reached on the same page moves the camera', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await page.goto(`${HOME_MODEL}${SHELL2}#${CAM_HASH}`, {waitUntil: 'domcontentloaded'})
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
    await expectCameraAtPose(page)
  })

  test('a placemark link puts its marker down', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}#${MARK_HASH}`)
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
    await expect.poll(
      () => page.evaluate((mark) => {
        const marks = (window as unknown as ShellWindow).store?.getState().placeMark?.getPlacemarks() ?? []
        return Math.min(...marks.map(({position: p}) => Math.hypot(p.x - mark.x, p.y - mark.y, p.z - mark.z)))
      }, MARK),
      {timeout: SETTLE_TIMEOUT_MS, message: 'no marker at the placemark link\'s point'},
    ).toBeLessThan(MARK_TOLERANCE)
  })

  test('a first visit gets About, and closing it marks the visit', async ({page}) => {
    await clearState(page.context())
    await visitHomepageWaitForModel(page, SHELL2)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => hasVisitedCookie(page)).toBe(true)
  })

  test('without the flag, RootLandscape is the shell', async ({page}) => {
    await setIsReturningUser(page.context())
    await visitHomepageWaitForModel(page, {pauseRenderer: true})
    await expect(page.getByTestId('RootLandscape-RootStack')).toBeAttached()
    await expect(page.getByTestId('ShellRoot')).toHaveCount(0)
    await expect(page.getByTestId('TopBar2')).toHaveCount(0)
  })
})


/** Wait for the live camera to settle on CAM, the `#c:` links' pose. */
async function expectCameraAtPose(page: Page) {
  await expect.poll(
    () => page.evaluate((cam) => {
      const cc = (window as unknown as ShellWindow).store?.getState().viewer?.context?.getCameraControls?.()
      if (!cc) {
        return Number.POSITIVE_INFINITY
      }
      const p = cc.getPosition()
      const t = cc.getTarget()
      return Math.max(
        Math.abs(p.x - cam.px), Math.abs(p.y - cam.py), Math.abs(p.z - cam.pz),
        Math.abs(t.x - cam.tx), Math.abs(t.y - cam.ty), Math.abs(t.z - cam.tz),
      )
    }, CAM),
    {timeout: SETTLE_TIMEOUT_MS, message: 'camera never settled on the #c: link\'s pose'},
  ).toBeLessThan(POSE_TOLERANCE)
}


/**
 * Open a link as a fresh page load. Called after a first visit, which
 * registers MSW's service worker (it serves the notes' GitHub fixtures).
 * From the model's own page a `goto` that differs only in its hash is a
 * same-document navigation: the store keeps its first-load state (Notes
 * closed), and the hash writers then strip the link's `i:`. A link someone
 * opens is a fresh load, so go through about:blank.
 */
async function openLinkCold(page: Page, url: string) {
  await page.goto('about:blank')
  await page.goto(url, {waitUntil: 'domcontentloaded'})
  await waitForModel(page)
}


/**
 * @return whether the first-visit cookie (privacy/firstTime.js) says visited
 */
async function hasVisitedCookie(page: Page): Promise<boolean> {
  const cookies = await page.context().cookies()
  return cookies.some((c) => c.name === 'isFirstTime' && c.value === '1')
}
