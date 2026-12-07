import {Page, expect, test} from '@playwright/test'
import {withAntialiasing} from '../tests/e2e/antialiasing'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {homepageSetup, returningUserVisitsHomepageWaitForModel} from '../tests/e2e/utils'


/* eslint-disable @typescript-eslint/no-explicit-any */


/**
 * Antialiasing (#2525; viewer/antialiasing.js, viewer/display/
 * antialiasMode.js): multisampling and edge smoothing, each Off, At rest or
 * Always, from the Display menu.
 *
 * The edges are read off the canvas, not off the viewer's state: a black
 * square turned in the view over the hidden model, on the plain background
 * the Playwright build draws with the look off. With both methods off every
 * pixel is the background or black; a method on puts blended pixels along
 * the square's diagonal edges. SwiftShader multisamples (`MAX_SAMPLES` 4 at
 * the time of writing), so the pixels are a real test of both methods.
 *
 * At `deviceScaleFactor` 1, so a pixel on the canvas is a pixel of the frame
 * and nothing between the drawing buffer and the read blends edges.
 *
 * The Playwright build starts with both methods off (`ANTIALIASING_IS_OPT_IN`,
 * tools/esbuild/vars.playwright.js); these specs opt in, so they see the
 * default every user gets.
 */

const TEST_TIMEOUT_MS = 180_000
// Any pixel more than this from the background or from black, in any
// channel, is a blended one.
const PURE_TOLERANCE = 3
// The fewest blended pixels a method on must leave along the square's four
// edges (measured: ~890 multisampled, ~1700 edge-smoothed at 1280x800; the
// phone's square is smaller).
const MIN_BLENDED_PIXELS = 100
// Long enough for rest (motionAO.js: REST_MS and REST_FRAMES at SwiftShader's
// frame rate) and the rest paint.
const REST_TIMEOUT_MS = 20_000
// A changed pixel, as in hoverOverlay.spec.ts.
const CHANNEL_TOLERANCE = 2
const MIN_HIGHLIGHT_PIXELS = 50
// The share of pixels an overlay paint may differ from a full repaint of the
// same hover by (hoverOverlay.spec.ts#SAME_FRAME_PIXELS).
const SAME_FRAME_PIXELS = 0.0005
const HOVER_SETTLE_MS = 600
const GRID_COLUMNS = 8
const GRID_ROWS = 10
const PAINT_TIMEOUT_MS = 15_000
// The square: turned this far in the view, so its edges are diagonal, and
// half the view's height across.
const SQUARE_SPIN_RAD = 0.35
const SQUARE_FILL = 0.5
const DEGREES_PER_HALF_TURN = 180
// One frame's camera turn while orbiting: small, so the square stays in view.
const ORBIT_STEP_RAD = 0.002
const TOUCH_TARGET = 44


/**
 * In-page tools: the next painted frame, a black square, and pixel counts,
 * all kept in the page (frames are megabytes).
 *
 * @param page
 */
