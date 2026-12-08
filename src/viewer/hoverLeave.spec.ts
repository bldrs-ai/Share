import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../tests/e2e/models'
import {homepageSetup, openLinkCold, setIsReturningUser} from '../tests/e2e/utils'


/**
 * Share#2544, item 2: the hover comes off when the pointer leaves the canvas
 * (viewer/hoverPick.js, "Off when the pointer leaves the canvas"), and a
 * move over a control on top of the canvas picks nothing (Share#2425).
 *
 * The ray is cast from the pointer's last position over the canvas, and the
 * new shell's bars and path dropdown sit over it. So a pointer that crossed
 * onto the bar from over an element left that element filled with the hover
 * colour while it sat on the crumb and on the dropdown's rows: on the
 * owner's board, an unrelated chip, read as the tree row's doing.
 *
 * The fixture's chip is hovered, then the pointer jumps straight onto the
 * element crumb, as a quick move does (the canvas sees no move between), and
 * on into the dropdown.
 */

const MODEL = '/share/v/gh/bldrs-ai/test-models/main/step/multibodyBoard.step'
// The header occurrence J1 selected, as the owner had a part selected.
const LINK = `${MODEL}/676/688?feature=shell2`
// The chip's instance (global occurrence id) in `multibodyBoard.step`.
const CHIP_INSTANCE = 0
// A body row of the header's J1 placement (PathDropdownRowHover.spec.ts).
const J1 = 688
const BODY_2 = 485
const READY_TIMEOUT_MS = 90_000
// Several frames: a stale re-pick would have landed by then.
const SETTLE_MS = 500


describeMobileAndDesktop('Hover is taken off when the pointer leaves the canvas (#2544)', (ff) => {
  test('a hovered part is not left lit while the pointer is on the path crumb and dropdown', async ({page}) => {
    test.setTimeout(READY_TIMEOUT_MS * 2)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await setupVirtualPathIntercept(page, MODEL, '')
    await openLinkCold(page, LINK)
    await waitForModelReady(page, READY_TIMEOUT_MS)

    const chip = await screenPointOf(page, CHIP_INSTANCE)
    await page.mouse.move(chip.x, chip.y, {steps: 4})
    await expect.poll(() => hoveredInstances(page)).toEqual([CHIP_INSTANCE])

    const crumb = page.getByTestId('TopBar2-PathButton-element')
    const box = await crumb.boundingBox()
    if (box === null) {
      throw new Error('the element crumb has no box')
    }
    const center = {x: box.x + (box.width / 2), y: box.y + (box.height / 2)}
    await page.mouse.move(center.x, center.y, {steps: 1})
    await expect.poll(() => hoveredInstances(page)).toEqual([])

    await page.mouse.click(center.x, center.y)
    // Settled: nothing re-picks the stale position while the pointer is on
    // the UI, here the dropdown's field.
    await page.getByTestId('PathDropdown-Field').hover()
    await page.waitForTimeout(SETTLE_MS)
    expect(await hoveredInstances(page)).toEqual([])
    // A row of the tree shows its own element and nothing else: on a
    // desktop its preview (#2555, PathDropdownRowHover.spec.ts), on a phone
    // nothing. Never the chip's stale hover.
    const dropdown = page.getByTestId('PathDropdown')
    const showTree = dropdown.getByTestId('PathDropdown-ShowTree')
    if (await showTree.getAttribute('aria-pressed') !== 'true') {
      await showTree.click()
    }
    const body = await bodyInstances(page, J1, BODY_2)
    expect(body, 'the body has one instance in J1, not the chip').toHaveLength(1)
    expect(body).not.toContain(CHIP_INSTANCE)
    await dropdown.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${J1}/${BODY_2}"]`)
      .getByTestId('NavTreeNodeLabel').hover()
    if (ff.isMobile) {
      await page.waitForTimeout(SETTLE_MS)
      expect(await hoveredInstances(page)).toEqual([])
    } else {
      await expect.poll(() => hoveredInstances(page)).toEqual(body)
      await page.waitForTimeout(SETTLE_MS)
      expect(await hoveredInstances(page)).toEqual(body)
    }
  })

  // Share#2425: before the pointer has been over the canvas, its canvas
  // position is the start value, the canvas's centre, where this board
  // sits. The first move onto a control drawn over the canvas then picked
  // there and tinted the model as hovered.
  test('a pointer that has only been on a control over the canvas hovers nothing', async ({page}) => {
    test.setTimeout(READY_TIMEOUT_MS * 2)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await setupVirtualPathIntercept(page, MODEL, '')
    await openLinkCold(page, MODEL)
    await waitForModelReady(page, READY_TIMEOUT_MS)

    const control = page.getByTestId('control-button-residency')
    await control.hover()
    await page.waitForTimeout(SETTLE_MS)
    expect(await hoveredInstances(page)).toEqual([])

    // Nor does a click on it: the mouseup that catches a hover up after a
    // drag is the window's, and one let go on a control is not over the model.
    await control.click()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(SETTLE_MS)
    expect(await hoveredInstances(page)).toEqual([])
  })
})


