import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * #2555 (design/new/interface-shell.md Follow-up Y): resting the pointer on
 * a row of the path dropdown's tree previews that row's element in the
 * scene, as a hover, the x-ray outline by default; moving off the row takes
 * it off. The selection, the link and Properties don't change. A phone has
 * no hover: its tree previews nothing.
 *
 * What the preview shows is read where the scene's own hover specs read it
 * (hoverLeave.spec.ts): the hover overlay's hover, resolved, and the
 * recolour it falls back to. What it should show is read off the batch
 * tables and the model's tree, not through the resolver under test.
 */

const SHELL2 = '?feature=shell2'
// The home IFC: storey 154 holds the Together 396 (PathDropdownTree.spec.ts).
const IFC_MODEL = '/share/v/p/index.ifc'
const TOGETHER_ID = 396
// Opens with the storey expanded, so the Together's row is in the tree
// (PinnedPanels.spec.ts).
const TOGETHER_PATH = `${IFC_MODEL}/89/112/139/154/${TOGETHER_ID}`
// A board with a chip and a three-body header placed twice (J1, J2); the
// fixture navTreeSolidRow.spec.ts selects body rows on.
const STEP_MODEL = '/share/v/gh/bldrs-ai/test-models/main/step/multibodyBoard.step'
const STEP_ROOT = 676
const J1 = 688
const BODY_2 = 485
// The chip's instance (global occurrence id; hoverLeave.spec.ts).
const CHIP_INSTANCE = 0
const READY_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = 180_000
// Longer than the row delay (rowHoverPreview.js ROW_HOVER_DELAY_MS) plus a
// frame or two, so a preview that would come has come.
const SETTLE_MS = 500


/** What must not change while rows are hovered. */
interface Untouched {
  url: string
  selectedElements: string[]
  selectedInstanceIds: number[]
  selectedOccurrencePath: number[] | null
  crumbs: string[]
}


