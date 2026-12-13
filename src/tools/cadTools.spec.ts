/* eslint-disable no-magic-numbers */
import {Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../assist/openrouterSse.fixture'
import {openEditChat} from '../tests/e2e/assistChat'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../tests/e2e/models'
import {homepageSetup, setIsReturningUser} from '../tests/e2e/utils'


/**
 * create-320 Tier 2 (#2576): the assistant's `cad.buildPart`, behind
 * `?feature=cad` (tools/cadTools.js). Driven through the dev hook, as
 * editTools.spec.ts drives the edit tools, with the approval the chat's card
 * will give passed in.
 *
 * The whole path runs for real: the part tree is built on SMLib in its
 * worker (the 6 MB wasm loaded beside the bundle), written as STEP, stored
 * like a dropped file and opened through conway's STEP pipeline. So what is
 * read off the scene at the end is conway's reading of SMLib's file, the
 * round trip create-engine.md §"Tier 2: SMLib" asked to see.
 */
const IFC_MODEL = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/edit-pick.ifc'
const LOCAL_STEP_URL = /\/share\/v\/local-only\/[0-9a-f-]+\.step/i
const TEST_TIMEOUT_MS = 120_000
const BUILD_TIMEOUT_MS = 60_000

/** A 60 × 40 × 8 mm plate, two Ø8 holes, its vertical edges rounded r2. */
const BRACKET = {
  op: 'fillet', radius: 2, edges: 'parallelZ',
  child: {op: 'subtract', children: [
    {op: 'box', size: [60, 40, 8]},
    {op: 'cylinder', radius: 4, height: 20, translate: [-20, 0, 0]},
    {op: 'cylinder', radius: 4, height: 20, translate: [20, 0, 0]},
  ]},
}
const BRACKET_SIZE = [60, 40, 8]
const MM_PER_M = 1000
// (60·40 − 2·π·4² − (4 − π)·2²) · 8 mm³: the plate less its two holes and
// what the four r2 rounds take from its corners. The kernel integrates the
// exact surfaces, so it agrees to the decimal.
const BRACKET_VOLUME = 18368.3
// The same with SCRIPT.partEditRadius (5 mm) holes: the chat's edit.
const WIDENED_VOLUME = 8 * ((60 * 40) - (2 * Math.PI * 5 * 5) - ((4 - Math.PI) * 2 * 2))

/* eslint-disable @typescript-eslint/no-explicit-any */
type CallResult = {ok: boolean, content?: any, echo?: string | null, error?: {code: string, message: string}}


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
 * @return the extents of everything drawn in the model, in scene units
 */
function sceneExtents(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const model = (window as any).store.getState().model
    model.updateWorldMatrix(true, true)
    let box: any = null
    model.traverse((o: any) => {
      if (!o.isMesh || !o.geometry) {
        return
      }
      if (o.isBatchedMesh) {
        o.computeBoundingBox()
      } else if (!o.geometry.boundingBox) {
        o.geometry.computeBoundingBox()
      }
      const local = o.isBatchedMesh ? o.boundingBox : o.geometry.boundingBox
      const world = local.clone().applyMatrix4(o.matrixWorld)
      box = box ? box.union(world) : world
    })
    if (!box) {
      return []
    }
    return [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z]
  })
}
/* eslint-enable @typescript-eslint/no-explicit-any */


