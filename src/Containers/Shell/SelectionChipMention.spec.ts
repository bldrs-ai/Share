import {Locator, Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up G (#2498; design/new/interface-shell.md §2.3,
 * §2.6, "Follow-up G"): under `?feature=shell2` the bottom bar's selection
 * chip is named after its element and tinted with the scene's selection
 * colour; on a desktop it can be dragged, as a copy, into the chat's
 * composer, where it lands at the insertion point as an uncoloured element
 * chip; "Mention in chat" in its card does the same without a drag (a
 * phone's way). The chip is part of the message: Backspace takes it whole,
 * undo puts it back, and once sent it is the assistant's element chip, which
 * selects its element.
 *
 * Replies come from MSW's stand-in for the hosted relay, as in the other
 * chat specs (ChatPanel.spec.ts): this message gets SCRIPT.fallback.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
// 'Together' (IfcBuildingElementProxy, expressID 396) in the home model, as
// BottomBar2.spec.ts selects it.
const TOGETHER = 'Together'
const TOGETHER_ID = '396'
const TOGETHER_PATH = `/share/v/p/index.ifc/89/112/139/154/${TOGETHER_ID}`
const TEST_TIMEOUT_MS = 120_000
// selectionChipState.js / shellLayout.js SELECTION_WASH_ALPHA, mirrored.
const SELECTION_WASH_ALPHA = 0.25
// A mention in the message text (chatMentions.js): the label, then a ref
// the tools take (`g<GlobalId>` or `e<id>`), never a bare id.
const MENTION_TEXT = new RegExp(`\\[${TOGETHER}\\]\\(ref:[eg][^)\\s]+\\)`)


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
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
 * @return the store's selection
 */
function selectedIds(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [...((window as any).store.getState().selectedElements ?? [])].map(String))
}


/**
 * @param color a computed CSS colour, `rgb(…)` or `rgba(…)`
 * @return its parts, alpha 1 when absent
 */
function parts(color: string): number[] {
  const [r, g, b, a] = (color.match(/[\d.]+/g) ?? []).map(Number)
  return [r, g, b, a ?? 1]
}


/**
 * Send what is typed, as the form factor does.
 *
 * @param page
 * @param isMobile
 */
async function sendTyped(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByTestId('BotChat-SendButton').click()
  } else {
    await chatInput(page).press('Enter')
  }
}


/**
 * The sent message holds the element chip; clearing the selection and
 * clicking that chip selects the element again.
 *
 * @param page
 */
async function sentChipSelects(page: Page) {
  const bubble = page.locator('[data-testid="HostedMessage"][data-author="user"]').last()
  const sent = bubble.getByTestId('BotChat-RefChip')
  await expect(sent).toHaveText(TOGETHER)
  expect(await bubble.innerText()).not.toContain('ref:')
  await expect(page.getByTestId('BotChat-Reply').last()).toContainText(SCRIPT.fallback)
  // Clear the selection, then the chip brings it back.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).store.getState().setSelectedElements([])
  })
  await expect.poll(() => selectedIds(page)).toEqual([])
  await sent.click()
  await expect.poll(() => selectedIds(page)).toEqual([TOGETHER_ID])
}


