/* eslint-disable no-magic-numbers */
import fs from 'fs'
import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {waitForModelReady} from '../tests/e2e/models'
import {homepageSetup, setIsReturningUser} from '../tests/e2e/utils'


/**
 * `create.fromText` (tools/createTools.js): the assistant writes the text of
 * an IFC or STEP file and the tool opens it as an upload. Driven through the
 * `?feature=assist` dev hook (`window.__bldrsAssistTools`, assistHost.js), the
 * way the agent loop calls it. Asserted on what the user sees: the page moves
 * to a local-only route, the model loads, and its element is a NavTree row.
 *
 * The fixtures are written the way an agent would write them: a STEP block
 * as one manifold solid of planar faces, and an IFC4 wall on a storey.
 */
const START_PATH = '/share/v/p/index.ifc?feature=assist'
const FIXTURES = 'src/tests/fixtures/createFromText'
const LOAD_TIMEOUT_MS = 90_000


/** What `__bldrsAssistTools.call` resolves to (assistHost.js). */
interface CallResult {
  ok: boolean
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  content?: {[key: string]: any}
  echo?: string
  error?: {code: string, message: string, details: Record<string, unknown>}
}

interface AssistWindow {
  __bldrsAssistTools: {call: (name: string, input: unknown) => Promise<CallResult>}
}


describeMobileAndDesktop('Assist create.fromText', () => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await page.goto(START_PATH)
    await waitForModelReady(page)
  })

  for (const {format, file, name, label} of [
    {format: 'obj', file: 'block.obj', name: 'block', label: 'Block'},
    {format: 'step', file: 'block.step', name: 'block', label: 'Block'},
    {format: 'ifc', file: 'wall.ifc', name: 'wall', label: 'Wall 1'},
  ]) {
    test(`opens ${format.toUpperCase()} text as a new model the user can browse`, async ({page}) => {
      test.setTimeout(LOAD_TIMEOUT_MS + 30_000)
      const text = fs.readFileSync(`${FIXTURES}/${file}`, 'utf8')
      const result = await callTool(page, 'create.fromText', {format, text, name})
      expect(result.ok, JSON.stringify(result.error)).toBe(true)
      expect(result.content?.status).toBe('loaded')
      expect(result.content?.file).toBe(`${name}.${format}`)

      // The page moved to the upload, as a drop does, and the model is up.
      expect(new URL(page.url()).pathname).toMatch(new RegExp(`/v/local-only/[^/]+\\.${format}$`))
      await waitForModelReady(page, LOAD_TIMEOUT_MS)
      // And its element is there for the user to find.
      await expectTreeRow(page, label)
    })
  }

  // The deploy preview's report on #2514: text with a header syntax error went
  // down the real load path, and the user got conway's error in a dialog.
  test('sends text that does not parse back to the agent, with no dialog and the model unchanged', async ({page}) => {
    const before = page.url()
    const text = fs.readFileSync(`${FIXTURES}/block.step`, 'utf8').replace('FILE_NAME(\'block.step\'', 'FILE_NAME(block.step')
    const result = await callTool(page, 'create.fromText', {format: 'step', text})
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('load_failed')
    expect(result.error?.message).toMatch(/STEP header syntax error at byte \d+/)
    expect(result.error?.details).toEqual(expect.objectContaining({attempt: 1, retry: true}))
    expect(page.url()).toBe(before)
    await expect(page.getByText(/couldn't read this file/i)).toHaveCount(0)
    await expect(page.getByText(/Load failed/)).toHaveCount(0)
    await expect(page.getByTestId('cadview-dropzone')).toHaveAttribute('data-model-ready', 'true')
  })

  test('refuses text whose schema is the other format, and opens nothing', async ({page}) => {
    const before = page.url()
    const text = fs.readFileSync(`${FIXTURES}/wall.ifc`, 'utf8')
    const result = await callTool(page, 'create.fromText', {format: 'step', text})
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('invalid_input')
    expect(page.url()).toBe(before)
  })
})


/**
 * @param page Playwright page
 * @param name tool name
 * @param input tool input
 * @return the dev hook's result
 */
function callTool(page: Page, name: string, input: unknown): Promise<CallResult> {
  return page.evaluate(([toolName, toolInput]) =>
    (window as unknown as AssistWindow).__bldrsAssistTools.call(toolName as string, toolInput),
  [name, input])
}


/**
 * Open the NavTree and expand rows until `label`'s shows: the generated
 * models are a few levels deep (project / site / building / storey, or a
 * part's wrapper). Retried, because each expansion renders its children a
 * beat after the click.
 *
 * @param page Playwright page
 * @param label the row to reveal
 */
async function expectTreeRow(page: Page, label: string) {
  const panel = page.getByTestId('NavTreePanel')
  if (!await panel.isVisible()) {
    await page.getByTestId('control-button-navigation').click()
  }
  await expect(panel).toBeVisible()
  const row = panel.locator(`[data-node-label="${label}"]`).first()
  await expect(async () => {
    if (!await row.isVisible()) {
      const collapsed = panel.locator('[data-is-expanded="false"]')
      if (await collapsed.count() > 0) {
        await collapsed.first().getByTestId('NavTreeNodeToggle').first().click()
      }
    }
    await expect(row).toBeVisible({timeout: 500})
  }).toPass({timeout: 15_000})
}
