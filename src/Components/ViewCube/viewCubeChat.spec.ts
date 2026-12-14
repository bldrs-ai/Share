import {Page, expect, test} from '@playwright/test'
import {DESKTOP_VIEWPORT, describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, returningUserVisitsHomepageWaitForModel, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * Follow-up AI (#2597; design/new/interface-shell.md): under
 * `?feature=shell2` the chat is on the left, so a right-anchored ViewCube
 * stays at the right edge while it is open, pinned or floating, and a
 * left-anchored cube moves to the chat's right, its usual margin clear of
 * it, and back to the left edge when the chat closes
 * (viewCubePlacement.js, chatState.js#chatViewCubeInset). The old shell's
 * cube, which moves left for its right-hand chat drawer, is
 * viewCube.spec.ts's.
 *
 * A desktop's only: a phone's chat is a sheet, drawn over the cube.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 120_000
// The cube's distance from the window's edges (ViewCube/viewCubePlacement.js).
const CUBE_MARGIN = 20
const BOX_TOLERANCE = 1
// Polls a frame or more apart, past the cube's 280ms slide.
const FRAME_POLL_MS = 100
const SETTLE_INTERVALS_MS = [FRAME_POLL_MS, FRAME_POLL_MS, FRAME_POLL_MS, 2 * FRAME_POLL_MS]


type Box = {x: number, y: number, width: number, height: number}


/**
 * @param page
 * @return the cube widget's box once two reads a poll apart agree (its
 *   slide is 280ms; ViewMenu.spec.ts#settledCubeBox)
 */
async function settledCubeBox(page: Page): Promise<Box> {
  const cube = page.getByTestId('view-cube')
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
 * Open the app with the cube shown in `position` (ViewCube.jsx's stored
 * corner), under the new shell.
 *
 * @param page
 * @param position a ViewCube corner key
 */
async function openWithCube(page: Page, position: string) {
  await page.addInitScript((corner) => {
    localStorage.setItem('bldrs-viewcube-visible', 'true')
    localStorage.setItem('bldrs-viewcube-position', corner)
  }, position)
  await returningUserVisitsHomepageWaitForModel(page, SHELL2)
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('view-cube')).toBeVisible()
}


/**
 * Open the chat from the bld chip.
 *
 * @param page
 * @return the chat's frame
 */
async function openChat(page: Page) {
  await page.getByTestId('BldChip-Button').click()
  const chat = page.getByTestId('ChatPanel')
  await expect(chat).toBeVisible()
  return chat
}


/**
 * Pin the open chat. Floating, the chat is frameless and lets the pointer
 * through but on its surfaces, so its header is reached with focus inside
 * it, from the input.
 *
 * @param page
 */
async function pinChat(page: Page) {
  const chat = page.getByTestId('ChatPanel')
  await chat.getByRole('textbox', {name: 'Message the assistant'}).click()
  await chat.getByRole('button', {name: 'Pin bld'}).click()
  await expect(chat).toHaveAttribute('data-pinned', 'true')
}


describeMobileAndDesktop('The ViewCube and a left chat (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })

  if (ff.isMobile) {
    return
  }


  test('a right-anchored cube stays at the right edge with the chat open, floating and pinned', async ({page}) => {
    await openWithCube(page, 'bottom-right')
    const atEdge = await settledCubeBox(page)
    expect(Math.abs((atEdge.x + atEdge.width) - (DESKTOP_VIEWPORT.width - CUBE_MARGIN))).toBeLessThanOrEqual(BOX_TOLERANCE)

    const chat = await openChat(page)
    expect(await settledCubeBox(page)).toEqual(atEdge)
    await pinChat(page)
    await expect(chat).toHaveAttribute('data-framed', 'true')
    expect(await settledCubeBox(page)).toEqual(atEdge)
  })


  test('a left-anchored cube sits clear of the chat, floating and pinned, and back at the edge when it closes', async ({page}) => {
    await openWithCube(page, 'bottom-left')
    const atEdge = await settledCubeBox(page)
    expect(Math.abs(atEdge.x - CUBE_MARGIN)).toBeLessThanOrEqual(BOX_TOLERANCE)

    const chat = await openChat(page)
    const expectClear = async () => {
      const cube = await settledCubeBox(page)
      const frame = await chat.boundingBox() as Box
      // Its margin from the chat's right edge, as from the window's edge.
      expect(Math.abs(cube.x - (frame.x + frame.width + CUBE_MARGIN))).toBeLessThanOrEqual(BOX_TOLERANCE)
      expect(Math.abs(cube.y - atEdge.y)).toBeLessThanOrEqual(BOX_TOLERANCE)
    }
    await expectClear()
    await pinChat(page)
    await expect(chat).toHaveAttribute('data-framed', 'true')
    await expectClear()

    await chat.getByRole('button', {name: 'Close bld'}).click()
    await expect(chat).toHaveCount(0)
    const back = await settledCubeBox(page)
    expect(Math.abs(back.x - atEdge.x)).toBeLessThanOrEqual(BOX_TOLERANCE)
  })
})
