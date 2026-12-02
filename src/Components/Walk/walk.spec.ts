/* eslint-disable no-magic-numbers */
// Coordinates are walk.ifc's, laid out in the module doc below.
import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * Street View mode (view-250, #2433), one happy path per story, on desktop
 * and mobile:
 *
 *  - #2429 drop a person into the model and return to the orbit camera, and
 *    the `#w:` link that opens walking where the walker stood;
 *  - #2430 walk in first person: forward, stopped by a wall, up a step, a
 *    jump onto a low block, and mouse or drag look;
 *  - #2431 WASD (and Q/E) move the orbit camera, and Delete removes a cut
 *    plane now that W doesn't;
 *  - #2432 E (or the door button) opens a door to walk through.
 *
 * Asserted against the live camera and the walker's pose, read off the
 * store's WalkController, never pixels: a walk that drew but moved nothing
 * would pass a screenshot and fail here.
 *
 * The fixture, walk.ifc (metres, IFC Z up; three Y up, so IFC y is three
 * -z): a 20 m floor with its top at y 0; a wall 3 m high across z -4
 * (faces at z -3.9 and -4.1) with a 1 m door in a gap at x -0.5..0.5; a
 * 0.3 m step at x 3..5, z -1..1; a 0.5 m block at x -5..-3 and a 1.2 m block
 * at x -9..-7, both at z -1..1.
 */


const MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/walk.ifc'
const STEP_MODEL = '/share/v/gh/bldrs-ai/test-models/main/step/gear.step'
const TEST_TIMEOUT_MS = 90_000
const SETTLE_TIMEOUT_MS = 10_000
// Eye height (walkPhysics.js WALKER.eyeHeight) at IFC's scale of 1.
const EYE_HEIGHT = 1.6
const POSE_TOLERANCE = 0.05
// The wall's near face, and the walker's radius off it.
const WALL_FACE_Z = -3.9
const WALKER_RADIUS = 0.3
const STEP_HEIGHT = 0.3
const LOW_BLOCK_HEIGHT = 0.5
const WALK_MS = 2500
// Pose polls while walking: often enough that 1.6 m/s can't overshoot much.
const POLL_MS = 50


type Pose = {x: number, y: number, z: number, yaw: number, pitch: number}
type WalkState = {
  mode: string,
  pose: Pose | null,
  camera: {x: number, y: number, z: number},
  isControlsEnabled: boolean,
  doorHint: string | null,
}
type OrbitPose = {position: number[], target: number[]}


/**
 * @param page
 * @param hash appended to the model path, e.g. `#w:0,0,0,0,0`
 */
async function openSite(page: Page, hash = '') {
  test.setTimeout(TEST_TIMEOUT_MS)
  page.on('pageerror', (err) => console.warn(`[pageerror] ${err.message}`))
  await homepageSetup(page)
  await setIsReturningUser(page.context())
  await setupVirtualPathIntercept(page, MODEL, '')
  await page.goto(`${MODEL}${hash}`)
  await waitForModelReady(page)
}


/**
 * Open the model again with another link: a new page load, as a link opened
 * in a new tab is (a hash change alone keeps the open model).
 *
 * @param page
 * @param hash
 */
async function reopenAt(page: Page, hash: string) {
  await page.goto('about:blank')
  await page.goto(`${MODEL}${hash}`)
  await waitForModelReady(page)
}


/**
 * @param page
 * @return the walk's mode, the walker's pose, the camera and the controls
 */
function walkState(page: Page): Promise<WalkState> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const s = (window as any).store.getState()
    const camera = s.viewer.context.getCamera()
    return {
      mode: s.walkMode,
      pose: s.walkController?.getPose() ?? null,
      camera: {x: camera.position.x, y: camera.position.y, z: camera.position.z},
      isControlsEnabled: s.viewer.context.getCameraControls().enabled,
      doorHint: s.walkDoorHint,
    }
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * @param page
 * @return the orbit camera's position and target
 */
function orbitPose(page: Page): Promise<OrbitPose> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cc = (window as any).store.getState().viewer.context.getCameraControls()
    return {position: cc.getPosition().toArray(), target: cc.getTarget().toArray()}
  })
}


/**
 * @param page
 * @param point a world point
 * @param point.x
 * @param point.y
 * @param point.z
 * @return where it is on the page
 */