describeMobileAndDesktop('The path tree previews a hovered row in the scene (#2555)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })

  if (!ff.isMobile) {
    test('an IFC row previews its element as an x-ray outline, and moving off takes it off', async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await openLinkCold(page, `${IFC_MODEL}${SHELL2}`)
      await waitForModelReady(page, READY_TIMEOUT_MS)
      const expected = await instancesOfIfcElement(page, TOGETHER_ID)
      expect(expected.length, 'the Together has geometry').toBeGreaterThan(0)
      await spyOnOutline(page)
      const dropdown = await openTree(page, 'model')
      // Taken with the dropdown open: opening it may write its own hash term.
      const before = await untouched(page)
      const row = dropdown.locator(`[data-testid="NavTreeNode"][data-express-id="${TOGETHER_ID}"]`)
      await row.getByTestId('NavTreeNodeLabel').hover()
      await expect.poll(() => hovered(page)).toEqual(expected)
      expect(await hoverLook(page)).toBe('outline')
      // Drawn as the outline, not declined to the fill.
      await expect.poll(() => outlinesDrawn(page)).toBeGreaterThan(0)
      expect(await untouched(page)).toEqual(before)

      // Off the row, onto the dropdown's field: the preview goes.
      await dropdown.getByTestId('PathDropdown-Field').hover()
      await expect.poll(() => hovered(page)).toEqual([])
      expect(await untouched(page)).toEqual(before)
    })

    test('the pinned tree\'s rows preview too, and a tree gone from under the pointer takes the preview off', async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
      await waitForModelReady(page, READY_TIMEOUT_MS)
      const expected = await instancesOfIfcElement(page, TOGETHER_ID)
      expect(expected.length, 'the Together has geometry').toBeGreaterThan(0)
      await spyOnOutline(page)
      const tree = await pinTree(page)
      const before = await untouched(page)
      const label = tree.locator(`[data-testid="NavTreeNode"][data-express-id="${TOGETHER_ID}"]`)
        .getByTestId('NavTreeNodeLabel')
      await label.hover()
      await expect.poll(() => hovered(page)).toEqual(expected)
      expect(await hoverLook(page)).toBe('outline')
      await expect.poll(() => outlinesDrawn(page)).toBeGreaterThan(0)
      expect(await untouched(page)).toEqual(before)

      // Off the row, onto the panel's header: the preview goes.
      await tree.getByRole('button', {name: 'Minimize Model tree'}).hover()
      await expect.poll(() => hovered(page)).toEqual([])
      expect(await untouched(page)).toEqual(before)

      // Back on the row, then the tree is minimized by the keyboard so the
      // pointer stays where the row was: the preview goes with the row.
      await label.hover()
      await expect.poll(() => hovered(page)).toEqual(expected)
      await tree.getByRole('button', {name: 'Minimize Model tree'}).focus()
      await page.keyboard.press('Enter')
      await expect(tree.getByTestId('PinnedTree')).toBeHidden()
      await expect.poll(() => hovered(page)).toEqual([])
      expect(await untouched(page)).toEqual(before)
    })

    test('a STEP body row previews just that body, its part row the whole part', async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await setupVirtualPathIntercept(page, STEP_MODEL, '')
      await openLinkCold(page, `${STEP_MODEL}/${STEP_ROOT}/${J1}${SHELL2}`)
      await waitForModelReady(page, READY_TIMEOUT_MS)
      const part = await stepInstances(page, J1, null)
      const body = await stepInstances(page, J1, BODY_2)
      expect(part, 'the header occurrence has its three bodies').toHaveLength(3)
      expect(body, 'the body has one instance in J1').toHaveLength(1)
      const dropdown = await openTree(page, 'element')
      const before = await untouched(page)
      const bodyRow = dropdown.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${J1}/${BODY_2}"]`)
      await bodyRow.getByTestId('NavTreeNodeLabel').hover()
      await expect.poll(() => hovered(page)).toEqual(body)
      expect(await untouched(page)).toEqual(before)

      const partRow = dropdown.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${J1}"]`)
      if (await partRow.count() === 0) {
        await dropdown.getByTestId('PathDropdown-Up').click()
      }
      await partRow.getByTestId('NavTreeNodeLabel').hover()
      await expect.poll(() => hovered(page)).toEqual(part)
      expect(await untouched(page)).toEqual(before)

      // Closing the dropdown under a resting pointer takes the preview with it.
      await page.keyboard.press('Escape')
      await expect(dropdown).toHaveCount(0)
      await expect.poll(() => hovered(page)).toEqual([])
      expect((await untouched(page)).selectedInstanceIds).toEqual(before.selectedInstanceIds)
    })

    test('the scene\'s hover takes over from a row\'s preview, which does not come back', async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await setupVirtualPathIntercept(page, STEP_MODEL, '')
      await openLinkCold(page, `${STEP_MODEL}/${STEP_ROOT}/${J1}${SHELL2}`)
      await waitForModelReady(page, READY_TIMEOUT_MS)
      const body = await stepInstances(page, J1, BODY_2)
      const dropdown = await openTree(page, 'element')
      await dropdown.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${J1}/${BODY_2}"]`)
        .getByTestId('NavTreeNodeLabel').hover()
      await expect.poll(() => hovered(page)).toEqual(body)
      const chip = await chipOnCanvas(page)
      expect(body).not.toContain(chip.key)
      await page.mouse.move(chip.x, chip.y, {steps: 4})
      await expect.poll(() => hovered(page)).toEqual([chip.key])
      expect(await hoverLook(page)).toBe('fill')
      await page.waitForTimeout(SETTLE_MS)
      expect(await hovered(page)).toEqual([chip.key])
    })

    test('with rowHoverFill the preview is the scene\'s hover fill', async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await setupVirtualPathIntercept(page, STEP_MODEL, '')
      await openLinkCold(page, `${STEP_MODEL}/${STEP_ROOT}/${J1}?feature=shell2,rowHoverFill`)
      await waitForModelReady(page, READY_TIMEOUT_MS)
      const body = await stepInstances(page, J1, BODY_2)
      await spyOnOutline(page)
      const dropdown = await openTree(page, 'element')
      await dropdown.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${J1}/${BODY_2}"]`)
        .getByTestId('NavTreeNodeLabel').hover()
      await expect.poll(() => hovered(page)).toEqual(body)
      expect(await hoverLook(page)).toBe('fill')
      expect(await outlinesDrawn(page)).toBe(0)
    })
  }

  if (ff.isMobile) {
    test('a phone\'s tree previews nothing and is otherwise unchanged', async ({page}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      await setupVirtualPathIntercept(page, STEP_MODEL, '')
      await openLinkCold(page, `${STEP_MODEL}/${STEP_ROOT}/${J1}${SHELL2}`)
      await waitForModelReady(page, READY_TIMEOUT_MS)
      const dropdown = await openTree(page, 'element')
      const before = await untouched(page)
      const rows = dropdown.locator('[data-testid="NavTreeNode"]')
      const labels = await rows.evaluateAll((all) => all.map((row) => row.getAttribute('data-node-label')))
      expect(labels.length).toBeGreaterThan(0)
      // Even a mouse over a phone's tree (an emulated pointer) previews nothing.
      await dropdown.locator(`[data-testid="NavTreeNode"][data-occurrence-path="${J1}/${BODY_2}"]`)
        .getByTestId('NavTreeNodeLabel').hover()
      await page.waitForTimeout(SETTLE_MS)
      expect(await hovered(page)).toEqual([])
      expect(await rows.evaluateAll((all) => all.map((row) => row.getAttribute('data-node-label'))))
        .toEqual(labels)
      expect(await untouched(page)).toEqual(before)
    })
  }
})


