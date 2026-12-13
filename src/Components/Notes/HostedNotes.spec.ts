import {Locator, Page, Request, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {WIDE_NOTE, WIDE_NOTE_COOKIE} from '../../tests/fixtures/wideNote'
import {
  auth0Login,
  homepageSetup,
  openLinkCold,
  returningUserVisitsHomepageWaitForModel,
} from '../../tests/e2e/utils'


/**
 * interface-200 follow-up B (#2485; design/new/interface-shell.md,
 * "Follow-up B"): under `?feature=shell2` the Notes panel is the mocks'
 * panel with the owner's change. Its items are issues, the list ends with a
 * blue + that starts a new one, and an opened issue shows its thread of
 * comments in place, with a comment composer and send. Desktop panel and
 * phone sheet alike. GitHub is __mocks__/api-handlers-github.ts.
 */

const SHELL2 = '?feature=shell2'
// The home model's notes repo (Share.jsx), which the GitHub mock answers.
const CREATE_ISSUE_URL = /\/repos\/pablo-mayrgundter\/Share\/issues$/
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
const PANEL_BUTTON_DESKTOP = 26
const TOUCH_TARGET = 44
// The visible fill of a chip, whatever its hit area (NOTE_CHIP_HEIGHT).
const CHIP_FILL_HEIGHT = 22
const NOTE_HASH = /[#;]i:(\d+)/
// An issue's comments, read when it opens and posted to by its composer.
const COMMENTS_URL = /\/repos\/pablo-mayrgundter\/Share\/issues\/\d+\/comments$/


/** @return the element's box, failing the test if it has none */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) {
    throw new Error('no box')
  }
  return box
}


/**
 * The count a closed row's footer shows ("1 comment", "N comments"). A row
 * with none shows no count at all, so that reads as 0.
 *
 * @return the row's comment count
 */
async function commentCount(row: Locator): Promise<number> {
  const chip = row.getByTestId('note-comment-count')
  if (await chip.count() === 0) {
    return 0
  }
  return parseInt(await chip.innerText(), 10)
}


/** @return a predicate for a request to an issue's comments by `method` */
function isCommentsRequest(method: string) {
  return (req: Request) => req.method() === method && COMMENTS_URL.test(new URL(req.url()).pathname)
}


/**
 * Opens Notes the way each form factor does: the top bar's Notes button on
 * a desktop, More > Notes on a phone (slice 3).
 *
 * @return the panel (desktop) or the sheet (phone)
 */
async function openNotes(page: Page, isMobile: boolean): Promise<Locator> {
  if (isMobile) {
    await page.getByTestId('TopBar2-More').click()
    await page.getByRole('menuitem', {name: 'Notes'}).click()
    const sheet = page.getByTestId('PanelSheet')
    await expect(sheet).toBeVisible()
    return sheet
  }
  await page.getByTestId('TopBar2-Notes').click()
  const panel = page.getByRole('region', {name: 'Notes'})
  await expect(panel).toBeVisible()
  return panel
}


