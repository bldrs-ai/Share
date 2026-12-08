import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {captureGlbLogs, resetGlbLogs, waitForGlbLog} from '../../tests/e2e/glbLogs'
import {holdCacheWrite} from '../../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * create-300 L2 (#1917), the edit UI behind `?feature=edit`: the Edit menu's
 * Add box, Duplicate, Delete, Undo and Redo, and the same from the keyboard.
 *
 * The fixture is CutPlanePick's: an exterior wall (express id 1000) in front
 * of an interior box (2000) on the camera's line of sight. That makes a
 * delete checkable by what the user would see: with the wall selected and
 * deleted, a hover at the canvas centre lands on the box behind it, and
 * after an undo on the wall again. The scene's own tables (each element's
 * live instances, read from the batches) say the same, and say what a
 * create or a copy added.
 */
const IFC_MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/edit-pick.ifc'
const WALL = 1000
const BOX = 2000
const CAMERA_HASH = '#c:10.6,1.3,0.25,0.6,1.3,0.25'
const TEST_TIMEOUT_MS = 90_000
const PICK_TIMEOUT_MS = 10_000
const APPROACH_PX = 100


/**
 * @param page
 */
async function openModel(page: Page, features = 'edit') {
  test.setTimeout(TEST_TIMEOUT_MS)
  await homepageSetup(page)
  await setIsReturningUser(page.context())
  await setupVirtualPathIntercept(page, IFC_MODEL, '')
  await page.goto(`${IFC_MODEL}?feature=${features}${CAMERA_HASH}`)
  await waitForModelReady(page)
  await expect(page.getByTestId('control-button-edit')).toBeVisible()
}


/**
 * @param page
 * @return the canvas centre in page coordinates, checked to be over the
 *   canvas rather than a panel
 */
async function canvasCentre(page: Page): Promise<{x: number, y: number}> {
  const point = await page.evaluate(() => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    const x = Math.round(rect.left + (rect.width / 2))
    const y = Math.round(rect.top + (rect.height / 2))
    return {x, y, isCanvas: document.elementFromPoint(x, y) === canvas}
  })
  expect(point.isCanvas, 'the canvas centre is not covered').toBe(true)
  return {x: point.x, y: point.y}
}


/**
 * @param page
 * @return how many live instances each element has in the scene, by element
 *   id, read from the batches' own tables
 */
async function sceneElements(page: Page): Promise<Record<string, number>> {
  return await page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const counts: Record<string, number> = {}
    ;(window as any).store.getState().model.traverse((o: any) => {
      if (!o.isBatchedMesh) {
        return
      }
      // three's own record of which instance ids are in use.
      o._instanceInfo.forEach((info: any, batchId: number) => {
        if (info.active) {
          const parent = o.instanceParents[batchId]
          counts[parent] = (counts[parent] ?? 0) + 1
        }
      })
    })
    return counts
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * @param page
 * @return the store's `selectedElements`, as numbers
 */
async function selectedIds(page: Page): Promise<number[]> {
  return await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ids = (window as any).store.getState().selectedElements ?? []
    return ids.map(Number).sort((a: number, b: number) => a - b)
  })
}


/**
 * @param page
 * @return the parent ids the hover highlight paints now
 */
async function hoveredParents(page: Page): Promise<number[]> {
  return await page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const parents = new Set<number>()
    const store = (window as any).store.getState()
    for (const {mesh, batchIds} of store.viewer?.highlighter?.hoverOverlay?.hover?.resolve?.() ?? []) {
      batchIds.forEach((batchId: number) => parents.add(mesh.instanceParents[batchId]))
    }
    store.model?.traverse?.((o: any) => {
      for (const batchId of o.userData?.batchedHighlight?.preSet ?? []) {
        parents.add(o.instanceParents[batchId])
      }
    })
    return [...parents].sort((a, b) => a - b)
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })
}


