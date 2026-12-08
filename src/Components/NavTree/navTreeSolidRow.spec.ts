import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * Share#2544: a STEP part's body rows ("Solid 1 of 3" …, the engine's
 * ephemeral solid nodes) select that body, in the scene too, from either
 * tree, from a scene pick and from the link opened cold
 * (design/new/step-occurrence-selection.md §"When a body's path drifts").
 *
 * The fixture, `multibodyBoard.step`, is a board with a chip (U1) and a
 * three-body header placed twice (J1, J2). Its header binds its bodies so
 * that their geometry paths carry a segment the tree rows don't
 * ([J1, relationship, body] against the row's [J1, body]). A body row's own
 * key then matched no geometry: the row click set the crumb and lit nothing,
 * and took the part's highlight away, while the part's row lit every body.
 *
 * What the scene shows is read from the batch tables directly
 * (`instancesOfBody`), not through the viewer's resolver under test, and
 * from the highlight's painted set.
 */

const MODEL = '/share/v/gh/bldrs-ai/test-models/main/step/multibodyBoard.step'
const SHELL2 = '?feature=shell2'
// The fixture's ids (stable: the file is generated and checked in).
const ROOT_ID = 676
const J1 = 688
const BODY_2 = 485
const BODY_ROW = `${J1}/${BODY_2}`
const READY_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = 180_000


describeMobileAndDesktop('STEP body rows select their body (#2544)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await setupVirtualPathIntercept(page, MODEL, '')
  })


  test('in the path dropdown\'s tree (shell2), from the link cold, and the part\'s row after', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await openLinkCold(page, `${MODEL}/${ROOT_ID}/${J1}${SHELL2}`)
    await waitForModelReady(page, READY_TIMEOUT_MS)
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
    const part = await instancesOfPart(page, J1)
    expect(part, 'the header occurrence has its three bodies').toHaveLength(3)
    await expectScene(page, part)

    const body = await instancesOfBody(page, J1, BODY_2)
    expect(body, 'the body has one instance in J1').toHaveLength(1)
    const dropdown = await openTree(page)
    await dropdown.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${BODY_ROW}"]`)
      .getByTestId('NavTreeNodeLabel').click()
    await expect(dropdown).toHaveCount(0)
    await expect(page.getByTestId('TopBar2-PathButton-element')).toContainText('Solid 2 of 3')
    await expectBodySelected(page, body)
    expect(new URL(page.url()).pathname).toBe(`${MODEL}/${ROOT_ID}/${J1}/${BODY_2}`)

    // The link the click wrote, opened cold: the same body.
    await openLinkCold(page, page.url())
    await waitForModelReady(page, READY_TIMEOUT_MS)
    await expectBodySelected(page, body)

    // The part's row again lights the whole part.
    const again = await openTree(page)
    const partRow = again.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${J1}"]`)
    if (await partRow.count() === 0) {
      await again.getByTestId('PathDropdown-Up').click()
    }
    await partRow.getByTestId('NavTreeNodeLabel').click()
    await expectScene(page, part)
  })


  // The owner's check of the fix: a connector isolated, one of its pins
  // picked, and the link pasted into a new tab showed the connector with no
  // pin selected. The isolation is applied after the selection when a link
  // opens, and it dropped the selection's paint as if the pin were what was
  // isolated (IfcIsolator#_selectionCoversIsolated_).
  test('a body picked inside its isolated part is still selected from the link cold', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await openLinkCold(page, `${MODEL}/${ROOT_ID}/${J1}${SHELL2}`)
    await waitForModelReady(page, READY_TIMEOUT_MS)
    const part = await instancesOfPart(page, J1)
    const body = await instancesOfBody(page, J1, BODY_2)
    await expectScene(page, part)

    await page.getByTestId('SelectionChip-Button').click()
    await page.getByRole('menu', {name: 'The selection'}).getByRole('menuitemcheckbox', {name: /Isolate/}).click()
    await page.keyboard.press('Escape')
    // Isolated, the part shows its own colours: the selection is unpainted.
    await expect.poll(() => paintedInstances(page)).toBe(0)

    const point = await screenPointOf(page, body[0])
    if (ff.isMobile) {
      await page.touchscreen.tap(point.x, point.y)
      await page.touchscreen.tap(point.x, point.y)
    } else {
      await page.mouse.dblclick(point.x, point.y)
    }
    await expectBodySelected(page, body)
    expect(new URL(page.url()).hash).toContain(`iso=o${J1}`)

    // The link, cold: the part still isolated, and the body selected in it.
    await openLinkCold(page, page.url())
    await waitForModelReady(page, READY_TIMEOUT_MS)
    await expect.poll(() => page.evaluate(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      Boolean((window as any).useStore.getState().isTempIsolationModeOn))).toBe(true)
    await expectBodySelected(page, body)
  })


  test('in the old shell\'s NavTree, and a pick of the body agrees with its row', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await openLinkCold(page, `${MODEL}/${ROOT_ID}/${J1}`)
    await waitForModelReady(page, READY_TIMEOUT_MS)
    const body = await instancesOfBody(page, J1, BODY_2)
    await page.getByTestId('control-button-navigation').click()
    const panel = page.getByTestId('NavTreePanel')
    const row = panel.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${BODY_ROW}"]`)
    await expect(row).toBeVisible()
    await row.getByTestId('NavTreeNodeLabel').click()
    await expectBodySelected(page, body)
    await expect(row).toHaveAttribute('data-is-selected', 'true')

    // A pick of the same body, from the part's selection: the geometry's path
    // is trimmed to the part and the body found below it, and the selection
    // carries the row's path, so the row highlights and the link is the row's.
    await panel.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${J1}"]`)
      .getByTestId('NavTreeNodeLabel').click()
    await expectScene(page, await instancesOfPart(page, J1))
    // On a phone the Nav drawer covers the lower canvas, where the board
    // sits, so a tap there would land on the drawer: close it for the pick
    // and open it again to read the row.
    if (ff.isMobile) {
      await page.getByTestId('control-button-navigation').click()
      await expect(panel).toBeHidden()
    }
    const point = await screenPointOf(page, body[0])
    if (ff.isMobile) {
      await page.touchscreen.tap(point.x, point.y)
      await page.touchscreen.tap(point.x, point.y)
    } else {
      await page.mouse.dblclick(point.x, point.y)
    }
    await expectBodySelected(page, body)
    expect(new URL(page.url()).pathname).toBe(`${MODEL}/${ROOT_ID}/${J1}/${BODY_2}`)
    if (ff.isMobile) {
      await page.getByTestId('control-button-navigation').click()
    }
    await expect(row).toHaveAttribute('data-is-selected', 'true')
  })
})