function screenPoint(page: Page, point: {x: number, y: number, z: number}): Promise<{x: number, y: number}> {
  return page.evaluate(({x, y, z}) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ctx = (window as any).store.getState().viewer.context
    const camera = ctx.getCamera()
    const rect = ctx.getDomElement().getBoundingClientRect()
    const v = camera.position.clone().set(x, y, z).project(camera)
    return {x: rect.left + (((v.x + 1) / 2) * rect.width), y: rect.top + (((1 - v.y) / 2) * rect.height)}
  }, point)
}


/**
 * Click, or tap on a phone, as the user does.
 *
 * @param page
 * @param isMobile
 * @param at
 * @param at.x
 * @param at.y
 */
async function press(page: Page, isMobile: boolean, at: {x: number, y: number}) {
  if (isMobile) {
    await page.touchscreen.tap(at.x, at.y)
  } else {
    await page.mouse.click(at.x, at.y)
  }
}


/**
 * @param a
 * @param b
 * @return the largest per-axis difference
 */
function maxDiff(a: number[], b: number[]): number {
  return Math.max(...a.map((v, i) => Math.abs(v - b[i])))
}


/**
 * Hold a key on the canvas for `ms`.
 *
 * @param page
 * @param code
 * @param ms
 */
async function holdKey(page: Page, code: string, ms: number) {
  await page.keyboard.down(code)
  await page.waitForTimeout(ms)
  await page.keyboard.up(code)
}


/**
 * Start walking forward: W down on a keyboard, the stick pushed up on a
 * phone (pointer events, as a finger on the stick sends them).
 *
 * @param page
 * @param isMobile
 * @return stops walking
 */
async function startForward(page: Page, isMobile: boolean): Promise<() => Promise<void>> {
  if (!isMobile) {
    await page.keyboard.down('KeyW')
    return async () => {
      await page.keyboard.up('KeyW')
    }
  }
  const stick = page.getByTestId('walk-stick')
  const box = await stick.boundingBox()
  if (!box) {
    throw new Error('no stick')
  }
  const cx = box.x + (box.width / 2)
  const cy = box.y + (box.height / 2)
  const init = {pointerId: 7, isPrimary: true, pointerType: 'touch'}
  await stick.dispatchEvent('pointerdown', {...init, clientX: cx, clientY: cy})
  await stick.dispatchEvent('pointermove', {...init, clientX: cx, clientY: box.y})
  return async () => {
    await stick.dispatchEvent('pointerup', {...init, clientX: cx, clientY: box.y})
  }
}


/**
 * Walk forward until `until` holds for the walker's pose, then stop. Waits on
 * the pose, not a fixed time: a slow frame (a loaded CI runner) covers less
 * ground, as the walker's frame step is capped.
 *
 * @param page
 * @param isMobile
 * @param until
 * @param timeoutMs
 * @return the first pose seen that met `until`
 */
async function walkUntil(
  page: Page, isMobile: boolean, until: (pose: Pose) => boolean, timeoutMs = SETTLE_TIMEOUT_MS,
): Promise<Pose> {
  const stop = await startForward(page, isMobile)
  let met: Pose | null = null
  try {
    await expect.poll(async () => {
      const pose = (await walkState(page)).pose as Pose
      if (until(pose)) {
        met = pose
      }
      return met !== null
    }, {timeout: timeoutMs, intervals: [POLL_MS]}).toBe(true)
  } finally {
    await stop()
  }
  return met as unknown as Pose
}


/**
 * Walk forward for `ms` more.
 *
 * @param page
 * @param isMobile
 * @param ms
 */
async function walkFor(page: Page, isMobile: boolean, ms: number) {
  const stop = await startForward(page, isMobile)
  await page.waitForTimeout(ms)
  await stop()
}


/**
 * Keys reach the camera from the canvas: focus it as a click would, without
 * a click that could drop, select or lock the pointer.
 *
 * @param page
 */
async function focusCanvas(page: Page) {
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).store.getState().viewer.context.getDomElement().focus()
  })
}