/**
 * Hover the point from elsewhere, so it is a fresh pick, and wait for the
 * highlight to name exactly `want`.
 *
 * @param page
 * @param point
 * @param want
 */
async function expectHoverPicks(page: Page, point: {x: number, y: number}, want: number[]) {
  await page.mouse.move(point.x, point.y - APPROACH_PX)
  await page.mouse.move(point.x, point.y, {steps: 5})
  await expect.poll(() => hoveredParents(page), {timeout: PICK_TIMEOUT_MS}).toEqual(want)
}


/**
 * @param page
 * @param point
 * @param want the one element the double-click should select
 */
async function doubleClickSelects(page: Page, point: {x: number, y: number}, want: number) {
  await page.mouse.dblclick(point.x, point.y)
  await expect.poll(() => selectedIds(page), {timeout: PICK_TIMEOUT_MS}).toEqual([want])
}


/**
 * Pick an item of the Edit menu, as a pointer or a finger does.
 *
 * @param page
 * @param item the item's test id
 */
async function editMenu(page: Page, item: string) {
  await page.getByTestId('control-button-edit').click()
  await page.getByTestId(item).click()
  await expect(page.getByTestId('menu-edit')).toBeHidden()
}


describeMobileAndDesktop('Edit: the menu', () => {
  test('deletes the selected element, and undo and redo follow', async ({page}) => {
    await openModel(page)
    const centre = await canvasCentre(page)
    expect(await sceneElements(page)).toEqual({[WALL]: 1, [BOX]: 1})

    await doubleClickSelects(page, centre, WALL)
    await editMenu(page, 'edit-delete')
    expect(await sceneElements(page)).toEqual({[BOX]: 1})
    expect(await selectedIds(page)).toEqual([])
    // What the user sees: the box that was behind the wall.
    await expectHoverPicks(page, centre, [BOX])

    await editMenu(page, 'edit-undo')
    expect(await sceneElements(page)).toEqual({[WALL]: 1, [BOX]: 1})
    await expectHoverPicks(page, centre, [WALL])

    await editMenu(page, 'edit-redo')
    expect(await sceneElements(page)).toEqual({[BOX]: 1})
  })

  test('adds a box and duplicates an element, each selected and undoable', async ({page}) => {
    await openModel(page)
    const centre = await canvasCentre(page)

    await editMenu(page, 'edit-add-box')
    const withBox = await sceneElements(page)
    const [boxId] = Object.keys(withBox).map(Number).filter((id) => id !== WALL && id !== BOX)
    expect(withBox).toEqual({[WALL]: 1, [BOX]: 1, [boxId]: 1})
    expect(await selectedIds(page)).toEqual([boxId])

    await doubleClickSelects(page, centre, WALL)
    await editMenu(page, 'edit-duplicate')
    const withCopy = await sceneElements(page)
    const [copyId] = Object.keys(withCopy).map(Number).filter((id) => ![WALL, BOX, boxId].includes(id))
    expect(withCopy).toEqual({[WALL]: 1, [BOX]: 1, [boxId]: 1, [copyId]: 1})
    expect(await selectedIds(page)).toEqual([copyId])

    await editMenu(page, 'edit-undo')
    expect(await sceneElements(page)).toEqual({[WALL]: 1, [BOX]: 1, [boxId]: 1})
    expect(await selectedIds(page)).toEqual([])
    await editMenu(page, 'edit-undo')
    expect(await sceneElements(page)).toEqual({[WALL]: 1, [BOX]: 1})
  })
})