describeMobileAndDesktop('Selection chip mentions (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
  })


  test('the chip is named after its element, in the scene\'s selection colour', async ({page}) => {
    const chip = page.getByTestId('SelectionChip-Button')
    await expect(chip).toHaveText(TOGETHER)
    await expect(chip).toHaveAttribute('title', `The selection: ${TOGETHER}`)
    // Its card is headed with the same name.
    await chip.click()
    await expect(page.getByTestId('SelectionMenu')).toContainText(TOGETHER)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('SelectionMenu')).toHaveCount(0)

    // The wash is the colour the viewer's selection material holds, read off
    // the scene, at the wash's alpha. Pointer elsewhere, so no hover wash.
    await page.mouse.move(0, 0)
    const sceneHex = await page.evaluate(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).store.getState().viewer.selector.getSelectionMaterial().color.getHexString())
    const scene = (sceneHex.match(/../g) ?? []).map((hex: string) => parseInt(hex, 16))
    expect(scene).toHaveLength(3)
    await expect.poll(async () => parts(await chip.evaluate((el) => getComputedStyle(el).backgroundColor)))
      .toEqual([...scene, SELECTION_WASH_ALPHA])

    // The name doesn't push the eye off the bar.
    const vision = await page.getByTestId('BottomBar2-Vision').boundingBox()
    const viewport = page.viewportSize()
    expect(vision).not.toBeNull()
    expect((vision?.x ?? 0) + (vision?.width ?? 0)).toBeLessThanOrEqual(viewport?.width ?? 0)
  })


  test('the chip goes into the chat as a mention, and the sent mention selects its element', async ({page}) => {
    const chip = page.getByTestId('SelectionChip-Button')
    await expect(chip).toHaveText(TOGETHER)

    if (ff.isMobile) {
      // A phone has no drag: "Mention in chat" in the chip's card opens the
      // chat with the mention at the caret.
      await expect(chip).not.toHaveAttribute('draggable', 'true')
      await chip.tap()
      await page.getByTestId('SelectionMenu-Mention').tap()
      await expect(chatInput(page)).toBeVisible()
      await expect(chatInput(page)).toBeFocused()
      await page.keyboard.type('is it load bearing?')
      await expect.poll(() => composerValue(page)).toMatch(new RegExp(`^${MENTION_TEXT.source} is it load bearing\\?$`))
    } else {
      // Open the chat, type two words, then drop the chip between them.
      await page.getByTestId('BldChip-Button').click()
      await expect(chatInput(page)).toBeFocused()
      await chatInput(page).pressSequentially('before after')
      const gap = await chatInput(page).evaluate((el) => {
        const text = Array.from(el.childNodes).find((node) => node.nodeType === Node.TEXT_NODE) as Text
        const range = document.createRange()
        // The left edge of "after", where the pointer drops.
        range.setStart(text, 'before '.length)
        range.setEnd(text, 'before a'.length)
        const rect = range.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        return {x: rect.left - box.left + 1, y: rect.top - box.top + (rect.height / 2)}
      })
      await chip.dragTo(chatInput(page), {targetPosition: gap})
      await expect.poll(() => composerValue(page)).toMatch(new RegExp(`^before ${MENTION_TEXT.source} after$`))
    }

    // An uncoloured chip in the input, with the same label; the bottom-bar
    // chip is still there and the selection didn't change.
    const inline = chatInput(page).getByTestId('BotChat-MentionChip')
    await expect(inline).toHaveCount(1)
    await expect(inline).toHaveAttribute('data-mention-label', TOGETHER)
    await expect(inline).toContainText(TOGETHER)
    const inlineBg = parts(await inline.evaluate((el) => getComputedStyle(el).backgroundColor))
    expect(inlineBg[3], 'the inline chip has no wash').toBe(0)
    await expect(chip).toHaveText(TOGETHER)
    expect(await selectedIds(page)).toEqual([TOGETHER_ID])

    if (!ff.isMobile) {
      // One unit: Backspace right after it takes the whole chip, and undo
      // puts the same chip back.
      const before = await composerValue(page)
      await inline.evaluate((el) => {
        const range = document.createRange()
        range.setStartAfter(el)
        range.collapse(true)
        const selection = document.getSelection() as Selection
        selection.removeAllRanges()
        selection.addRange(range)
      })
      await page.keyboard.press('Backspace')
      await expect.poll(() => composerValue(page)).toBe('before  after')
      await expect(inline).toHaveCount(0)
      await page.keyboard.press('ControlOrMeta+z')
      await expect.poll(() => composerValue(page)).toBe(before)
    }

    await sendTyped(page, ff.isMobile)
    await expect.poll(() => composerValue(page)).toBe('')
    await sentChipSelects(page)
  })
})
