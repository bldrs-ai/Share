import {Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import {DESKTOP_VIEWPORT, MOBILE_VIEWPORT, describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, openLinkCold, setIsReturningUser, visitHomepageWaitForModel} from '../../tests/e2e/utils'


/**
 * interface-200 slice 7 (#2467; design/new/interface-shell.md §2.3, §2.6,
 * §8 "Slice 7"): under `?feature=shell2`, which implies `assist` (D10), the
 * bottom bar's bld chip and `/` open the chat, which hosts the assistant's
 * BotChat. Replies come from MSW's stand-in for the hosted relay
 * (src/__mocks__/api-handlers-openrouter.ts), as in the Bot specs: any
 * prompt the script doesn't know gets SCRIPT.fallback, and every reply ends
 * with the usage chunk the relay passes through.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const TEST_TIMEOUT_MS = 120_000
const RELAY_PATH = '/.netlify/functions/ai-chat'
const DRAFT = 'a draft, not sent'
// Where the message list is scrolled to before each change, as a share of
// how far it can scroll: neither its top nor its end. A change of width or
// border reflows the text, and the browser's scroll anchoring then moves the
// offset to keep the same lines in view, so the check after it is a band,
// not the pixel: a remount would land at the end (BotChat scrolls there on
// mount) and a moved element left alone at the top.
const SCROLL_PART_WAY = 0.5
const SCROLL_BAND_LOW = 0.2
const SCROLL_BAND_HIGH = 0.8
const SCROLL_BAND = [SCROLL_BAND_LOW, SCROLL_BAND_HIGH]
// The smallest touch target a phone gets (interface-shell.md §2.4), as
// shellLayout.js's TOUCH_TARGET; mirrored, as the other Shell specs do.
const TOUCH_TARGET = 44
// Enough Markdown replies (a list and a table each) that the list scrolls
// even at a full-scene chat's height.
const TALL_REPLIES = 5
// How far from its end, in px, the list may stop and still count as at its
// end (subpixel heights round).
const SCROLL_END_SLACK = 2
// Where on the full-scene veil to click: its top-left corner, clear of the
// chat drawn in the middle.
const VEIL_CLICK_INSET = 10


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * @param page
 * @return every request the assistant would make (the relay, its model
 *   list, the lazy runtime bundle), as they happen
 */
function watchAssistRequests(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === RELAY_PATH || url.pathname.endsWith('/assist/runtime.js')) {
      seen.push(url.pathname)
    }
  })
  return seen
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
 * @param page
 * @return the chat's message input
 */
function chatInput(page: Page) {
  return page.getByRole('textbox', {name: 'Message the assistant'})
}


/**
 * Send a message the way the form factor does: Enter on a desktop, the
 * Send button on a phone.
 *
 * @param page
 * @param isMobile
 * @param text
 */
async function send(page: Page, isMobile: boolean, text: string) {
  await chatInput(page).fill(text)
  if (isMobile) {
    await page.getByTestId('BotChat-SendButton').click()
  } else {
    await chatInput(page).press('Enter')
  }
}