describeMobileAndDesktop('Edit: the tree and Properties follow the log', ({isMobile}) => {
  test('a created element gets a row and properties; a deleted one loses its row until undo', async ({page}) => {
    await openModel(page)
    const centre = await canvasCentre(page)
    // Selecting the wall opens the tree's path to it, so its row is drawn.
    await doubleClickSelects(page, centre, WALL)
    await editMenu(page, 'edit-add-box')
    const [boxId] = await selectedIds(page)

    await page.getByTestId('control-button-navigation').click()
    const tree = page.getByTestId('NavTreePanel')
    const row = (id: number) => tree.locator(`[data-testid="NavTreeNode"][data-express-id="${id}"]`)
    // On a phone the tree is a bottom sheet over the bottom bar, so the
    // user closes it to reach the Edit menu and opens it again to look. On
    // a desktop it is a side drawer and stays open.
    const editBesideTree = async (item: string) => {
      if (isMobile) {
        await page.getByTestId('control-button-navigation').click()
        await expect(tree).toBeHidden()
      }
      await editMenu(page, item)
      if (isMobile) {
        await page.getByTestId('control-button-navigation').click()
        await expect(tree).toBeVisible()
      }
    }
    await expect(row(WALL)).toBeVisible()
    await expect(row(boxId)).toBeVisible()
    await expect(row(boxId)).toContainText('Box')

    // Delete the wall from its row; the row goes with it, and an undo
    // brings it back.
    await row(WALL).getByTestId('NavTreeNodeLabel').click()
    await expect.poll(() => selectedIds(page)).toEqual([WALL])
    await editBesideTree('edit-delete')
    await expect(row(BOX)).toBeVisible()
    await expect(row(WALL)).toHaveCount(0)
    await editBesideTree('edit-undo')
    await expect(row(WALL)).toBeVisible()

    // With the create undone too the tree is the source's again; a redo
    // gives the box its row back, under the same id.
    await editBesideTree('edit-undo')
    await expect(row(WALL)).toBeVisible()
    await expect(row(boxId)).toHaveCount(0)
    await editBesideTree('edit-redo')
    await expect(row(boxId)).toBeVisible()

    // Properties describes the created element, selected from its row.
    await row(boxId).getByTestId('NavTreeNodeLabel').click()
    await expect.poll(() => selectedIds(page)).toEqual([boxId])
    await page.getByTestId('control-button-properties').click()
    const properties = page.getByTestId('PropertiesPanel')
    await expect(properties).toContainText('Box')
    await expect(properties).toContainText(`${boxId}`)
  })
})


/**
 * create-300 L3 (#1918): the log is saved on the device at every change and
 * replayed over the source when the model is opened again. Both tests read
 * the result off the scene's own tables, and the `[glb]` lines say which
 * kind of load it was replayed over.
 */