/**
 * @param page Playwright page
 * @return the instances the hover shows: the overlay's, or the recolour's
 *   it falls back to
 */
function hoveredInstances(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const state = (window as any).useStore.getState()
    const out = new Set<number>()
    for (const {mesh, batchIds} of state.viewer?.highlighter?.hoverOverlay?.hover?.resolve?.() ?? []) {
      batchIds.forEach((batchId: number) => out.add(Number(mesh.instanceOccurrenceIds[batchId])))
    }
    state.viewer.isolator.ifcModel.traverse((obj: any) => {
      for (const batchId of obj.userData?.batchedHighlight?.preSet ?? []) {
        out.add(Number(obj.instanceOccurrenceIds[batchId]))
      }
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return [...out].sort((a, b) => a - b)
  })
}


/**
 * @param page Playwright page
 * @param part the part occurrence's NAUO id (the path's first segment)
 * @param geometryId the body's express id
 * @return the body's instances in that placement, as global occurrence ids,
 *   read off the batch tables (not through the row resolver)
 */
function bodyInstances(page: Page, part: number, geometryId: number): Promise<number[]> {
  return page.evaluate(([top, geometry]) => {
    const out: number[] = []
    /* eslint-disable @typescript-eslint/no-explicit-any */
    ;(window as any).useStore.getState().viewer.isolator.ifcModel.traverse((obj: any) => {
      if (!obj.isBatchedMesh || !obj.instanceOccurrencePaths) {
        return
      }
      obj.instanceOccurrencePaths.forEach((path: number[] | null, batchId: number) => {
        if (path?.[0] === top && obj.instanceGeometryIds?.[batchId] === geometry) {
          out.push(Number(obj.instanceOccurrenceIds[batchId]))
        }
      })
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return out.sort((a, b) => a - b)
  }, [part, geometryId] as const)
}


/**
 * @param page Playwright page
 * @param instanceId a global occurrence id
 * @return the client point at the centre of that instance's box
 */
async function screenPointOf(page: Page, instanceId: number): Promise<{x: number, y: number}> {
  const point = await page.evaluate((wanted) => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const state = (window as any).useStore.getState()
    const camera = state.viewer.context.getCamera()
    const rect = (document.querySelector('canvas') as HTMLCanvasElement).getBoundingClientRect()
    let out: {x: number, y: number} | null = null
    state.viewer.isolator.ifcModel.traverse((obj: any) => {
      if (out || !obj.isBatchedMesh || !obj.instanceOccurrenceIds) {
        return
      }
      const batchId = Array.from(obj.instanceOccurrenceIds as ArrayLike<number>).indexOf(wanted)
      if (batchId < 0) {
        return
      }
      const box = obj.getBoundingBoxAt(obj.getGeometryIdAt(batchId), obj.boundingBox.clone())
      const matrix = obj.matrixWorld.clone()
      obj.getMatrixAt(batchId, matrix)
      matrix.premultiply(obj.matrixWorld)
      const ndc = box.getCenter(box.min.clone()).applyMatrix4(matrix).project(camera)
      out = {x: rect.left + (((ndc.x + 1) / 2) * rect.width), y: rect.top + (((1 - ndc.y) / 2) * rect.height)}
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return out
  }, instanceId)
  expect(point, 'the chip is on screen').not.toBeNull()
  return point as unknown as {x: number, y: number}
}