describeMobileAndDesktop('ChatPanel (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    // A first visit opens About over everything.
    await setIsReturningUser(page.context())
  })


  test('opens without loading the assistant; a reply shows in the chat, its tokens, and its line in the chip', async ({page}) => {
    const assistRequests = watchAssistRequests(page)
    await visitHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const chip = page.getByTestId('BldChip-Button')
    await expect(chip).toBeVisible()
    await expect(page.getByTestId('BldChip-Summary')).toHaveText('Ask bld')

    if (ff.isMobile) {
      // A phone opens it from the chip, a 44px target, with no keyboard up.
      expect((await chip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET)
      await chip.tap()
      await expect(chatFrame(page, true)).toBeVisible()
      await expect(chatInput(page)).not.toBeFocused()
      // The Send button waits for something to send.
      await expect(page.getByTestId('BotChat-SendButton')).toBeDisabled()
    } else {
      // `/` from the page, not a field: the chat opens with its input
      // focused, and the slash isn't typed into it.
      await page.locator('body').press('/')
      await expect(chatFrame(page, false)).toBeVisible()
      await expect(chatInput(page)).toBeFocused()
      await expect(chatInput(page)).toHaveValue('')
      // No Send button on a desktop: Enter sends.
      await expect(page.getByTestId('BotChat-SendButton')).toHaveCount(0)
    }
    await expect(page).toHaveURL(/[#;]bot:/)
    // Open, and nothing of the assistant fetched yet: not the relay, not
    // the runtime bundle. Only a send loads them.
    expect(assistRequests).toEqual([])

    await send(page, ff.isMobile, 'hello')
    await expect(page.getByTestId('BotChat-Reply').last()).toHaveText(SCRIPT.fallback)
    // The send's tokens, as the mocked relay's usage chunk reported them.
    await expect(page.getByTestId('ChatPanel-Tokens')).toHaveText('132 tokens in this chat')
    expect(assistRequests).toContain(RELAY_PATH)

    if (ff.isMobile) {
      await chatFrame(page, true).getByRole('button', {name: 'Close bld'}).tap()
    } else {
      await page.keyboard.press('Escape')
      await expect(chip).toBeFocused()
    }
    await expect(chatFrame(page, ff.isMobile)).toHaveCount(0)
    await expect(page).not.toHaveURL(/[#;]bot:/)
    await expect(page.getByTestId('BldChip-Summary')).toHaveText(SCRIPT.fallback)
  })


  test('a cold #bot: link opens the chat', async ({page}) => {
    await openLinkCold(page, `/share/v/p/index.ifc${SHELL2}#bot:`)
    await expectShell2(page)
    await expect(chatFrame(page, ff.isMobile)).toBeVisible()
    await expect(chatInput(page)).toBeVisible()
  })


  test('a draft and the newest message are there when the chat opens again', async ({page}) => {
    await visitHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const chip = page.getByTestId('BldChip-Button')
    await chip.click()
    await expect(chatFrame(page, ff.isMobile)).toBeVisible()

    // A conversation long enough to scroll, then a draft typed after it.
    for (let i = 0; i < TALL_REPLIES; i++) {
      await send(page, ff.isMobile, SCRIPT.markdownPrompt)
      await expect(page.getByTestId('BotChat-Reply')).toHaveCount(i + 1)
      await expect(page.getByTestId('BotChat-StopButton')).toHaveCount(0)
    }
    await chatInput(page).fill(DRAFT)
    const messages = page.getByTestId('BotChat-Messages')
    expect(await messages.evaluate((el) => el.scrollHeight > el.clientHeight), 'the list overflows').toBe(true)

    if (ff.isMobile) {
      await chatFrame(page, true).getByRole('button', {name: 'Close bld'}).tap()
    } else {
      await chatInput(page).press('Escape')
    }
    await expect(chatFrame(page, ff.isMobile)).toHaveCount(0)
    await chip.click()
    await expect(chatFrame(page, ff.isMobile)).toBeVisible()

    await expect(chatInput(page)).toHaveValue(DRAFT)
    // At its end, not its top. The end marker, not the last reply: a
    // phone's half sheet leaves the list a few lines tall, under the reply.
    await expect(page.getByTestId('BotChat-MessagesEnd')).toBeInViewport()
    await expect.poll(() => messages.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
      .toBeLessThanOrEqual(SCROLL_END_SLACK)
  })


  // Full scene, pin and resize are a desktop's: a phone shows the chat as a
  // sheet.
  if (!ff.isMobile) {
    test('Escape leaves full scene after a click on the veil, where focus is on the page', async ({page}) => {
      await visitHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await page.locator('body').press('/')
      const panel = chatFrame(page, false)
      await panel.getByRole('button', {name: 'Full scene'}).click()
      await expect(panel).toHaveAttribute('data-full-scene', 'true')
      // The veil's corner, beside the chat in the middle.
      await page.getByTestId('ChatPanel-Veil').click({position: {x: VEIL_CLICK_INSET, y: VEIL_CLICK_INSET}})
      expect(await page.evaluate(() => document.activeElement === document.body), 'focus on body').toBe(true)
      await page.keyboard.press('Escape')
      await expect(panel).toHaveAttribute('data-full-scene', 'false')
      await expect(panel).toBeVisible()
    })


    test('a typed / stays text in the path search and the chat; Escape leaves full scene, then closes', async ({page}) => {
      await visitHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)

      // The path dropdown's search field takes a slash as text.
      await page.getByTestId('TopBar2-PathButton').click()
      const search = page.getByTestId('PathDropdown').getByRole('combobox')
      await expect(search).toBeFocused()
      await search.press('/')
      await expect(search).toHaveValue('/')
      await expect(chatFrame(page, false)).toHaveCount(0)
      await page.getByTestId('PathDropdown-Close').click()
      await expect(page.getByTestId('PathDropdown')).toHaveCount(0)

      // So does the chat's own input.
      await page.locator('body').press('/')
      await expect(chatInput(page)).toBeFocused()
      await chatInput(page).pressSequentially('a/b')
      await expect(chatInput(page)).toHaveValue('a/b')

      // Full scene: a veil over the model, with its opacity slider.
      const panel = chatFrame(page, false)
      await panel.getByRole('button', {name: 'Full scene'}).click()
      await expect(panel).toHaveAttribute('data-full-scene', 'true')
      await expect(page.getByTestId('ChatPanel-Veil')).toBeVisible()
      await expect(panel.getByRole('slider', {name: 'Veil opacity'})).toBeVisible()

      // One Escape leaves full scene; the next closes the chat.
      await chatInput(page).press('Escape')
      await expect(panel).toHaveAttribute('data-full-scene', 'false')
      await expect(page.getByTestId('ChatPanel-Veil')).toHaveCount(0)
      await chatInput(page).press('Escape')
      await expect(panel).toHaveCount(0)
    })


    test('pin, minimize, full scene, a resize and a phone-width window keep the draft, scroll and a reply in flight', async ({page}) => {
      await visitHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await page.locator('body').press('/')
      const panel = chatFrame(page, false)
      await expect(panel).toBeVisible()

      // A list tall enough to scroll at every size below.
      for (let i = 0; i < TALL_REPLIES; i++) {
        await send(page, false, SCRIPT.markdownPrompt)
        await expect(page.getByTestId('BotChat-Reply')).toHaveCount(i + 1)
        await expect(page.getByTestId('BotChat-SendButton')).toHaveCount(0)
        await expect(page.getByTestId('BotChat-StopButton')).toHaveCount(0)
      }
      // A slow reply in flight, and a draft typed meanwhile.
      await send(page, false, SCRIPT.longPrompt)
      await expect(page.getByTestId('BotChat-StopButton')).toBeVisible()
      await chatInput(page).fill(DRAFT)
      // The same element afterwards, not a new one with the same value.
      await chatInput(page).evaluate((el) => el.setAttribute('data-e2e-mark', 'kept'))
      const messages = page.getByTestId('BotChat-Messages')
      const setScroll = () => messages.evaluate((el, share) => {
        el.scrollTop = share * (el.scrollHeight - el.clientHeight)
        el.dispatchEvent(new Event('scroll'))
      }, SCROLL_PART_WAY)
      // The offset as a share of how far the list can scroll.
      const scrollShare = () => messages.evaluate((el) => el.scrollTop / (el.scrollHeight - el.clientHeight))
      const replyLength = () => page.getByTestId('BotChat-Reply').last().evaluate((el) => el.textContent?.length ?? 0)

      // Pin and unpin, minimize and restore, full scene on and off, a
      // keyboard resize, and a window crossing to a phone's width and back.
      const steps: Array<[string, () => Promise<void>]> = [
        ['pin', () => panel.getByRole('button', {name: 'Pin bld'}).click()],
        ['unpin', () => panel.getByRole('button', {name: 'Unpin bld'}).click()],
        ['minimize', () => panel.getByRole('button', {name: 'Minimize bld'}).click()],
        ['restore', () => panel.getByRole('button', {name: 'Restore bld'}).click()],
        ['full scene', () => panel.getByRole('button', {name: 'Full scene'}).click()],
        ['leave full scene', () => panel.getByRole('button', {name: 'Leave full scene'}).click()],
        ['resize', () => page.getByTestId('ResizeHandle-bld').press('ArrowLeft')],
        ['to a phone', async () => {
          await page.setViewportSize(MOBILE_VIEWPORT)
          await expect(chatFrame(page, true)).toBeVisible()
        }],
        ['back to a desktop', async () => {
          await page.setViewportSize(DESKTOP_VIEWPORT)
          await expect(panel).toBeVisible()
        }],
      ]
      for (const [name, step] of steps) {
        // The streaming reply moves the list to its end as it grows; set
        // the offset again before each step, once the reply has stopped.
        if (await page.getByTestId('BotChat-StopButton').count() === 0) {
          await setScroll()
        }
        const before = await replyLength()
        await step()
        // By CSS, not role: minimized, the input is hidden but still there.
        const input = page.locator('input[aria-label="Message the assistant"]')
        await expect(input, `the draft after ${name}`).toHaveValue(DRAFT)
        await expect(input, `the input element after ${name}`).toHaveAttribute('data-e2e-mark', 'kept')
        if (name === 'minimize') {
          // Hidden: nothing to scroll or see until it is restored.
          await expect(input).toBeHidden()
        } else if (await page.getByTestId('BotChat-StopButton').count() > 0) {
          // Still streaming into the same bubble.
          await expect.poll(replyLength, {message: `the reply grows after ${name}`}).toBeGreaterThan(before)
        } else {
          const share = await scrollShare()
          expect(share, `the scroll after ${name}`).toBeGreaterThan(SCROLL_BAND[0])
          expect(share, `the scroll after ${name}`).toBeLessThan(SCROLL_BAND[1])
        }
        if (name === 'pin') {
          // Stop the reply after the first change, so the rest check the scroll.
          await page.getByTestId('BotChat-StopButton').click()
          await expect(page.getByTestId('BotChat-StopButton')).toHaveCount(0)
        }
      }
    })
  }
})
