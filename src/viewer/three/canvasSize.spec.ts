import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * The model is drawn at the canvas's CSS size times the pixel ratio, and
 * stays so when that size or ratio changes (#2521;
 * IfcRenderer#adjustRendererSize, IfcContext#setupWindowRescale). Every
 * frame is drawn into the frame composer's buffers first, so they are
 * checked as well as the canvas's: before the fix the canvas followed a
 * window resize but the composer's buffers kept the size they were made
 * at, and a grown window showed them stretched (pixelated); a changed
 * pixel ratio was followed by neither, and a container resized without a
 * window resize by neither.
 *
 * The context runs at a device scale factor of 2 so the ratio is
 * exercised; the viewer caps it at 2 (MAX_PIXEL_RATIO).
 */

const SHELL2 = '?feature=shell2'
const DPR = 2
const RESIZE_TIMEOUT_MS = 5_000
// How much the window grows. A phone's only grows taller, so it stays a
// phone layout (formFactor.ts MOBILE_WIDTH).
const GROW_DESKTOP = {width: 200, height: 100}
const GROW_PHONE = {width: 0, height: 100}
// A page zoom of 125%, from a ratio of 1.
const ZOOM = 1.25
// How much a layout change narrows the canvas's container, in CSS px.
const NARROW_BY = 120


type Sizes = {
  cssWidth: number, cssHeight: number,
  bufferWidth: number, bufferHeight: number,
  composerWidth: number, composerHeight: number,
  pixelRatio: number,
}


/**
 * @param page Playwright page
 * @return the page's viewport (every context here sets one)
 */
function viewport(page: Page): {width: number, height: number} {
  const size = page.viewportSize()
  if (!size) {
    throw new Error('No viewport')
  }
  return size
}


/**
 * @param page Playwright page
 * @return the canvas's CSS and drawing-buffer sizes, the frame composer's
 *   buffer size and the renderer's pixel ratio
 */
async function readSizes(page: Page): Promise<Sizes> {
  return await page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const viewer = (window as any).store.getState().viewer
    const canvas = viewer.context.getDomElement() as HTMLCanvasElement
    const composer = viewer.postProcessor.getComposer
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return {
      cssWidth: canvas.clientWidth,
      cssHeight: canvas.clientHeight,
      bufferWidth: canvas.width,
      bufferHeight: canvas.height,
      composerWidth: composer.inputBuffer.width,
      composerHeight: composer.inputBuffer.height,
      pixelRatio: viewer.context.getRenderer().getPixelRatio(),
    }
  })
}


/**
 * The canvas and the composer's buffers are its CSS size times `ratio`,
 * and that CSS size is `css`.
 *
 * @param page Playwright page
 * @param css the CSS size the canvas must have
 * @param css.width
 * @param css.height
 * @param ratio the pixel ratio the viewer must draw at
 */
async function expectDrawnAt(page: Page, css: {width: number, height: number}, ratio: number) {
  const want = {
    cssWidth: css.width,
    cssHeight: css.height,
    bufferWidth: Math.floor(css.width * ratio),
    bufferHeight: Math.floor(css.height * ratio),
    composerWidth: Math.floor(css.width * ratio),
    composerHeight: Math.floor(css.height * ratio),
    pixelRatio: ratio,
  }
  await expect.poll(() => readSizes(page), {timeout: RESIZE_TIMEOUT_MS}).toEqual(want)
}


describeMobileAndDesktop('Canvas drawn at its size times the pixel ratio', ({isMobile}) => {
  test.use({deviceScaleFactor: DPR})

  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  test('the new shell: the window grows', async ({page}) => {
    const start = viewport(page)
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectDrawnAt(page, start, DPR)
    const by = isMobile ? GROW_PHONE : GROW_DESKTOP
    const grown = {width: start.width + by.width, height: start.height + by.height}
    await page.setViewportSize(grown)
    await expectDrawnAt(page, grown, DPR)
  })


  // Zooming the page changes the pixel ratio and, with it, the window's
  // CSS size (a 1280px window at 125% is 1024 CSS px). The ratio used to be
  // read once, when the viewer was built. A window moved to a denser display
  // changes the ratio alone: IfcContext#watchPixelRatio follows that through
  // a media query, which headless Chromium's emulated ratio does not fire
  // (context.test.js covers it).
  test('the new shell: the page is zoomed', async ({page}) => {
    const size = viewport(page)
    const cdp = await page.context().newCDPSession(page)
    const emulate = async (deviceScaleFactor: number, css: {width: number, height: number}) =>
      await cdp.send('Emulation.setDeviceMetricsOverride',
        {width: css.width, height: css.height, deviceScaleFactor, mobile: isMobile})
    await emulate(1, size)
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectDrawnAt(page, size, 1)
    const zoomed = {width: Math.round(size.width / ZOOM), height: Math.round(size.height / ZOOM)}
    await emulate(ZOOM, zoomed)
    await expectDrawnAt(page, zoomed, ZOOM)
  })


  test('the new shell: the canvas\'s container changes size without the window', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    const start = viewport(page)
    await expectDrawnAt(page, start, DPR)
    // A layout change: the container narrows with no window resize event.
    const narrowed = {width: start.width - NARROW_BY, height: start.height}
    await page.evaluate((width) => {
      const container = document.getElementById('viewer-container') as HTMLElement
      container.style.width = `${width}px`
    }, narrowed.width)
    await expectDrawnAt(page, narrowed, DPR)
  })


  test('the old shell: the window grows', async ({page}) => {
    const start = viewport(page)
    await returningUserVisitsHomepageWaitForModel(page)
    await expectDrawnAt(page, start, DPR)
    const by = isMobile ? GROW_PHONE : GROW_DESKTOP
    const grown = {width: start.width + by.width, height: start.height + by.height}
    await page.setViewportSize(grown)
    await expectDrawnAt(page, grown, DPR)
  })
})