async function installTools(page: Page) {
  await page.evaluate(({paintTimeoutMs, spin, fill, radPerDegree}) => {
    const w = window as any
    const viewer = w.store.getState().viewer
    const context = viewer.context
    const demand = context.getRenderDemand()
    const gl = context.getRenderer().getContext()
    const frames: Record<string, {width: number, height: number, pixels: Uint8Array}> = {}
    const read = () => {
      const width = gl.drawingBufferWidth
      const height = gl.drawingBufferHeight
      const pixels = new Uint8Array(width * height * 4)
      // The default framebuffer, read inside the paint that drew it (the
      // canvas doesn't preserve its buffer); three's binding put back.
      const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      gl.bindFramebuffer(gl.FRAMEBUFFER, bound)
      return {width, height, pixels}
    }
    w.__aa = {
      // Capture the next painted frame as `name`. `ask`: 'full' asks for a
      // full paint, 'overlay' for an overlay one, null waits; `turn`, a
      // camera turn before each frame until one paints (a moving frame).
      next: (name: string, ask: string | null, turn = 0) => new Promise((resolve, reject) => {
        const painting = context.getLegacyRendererWrapper().update
        const timer = setTimeout(() => {
          context.setRenderUpdate(painting)
          reject(new Error(`no paint for ${name}`))
        }, paintTimeoutMs)
        context.setRenderUpdate((...args: unknown[]) => {
          const overlayPaints = demand.stats.overlayPaints
          const painted = painting(...args)
          if (painted) {
            frames[name] = read()
            clearTimeout(timer)
            context.setRenderUpdate(painting)
            resolve({
              kind: demand.stats.overlayPaints > overlayPaints ? 'overlay' : 'full',
              multisampled: viewer.postProcessor.isMultisampling(),
              smoothed: viewer.postProcessor.isEdgeSmoothing(),
            })
          } else if (turn !== 0) {
            context.getCameraControls().rotate(turn, 0, false)
          }
          return painted
        })
        if (turn !== 0) {
          context.getCameraControls().rotate(turn, 0, false)
        } else if (ask === 'full') {
          demand.invalidate()
        } else if (ask === 'overlay') {
          demand.invalidateOverlay()
        }
      }),
      // Hide the scene's objects and show a black square turned 0.35 rad in
      // the view, built from the scene's own classes (the bundle exports no
      // three).
      showSquare: () => {
        const scene = context.getScene()
        const camera = context.getCamera()
        let mesh: any = null
        scene.traverse((o: any) => {
          if (mesh === null && o.isMesh && o.geometry?.getAttribute?.('position')) {
            mesh = o
          }
        })
        // Up from the model's class (a BatchedMesh) to three's Mesh.
        let MeshClass = mesh.constructor
        for (let i = 0; i < 6; i++) {
          try {
            const probe = new MeshClass()
            if (probe.isMesh && !probe.isBatchedMesh && !probe.isInstancedMesh) {
              break
            }
          } catch {
            // A class that needs arguments: not three's Mesh.
          }
          MeshClass = Object.getPrototypeOf(MeshClass)
        }
        const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
        const geometry = new mesh.geometry.constructor()
        const Attribute = mesh.geometry.getAttribute('position').constructor
        geometry.setAttribute('position', new Attribute(new Float32Array([
          -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
        const black = new material.constructor({color: 0x000000})
        black.side = 2 // DoubleSide
        const square = new MeshClass(geometry, black)
        const distance = 10
        const ahead = camera.position.clone().set(0, 0, -1).applyQuaternion(camera.quaternion)
        square.position.copy(camera.position).addScaledVector(ahead, distance)
        const turned = camera.quaternion.clone().setFromAxisAngle(camera.position.clone().set(0, 0, 1), spin)
        square.quaternion.copy(camera.quaternion).multiply(turned)
        const half = camera.isPerspectiveCamera ?
          distance * Math.tan((camera.fov / 2) * radPerDegree) * fill :
          (camera.top - camera.bottom) * fill / 2
        square.scale.set(half, half, 1)
        square.frustumCulled = false
        for (const child of scene.children) {
          if (child.visible && !child.isLight) {
            child.visible = false
          }
        }
        scene.add(square)
      },
      // Pixels of frame `name` that are neither the background (its corner)
      // nor black: the blended ones.
      blended: (name: string, tolerance: number) => {
        const {width, height, pixels} = frames[name]
        const bg = [pixels[0], pixels[1], pixels[2]]
        let count = 0
        let blackCount = 0
        for (let p = 0; p < width * height; p++) {
          const at = p * 4
          const isBg = Math.abs(pixels[at] - bg[0]) <= tolerance &&
            Math.abs(pixels[at + 1] - bg[1]) <= tolerance && Math.abs(pixels[at + 2] - bg[2]) <= tolerance
          const isBlack = pixels[at] <= tolerance && pixels[at + 1] <= tolerance && pixels[at + 2] <= tolerance
          blackCount += isBlack ? 1 : 0
          count += !isBg && !isBlack ? 1 : 0
        }
        return {count, blackCount}
      },
      // Pixels that differ between two frames.
      changed: (a: string, b: string, tolerance: number) => {
        const x = frames[a].pixels
        const y = frames[b].pixels
        let count = 0
        for (let at = 0; at < x.length; at += 4) {
          if (Math.abs(x[at] - y[at]) > tolerance || Math.abs(x[at + 1] - y[at + 1]) > tolerance ||
            Math.abs(x[at + 2] - y[at + 2]) > tolerance) {
            count++
          }
        }
        return {count, total: x.length / 4}
      },
    }
  }, {paintTimeoutMs: PAINT_TIMEOUT_MS, spin: SQUARE_SPIN_RAD, fill: SQUARE_FILL,
    radPerDegree: Math.PI / DEGREES_PER_HALF_TURN})
}


/**
 * @param page
 * @return the viewer's antialiasing as applied
 */
function applied(page: Page) {
  return page.evaluate(() => {
    const viewer = (window as any).store.getState().viewer
    const renderPass = viewer.postProcessor.getRenderPass()
    return {
      setting: viewer.antialiasing.getSetting(),
      isAtRest: viewer.antialiasing.isAtRest,
      samples: renderPass.samples,
      targetSamples: renderPass.target?.samples ?? 0,
      multisampled: viewer.postProcessor.isMultisampling(),
      smoothed: viewer.postProcessor.isEdgeSmoothing(),
      hasEdgePass: viewer.postProcessor.getEdgePass() !== null,
      paints: viewer.context.getRenderDemand().stats.paints,
    }
  })
}


/**
 * @param page
 * @param setting `{multisample?, post?}`
 */
async function setAntialiasing(page: Page, setting: object) {
  await page.evaluate((next) => (window as any).store.getState().viewer.setAntialiasing(next), setting)
}


/**
 * Wait until the camera has rested (motionAO.js says so), and paint.
 *
 * @param page
 */
async function waitForRest(page: Page) {
  await expect.poll(async () => (await applied(page)).isAtRest, {timeout: REST_TIMEOUT_MS}).toBe(true)
}


/**
 * @param page
 * @param name frame name
 * @return the blended pixel count of a fresh full paint
 */
async function blendedNow(page: Page, name: string): Promise<number> {
  await page.evaluate((n) => (window as any).__aa.next(n, 'full'), name)
  const {count, blackCount} = await page.evaluate(({n, t}) => (window as any).__aa.blended(n, t),
    {n: name, t: PURE_TOLERANCE})
  // The square is on screen: without it, no edge to blend.
  expect(blackCount).toBeGreaterThan(MIN_BLENDED_PIXELS)
  return count
}


/**
 * Points across the canvas, in page coordinates.
 *
 * @param page
 * @return the points
 */
function canvasPoints(page: Page): Promise<Array<{x: number, y: number}>> {
  return page.evaluate(({cols, rows}) => {
    const canvas = (window as any).store.getState().viewer.context.getDomElement() as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    const points = []
    for (let row = 1; row <= rows; row++) {
      for (let col = 1; col <= cols; col++) {
        const x = Math.round(rect.left + (rect.width * col / (cols + 1)))
        const y = Math.round(rect.top + (rect.height * row / (rows + 1)))
        if (document.elementFromPoint(x, y) === canvas) {
          points.push({x, y})
        }
      }
    }
    return points
  }, {cols: GRID_COLUMNS, rows: GRID_ROWS})
}


/**
 * Move the pointer to a point over the model.
 *
 * @param page
 * @return the point
 */
async function hoverModel(page: Page) {
  for (const point of await canvasPoints(page)) {
    await page.mouse.move(point.x, point.y)
    const isOnBatch = await page.evaluate(() =>
      (window as any).store.getState().viewer.context.castRayIfc()?.object?.isBatchedMesh === true)
    if (isOnBatch) {
      return point
    }
  }
  throw new Error('no canvas point is over the model')
}


describeMobileAndDesktop('Antialiasing', (ff) => {
  test.use({deviceScaleFactor: 1})

  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await withAntialiasing(page)
  })


  test('starts with edge smoothing at rest and multisampling off, and the Display menu changes both', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page)
    await waitForRest(page)
    expect((await applied(page)).setting).toEqual({multisample: 'off', post: 'rest'})
    await expect.poll(async () => (await applied(page)).smoothed).toBe(true)

    await page.getByTestId('control-button-residency').click()
    const post = page.getByTestId('antialiasing-post')
    const multisample = page.getByTestId('antialiasing-multisample')
    await expect(post).toBeVisible()
    await expect(page.getByTestId('antialiasing-post-rest')).toHaveAttribute('aria-pressed', 'true')
    // Named for a screen reader by the row's label.
    await expect(page.getByRole('group', {name: 'Edge smoothing'})).toBeVisible()
    await expect(page.getByRole('group', {name: 'Multisampling'})).toBeVisible()
    if (ff.isMobile) {
      // A phone's 44px target (shellLayout.js#TOUCH_TARGET), once the
      // popover has finished growing in.
      await expect.poll(async () => (await page.getByTestId('antialiasing-post-always').boundingBox())?.height)
        .toBeGreaterThanOrEqual(TOUCH_TARGET)
    }

    const before = (await applied(page)).paints
    await page.getByTestId('antialiasing-multisample-always').click()
    await expect(page.getByTestId('antialiasing-multisample-always')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(async () => (await applied(page)).multisampled).toBe(true)
    // It repainted for it (nothing else asked).
    await expect.poll(async () => (await applied(page)).paints).toBeGreaterThan(before)
    expect((await applied(page)).targetSamples).toBeGreaterThan(1)

    // By keyboard: focus Off and press Space.
    await page.getByTestId('antialiasing-post-off').focus()
    await page.keyboard.press('Space')
    await expect.poll(async () => (await applied(page)).setting).toEqual({multisample: 'always', post: 'off'})
    expect((await applied(page)).hasEdgePass).toBe(false)
    await expect(multisample).toBeVisible()

    // A device preference: kept across a reload, and not in the link.
    await page.keyboard.press('Escape')
    expect(page.url()).not.toMatch(/antialias|[#;]d:/)
    await page.reload()
    await expect(page.getByTestId('cadview-dropzone')).toHaveAttribute('data-model-ready', 'true',
      {timeout: TEST_TIMEOUT_MS})
    await expect.poll(async () => (await applied(page)).setting).toEqual({multisample: 'always', post: 'off'})
  })


  test('a diagonal edge has blended pixels with either method on, and none with both off', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page)
    await installTools(page)
    await page.evaluate(() => (window as any).__aa.showSquare())
    await waitForRest(page)

    await setAntialiasing(page, {multisample: 'off', post: 'off'})
    expect(await blendedNow(page, 'none')).toBe(0)

    await setAntialiasing(page, {multisample: 'always', post: 'off'})
    const multisampled = await blendedNow(page, 'multisample')
    expect(multisampled).toBeGreaterThan(MIN_BLENDED_PIXELS)

    await setAntialiasing(page, {multisample: 'off', post: 'always'})
    const smoothed = await blendedNow(page, 'post')
    expect(smoothed).toBeGreaterThan(MIN_BLENDED_PIXELS)

    // Both: each runs, and the edge is at least as smooth as either alone.
    await setAntialiasing(page, {multisample: 'always', post: 'always'})
    const both = await blendedNow(page, 'both')
    expect(both).toBeGreaterThanOrEqual(Math.max(multisampled, smoothed) * 0.9) // eslint-disable-line no-magic-numbers
    const state = await applied(page)
    expect(state.multisampled && state.smoothed).toBe(true)
  })


  test('At rest is off while the camera moves and on once it rests', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page)
    await installTools(page)
    await page.evaluate(() => (window as any).__aa.showSquare())
    await setAntialiasing(page, {multisample: 'rest', post: 'rest'})
    await waitForRest(page)
    expect(await blendedNow(page, 'rest')).toBeGreaterThan(MIN_BLENDED_PIXELS)

    // A frame of an orbit: drawn with neither, so no blended pixel.
    const moving = await page.evaluate((turn) => (window as any).__aa.next('moving', null, turn), ORBIT_STEP_RAD) as any
    expect(moving).toEqual(expect.objectContaining({multisampled: false, smoothed: false}))
    const {count} = await page.evaluate((t) => (window as any).__aa.blended('moving', t), PURE_TOLERANCE)
    expect(count).toBe(0)

    // At rest again: both back, with no new target (kept through the move).
    const allocations = await page.evaluate(() =>
      (window as any).store.getState().viewer.postProcessor.getRenderPass().allocations)
    await waitForRest(page)
    await expect.poll(async () => {
      const state = await applied(page)
      return state.multisampled && state.smoothed
    }).toBe(true)
    expect(await blendedNow(page, 'rested')).toBeGreaterThan(MIN_BLENDED_PIXELS)
    expect(await page.evaluate(() =>
      (window as any).store.getState().viewer.postProcessor.getRenderPass().allocations)).toBe(allocations)
  })


  test('hover and the selection outline still draw with multisampling on', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page)
    await installTools(page)
    await setAntialiasing(page, {multisample: 'always', post: 'off'})
    await waitForRest(page)
    await expect.poll(async () => (await applied(page)).multisampled).toBe(true)

    // The hover: an overlay paint over the multisampled frame, matching a
    // full repaint of the same hover.
    await page.evaluate(() => (window as any).__aa.next('base', 'full'))
    const point = await hoverModel(page)
    await page.waitForTimeout(HOVER_SETTLE_MS)
    await expect.poll(() => page.evaluate(() =>
      (window as any).store.getState().viewer.highlighter.hoverOverlay.hasHover())).toBe(true)
    const overlay = await page.evaluate(() => (window as any).__aa.next('overlay', 'overlay')) as any
    expect(overlay).toEqual({kind: 'overlay', multisampled: true, smoothed: false})
    const full = await page.evaluate(() => (window as any).__aa.next('full', 'full')) as any
    expect(full.multisampled).toBe(true)
    const shown = await page.evaluate((t) => (window as any).__aa.changed('base', 'full', t), CHANNEL_TOLERANCE)
    expect(shown.count).toBeGreaterThan(MIN_HIGHLIGHT_PIXELS)
    const same = await page.evaluate((t) => (window as any).__aa.changed('overlay', 'full', t), CHANNEL_TOLERANCE)
    expect(same.count / same.total).toBeLessThanOrEqual(SAME_FRAME_PIXELS)

    // The outline: select what is hovered, and the frame changes.
    await page.evaluate(() => (window as any).store.getState().viewer._clearPreselectionForAllModels())
    await page.mouse.move(0, 0)
    await page.evaluate(() => (window as any).__aa.next('unselected', 'full'))
    await page.mouse.dblclick(point.x, point.y)
    await expect.poll(() => page.evaluate(() =>
      ((window as any).store.getState().selectedElements ?? []).length)).toBeGreaterThan(0)
    await page.mouse.move(0, 0)
    await page.evaluate(() => (window as any).store.getState().viewer._clearPreselectionForAllModels())
    await page.evaluate(() => (window as any).__aa.next('selected', 'full'))
    const outlined = await page.evaluate((t) => (window as any).__aa.changed('unselected', 'selected', t),
      CHANNEL_TOLERANCE)
    expect(outlined.count).toBeGreaterThan(MIN_HIGHLIGHT_PIXELS)
  })


  test('?feature=disableAntialiasing turns both off and disables the controls', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, '?feature=disableAntialiasing')
    await waitForRest(page)
    const state = await applied(page)
    expect(state.setting).toEqual({multisample: 'off', post: 'off'})
    expect(state.multisampled || state.smoothed || state.hasEdgePass).toBe(false)
    expect(state.samples).toBe(0)

    await page.getByTestId('control-button-residency').click()
    await expect(page.getByTestId('antialiasing-off-reason')).toContainText('disableAntialiasing')
    await expect(page.getByTestId('antialiasing-post-always')).toBeDisabled()
    await expect(page.getByTestId('antialiasing-multisample-always')).toBeDisabled()
  })
})
