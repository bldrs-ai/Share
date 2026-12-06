import {Page, expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import type {MockAiRelay} from '../../__mocks__/api-handlers-openrouter'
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
// Where on the full-scene veil to click: near its left edge, half way
// down, in the empty message list that spans the scene (Follow-up D), which
// takes no pointer of its own.
const VEIL_CLICK_INSET = 10
const VEIL_CLICK_HEIGHT_SHARE = 0.5
// The chat's floor in full scene (shellLayout.js CHAT_FULL_SCENE_MIN_WIDTH)
// is far below this; a full-scene composer spans the scene less a few small
// insets (the column's and BotChat's own), well under this many px.
const FULL_SCENE_INSET_SLACK = 40
// A wheel step over a bubble, in px.
const WHEEL_STEP = 200


// The relay's figures for the used-up state (micro-USD, as on the wire; the
// user is shown only a share), as CreditsMeter.spec.ts steers them.
const RELAY_LIMIT = 20000
// The tallest the bottom bar is on a desktop (shellLayout.js
// BOTTOM_BAR_HEIGHT_DESKTOP), mirrored.
const BOTTOM_BAR_DESKTOP = 36
// The mocks' meter track in the chip: 44x4 (shellLayout.js BLD_METER_TRACK_*).
const METER_TRACK = {width: 44, height: 4}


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


/**
 * @param page
 * @return the opacity the floating chat's header is drawn at, settled
 */
function headerOpacity(page: Page) {
  return page.getByTestId('ChatPanel-HeaderGroup')
}


/**
 * Move the pointer off the chat and take focus out of it, onto the page,
 * as a user who has finished with it does.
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
 * @return what is under a point in the chat's message list left of a user
 *   bubble in view, half way down it: inside the chat's frame, or not
 */
async function isFrameAtGapBesideBubble(page: Page): Promise<boolean> {
  const point = await page.getByTestId('BotChat-Messages').evaluate((list) => {
    const view = list.getBoundingClientRect()
    const mine = Array.from(list.querySelectorAll('[data-author="user"] [data-testid="HostedMessage-Bubble"]'))
      .map((el) => el.getBoundingClientRect())
      .find((box) => box.top >= view.top && box.bottom <= view.bottom && box.left - view.left > 1)
    return mine ? {x: (view.left + mine.left) / 2, y: mine.top + (mine.height / 2)} : null
  })
  if (!point) {
    throw new Error('no user bubble in view to look beside')
  }
  return page.evaluate(({x, y}) => {
    const hit = document.elementFromPoint(x, y)
    // A point that isn't over the list at all would prove nothing.
    if (!hit) {
      throw new Error('nothing under the point')
    }
    return Boolean(hit.closest('[data-testid="ChatPanel"]'))
  }, point)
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
    // Before any reply: the / key cap alone on a desktop, the bld mark and
    // name on a phone (Follow-up A, the mocks' parts).
    await expect(chip).toHaveText(ff.isMobile ? 'bld' : '/')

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
      // No Send button on a desktop while the input is empty: Enter sends.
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
    if (ff.isMobile) {
      await expect(chip).toHaveText('bld')
    } else {
      await expect(page.getByTestId('BldChip-Summary')).toHaveText(SCRIPT.fallback)
    }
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
      // The veil beside the bubbles: the list across it takes no pointer.
      const veil = page.getByTestId('ChatPanel-Veil')
      const veilBox = await veil.boundingBox()
      await veil.click({position: {x: VEIL_CLICK_INSET, y: (veilBox?.height ?? 0) * VEIL_CLICK_HEIGHT_SHARE}})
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
      await expect(panel.getByRole('slider', {name: 'Opacity'})).toBeVisible()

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


  // Follow-up D (#2493): the frame. A phone's chat is the bld sheet, not
  // floating: framed, with no opacity control.
  if (ff.isMobile) {
    test('a phone\'s chat is the framed bld sheet, with no opacity control', async ({page}) => {
      await visitHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await page.getByTestId('BldChip-Button').tap()
      const sheet = chatFrame(page, true)
      await expect(sheet).toBeVisible()
      await expect(sheet.getByTestId('PanelHeader-chat')).toBeVisible()
      await expect(sheet).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(page.getByRole('switch', {name: 'Opacity on'})).toHaveCount(0)
      await expect(page.getByRole('slider', {name: 'Opacity'})).toHaveCount(0)
      await expect(page.getByTestId('ChatPanel')).toHaveCount(0)
    })
  } else {
    test('floating is frameless: header on hover or focus, model between bubbles, backing by switch; pinned is framed', async ({page}) => {
      await visitHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await page.locator('body').press('/')
      const panel = chatFrame(page, false)
      await expect(panel).toBeVisible()
      for (let i = 0; i < TALL_REPLIES; i++) {
        await send(page, false, SCRIPT.markdownPrompt)
        await expect(page.getByTestId('BotChat-Reply')).toHaveCount(i + 1)
        await expect(page.getByTestId('BotChat-StopButton')).toHaveCount(0)
      }
      // Focus is in the input: the header is drawn.
      await expect(headerOpacity(page)).toHaveCSS('opacity', '1')

      // Left alone: no panel behind it, no header, and a point between the
      // bubbles is the model's.
      await leaveTheChat(page)
      await expect(headerOpacity(page)).toHaveCSS('opacity', '0')
      await expect(page.getByTestId('ChatPanel-Glass')).toHaveCSS('opacity', '0')
      await expect(panel).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(page.getByTestId('ChatPanel-Backing')).toHaveCount(0)
      expect(await isFrameAtGapBesideBubble(page), 'the gap beside a bubble reaches the model').toBe(false)

      // A wheel over a bubble still scrolls the list it is in.
      const messages = page.getByTestId('BotChat-Messages')
      await messages.evaluate((el) => {
        el.scrollTop = 0
      })
      await page.getByTestId('HostedMessage-Bubble').first().hover()
      // The pointer over a bubble draws the header.
      await expect(headerOpacity(page)).toHaveCSS('opacity', '1')
      await expect(page.getByTestId('ChatPanel-Glass')).toHaveCSS('opacity', '1')
      await page.mouse.wheel(0, WHEEL_STEP)
      await expect.poll(() => messages.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)

      // Tab from the input reaches the header's controls, which stay drawn.
      await leaveTheChat(page)
      await expect(headerOpacity(page)).toHaveCSS('opacity', '0')
      await page.getByRole('slider', {name: 'Opacity'}).focus()
      await expect(headerOpacity(page)).toHaveCSS('opacity', '1')

      // The switch puts paper behind the chat, drawn with the header gone.
      await page.getByRole('switch', {name: 'Opacity on'}).click()
      await leaveTheChat(page)
      await expect(headerOpacity(page)).toHaveCSS('opacity', '0')
      const backing = page.getByTestId('ChatPanel-Backing')
      await expect(backing).toBeVisible()
      await expect(backing).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      expect(await isFrameAtGapBesideBubble(page), 'the backing takes the gap').toBe(true)

      // Pinned: a framed column, its header always drawn, no opacity control.
      await panel.hover()
      await panel.getByRole('button', {name: 'Pin bld'}).click()
      await leaveTheChat(page)
      await expect(panel).toHaveAttribute('data-framed', 'true')
      await expect(headerOpacity(page)).toHaveCSS('opacity', '1')
      await expect(panel).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(panel.getByRole('switch', {name: 'Opacity on'})).toHaveCount(0)
      const column = await panel.boundingBox()
      const main = await page.getByTestId('ShellRoot-Main').boundingBox()
      expect(column && main).toBeTruthy()
      if (column && main) {
        expect(Math.abs(column.x - main.x)).toBeLessThanOrEqual(1)
      }
    })


    test('full scene veils and spans the scene, and shares it side by side with Notes', async ({page}) => {
      await visitHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await page.locator('body').press('/')
      const panel = chatFrame(page, false)
      await panel.getByRole('button', {name: 'Full scene'}).click()
      await expect(panel).toHaveAttribute('data-full-scene', 'true')
      await expect(page.getByTestId('ChatPanel-Veil')).toBeVisible()
      await expect(page.getByRole('switch', {name: 'Opacity on'})).toHaveAttribute('aria-checked', 'true')

      const composer = page.getByTestId('BotChat-Composer')
      const main = await page.getByTestId('ShellRoot-Main').boundingBox()
      const wide = await composer.boundingBox()
      expect(main && wide).toBeTruthy()
      if (main && wide) {
        expect(wide.x - main.x).toBeLessThanOrEqual(FULL_SCENE_INSET_SLACK)
        expect((main.x + main.width) - (wide.x + wide.width)).toBeLessThanOrEqual(FULL_SCENE_INSET_SLACK)
      }

      // Notes opens on the right: the chat ends at its left edge.
      await page.getByTestId('TopBar2-Notes').click()
      const notes = page.getByRole('region', {name: 'Notes'})
      await expect(notes).toBeVisible()
      await expect.poll(async () => {
        const box = await composer.boundingBox()
        const notesBox = await notes.boundingBox()
        return (box && notesBox) ? notesBox.x - (box.x + box.width) : -1
      }).toBeGreaterThanOrEqual(0)
      const narrow = await composer.boundingBox()
      const notesBox = await notes.boundingBox()
      expect(narrow && notesBox).toBeTruthy()
      if (narrow && notesBox) {
        // Beside it, using the space left of it, not still a narrow column.
        expect(notesBox.x - (narrow.x + narrow.width)).toBeLessThanOrEqual(FULL_SCENE_INSET_SLACK)
      }
    })
  }


  // Follow-up A (#2484): the chat and the chip as the mocks draw them.
  test('one header holds the chat\'s controls; the mocks\' bubbles and composer', async ({page}) => {
    await visitHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    if (ff.isMobile) {
      await page.getByTestId('BldChip-Button').tap()
    } else {
      await page.locator('body').press('/')
    }
    const frame = chatFrame(page, ff.isMobile)
    await expect(frame).toBeVisible()
    // One header: the old panel's own ("AI Assistant") is gone, and its New
    // chat and Settings are in the frame's.
    await expect(frame.getByText('AI Assistant')).toHaveCount(0)
    await expect(frame.getByRole('heading')).toHaveCount(1)
    const header = ff.isMobile ? frame.getByTestId('PanelHeader-chat') : frame.getByTestId('ChatPanel-Header')
    for (const name of ['New chat', 'Chat settings', 'Close bld']) {
      await expect(header.getByRole('button', {name})).toBeVisible()
    }
    if (!ff.isMobile) {
      for (const name of ['Full scene', 'Pin bld', 'Minimize bld']) {
        await expect(header.getByRole('button', {name})).toBeVisible()
      }
    }
    await header.getByRole('button', {name: 'Chat settings'}).click()
    await expect(frame.getByTestId('BotSettings')).toBeVisible()
    await header.getByRole('button', {name: 'Chat settings'}).click()
    await expect(frame.getByTestId('BotSettings')).toHaveCount(0)

    // The composer: "Ask about this model", Send inside the field.
    await expect(frame.getByTestId('BotChat-Empty')).toHaveText('Ask about this model.')
    await expect(chatInput(page)).toHaveAttribute('placeholder', 'Ask about this model')
    await chatInput(page).fill('hello')
    const send_ = frame.getByTestId('BotChat-SendButton')
    const composer = await frame.getByTestId('BotChat-Composer').boundingBox()
    const sendBox = await send_.boundingBox()
    expect(composer && sendBox).toBeTruthy()
    if (composer && sendBox) {
      expect(sendBox.x).toBeGreaterThanOrEqual(composer.x)
      expect(sendBox.x + sendBox.width).toBeLessThanOrEqual(composer.x + composer.width + 1)
    }
    await send_.click()
    await expect(page.getByTestId('BotChat-Reply').last()).toHaveText(SCRIPT.fallback)

    // The bubbles: an author line each, the user's on the right, bld's on the left.
    const rows = frame.getByTestId('HostedMessage')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0).getByTestId('HostedMessage-Author')).toHaveText('You')
    await expect(rows.nth(1).getByTestId('HostedMessage-Author')).toHaveText('bld')
    const list = await frame.getByTestId('BotChat-Messages').boundingBox()
    const mine = await rows.nth(0).getByTestId('HostedMessage-Bubble').boundingBox()
    const theirs = await rows.nth(1).getByTestId('HostedMessage-Bubble').boundingBox()
    expect(list && mine && theirs).toBeTruthy()
    if (list && mine && theirs) {
      const listRight = list.x + list.width
      // Right-aligned and left-aligned, within a pixel of the list's edges.
      expect(Math.abs((mine.x + mine.width) - listRight)).toBeLessThanOrEqual(SCROLL_END_SLACK)
      expect(Math.abs(theirs.x - list.x)).toBeLessThanOrEqual(SCROLL_END_SLACK)
    }

    // New chat from the header clears it.
    await header.getByRole('button', {name: 'New chat'}).click()
    await expect(rows).toHaveCount(0)
    await expect(frame.getByTestId('BotChat-Empty')).toBeVisible()
  })


  test('the bld chip: the mocks\' parts, and the used-up state inside it', async ({page}) => {
    await visitHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const chip = page.getByTestId('BldChip')
    if (ff.isMobile) {
      // The Mobile board's chip: the bld mark and its name, a 44px target.
      const button = page.getByTestId('BldChip-Button')
      await expect(button).toHaveText('bld')
      await expect(button.locator('svg')).toHaveCount(1)
      expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET)
      await expect(page.getByTestId('BldChip-KeyCap')).toHaveCount(0)
      return
    }
    // A desktop's: the / key cap where the icon goes, nothing else before a reply.
    await expect(page.getByTestId('BldChip-Button')).toHaveText('/')
    await expect(page.getByTestId('BldChip-Button').locator('svg')).toHaveCount(0)

    // Used up: the relay refuses for credits. The dialog opens for the wall;
    // dismissed, the chip keeps the state inside it.
    await page.locator('body').press('/')
    await page.evaluate((r: MockAiRelay) => {
      (window as unknown as {__mockAiRelay?: unknown}).__mockAiRelay = r
    }, {used: RELAY_LIMIT - 10, limit: RELAY_LIMIT, exhausted: true})
    await send(page, false, 'hello there')
    const dialog = page.getByTestId('dialog-ai-credits')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', {name: 'Not now'}).click()
    await expect(dialog).toHaveCount(0)

    const meter = page.getByTestId('BldChip-Meter')
    await expect(meter).toHaveAttribute('data-state', 'exhausted')
    await expect(meter).toHaveAccessibleName('All of your free AI credits used')
    // The meter is the mocks' bare 44x4 track, and the model button follows it.
    const track = await meter.locator('[aria-hidden="true"]').first().boundingBox()
    expect(track?.width).toBeCloseTo(METER_TRACK.width, 0)
    expect(track?.height).toBeCloseTo(METER_TRACK.height, 0)
    await expect(page.getByTestId('BldChip-Model')).toBeVisible()
    // Nothing drawn outside the chip: no sentence under it, and the chip
    // and every part of it inside the bottom bar.
    await expect(page.getByText('All of your free AI credits used')).toHaveCount(0)
    const chipBox = await chip.boundingBox()
    const bar = await page.getByTestId('BottomBar2').boundingBox()
    expect(chipBox && bar).toBeTruthy()
    if (chipBox && bar) {
      expect(bar.height).toBeLessThanOrEqual(BOTTOM_BAR_DESKTOP + 1)
      expect(chipBox.y).toBeGreaterThanOrEqual(bar.y)
      expect(chipBox.y + chipBox.height).toBeLessThanOrEqual(bar.y + bar.height + 1)
    }
    // The words are in the usage card, with the way out.
    await meter.click()
    const card = page.getByRole('dialog', {name: 'AI credits'})
    await expect(card.getByTestId('BldChip-UsageText')).toHaveText('All of your free AI credits used')
    await card.getByTestId('BldChip-UsageMore').click()
    await expect(dialog).toBeVisible()
  })
})
