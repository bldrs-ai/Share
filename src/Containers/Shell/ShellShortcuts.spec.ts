import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * Follow-up AI (#2597; story #2464, design/new/interface-shell.md §3.4):
 * under `?feature=shell2` the canvas's shortcuts (app/shortcutKeys.js)
 * still work, and the same keys typed into the chat's input or the path's
 * search box do not act on the view. Each key's effect is read where the
 * user sees it (a tool chip on a desktop, the Vision eye's count on a
 * phone, the selection chip) and in the store the old shell's controls
 * write, so a chip drawn with nothing behind it would fail.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// 'Together' (IfcBuildingElementProxy, 396) in the home model, as
// BottomBar2.spec.ts selects it.
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/154/396`
const TEST_TIMEOUT_MS = 120_000
// The view keys, typed as text: Hide, Unhide all, Isolate, Reveal hidden.
const VIEW_KEYS_AS_TEXT = 'huir'


type ViewState = {selectedCount: number, isIsolated: boolean, hiddenCount: number}


/** @return what the view keys drive, read off the store */
function viewState(page: Page): Promise<ViewState> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (window as any).store.getState()
    return {
      selectedCount: s.selectedElements.length,
      isIsolated: s.isTempIsolationModeOn,
      hiddenCount: Object.values(s.hiddenElements).filter(Boolean).length,
    }
  })
}


/** @return the canvas, focused without a click (a click would pick) */
async function focusCanvas(page: Page): Promise<Locator> {
  const canvas = page.locator('#viewer-container canvas').first()
  await canvas.focus()
  await expect(canvas).toBeFocused()
  return canvas
}


/**
 * Expect the tool `tool` to show as on, or not: its chip on a desktop, the
 * Vision eye's count on a phone (which has no tool chips).
 *
 * @param page
 * @param isMobile
 * @param tool a ToolChips key
 * @param isOn
 */
async function expectTool(page: Page, isMobile: boolean, tool: string, isOn: boolean) {
  if (isMobile) {
    const badge = page.getByTestId('BottomBar2-VisionBadge').locator('.MuiBadge-badge')
    // MUI keeps a zero badge in the DOM, invisible.
    await (isOn ? expect(badge).toHaveText('1') : expect(badge).toHaveClass(/MuiBadge-invisible/))
  } else {
    await expect(page.getByTestId(`ToolChip-${tool}`)).toHaveCount(isOn ? 1 : 0)
  }
}


describeMobileAndDesktop('Canvas shortcuts (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page)
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
    await expect.poll(async () => (await viewState(page)).selectedCount).toBe(1)
  })


  test('H, U, I and Escape on the canvas hide, show, isolate and deselect', async ({page}) => {
    const canvas = await focusCanvas(page)
    await canvas.press('h')
    await expect.poll(async () => (await viewState(page)).hiddenCount).toBe(1)
    await expectTool(page, ff.isMobile, 'hide', true)
    await canvas.press('u')
    await expect.poll(async () => (await viewState(page)).hiddenCount).toBe(0)
    await expectTool(page, ff.isMobile, 'hide', false)

    await canvas.press('i')
    await expect.poll(async () => (await viewState(page)).isIsolated).toBe(true)
    await expectTool(page, ff.isMobile, 'isolate', true)
    await canvas.press('i')
    await expect.poll(async () => (await viewState(page)).isIsolated).toBe(false)
    await expectTool(page, ff.isMobile, 'isolate', false)

    await expect(page.getByTestId('SelectionChip-Button')).toBeVisible()
    await canvas.press('Escape')
    await expect.poll(async () => (await viewState(page)).selectedCount).toBe(0)
    await expect(page.getByTestId('SelectionChip-Button')).toHaveCount(0)
  })


  test('the same keys typed in the chat and the path search leave the view alone', async ({page}) => {
    const before = await viewState(page)

    // The chat's input (the bld chip opens it; a phone's is a sheet).
    await page.getByTestId('BldChip-Button').click()
    const input = page.getByRole('textbox', {name: 'Message the assistant'})
    await input.click()
    await input.pressSequentially(VIEW_KEYS_AS_TEXT)
    await expect(input).toHaveText(VIEW_KEYS_AS_TEXT)
    expect(await viewState(page)).toEqual(before)
    await expectTool(page, ff.isMobile, 'hide', false)
    await expectTool(page, ff.isMobile, 'isolate', false)
    // Escape in the input is the chat's: it closes, and the selection stays.
    await input.press('Escape')
    await expect(input).toHaveCount(0)
    expect(await viewState(page)).toEqual(before)

    // The path's search box.
    await page.getByTestId('TopBar2-PathButton-model').click()
    const dropdown = page.getByTestId('PathDropdown')
    await dropdown.getByTestId('PathDropdown-ShowList').click()
    const field = dropdown.getByRole('combobox')
    await field.pressSequentially(VIEW_KEYS_AS_TEXT)
    await expect(field).toHaveValue(VIEW_KEYS_AS_TEXT)
    expect(await viewState(page)).toEqual(before)
    await expectTool(page, ff.isMobile, 'hide', false)
    await expectTool(page, ff.isMobile, 'isolate', false)
    // Escape may clear the field before it closes the dropdown.
    await expect(async () => {
      await page.keyboard.press('Escape')
      await expect(dropdown).toHaveCount(0, {timeout: 1000})
    }).toPass()
    expect(await viewState(page)).toEqual(before)

    // And the same key on the canvas still acts, so the above is not a
    // page whose shortcuts are off.
    await (await focusCanvas(page)).press('h')
    await expect.poll(async () => (await viewState(page)).hiddenCount).toBe(1)
  })
})