/**
 * Open the path dropdown from a crumb, in tree mode.
 *
 * @param page Playwright page
 * @param crumb 'model' or 'element'
 * @return the dropdown
 */
async function openTree(page: Page, crumb: 'model' | 'element'): Promise<Locator> {
  await page.getByTestId(`TopBar2-PathButton-${crumb}`).click()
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
 * Pin the model tree on the left, as PinnedPanels.spec.ts does.
 *
 * @param page Playwright page
 * @return the pinned tree's panel
 */
async function pinTree(page: Page): Promise<Locator> {
  await page.getByTestId('TopBar2-PathButton-model').click()
  const dropdown = page.getByTestId('PathDropdown')
  await expect(dropdown.getByTestId('PathDropdown-ShowTree')).toHaveAttribute('aria-pressed', 'true')
  await dropdown.getByRole('button', {name: 'Pin Model tree'}).click()
  await expect(dropdown).toHaveCount(0)
  const tree = page.getByRole('region', {name: 'Model tree'})
  await expect(tree).toHaveAttribute('data-pinned', 'true')
  return tree
}


/**
 * @param page Playwright page
 * @return the selection, the link and the crumbs (Properties follows the
 *   selection: its button is drawn only with one, and shows its element)
 */
function untouched(page: Page): Promise<Untouched> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = (window as any).useStore.getState()
    return {
      url: window.location.href,
      selectedElements: [...(state.selectedElements ?? [])].map(String),
      selectedInstanceIds: [...(state.selectedInstanceIds ?? [])].map(Number).sort((a, b) => a - b),
      selectedOccurrencePath: state.selectedOccurrencePath ?? null,
      crumbs: Array.from(document.querySelectorAll('[data-testid^="TopBar2-PathButton-"]'))
        .map((crumb) => crumb.textContent ?? ''),
    }
  })
}


/**
 * @param page Playwright page
 * @return the instances the hover shows, as `batch:batchId` (IFC batches
 *   carry no occurrence ids): the overlay's, or the recolour's it falls
 *   back to
 */
function hovered(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const state = (window as any).useStore.getState()
    const out = new Set<string>()
    for (const {mesh, batchIds} of state.viewer?.highlighter?.hoverOverlay?.hover?.resolve?.() ?? []) {
      batchIds.forEach((batchId: number) => out.add(`${mesh.id}:${batchId}`))
    }
    state.viewer.isolator.ifcModel.traverse((obj: any) => {
      for (const batchId of obj.userData?.batchedHighlight?.preSet ?? []) {
        out.add(`${obj.id}:${batchId}`)
      }
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return [...out].sort()
  })
}


/**
 * @param page Playwright page
 * @return the look the overlay's hover is drawn in, or null for none
 */
function hoverLook(page: Page): Promise<string | null> {
  return page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).useStore.getState().viewer?.highlighter?.hoverOverlay?.hover?.look ?? null)
}


