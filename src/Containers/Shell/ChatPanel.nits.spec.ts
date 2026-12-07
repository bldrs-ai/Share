import {Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, setIsReturningUser, visitHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up H (#2501; design/new/interface-shell.md §2.6,
 * §8 "Follow-up H"), the owner's three nits from the #2500 preview:
 *
 * 1. A reply that opens with an element chip labels its saved chat and the
 *    bld chip by the chip's text, not its `[label](ref:…)` markup.
 * 2. The floating chat is as tall as the space between the bars, and the
 *    space above its bubbles is still the model's.
 * 3. A reply's thumbs are in its bubble, shown without a hover, and leave
 *    no gap of their own under it.
 *
 * Replies come from MSW's stand-in for the hosted relay
 * (src/__mocks__/api-handlers-openrouter.ts), as in ChatPanel.spec.ts and
 * the Bot specs; ratings go to MSW's stand-in for the feedback store, as in
 * BotChatFeedback.spec.ts.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 120_000
// The frame's inset from each bar (shellLayout.js BAR_INSET), mirrored, as
// the other Shell specs mirror their constants; and subpixel slack.
const BAR_INSET = 4
const BOX_SLACK = 1
// The empty space above the bubbles must be at least this tall for a point
// in it to mean anything.
const MIN_EMPTY_ABOVE = 40
// How long the message list must hold its offset to count as settled.
const SCROLL_SETTLE_MS = 200


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * @param page
 * @param isMobile
 * @return the chat's frame: the desktop panel, or the phone's sheet
 */
function chatFrame(page: Page, isMobile: boolean) {
  return isMobile ? page.locator('[data-testid="PanelSheet"][data-panel="chat"]') : page.getByTestId('ChatPanel')
}


/**
 * Open the chat from the bld chip and send a message the way the form
 * factor does; wait for the turn to end.
 *
 * @param page
 * @param isMobile
 * @param text
 */
async function ask(page: Page, isMobile: boolean, text: string) {
  if (await chatFrame(page, isMobile).count() === 0) {
    await page.getByTestId('BldChip-Button').click()
  }
  await expect(chatFrame(page, isMobile)).toBeVisible()
  const input = page.getByRole('textbox', {name: 'Message the assistant'})
  const replies = await page.getByTestId('BotChat-Reply').count()
  await input.fill(text)
  if (isMobile) {
    await page.getByTestId('BotChat-SendButton').click()
  } else {
    await input.press('Enter')
  }
  await expect(page.getByTestId('BotChat-Reply')).toHaveCount(replies + 1)
  await expect(page.getByTestId('BotChat-StopButton')).toHaveCount(0)
}


/**
 * Move the pointer off the chat and take focus out of it.
 *
 * @param page
 */
async function leaveTheChat(page: Page) {
  const viewport = page.viewportSize()
  await page.mouse.move((viewport?.width ?? 0) - 1, (viewport?.height ?? 0) / 2)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}


/**
 * @param page
 * @param testId
 * @return the element's box; fails the test when it has none
 */
async function boxOf(page: Page, testId: string) {
  const box = await page.getByTestId(testId).first().boundingBox()
  if (!box) {
    throw new Error(`${testId} has no box`)
  }
  return box
}


describeMobileAndDesktop('ChatPanel follow-up H (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await visitHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
  })


  test('a reply that opens with an element chip is labelled by its text in the Sessions drawer and the chip',
    async ({page}) => {
      await ask(page, ff.isMobile, SCRIPT.mentionFirstPrompt)
      // The reply really does open with the chip.
      const reply = page.getByTestId('BotChat-Reply').last()
      await expect(reply).toHaveText(SCRIPT.mentionFirstSummary)
      await expect(reply.getByTestId('BotChat-RefChip').first()).toHaveText(SCRIPT.mentionedLabel)
      await chatFrame(page, ff.isMobile).getByRole('button', {name: 'Close bld'}).click()
      await expect(chatFrame(page, ff.isMobile)).toHaveCount(0)

      if (!ff.isMobile) {
        // A phone's chip shows only "bld", never a summary.
        const summary = page.getByTestId('BldChip-Summary')
        await expect(summary).toHaveText(SCRIPT.mentionFirstSummary)
        expect(await summary.textContent()).not.toMatch(/\[|\]\(ref:/)
      }

      // Since Follow-up F a session is a row of its project group or
      // Recents; the open one is this chat, labelled live from it.
      await page.getByTestId('TopBar2-Sessions').getByRole('button', {name: 'Sessions'}).click()
      const drawer = page.getByRole('navigation', {name: 'Sessions'})
      await expect(drawer).toBeVisible()
      const row = drawer.getByTestId('SessionsDrawer-Session')
      await expect(row).toHaveCount(1)
      // The row's own label, before any model rows it holds.
      const label = row.getByTestId('SessionsDrawer-RowLabel').first()
      await expect(label).toHaveText(SCRIPT.mentionFirstSummary)
      expect(await label.textContent()).not.toMatch(/\[|\]\(ref:/)
    })


  test('the floating chat spans the height between the bars, and the space above its bubbles is the model\'s',
    async ({page}) => {
      await ask(page, ff.isMobile, 'hello')
      if (ff.isMobile) {
        // A phone's chat is the bld sheet, sized as every panel sheet is;
        // Follow-up H leaves it as it was.
        await expect(page.getByTestId('ChatPanel')).toHaveCount(0)
        await expect(chatFrame(page, true)).toBeVisible()
        return
      }
      await leaveTheChat(page)
      const frame = await boxOf(page, 'ChatPanel')
      const top = await boxOf(page, 'TopBar2')
      const bottom = await boxOf(page, 'BottomBar2')
      const topEdge = top.y + top.height
      // One inset under the top bar, one inset over the bottom bar: the
      // whole space between them, and never over either.
      expect(Math.abs(frame.y - (topEdge + BAR_INSET))).toBeLessThanOrEqual(BOX_SLACK)
      expect(Math.abs((frame.y + frame.height) - (bottom.y - BAR_INSET))).toBeLessThanOrEqual(BOX_SLACK)

      // A short chat sits by the composer; the space above it is the
      // model's: nothing of the chat's is under a point there, and a click
      // on it reaches the canvas.
      const list = await boxOf(page, 'BotChat-Messages')
      const first = await boxOf(page, 'HostedMessage-Bubble')
      expect(first.y - list.y).toBeGreaterThan(MIN_EMPTY_ABOVE)
      const point = {x: first.x + (first.width / 2), y: (list.y + first.y) / 2}
      const hit = await page.evaluate(({x, y}) => {
        const el = document.elementFromPoint(x, y)
        return {isCanvas: el?.tagName === 'CANVAS', isChat: Boolean(el?.closest('[data-testid="ChatPanel"]'))}
      }, point)
      expect(hit).toEqual({isCanvas: true, isChat: false})
      await page.evaluate(() => {
        const w = window as unknown as {__canvasDown: number}
        w.__canvasDown = 0
        document.querySelector('canvas')?.addEventListener('pointerdown', () => {
          w.__canvasDown++
        })
      })
      await page.mouse.click(point.x, point.y)
      expect(await page.evaluate(() => (window as unknown as {__canvasDown: number}).__canvasDown)).toBe(1)
    })


  test('a reply\'s thumbs are inside its bubble, shown without a hover, rate it, and leave the list\'s gap',
    async ({page}) => {
      await ask(page, ff.isMobile, 'hello')
      await ask(page, ff.isMobile, 'and again')
      await leaveTheChat(page)
      // You, bld, You, bld.
      const bubbles = page.getByTestId('HostedMessage-Bubble')
      await expect(bubbles).toHaveCount(4)
      const replyBubble = bubbles.nth(1)
      const thumbs = replyBubble.getByTestId('BotChat-Feedback')
      await expect(thumbs).toBeVisible()
      await expect(thumbs).toHaveCSS('opacity', '1')
      // Both boxes in one read, once the list has stopped scrolling to its
      // newest message: two reads apart can straddle a scroll step.
      const messages = page.getByTestId('BotChat-Messages')
      await expect.poll(async () => {
        const before = await messages.evaluate((el) => el.scrollTop)
        await page.waitForTimeout(SCROLL_SETTLE_MS)
        return before === await messages.evaluate((el) => el.scrollTop)
      }).toBe(true)
      const inside = await replyBubble.evaluate((bubble, slack) => {
        const b = bubble.getBoundingClientRect()
        const t = bubble.querySelector('[data-testid="BotChat-Feedback"]')?.getBoundingClientRect()
        return t !== undefined && t.top >= b.top - slack && t.bottom <= b.bottom + slack &&
          t.left >= b.left - slack && t.right <= b.right + slack
      }, BOX_SLACK)
      expect(inside, 'the thumbs are inside the reply\'s bubble').toBe(true)

      // From a reply with thumbs to the next bubble is the list's gap, as
      // from the user's bubble to the reply.
      const boxes = await bubbles.evaluateAll((els) => els.map((el) => el.getBoundingClientRect())
        .map((r) => ({top: r.top, bottom: r.bottom})))
      const gapBeforeReply = boxes[1].top - boxes[0].bottom
      const gapAfterReply = boxes[2].top - boxes[1].bottom
      expect(gapBeforeReply).toBeGreaterThan(0)
      expect(Math.abs(gapAfterReply - gapBeforeReply)).toBeLessThanOrEqual(BOX_SLACK)

      // A thumb rates the reply: its note opens in the bubble, Send stores it.
      const good = replyBubble.getByRole('button', {name: 'Good reply'})
      await good.click()
      await expect(good).toHaveAttribute('aria-pressed', 'true')
      const note = replyBubble.getByTestId('Feedback-Note')
      await expect(note).toBeVisible()
      await page.getByTestId('Feedback-Send').click()
      await expect(replyBubble.getByText('Thanks for the feedback')).toBeVisible()
      await expect(good).toHaveAttribute('aria-pressed', 'true')
      const records = await page.evaluate(() => Object.values((window as unknown as {
        __mockFeedback?: Record<string, {source: string, rating: string}>}).__mockFeedback ?? {}))
      expect(records).toEqual([expect.objectContaining({source: 'assist_reply', rating: 'up'})])
    })
})