describeMobileAndDesktop('Notes as issues with comment threads (?feature=shell2)', (ff) => {
  const buttonSize = ff.isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP

  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
  })


  test('lists issues, starts a new one from the blue +, and opens one to its thread of comments', async ({page}) => {
    await auth0Login(page)
    const panel = await openNotes(page, ff.isMobile)
    const body = panel.getByTestId('NotesPanel')
    const rows = body.getByTestId('note-row')
    await expect(rows.first()).toBeVisible()
    const rowCount = await rows.count()
    expect(rowCount).toBeGreaterThan(1)

    // The list: rows stacked inside the panel, the + row after the last.
    const panelBox = await boxOf(panel)
    const firstBox = await boxOf(rows.first())
    const secondBox = await boxOf(rows.nth(1))
    expect(firstBox.x).toBeGreaterThanOrEqual(panelBox.x)
    expect(firstBox.x + firstBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + BOX_TOLERANCE)
    expect(secondBox.y).toBeGreaterThanOrEqual(firstBox.y + firstBox.height)
    const plus = body.getByRole('button', {name: 'New issue'})
    await plus.scrollIntoViewIfNeeded()
    const plusBox = await boxOf(plus)
    const lastBox = await boxOf(rows.last())
    expect(plusBox.y).toBeGreaterThanOrEqual(lastBox.y + lastBox.height)
    expect(Math.abs(plusBox.width - buttonSize)).toBeLessThanOrEqual(BOX_TOLERANCE)
    expect(Math.abs(plusBox.height - buttonSize)).toBeLessThanOrEqual(BOX_TOLERANCE)
    // No comment composer at the list level.
    await expect(body.getByRole('textbox', {name: 'Add a comment'})).toHaveCount(0)

    // Start a new issue: the + opens the form, focus in its title, and
    // Create posts the issue to GitHub and closes the form.
    await plus.click()
    const title = body.getByRole('textbox', {name: 'Issue title'})
    await expect(title).toBeFocused()
    const create = body.getByRole('button', {name: 'Create issue'})
    await expect(create).toBeDisabled()
    await title.fill('Check the deck gauge')
    await body.getByRole('textbox', {name: 'Issue description'}).fill('Between the two beams.')
    const posted = page.context().waitForEvent('request', {
      predicate: (req: Request) => req.method() === 'POST' && CREATE_ISSUE_URL.test(new URL(req.url()).pathname),
    })
    await create.click()
    const request = await posted
    expect(request.postDataJSON()).toMatchObject({title: 'Check the deck gauge', body: 'Between the two beams.'})
    await expect(title).toHaveCount(0)
    await expect(body.getByRole('button', {name: 'New issue'})).toBeVisible()

    // Open the first issue: it opens in place, its thread of comments under
    // it inside the same row, with the comment composer and send.
    const first = rows.first()
    const countBefore = await commentCount(first)
    const threadRead = page.context().waitForEvent('request', {predicate: isCommentsRequest('GET')})
    await first.getByTestId('note-row-button').click()
    const commentsUrl = new URL((await threadRead).url()).pathname
    await expect(first).toHaveAttribute('data-selected', 'true')
    await expect(page).toHaveURL(NOTE_HASH)
    const thread = first.getByTestId('note-thread')
    await expect(thread.getByTestId('note-comment').first()).toBeVisible()
    await expect(thread).toContainText('testComment_1')
    const rowBox = await boxOf(first)
    const threadBox = await boxOf(thread)
    expect(threadBox.y).toBeGreaterThan(rowBox.y)
    expect(threadBox.y + threadBox.height).toBeLessThanOrEqual(rowBox.y + rowBox.height + BOX_TOLERANCE)
    await expect(rows).toHaveCount(rowCount)
    const comment = thread.getByRole('textbox', {name: 'Add a comment'})
    const send = thread.getByRole('button', {name: 'Post comment'})
    await expect(send).toBeDisabled()
    await comment.fill('Gauge confirmed.')
    await expect(send).toBeEnabled()
    const sendBox = await boxOf(send)
    expect(Math.abs(sendBox.width - buttonSize)).toBeLessThanOrEqual(BOX_TOLERANCE)

    // Send posts the comment to this issue's comments (review of #2491):
    // the composer empties, the comment joins the thread and stays there
    // once the thread is read again after the post.
    const commentsBefore = await thread.getByTestId('note-comment').count()
    const commentPosted = page.context().waitForEvent('request', {predicate: isCommentsRequest('POST')})
    // The post re-reads the thread; wait for that read to land so the checks
    // below see the thread as GitHub answers it, not only the local append.
    const threadReread = page.context().waitForEvent('requestfinished', {predicate: isCommentsRequest('GET')})
    await send.click()
    const commentRequest = await commentPosted
    expect(new URL(commentRequest.url()).pathname).toBe(commentsUrl)
    expect(commentRequest.postDataJSON()).toMatchObject({body: 'Gauge confirmed.'})
    await threadReread
    await expect(comment).toHaveValue('')
    await expect(thread.getByTestId('note-comment')).toHaveCount(commentsBefore + 1)
    await expect(thread.getByTestId('note-comment').last()).toContainText('Gauge confirmed.')

    // Its head closes it again, and the closed row counts the new comment.
    await first.getByTestId('note-row-button').click()
    await expect(first).toHaveAttribute('data-selected', 'false')
    await expect(body.getByTestId('note-thread')).toHaveCount(0)
    await expect(first.getByTestId('note-comment-count')).toHaveText(
      countBefore + 1 === 1 ? '1 comment' : `${countBefore + 1} comments`)

    // Edit from the author's ⋮ menu on a closed row: Save and Cancel are
    // there without opening it (review of #2491), and Cancel leaves editing.
    await first.getByRole('button', {name: 'Edit or delete'}).click()
    await page.getByRole('menuitem', {name: 'Edit'}).click()
    await expect(first).toHaveAttribute('data-selected', 'false')
    await expect(first.getByRole('textbox', {name: 'Edit text'})).toBeVisible()
    await expect(first.getByRole('button', {name: 'Save'})).toBeVisible()
    await expect(first.getByRole('button', {name: 'Cancel'})).toBeVisible()
    // No Share while it's closed: Share copies the page's URL, which names
    // an issue only while it is open (review of #2491).
    await expect(first.getByTestId('note-share')).toHaveCount(0)
    await first.getByRole('button', {name: 'Cancel'}).click()
    await expect(first.getByRole('textbox', {name: 'Edit text'})).toHaveCount(0)
    // Opened, the row has its Share (its comments each have their own).
    await first.getByTestId('note-row-button').click()
    await expect(first).toHaveAttribute('data-selected', 'true')
    await expect(first.getByRole('button', {name: 'Share this issue'})).toBeVisible()
  })


  test('a #i: link to an issue opens it in place, with its thread', async ({page}) => {
    const panel = await openNotes(page, ff.isMobile)
    const first = panel.getByTestId('note-row').first()
    await first.getByTestId('note-row-button').click()
    await expect(page).toHaveURL(NOTE_HASH)
    const id = await first.getAttribute('data-note-id')
    const link = page.url()

    await openLinkCold(page, link)
    const row = page.locator(`[data-testid="note-row"][data-note-id="${id}"]`)
    await expect(row).toHaveAttribute('data-selected', 'true')
    await expect(row.getByTestId('note-thread')).toContainText('testComment_1')
    // Signed out: the thread asks to sign in instead of a composer.
    await expect(row.getByTestId('note-thread')).toContainText('Sign in to comment.')
  })


  test('signed out, adding a note and commenting ask to sign in', async ({page}) => {
    const panel = await openNotes(page, ff.isMobile)
    await panel.getByRole('button', {name: 'New issue'}).click()
    await expect(panel.getByTestId('notes-new-issue-signin')).toHaveText('Sign in to add notes.')
  })


  test('an author shows in full, and a chip is a 44px target on a phone with a small fill', async ({page}) => {
    const panel = await openNotes(page, ff.isMobile)
    const rows = panel.getByTestId('note-row')
    await expect(rows.first()).toBeVisible()
    const author = rows.first().getByTitle('cypresstester').first()
    expect(await author.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)

    const camera = panel.getByTestId('Show the camera view').first()
    await camera.scrollIntoViewIfNeeded()
    const hit = await boxOf(camera)
    const fill = await boxOf(camera.getByTestId('note-camera-chip-fill'))
    expect(Math.abs(hit.height - (ff.isMobile ? TOUCH_TARGET : CHIP_FILL_HEIGHT))).toBeLessThanOrEqual(BOX_TOLERANCE)
    expect(Math.abs(fill.height - CHIP_FILL_HEIGHT)).toBeLessThanOrEqual(BOX_TOLERANCE)
  })


  test('wide code, links and a table in an issue and a comment stay inside the panel', async ({page}) => {
    await page.context().addCookies([{name: WIDE_NOTE_COOKIE, value: '1', domain: new URL(page.url()).hostname, path: '/'}])
    await openLinkCold(page, page.url())
    const panel = await openNotes(page, ff.isMobile)
    const row = panel.getByTestId('note-row').filter({hasText: WIDE_NOTE.title})
    await row.getByTestId('note-row-button').click()
    await expect(row).toHaveAttribute('data-selected', 'true')
    const thread = row.getByTestId('note-thread')
    await expect(thread).toContainText('A comment with a block.')
    await expect(row.locator('pre')).toHaveCount(2)

    // Nothing in the issue or its thread runs past the panel's right edge,
    // and the panel itself does not scroll sideways.
    const panelBox = await boxOf(panel)
    const rights: number[] = await row.locator('*').evaluateAll(
      (els) => els.map((el) => el.getBoundingClientRect().right))
    expect(rights.length).toBeGreaterThan(10)
    expect(Math.max(...rights)).toBeLessThanOrEqual(panelBox.x + panelBox.width + BOX_TOLERANCE)
    const scrollsSideways: boolean[] = await panel.locator('xpath=descendant-or-self::*').evaluateAll(
      (els) => els
        .filter((el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX))
        .map((el) => el.scrollWidth > el.clientWidth + 1))
    expect(scrollsSideways.length).toBeGreaterThan(0)
    expect(scrollsSideways).not.toContain(true)
    // The code wraps in its block, in mono, rather than scrolling.
    const pre = row.locator('pre').first()
    expect(await pre.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    expect(await pre.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/mono/i)
  })
})
