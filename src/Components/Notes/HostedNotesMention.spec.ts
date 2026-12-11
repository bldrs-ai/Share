import {Locator, Page, Request, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {auth0Login, homepageSetup, openLinkCold, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * interface-200 #2488 (design/new/interface-shell.md §2.3, §2.4,
 * "Follow-up AB"): under `?feature=shell2` a selection chip goes into Notes
 * as its element's mention, the chat's `[label](ref:…)` text. On a desktop
 * it is dragged onto a comment's editor, landing at the caret; the chip's
 * "Mention in a new issue" opens a new issue whose description starts with
 * it (a phone's way). Saved, a mention is drawn as the element chip, which
 * selects its element. GitHub is __mocks__/api-handlers-github.ts.
 */

const SHELL2 = '?feature=shell2'
// 'Together' (expressID 396) in the home model, whose notes repo the GitHub
// mock answers (HostedNotes.spec.ts).
const TOGETHER = 'Together'
const TOGETHER_ID = '396'
const TOGETHER_PATH = `/share/v/p/index.ifc/89/112/139/154/${TOGETHER_ID}`
const CREATE_ISSUE_URL = /\/repos\/pablo-mayrgundter\/Share\/issues$/
const COMMENTS_URL = /\/repos\/pablo-mayrgundter\/Share\/issues\/\d+\/comments$/
// The mention as text: the label, then a ref the tools take, never a bare id.
const MENTION = `\\[${TOGETHER}\\]\\(ref:[eg][^)\\s]+\\)`
const READY_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = 180_000


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/**
 * @param page
 * @return the store's selected ids
 */
function selectedIds(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [...((window as any).store.getState().selectedElements ?? [])].map(String))
}


/**
 * Opens Notes the way each form factor does (HostedNotes.spec.ts).
 *
 * @param page
 * @param isMobile
 * @return the panel or the sheet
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


/**
 * @param method
 * @return a predicate for a request to an issue's comments
 */
function isCommentsRequest(method: string) {
  return (req: Request) => req.method() === method && COMMENTS_URL.test(new URL(req.url()).pathname)
}


/**
 * Post the comment typed in the open thread, and wait for the thread to be
 * read again.
 *
 * @param page
 * @param thread
 * @return the posted body
 */
async function postComment(page: Page, thread: Locator): Promise<string> {
  const posted = page.context().waitForEvent('request', {predicate: isCommentsRequest('POST')})
  const reread = page.context().waitForEvent('requestfinished', {predicate: isCommentsRequest('GET')})
  await thread.getByRole('button', {name: 'Post comment'}).click()
  const body = (await posted).postDataJSON().body
  await reread
  return body
}


/**
 * The last comment of the thread draws the mention as the element chip,
 * which selects the element again after the selection is cleared.
 *
 * @param page
 * @param thread
 */
async function savedChipSelects(page: Page, thread: Locator) {
  const saved = thread.getByTestId('note-comment').last()
  const chip = saved.getByTestId('BotChat-RefChip')
  await expect(chip).toHaveText(TOGETHER)
  expect(await saved.innerText()).not.toContain('ref:')
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).store.getState().setSelectedElements([])
  })
  await expect.poll(() => selectedIds(page)).toEqual([])
  await chip.click()
  await expect.poll(() => selectedIds(page)).toEqual([TOGETHER_ID])
}


describeMobileAndDesktop('A selection chip into Notes (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(page.context())
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await waitForModelReady(page, READY_TIMEOUT_MS)
    await expectShell2(page)
    await auth0Login(page)
    await expect(page.getByTestId('SelectionChip-Button')).toHaveText(TOGETHER)
  })


  test('"Mention in a new issue" opens a new issue whose description holds the mention', async ({page}) => {
    await page.getByTestId('SelectionChip-Button').click()
    await page.getByTestId('SelectionMenu-NewIssue').click()
    const panel = ff.isMobile ? page.getByTestId('PanelSheet') : page.getByRole('region', {name: 'Notes'})
    await expect(panel).toBeVisible()
    const title = panel.getByRole('textbox', {name: 'Issue title'})
    await expect(title).toBeFocused()
    const description = panel.getByRole('textbox', {name: 'Issue description'})
    await expect(description).toHaveValue(new RegExp(`^${MENTION}$`))
    await title.fill('Check the joint')
    const posted = page.context().waitForEvent('request', {
      predicate: (req: Request) => req.method() === 'POST' && CREATE_ISSUE_URL.test(new URL(req.url()).pathname),
    })
    await panel.getByRole('button', {name: 'Create issue'}).click()
    const body = (await posted).postDataJSON()
    expect(body.title).toBe('Check the joint')
    expect(body.body).toMatch(new RegExp(`^${MENTION}$`))
    // The selection didn't change.
    expect(await selectedIds(page)).toEqual([TOGETHER_ID])
  })


  test('a mention in a comment is saved as its text and drawn as the element chip', async ({page}) => {
    const panel = await openNotes(page, ff.isMobile)
    const first = panel.getByTestId('note-row').first()
    await first.getByTestId('note-row-button').click()
    const thread = first.getByTestId('note-thread')
    await expect(thread.getByTestId('note-comment').first()).toBeVisible()
    const comment = thread.getByRole('textbox', {name: 'Add a comment'})

    if (ff.isMobile) {
      // No drag on a phone: a mention typed as its text is the same mention.
      const mention = await page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const ids = (window as any).store.getState().selectedElements
        return `[Together](ref:e${ids[0]})`
      })
      await comment.fill(`before ${mention} after`)
    } else {
      // Type two words, put the caret between them, then drop the bottom
      // bar's chip on the field: the mention lands at the caret.
      await comment.fill('before after')
      await comment.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7))
      await page.getByTestId('SelectionChip-Button').dragTo(comment)
      await expect(comment).toHaveValue(new RegExp(`^before ${MENTION} after$`))
      // A copy: the chip and the selection stay.
      await expect(page.getByTestId('SelectionChip-Button')).toHaveText(TOGETHER)
      expect(await selectedIds(page)).toEqual([TOGETHER_ID])
    }

    const body = await postComment(page, thread)
    expect(body).toMatch(new RegExp(`^before ${MENTION} after$`))
    await savedChipSelects(page, thread)
  })
})