/**
 * Count the outlines the overlay draws (and doesn't decline).
 *
 * @param page Playwright page
 */
async function spyOnOutline(page: Page) {
  await page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const w = window as any
    const overlay = w.useStore.getState().viewer.highlighter.hoverOverlay
    const draw = overlay.drawOutline
    w.__outlinesDrawn = 0
    overlay.drawOutline = (...args: unknown[]) => {
      const isDrawn = draw(...args)
      w.__outlinesDrawn += isDrawn ? 1 : 0
      return isDrawn
    }
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * @param page Playwright page
 * @return outlines drawn since `spyOnOutline`
 */
function outlinesDrawn(page: Page): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.evaluate(() => (window as any).__outlinesDrawn as number)
}


/**
 * @param page Playwright page
 * @param elementId an IFC element's express id
 * @return the instances of it and everything under it in the model's tree,
 *   as `batch:batchId`, read off the batch tables
 */
function instancesOfIfcElement(page: Page, elementId: number): Promise<string[]> {
  return page.evaluate((wanted) => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const state = (window as any).useStore.getState()
    const find = (node: any): any => {
      if (node.expressID === wanted) {
        return node
      }
      for (const child of node.children ?? []) {
        const found = find(child)
        if (found) {
          return found
        }
      }
      return null
    }
    const ids = new Set<number>()
    const collect = (node: any) => {
      ids.add(Number(node.expressID))
      ;(node.children ?? []).forEach(collect)
    }
    collect(find(state.rootElement))
    const out: string[] = []
    state.viewer.isolator.ifcModel.traverse((obj: any) => {
      if (!obj.isBatchedMesh || !obj.instanceParents) {
        return
      }
      obj.instanceParents.forEach((parent: number, batchId: number) => {
        if (ids.has(Number(parent)) && obj._instanceInfo[batchId]?.active) {
          out.push(`${obj.id}:${batchId}`)
        }
      })
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return out.sort()
  }, elementId)
}


/**
 * @param page Playwright page
 * @param part the part occurrence's NAUO id (the path's first segment)
 * @param geometryId the body's express id, or null for every body
 * @return the instances, as `batch:batchId`, read off the batch tables
 */
function stepInstances(page: Page, part: number, geometryId: number | null): Promise<string[]> {
  return page.evaluate(([top, geometry]) => {
    const out: string[] = []
    /* eslint-disable @typescript-eslint/no-explicit-any */
    ;(window as any).useStore.getState().viewer.isolator.ifcModel.traverse((obj: any) => {
      if (!obj.isBatchedMesh || !obj.instanceOccurrencePaths) {
        return
      }
      obj.instanceOccurrencePaths.forEach((path: number[] | null, batchId: number) => {
        if (path?.[0] === top && (geometry === null || obj.instanceGeometryIds?.[batchId] === geometry)) {
          out.push(`${obj.id}:${batchId}`)
        }
      })
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return out.sort()
  }, [part, geometryId] as const)
}


/**
 * @param page Playwright page
 * @return the client point at the centre of the chip's box, checked to be
 *   on the canvas (not under the open dropdown), and its instance as
 *   `batch:batchId`
 */
async function chipOnCanvas(page: Page): Promise<{x: number, y: number, key: string}> {
  const point = await page.evaluate((wanted) => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const state = (window as any).useStore.getState()
    const camera = state.viewer.context.getCamera()
    const canvas = document.querySelector('canvas') as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    let out: {x: number, y: number, key: string, isOnCanvas: boolean} | null = null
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
      const x = rect.left + (((ndc.x + 1) / 2) * rect.width)
      const y = rect.top + (((1 - ndc.y) / 2) * rect.height)
      out = {x, y, key: `${obj.id}:${batchId}`, isOnCanvas: document.elementFromPoint(x, y) === canvas}
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return out
  }, CHIP_INSTANCE)
  expect(point, 'the chip is in the model').not.toBeNull()
  const found = point as unknown as {x: number, y: number, key: string, isOnCanvas: boolean}
  expect(found.isOnCanvas, 'the chip is on the canvas, clear of the dropdown').toBe(true)
  return found
}
