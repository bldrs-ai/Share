import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../tests/e2e/models'
import {sceneElements} from '../tests/e2e/editScene'
import {homepageSetup, setIsReturningUser} from '../tests/e2e/utils'


/**
 * create-310 (#1919): the assistant's write tools, `edit.*`, behind
 * `?feature=edit` (tools/editTools.js). Driven through the dev hook, as
 * assistTools.spec.ts drives the read tools, with the approval the chat's
 * card will give passed in.
 *
 * What a call did is read off the scene: each element's live instances, from
 * the batches' own tables. The fixture is Edit.spec.ts's, a wall (express
 * id 1000) in front of a box (2000).
 */
const IFC_MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/edit-pick.ifc'
const WALL = 1000
const BOX = 2000
const TEST_TIMEOUT_MS = 90_000
const SETTLE_MS = 300

/* eslint-disable @typescript-eslint/no-explicit-any */
type CallResult = {ok: boolean, content?: any, echo?: string | null, refs?: string[], error?: {code: string}}


/**
 * @param page
 * @param features the `?feature=` value
 */
async function openModel(page: Page, features: string) {
  test.setTimeout(TEST_TIMEOUT_MS)
  await homepageSetup(page)
  await setIsReturningUser(page.context())
  await setupVirtualPathIntercept(page, IFC_MODEL, '')
  await page.goto(`${IFC_MODEL}?feature=${features}`)
  await waitForModelReady(page)
  await page.waitForFunction(() => Boolean((window as any).__bldrsAssistTools))
}


/**
 * @param page
 * @param name tool name
 * @param input tool input
 * @param approve whether the user approves the call
 * @return the dev hook's result
 */
function callTool(page: Page, name: string, input: unknown, approve = true): Promise<CallResult> {
  return page.evaluate(([toolName, toolInput, isApproved]) =>
    (window as any).__bldrsAssistTools.call(toolName, toolInput, {approve: isApproved}),
  [name, input, approve])
}


/**
 * @param page
 * @return the store's `selectedElements`, as numbers
 */
function selectedIds(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    ((window as any).store.getState().selectedElements ?? []).map(Number))
}


/* eslint-enable @typescript-eslint/no-explicit-any */


describeMobileAndDesktop('Assistant edit tools', () => {
  test('delete, move, duplicate and add a box change the scene, and the Edit menu undoes them', async ({page}) => {
    await openModel(page, 'assist,edit')
    await expect(page.getByTestId('control-button-edit')).toBeVisible()
    const source = await sceneElements(page)
    expect(Object.keys(source).map(Number).sort()).toEqual([WALL, BOX])

    // Not without the user's yes.
    const unapproved = await callTool(page, 'edit.delete', {refs: [`e${WALL}`]}, false)
    expect(unapproved.error?.code).toBe('rejected')
    expect(await sceneElements(page)).toEqual(source)

    const deleted = await callTool(page, 'edit.delete', {refs: [`e${WALL}`]})
    expect(deleted.echo).toBe('Deleted 1 element')
    expect(Object.keys(await sceneElements(page)).map(Number)).toEqual([BOX])

    const MOVE = [1, 2, 3]
    expect((await callTool(page, 'edit.move', {refs: [`e${BOX}`], by: MOVE})).ok).toBe(true)
    const moved = await sceneElements(page)
    expect(moved[BOX]).toEqual(source[BOX].map((at) => at.map((n, i) => n + MOVE[i])))

    const copied = await callTool(page, 'edit.duplicate', {refs: [`e${BOX}`], by: [0, 5, 0]})
    expect(copied.refs).toHaveLength(1)
    const withCopy = await sceneElements(page)
    const [copyId] = Object.keys(withCopy).filter((id) => Number(id) !== BOX)
    expect(withCopy[copyId]).toEqual(moved[BOX].map(([x, y, z]) => [x, y + 5, z]))

    // The copy's ref is good for the next call.
    expect((await callTool(page, 'edit.delete', {refs: copied.refs})).ok).toBe(true)
    expect(await sceneElements(page)).toEqual(moved)

    const added = await callTool(page, 'edit.createBox', {size: [1, 1, 2], center: [4, 5, 6], name: 'Plinth'})
    expect(added.echo).toBe('Added Plinth')
    const withBox = await sceneElements(page)
    const [boxId] = Object.keys(withBox).filter((id) => Number(id) !== BOX)
    // The placement is the profile's origin: the centre, half the depth back.
    expect(withBox[boxId]).toEqual([[4, 5, 5]])

    // Each call is one entry of the model's log: five undos give the source.
    for (let i = 0; i < 5; i++) {
      await page.getByTestId('control-button-edit').click()
      await page.getByTestId('edit-undo').click()
    }
    expect(await sceneElements(page)).toEqual(source)
  })

  // #2479's neighbour: a delete clears the selection without a navigation
  // (editActions.js#dropDeadSelection), so the path still names the element,
  // and the edited tree's swap re-runs CadView's location watcher. That must
  // not select the deleted element again from the path.
  test('deleting the selected element leaves nothing selected', async ({page}) => {
    await openModel(page, 'assist,edit')
    expect((await callTool(page, 'view.select', {refs: [`e${WALL}`]})).ok).toBe(true)
    await expect.poll(() => selectedIds(page)).toEqual([WALL])

    expect((await callTool(page, 'edit.delete', {refs: [`e${WALL}`]})).ok).toBe(true)
    await expect.poll(async () => Object.keys(await sceneElements(page)).map(Number)).toEqual([BOX])
    // The re-select, when it happened, came a render or two after the delete.
    await page.evaluate((settleMs) => new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, settleMs))),
    ), SETTLE_MS)
    expect(await selectedIds(page)).toEqual([])
  })

  test('are not offered without the edit flag', async ({page}) => {
    await openModel(page, 'assist')
    const names = await page.evaluate(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__bldrsAssistTools.list().map((tool: {name: string}) => tool.name))
    expect(names).toContain('view.select')
    expect(names.filter((name: string) => name.startsWith('edit.'))).toEqual([])
  })
})
