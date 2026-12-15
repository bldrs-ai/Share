import {Locator, Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {sceneElements} from '../../tests/e2e/editScene'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * Editing in the new shell (create-310; design/new/model-edit.md §6d and
 * §6g "Edit in chat"). Under `?feature=shell2` there is no Edit button: the
 * model's edit context comes from the edit session CadView mounts for both
 * shells (Edit/useModelEditSession.js). Before it, the new shell never had
 * one, and the assistant refused every edit there, saying the model's
 * format was read-only.
 *
 * The model is the hosted STEP logo (`index.step`, tools/models/README.md):
 * seven `Together` leaf occurrences of two reused parts, so the edit has to
 * reach one occurrence and leave the other uses of its part alone.
 *
 * The pencil, on the selection's chip and on the selected row of the path
 * dropdown's tree, opens the chat with `Edit <mention>: ` ready to finish.
 * The reply comes from MSW's stand-in for the hosted relay, as in the other
 * chat specs, so the edit itself goes through the assistant's own tool,
 * `edit.move`, by the dev hook with the user's approval passed in
 * (tools/assistHost.js), as editTools.spec.ts drives it.
 *
 * Every test checks the new shell is mounted first, so none passes on a
 * build where the flag does nothing.
 */
const STEP_PATH = '/share/v/p/index.step'
const FEATURES = '?feature=shell2,assist,edit'
const LEAF = 'Together'
const TEST_TIMEOUT_MS = 120_000
// A mention of one occurrence, as the composer's text holds it.
const EDIT_TEMPLATE = new RegExp(`^Edit \\[${LEAF}\\]\\(ref:(o[\\d.]+)\\): $`)

/* eslint-disable @typescript-eslint/no-explicit-any */
type CallResult = {ok: boolean, content?: any, refs?: string[], error?: {code: string, message: string}}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * @param page
 * @param name tool name
 * @param input tool input
 * @return the dev hook's result, the user's approval given
 */
function callTool(page: Page, name: string, input: unknown): Promise<CallResult> {
  return page.evaluate(([toolName, toolInput]) =>
    (window as any).__bldrsAssistTools.call(toolName, toolInput, {approve: true}),
  [name, input])
}


/**
 * Select the first `Together` occurrence, as the assistant's chips do.
 *
 * @param page
 * @return its `o` ref
 */
async function selectLeaf(page: Page): Promise<string> {
  const found = await callTool(page, 'model.query', {name: LEAF})
  expect(found.ok).toBe(true)
  const ref = (found.refs ?? []).find((r) => r.startsWith('o'))
  expect(ref).toBeDefined()
  expect((await callTool(page, 'view.select', {refs: [ref]})).ok).toBe(true)
  return ref as string
}


/**
 * @param page
 * @return the chat's message input
 */
function chatInput(page: Page): Locator {
  return page.getByRole('textbox', {name: 'Message the assistant'})
}


/**
 * @param page
 * @return the composer's message text (MentionInput's `value`)
 */
function composerValue(page: Page): Promise<string> {
  return chatInput(page).evaluate((el) => (el as unknown as {value: string}).value)
}


/**
 * @param page
 * @return every live instance's world translation, one string each, sorted
 */
async function positions(page: Page): Promise<string[]> {
  return Object.values(await sceneElements(page)).flat().map((at) => at.join(',')).sort()
}


/* eslint-enable @typescript-eslint/no-explicit-any */


describeMobileAndDesktop('Edit in the new shell (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await page.goto(`${STEP_PATH}${FEATURES}`)
    await waitForModelReady(page)
    await expectShell2(page)
    await page.waitForFunction(() => Boolean((window as any).__bldrsAssistTools)) // eslint-disable-line @typescript-eslint/no-explicit-any
  })


  test('the selection chip\'s pencil starts an edit in the chat, and the assistant\'s move moves one occurrence',
    async ({page}) => {
      // No pencil without a selection.
      await expect(page.getByTestId('SelectionChip-Edit')).toHaveCount(0)
      const ref = await selectLeaf(page)
      const pencil = page.getByTestId('SelectionChip-Edit')
      await expect(pencil).toBeVisible()
      await pencil.click()

      await expect(chatInput(page)).toBeVisible()
      await expect.poll(() => composerValue(page)).toMatch(EDIT_TEMPLATE)
      expect((await composerValue(page)).match(EDIT_TEMPLATE)?.[1]).toBe(ref)
      // The caret is after the template: what is typed finishes it.
      await chatInput(page).pressSequentially('move it up by 10')
      expect(await composerValue(page)).toBe(`Edit [${LEAF}](ref:${ref}): move it up by 10`)
      if (ff.isMobile) {
        await page.getByTestId('BotChat-SendButton').click()
      } else {
        await chatInput(page).press('Enter')
      }
      const bubble = page.locator('[data-testid="HostedMessage"][data-author="user"]').last()
      await expect(bubble.getByTestId('BotChat-RefChip')).toHaveText(LEAF)
      await expect(page.getByTestId('BotChat-Reply').last()).toContainText(SCRIPT.fallback)

      // The edit the assistant would make: refused before this fix
      // ("format is not editable"), now one occurrence moves.
      const before = await positions(page)
      const DY = 10
      const moved = await callTool(page, 'edit.move', {refs: [ref], by: [0, DY, 0]})
      expect(moved.error?.message ?? null).toBeNull()
      expect(moved.ok).toBe(true)
      const after = await positions(page)
      const gone = before.filter((at) => !after.includes(at))
      const added = after.filter((at) => !before.includes(at))
      expect(gone).toHaveLength(1)
      expect(added).toHaveLength(1)
      const [x, y, z] = gone[0].split(',').map(Number)
      const [x2, y2, z2] = added[0].split(',').map(Number)
      expect([x2 - x, y2 - y, z2 - z].map((n) => Math.round(n))).toEqual([0, DY, 0])
    })


  test('the selected row of the path dropdown\'s tree has the pencil too', async ({page}) => {
    await selectLeaf(page)
    // The tree, from the top bar's element crumb (PathDropdownTree.spec.ts).
    await page.getByTestId('TopBar2-PathButton-element').click()
    const dropdown = page.getByTestId('PathDropdown')
    await expect(dropdown).toBeVisible()
    // A desktop's crumb opens it as a list (PathDropdownTree.spec.ts).
    if (!ff.isMobile) {
      await dropdown.getByTestId('PathDropdown-ShowTree').click()
    }
    const row = dropdown.locator('[data-testid="NavTreeNode"][data-is-selected="true"]').first()
    await expect(row).toBeVisible()
    await expect(row).toHaveAttribute('data-node-label', LEAF)
    // Only on the selected row.
    await expect(dropdown.getByTestId('NavTreeNodeEdit')).toHaveCount(1)
    await row.getByTestId('NavTreeNodeEdit').click()
    await expect(chatInput(page)).toBeVisible()
    await expect.poll(() => composerValue(page)).toMatch(EDIT_TEMPLATE)
  })
})