describeMobileAndDesktop('Edit: saved edits come back', () => {
  const CACHE_TIMEOUT_MS = 30_000
  const RELOAD_TEST_TIMEOUT_MS = 150_000

  /**
   * Delete the wall and add a box.
   *
   * @param page
   */
  async function deleteWallAndAddBox(page: Page) {
    const centre = await canvasCentre(page)
    await doubleClickSelects(page, centre, WALL)
    await editMenu(page, 'edit-delete')
    await editMenu(page, 'edit-add-box')
    const edited = await sceneElements(page)
    expect(Object.keys(edited)).toHaveLength(2)
    expect(edited[BOX]).toBe(1)
    expect(edited[WALL]).toBeUndefined()
  }

  /**
   * Let the held cache write go (modelSwitch.ts#holdCacheWrite).
   *
   * @param page
   */
  async function releaseCacheWrite(page: Page) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await page.waitForFunction(() => typeof (window as any).__bldrsTestReleaseCacheWrite === 'function')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await page.evaluate(() => (window as any).__bldrsTestReleaseCacheWrite())
  }

  /**
   * @param page
   * @return the scene's elements once the saved edits are back: the box,
   *   and the one created element under whatever id this load gave it
   */
  async function expectEditsBack(page: Page) {
    await waitForModelReady(page)
    await expect(page.getByTestId('control-button-edit')).toBeVisible({timeout: CACHE_TIMEOUT_MS})
    await expect.poll(async () => {
      const elements = await sceneElements(page)
      return {box: elements[BOX], wall: elements[WALL] ?? 0, count: Object.keys(elements).length}
    }).toEqual({box: 1, wall: 0, count: 2})
    // What the user sees where the wall was: the box behind it.
    await expectHoverPicks(page, await canvasCentre(page), [BOX])
  }

  test('on a cache-hit load, and an undo of a restored edit is saved too', async ({page}) => {
    const glbLogs = captureGlbLogs(page)
    await openModel(page, 'edit,glbVerbose')
    test.setTimeout(RELOAD_TEST_TIMEOUT_MS)
    // Edit once the source is cached, so the next load is a hit.
    await waitForGlbLog(glbLogs, 'writer: wrote', CACHE_TIMEOUT_MS)
    await deleteWallAndAddBox(page)
    resetGlbLogs(glbLogs)

    await page.reload()
    await expectEditsBack(page)
    await waitForGlbLog(glbLogs, 'cache HIT', CACHE_TIMEOUT_MS)

    // The restored edits are in the log: undo takes the box away again, and
    // that is what the next load shows.
    await editMenu(page, 'edit-undo')
    expect(await sceneElements(page)).toEqual({[BOX]: 1})
    await page.reload()
    await waitForModelReady(page)
    await expect(page.getByTestId('control-button-edit')).toBeVisible({timeout: CACHE_TIMEOUT_MS})
    await expect.poll(() => sceneElements(page)).toEqual({[BOX]: 1})
  })

  test('on a cache-miss load, which waits to cache the unedited source first', async ({page}) => {
    // Each page load's first cache write is held until the test lets it go.
    // On the first load that makes a user who edits before the browser is
    // idle: the writer then finds an edited model and declines, so the
    // source is not cached and the next load is a miss.
    await holdCacheWrite(page, 1)
    const glbLogs = captureGlbLogs(page)
    await openModel(page, 'edit,glbVerbose')
    test.setTimeout(RELOAD_TEST_TIMEOUT_MS)
    await deleteWallAndAddBox(page)
    await releaseCacheWrite(page)
    await waitForGlbLog(glbLogs, 'model was edited after load', CACHE_TIMEOUT_MS)
    resetGlbLogs(glbLogs)

    // A miss, with saved edits. They stay out, and the model is not
    // editable, until the source's own artifact is written.
    await page.reload()
    await waitForModelReady(page)
    await waitForGlbLog(glbLogs, 'cache MISS', CACHE_TIMEOUT_MS)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await page.waitForFunction(() => typeof (window as any).__bldrsTestReleaseCacheWrite === 'function')
    expect(await sceneElements(page)).toEqual({[WALL]: 1, [BOX]: 1})
    await expect(page.getByTestId('control-button-edit')).toHaveCount(0)

    await releaseCacheWrite(page)
    await waitForGlbLog(glbLogs, 'writer: wrote', CACHE_TIMEOUT_MS)
    await expectEditsBack(page)
    expect(glbLogs.some((line) => line.includes('model was edited after load'))).toBe(false)

    // So the load after it is a hit, with the edits over it.
    resetGlbLogs(glbLogs)
    await page.reload()
    await expectEditsBack(page)
    await waitForGlbLog(glbLogs, 'cache HIT', CACHE_TIMEOUT_MS)
  })
})


test.describe('Edit: the keys', () => {
  test('Delete, undo, redo, copy and paste', async ({page}) => {
    await openModel(page)
    const centre = await canvasCentre(page)
    await doubleClickSelects(page, centre, WALL)

    await page.keyboard.press('Delete')
    await expect.poll(() => sceneElements(page)).toEqual({[BOX]: 1})
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => sceneElements(page)).toEqual({[WALL]: 1, [BOX]: 1})
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect.poll(() => sceneElements(page)).toEqual({[BOX]: 1})
    await page.keyboard.press('ControlOrMeta+z')

    await doubleClickSelects(page, centre, WALL)
    await page.keyboard.press('ControlOrMeta+c')
    await page.keyboard.press('ControlOrMeta+v')
    await expect.poll(async () => Object.keys(await sceneElements(page)).length).toBe(3)
  })
})