describeMobileAndDesktop('Assistant part authoring', () => {
  test('cad.buildPart builds a bracket on SMLib and opens it as a STEP model', async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await setupVirtualPathIntercept(page, IFC_MODEL, '')
    await page.goto(`${IFC_MODEL}?feature=assist,cad`)
    await waitForModelReady(page)
    await page.waitForFunction(() => Boolean((window as any).__bldrsAssistTools)) // eslint-disable-line @typescript-eslint/no-explicit-any

    // A model that wasn't built here has no part to read.
    const none = await callTool(page, 'cad.part', {})
    expect(none.content.part).toBeNull()

    // Not without the user's yes, and nothing is opened.
    const unapproved = await callTool(page, 'cad.buildPart', {name: 'Bracket', tree: BRACKET}, false)
    expect(unapproved.error?.code).toBe('rejected')
    await expect(page).not.toHaveURL(LOCAL_STEP_URL)

    // A tree the checks refuse says where, before the kernel loads.
    const bad = await callTool(page, 'cad.buildPart', {name: 'Bad', tree: {op: 'box', size: [1, 1]}})
    expect(bad.error?.code).toBe('invalid_input')
    expect(bad.error?.message).toContain('tree: box needs size')

    // A step the kernel refuses comes back with the kernel's reason.
    const tooRound = await callTool(page, 'cad.buildPart',
      {name: 'Cube', tree: {op: 'fillet', radius: 20, child: {op: 'box', size: [10, 10, 10]}}})
    expect(tooRound.error?.code).toBe('rejected')
    expect(tooRound.error?.message).toContain('the radius is too large')
    await expect(page).not.toHaveURL(LOCAL_STEP_URL)

    const built = await callTool(page, 'cad.buildPart', {name: 'Bracket', tree: BRACKET})
    expect(built.error).toBeUndefined()
    expect(built.ok).toBe(true)
    expect(built.echo).toBe('Built Bracket and opened it as a STEP model')
    expect(built.content.valid).toBe(true)
    expect(built.content.sizeMm).toEqual(BRACKET_SIZE)
    expect(built.content.volumeMm3).toBeCloseTo(BRACKET_VOLUME, 0)
    expect(built.content.editable).toBe(true)

    // The STEP file opens like a dropped one, and conway draws the part at
    // its size: the file says mm, the scene is in metres, and the up-axis
    // may differ, so the extents are compared sorted.
    await expect(page).toHaveURL(LOCAL_STEP_URL, {timeout: BUILD_TIMEOUT_MS})
    await waitForModelReady(page)
    const extents = (await sceneExtents(page)).sort((a, b) => b - a)
    expect(extents).toHaveLength(3)
    BRACKET_SIZE.forEach((mm, i) => expect(extents[i] * MM_PER_M).toBeCloseTo(mm, 3))

    // Its source came with it, in the file's own header: read back from
    // storage, after a reload too, where nothing of the build is left in
    // the page.
    const read = await callTool(page, 'cad.part', {})
    expect(read.content.part).toEqual({name: 'Bracket', tree: BRACKET})
    await page.reload()
    await waitForModelReady(page)
    await page.waitForFunction(() => Boolean((window as any).__bldrsAssistTools)) // eslint-disable-line @typescript-eslint/no-explicit-any
    const reread = await callTool(page, 'cad.part', {})
    expect(reread.content.part).toEqual({name: 'Bracket', tree: BRACKET})
  })

  test('asked in the chat, the build opens the part and the same reply reports it', async ({page}) => {
    // The user's own path: the real chat with MSW's scripted model, which
    // calls cad.buildPart and answers from the size the tool reported. The
    // open switches models, which stops any other turn and shows the new
    // model's chat; this one carries on in the chat it was asked in (codex
    // on #2577), so the question and the answer stay on screen together.
    await openEditChat(page, 'assist,cad')
    test.setTimeout(TEST_TIMEOUT_MS)
    await page.getByRole('textbox', {name: 'Message the assistant'}).fill(SCRIPT.partPrompt)
    await page.keyboard.press('Enter')
    const question = 'Build the part "Bracket" and open it in place of this model?'
    await expect(page.getByRole('group', {name: question})).toBeVisible()
    await expect(page).not.toHaveURL(LOCAL_STEP_URL)
    await page.getByRole('button', {name: 'Approve'}).click()

    await expect(page).toHaveURL(LOCAL_STEP_URL, {timeout: BUILD_TIMEOUT_MS})
    await expect(page.getByText(SCRIPT.partBuiltAnswer(BRACKET_SIZE))).toBeVisible({timeout: BUILD_TIMEOUT_MS})
    await expect(page.getByText(SCRIPT.partPrompt)).toBeVisible()
    await expect(page.getByTestId('BotChat-Action').last()).toContainText('Built Bracket and opened it as a STEP model')
    await expect(page.getByText('Stopped when you switched models')).toHaveCount(0)
    await waitForModelReady(page)
    const extents = (await sceneExtents(page)).sort((a, b) => b - a)
    BRACKET_SIZE.forEach((mm, i) => expect(extents[i] * MM_PER_M).toBeCloseTo(mm, 3))

    // Then changed by asking: the model reads the part back (cad.part, no
    // card: a read), widens its holes and builds again. The volume in the
    // answer is the rebuilt part's, so it is right only if the tree came
    // back whole from the part's own file.
    const firstPartUrl = page.url()
    await page.getByRole('textbox', {name: 'Message the assistant'}).fill(SCRIPT.partEditPrompt)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('group', {name: question})).toBeVisible({timeout: BUILD_TIMEOUT_MS})
    await page.getByRole('button', {name: 'Approve'}).click()
    await expect(page.getByText(SCRIPT.partEditedAnswer(WIDENED_VOLUME))).toBeVisible({timeout: BUILD_TIMEOUT_MS})
    // A new version, in a new file: the first is still in Recents.
    await expect(page).toHaveURL(LOCAL_STEP_URL)
    expect(page.url()).not.toBe(firstPartUrl)
  })
})