describeMobileAndDesktop('Walk: drop a person into the model and return to my view', (ff) => {
  test('the person button drops a walker on the floor, the link opens walking there, the button restores the camera', async ({
    page, context,
  }) => {
    await openSite(page)
    const before = await orbitPose(page)
    const button = page.getByTestId('control-button-walk')

    // Placing, then cancelled: Esc on desktop, the button again on a phone.
    await button.click()
    await expect.poll(async () => (await walkState(page)).mode).toBe('placing')
    await expect(page.getByTestId('walk-hint')).toBeVisible()
    if (ff.isMobile) {
      await button.click()
    } else {
      await page.keyboard.press('Escape')
    }
    await expect.poll(async () => (await walkState(page)).mode).toBe('off')
    expect(maxDiff((await orbitPose(page)).position, before.position)).toBeLessThan(POSE_TOLERANCE)

    // Placing again: the light spot follows the pointer (desktop: a phone has
    // no hover), and a click or tap drops the walker there.
    await button.click()
    const spot = await screenPoint(page, {x: 2, y: 0, z: 2})
    if (!ff.isMobile) {
      await page.mouse.move(spot.x, spot.y)
      await expect.poll(() => page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const w = (window as any).store.getState().walkController
        return w.marker.visible ? w.marker.position.toArray().map((v: number) => Math.round(v * 10) / 10) : null
      })).toEqual([2, 0, 2])
    }
    await press(page, ff.isMobile, spot)
    await expect.poll(async () => (await walkState(page)).mode).toBe('walking')
    const walking = await walkState(page)
    expect(walking.isControlsEnabled).toBe(false)
    expect(maxDiff([walking.camera.x, walking.camera.y, walking.camera.z], [2, EYE_HEIGHT, 2])).toBeLessThan(POSE_TOLERANCE)
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    // The ViewCube moves camera-controls, which are off while walking.
    await expect(page.getByTestId('control-button-view-cube')).toHaveCount(0)

    // The link: open it in a new tab and stand in the same place.
    await expect.poll(() => new URL(page.url()).hash, {timeout: SETTLE_TIMEOUT_MS}).toMatch(/w:2,0,2,/)
    const link = page.url()
    const other = await context.newPage()
    await setupVirtualPathIntercept(other, MODEL, '')
    await other.goto(link)
    await waitForModelReady(other)
    await expect.poll(async () => (await walkState(other)).mode, {timeout: SETTLE_TIMEOUT_MS}).toBe('walking')
    const opened = await walkState(other)
    expect(maxDiff([opened.camera.x, opened.camera.y, opened.camera.z], [2, EYE_HEIGHT, 2])).toBeLessThan(POSE_TOLERANCE)
    await other.close()

    // Esc releases the mouse, if the drop captured it (the headless shell
    // grants pointer lock; full Chromium headless doesn't), and walking goes
    // on: with the mouse captured the button can't be clicked, by a user or
    // by Playwright.
    if (!ff.isMobile) {
      await page.keyboard.press('Escape')
      await expect.poll(() => page.evaluate(() => document.pointerLockElement === null)).toBe(true)
      expect((await walkState(page)).mode).toBe('walking')
    }

    // The button again: back to the orbit camera from before the drop.
    await button.click()
    await expect.poll(async () => (await walkState(page)).mode).toBe('off')
    const after = await orbitPose(page)
    expect(maxDiff(after.position, before.position)).toBeLessThan(POSE_TOLERANCE)
    expect(maxDiff(after.target, before.target)).toBeLessThan(POSE_TOLERANCE)
    expect((await walkState(page)).isControlsEnabled).toBe(true)
    await expect.poll(() => new URL(page.url()).hash).not.toContain('w:')
  })

  test('the hint reads on Night, fades after 5 s and comes back when the mouse is captured or released', async ({page}) => {
    // Night through the System theme, as a dark-mode OS picks it.
    await page.emulateMedia({colorScheme: 'dark'})
    await openSite(page)
    await page.getByTestId('control-button-walk').click()
    const hint = page.getByTestId('walk-hint')
    await expect(hint).toBeVisible()
    const luminance = await hint.evaluate((el) => {
      const [r, g, b] = (getComputedStyle(el).color.match(/\d+/g) ?? []).map(Number)
      return ((0.2126 * r) + (0.7152 * g) + (0.0722 * b)) / 255
    })
    // Light text on the dark glass.
    expect(luminance).toBeGreaterThan(0.6)
    await expect(hint).toBeHidden({timeout: 8000})
    // A capture or release of the mouse (what the browser sends either way).
    await page.evaluate(() => document.dispatchEvent(new Event('pointerlockchange')))
    await expect(hint).toBeVisible()
  })

  test('on a STEP part the drop lands on the ground plane', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await setupVirtualPathIntercept(page, STEP_MODEL, '')
    await page.goto(STEP_MODEL)
    await waitForModelReady(page)
    await page.getByTestId('control-button-walk').click()
    const ground = await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const w = (window as any).store.getState().walkController
      return {y: w.groundY, eye: w.getEyeHeight()}
    })
    // The canvas centre, where the orbit camera looks: on or past the part,
    // either way the drop is on the ground, never on the part.
    const box = await page.locator('canvas').first().boundingBox()
    if (!box) {
      throw new Error('no canvas')
    }
    await press(page, ff.isMobile, {x: box.x + (box.width / 2), y: box.y + (box.height * 0.6)})
    await expect.poll(async () => (await walkState(page)).mode).toBe('walking')
    const state = await walkState(page)
    expect(state.pose?.y).toBeCloseTo(ground.y, 3)
    expect(state.camera.y).toBeCloseTo(ground.y + ground.eye, 3)
  })
})