/**
 * Open the path dropdown from the element's crumb, in tree mode.
 *
 * @param page Playwright page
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
 * The selection is the body: its row's occurrence and solid in the store,
 * its instance selected and painted, and nothing else.
 *
 * @param page Playwright page
 * @param body the body's instances, from the batch tables
 */
async function expectBodySelected(page: Page, body: number[]) {
  await expect.poll(() => page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = (window as any).useStore.getState()
    return {path: state.selectedOccurrencePath, solid: state.selectedSolidExpressId}
  })).toEqual({path: [J1, BODY_2], solid: BODY_2})
  await expectScene(page, body)
}


/**
 * @param page Playwright page
 * @param instances what must be selected and painted, and nothing else
 */
async function expectScene(page: Page, instances: number[]) {
  await expect.poll(() => page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [...((window as any).useStore.getState().selectedInstanceIds ?? [])].map(Number).sort((a, b) => a - b)))
    .toEqual([...instances].sort((a, b) => a - b))
  await expect.poll(() => paintedInstances(page)).toBe(instances.length)
}


/**
 * @param page Playwright page
 * @param part the part occurrence's NAUO id
 * @return the instances placed under it, read off the batch tables
 */
function instancesOfPart(page: Page, part: number): Promise<number[]> {
  return instancesWhere(page, part, null)
}


/**
 * @param page Playwright page
 * @param part the part occurrence's NAUO id
 * @param geometryId the body's express id
 * @return the body's instances under that occurrence, read off the batch tables
 */
function instancesOfBody(page: Page, part: number, geometryId: number): Promise<number[]> {
  return instancesWhere(page, part, geometryId)
}


/**
 * @param page Playwright page
 * @param part first segment the instance's path must start with
 * @param geometryId the instance's geometry id, or null for any
 * @return matching instances' global occurrence ids, sorted
 */
function instancesWhere(page: Page, part: number, geometryId: number | null): Promise<number[]> {
  return page.evaluate(([top, geometry]) => {
    const out: number[] = []
    /* eslint-disable @typescript-eslint/no-explicit-any */
    ;(window as any).useStore.getState().viewer.isolator.ifcModel.traverse((obj: any) => {
      if (!obj.isBatchedMesh || !obj.instanceOccurrencePaths) {
        return
      }
      obj.instanceOccurrencePaths.forEach((path: number[] | null, batchId: number) => {
        if (path?.[0] === top && (geometry === null || obj.instanceGeometryIds?.[batchId] === geometry)) {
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
 * @return how many batched instances carry the selection's paint
 */
function paintedInstances(page: Page): Promise<number> {
  return page.evaluate(() => {
    let painted = 0
    /* eslint-disable @typescript-eslint/no-explicit-any */
    ;(window as any).useStore.getState().viewer.isolator.ifcModel.traverse((obj: any) => {
      painted += obj.userData?.batchedHighlight?.selSet?.size ?? 0
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return painted
  })
}


/**
 * The client point at the centre of one instance's box, for a pick through
 * the real canvas handler.
 *
 * @param page Playwright page
 * @param instanceId the instance's global occurrence id
 * @return client coordinates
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
  expect(point, 'the body is on screen').not.toBeNull()
  return point as unknown as {x: number, y: number}
}