describeMobileAndDesktop('Walk: walk in first person', (ff) => {
  test('walks forward, stops at a wall, climbs a step, jumps onto a low block and looks round', async ({page}) => {
    // Facing the wall (yaw 0 looks down -z) from z 0: walk to it, and keep
    // pushing; it holds a radius off the wall.
    await openSite(page, '#w:2,0,0,0,0')
    await expect.poll(async () => (await walkState(page)).mode, {timeout: SETTLE_TIMEOUT_MS}).toBe('walking')
    await focusCanvas(page)
    const nearWall = WALL_FACE_Z + WALKER_RADIUS
    await walkUntil(page, ff.isMobile, (pose) => pose.z < nearWall + 0.2)
    await walkFor(page, ff.isMobile, WALK_MS)
    expect(((await walkState(page)).pose as Pose).z).toBeGreaterThanOrEqual(nearWall - 0.01)

    // Up the step (x 3..5): from x 2, facing +x (yaw -90°).
    await reopenAt(page, '#w:2,0,0,-90,0')
    await expect.poll(async () => (await walkState(page)).pose?.yaw ?? 0).toBeCloseTo(-Math.PI / 2, 2)
    await focusCanvas(page)
    // Judged on the first pose seen past x 3.5: polling can lag a loaded
    // runner, and the walker would walk on off the step's far side (x 5).
    let pose = await walkUntil(page, ff.isMobile, (p) => p.x > 3.5)
    expect(pose.x).toBeLessThan(5)
    expect(pose.y).toBeCloseTo(STEP_HEIGHT, 2)

    // Onto the low block (x -5..-3), which a step won't climb: from x -2.2
    // facing -x, walk until it stops the walker, then jump while walking.
    await reopenAt(page, '#w:-2.2,0,0,90,0')
    await expect.poll(async () => (await walkState(page)).pose?.yaw ?? 0).toBeCloseTo(Math.PI / 2, 2)
    await focusCanvas(page)
    await walkUntil(page, ff.isMobile, (p) => p.x < -2.6)
    await walkFor(page, ff.isMobile, WALK_MS / 2)
    pose = (await walkState(page)).pose as Pose
    expect(pose.x).toBeGreaterThan(-3 + WALKER_RADIUS - 0.01)
    expect(pose.y).toBeCloseTo(0, 3)
    const stop = await startForward(page, ff.isMobile)
    if (ff.isMobile) {
      await page.getByTestId('walk-jump').click()
    } else {
      await page.keyboard.press('Space')
    }
    try {
      await expect.poll(async () => ((await walkState(page)).pose as Pose).y, {timeout: SETTLE_TIMEOUT_MS})
        .toBeCloseTo(LOW_BLOCK_HEIGHT, 2)
    } finally {
      await stop()
    }

    // Look: a drag on the canvas turns the walker (on desktop too, where the
    // pointer isn't locked in a headless browser).
    const yawBefore = ((await walkState(page)).pose as Pose).yaw
    const canvas = await page.locator('canvas').first().boundingBox()
    if (!canvas) {
      throw new Error('no canvas')
    }
    const cx = canvas.x + (canvas.width / 2)
    const cy = canvas.y + (canvas.height / 2)
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx + 200, cy, {steps: 10})
    await page.mouse.up()
    await expect.poll(async () => ((await walkState(page)).pose as Pose).yaw).not.toBeCloseTo(yawBefore, 2)
  })
})


describeMobileAndDesktop('Walk: move the orbit camera with WASD', (ff) => {
  if (ff.isMobile) {
    test('no walking controls show in the orbit view', async ({page}) => {
      await openSite(page)
      await expect(page.getByTestId('control-button-walk')).toBeVisible()
      await expect(page.getByTestId('walk-stick')).toHaveCount(0)
      await expect(page.getByTestId('walk-hint')).toHaveCount(0)
    })
    return
  }
  test('W, A and E move the camera, and Delete removes a cut plane', async ({page}) => {
    await openSite(page)
    // First, while the arrow is in view: a cut plane, deleted with Delete
    // over its arrow, now that W moves the camera.
    await page.getByTestId('control-button-cut-plane').click()
    await page.getByTestId('menu-item-section').click()
    await expect.poll(() => new URL(page.url()).hash).toContain('cp:x')
    const arrow = await page.evaluate(() => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const ctx = (window as any).store.getState().viewer.context
      // As CutPlanePick.spec.ts#arrowPoint finds it.
      const found = ctx.getScene().children.find((o: any) => o.userData?.isClippingControl)
      if (!found) {
        return null
      }
      const v = found.position.clone().project(ctx.getCamera())
      const rect = ctx.getDomElement().getBoundingClientRect()
      return {x: rect.left + (((v.x + 1) / 2) * rect.width), y: rect.top + (((1 - v.y) / 2) * rect.height)}
      /* eslint-enable @typescript-eslint/no-explicit-any */
    })
    expect(arrow).not.toBeNull()
    if (arrow) {
      // From elsewhere, as CutPlanePick.spec.ts does, so the pointer is
      // seen moving onto the arrow.
      await page.mouse.move(arrow.x, arrow.y - 40)
      await page.mouse.move(arrow.x, arrow.y, {steps: 5})
    }
    await focusCanvas(page)
    await page.keyboard.press('Delete')
    // The clipper's plane goes (deletePlaneAtCursor). As with W before it,
    // the key leaves the menu's `#cp:` term alone.
    await expect.poll(() => page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (window as any).store.getState().viewer.clipper.planes.length
    })).toBe(0)

    await focusCanvas(page)
    const start = await orbitPose(page)
    await holdKey(page, 'KeyW', WALK_MS / 2)
    const forward = await orbitPose(page)
    // Forward is along the ground, toward where the camera looks.
    const look = start.target.map((v, i) => v - start.position[i])
    const moved = forward.position.map((v, i) => v - start.position[i])
    expect((look[0] * moved[0]) + (look[2] * moved[2])).toBeGreaterThan(0)
    expect(Math.abs(moved[1])).toBeLessThan(POSE_TOLERANCE)
    await holdKey(page, 'KeyE', WALK_MS / 2)
    const up = await orbitPose(page)
    expect(up.position[1]).toBeGreaterThan(forward.position[1] + POSE_TOLERANCE)
    await holdKey(page, 'KeyA', WALK_MS / 2)
    expect(maxDiff((await orbitPose(page)).position, up.position)).toBeGreaterThan(POSE_TOLERANCE)
    expect((await walkState(page)).mode).toBe('off')
  })
})


/**
 * @param page
 * @return whether the fixture's door (#3000) is hidden
 */
function isDoorHidden(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (window as any).store.getState().hiddenElements?.[3000] === true
  })
}


describeMobileAndDesktop('Walk: walk through doors in an IFC model', (ff) => {
  test('a closed door stops the walker; opened it lets them through', async ({page}) => {
    // In front of the door (x -0.5..0.5 on the wall at z -4), facing it.
    await openSite(page, '#w:0,0,-2.8,0,0')
    await expect.poll(async () => (await walkState(page)).mode, {timeout: SETTLE_TIMEOUT_MS}).toBe('walking')
    await expect.poll(async () => (await walkState(page)).doorHint, {timeout: SETTLE_TIMEOUT_MS}).toBe('open')
    await expect(page.getByTestId('walk-hint')).toContainText('open')
    await focusCanvas(page)

    // Closed: blocked, a radius off the door's face (z -3.975).
    await walkUntil(page, ff.isMobile, (pose) => pose.z < -3.5)
    await walkFor(page, ff.isMobile, WALK_MS / 2)
    expect(((await walkState(page)).pose as Pose).z).toBeGreaterThan(-3.975 + WALKER_RADIUS - 0.01)

    // Open it, close it, open it again: E, or the door button on a phone.
    const toggle = async () => {
      if (ff.isMobile) {
        await page.getByTestId('walk-door').click()
      } else {
        await page.keyboard.press('KeyE')
      }
    }
    await toggle()
    await expect.poll(async () => (await walkState(page)).doorHint).toBe('close')
    await toggle()
    await expect.poll(async () => (await walkState(page)).doorHint).toBe('open')
    await toggle()
    await expect.poll(async () => (await walkState(page)).doorHint).toBe('close')
    // Open is hidden, as H hides an element, so it reads as passable.
    await expect.poll(() => isDoorHidden(page)).toBe(true)
    await walkUntil(page, ff.isMobile, (pose) => pose.z < -4.6)
    // Walked away and back to orbit: every door the walk opened is shown again.
    await page.getByTestId('control-button-walk').click()
    await expect.poll(() => isDoorHidden(page)).toBe(false)
  })
})
