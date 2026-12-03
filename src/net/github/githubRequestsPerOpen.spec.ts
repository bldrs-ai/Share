import {BrowserContext, Page, Request, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../../tests/e2e/models'
import {
  BOX_LINK,
  BOX_PATH,
  HOME_PATH,
  isSameDocument,
  markDocument,
  openFromSearchBar,
  rememberShownModel,
  waitForModelOtherThan,
  waitForModelSettled,
} from '../../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * How often one page asks api.github.com (net/github/keptReads.js). The
 * owner's rule: once a model has been downloaded and its Notes and Versions
 * checked the first time, the page makes no further GitHub requests for it.
 * A signed-out user gets 60 GitHub requests an hour per network, and before
 * this each open of a GitHub model spent six or seven of them, a return
 * included.
 *
 * Signed out, every request is to the anonymous API host; MSW answers them
 * (the build's `.msw`/`.pw` suffixed host), and `context.on('request')` sees
 * the page's requests and its workers' alike.
 */
const STEP_PATH = '/share/v/gh/bldrs-ai/test-models/main/step/gear.step'
const STEP_LINK = 'https://github.com/bldrs-ai/test-models/main/step/gear.step'
// A format with no GLB cache: its source is read back from OPFS on a return.
const OBJ_PATH = '/share/v/gh/bldrs-ai/test-models/main/obj/cut-plane-pick.obj'
const OBJ_LINK = 'https://github.com/bldrs-ai/test-models/main/obj/cut-plane-pick.obj'
// __mocks__/api-handlers-github.ts#RATE_LIMITED_OWNER, restated: a spec may
// not value-import a module that imports msw (specImportBoundary.test.js).
const RATE_LIMITED_OWNER = 'ratelimitedowner'
const RATE_LIMITED_PATH = `/share/v/gh/${RATE_LIMITED_OWNER}/models/main/box.ifc`
const RATE_LIMITED_LINK = `https://github.com/${RATE_LIMITED_OWNER}/models/main/box.ifc`
const TEST_TIMEOUT_MS = 120_000
// Both API hosts, whatever test suffix the build gives them (models.ts).
const GITHUB_API = /^https:\/\/(?:api\.github\.com|git\.bldrs\.dev(?:\.[\w-]+)?\/p\/gh)(?:\.[\w-]+)?\//
// What a first open asks: the file's contents (blob sha + download location)
// and its latest commit on the route's branch, each once, whoever asks.
const FIRST_OPEN = {'contents': 1, 'commits@ref': 1}
// Long enough for a late effect (a hook keyed on the route's objects, a
// drawer's mount) to have asked, if it was going to.
const SETTLE_MS = 1500


describeMobileAndDesktop('GitHub is asked once per model per page', () => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    await setupVirtualPathIntercept(page, STEP_PATH, 'gear.step')
    await setupVirtualPathIntercept(page, OBJ_PATH, 'cut-plane-pick.obj')
  })

  // One viewer for the page is the default; the kill switch gives a viewer
  // per open, which used to re-run every effect that asked GitHub.
  for (const search of ['', '?feature=disableSingleViewer']) {
    test(`in-app returns to an IFC and a STEP model ask GitHub nothing${search ? ` (${search})` : ''}`, async ({page, context}) => {
      const requests = recordGitHubRequests(context)

      await page.goto(`${BOX_PATH}${search}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'A')
      expect(await requests.takeSettled(page), 'first open of A').toEqual(FIRST_OPEN)

      await openInApp(page, STEP_LINK, STEP_PATH, 'B', 'A')
      expect(await requests.takeSettled(page), 'first open of B').toEqual(FIRST_OPEN)

      for (let i = 1; i <= 2; i++) {
        await openInApp(page, BOX_LINK, BOX_PATH, 'A', 'B')
        expect(await requests.takeSettled(page), `return ${i} to A`).toEqual({})
        await openInApp(page, STEP_LINK, STEP_PATH, 'B', 'A')
        expect(await requests.takeSettled(page), `return ${i} to B`).toEqual({})
      }
      expect(await isSameDocument(page), 'every open was in-app').toBe(true)
      test.info().annotations.push({type: 'github-requests', description: JSON.stringify(requests.all())})
    })
  }

  test('a return to a model with no GLB cache, and Notes and Versions read again, ask GitHub nothing', async ({page, context}) => {
    const requests = recordGitHubRequests(context)

    await page.goto(OBJ_PATH, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await markDocument(page)
    await rememberShownModel(page, 'C')
    expect(await requests.takeSettled(page), 'first open of C').toEqual(FIRST_OPEN)

    // Notes: the list, a note and its comments, each asked once.
    await page.getByTestId('control-button-notes').click()
    await expect(page.getByTestId('list-notes')).toBeVisible()
    await openFirstNote(page)
    expect(await requests.takeSettled(page), 'Notes, first').toEqual({issues: 1, comments: 1})
    // Versions: the file's history on its default branch, asked once.
    await page.getByTestId('control-button-versions').click()
    await expect(page.getByTestId('timeline-list')).toBeVisible()
    expect(await requests.takeSettled(page), 'Versions, first').toEqual({commits: 1})

    // Read-only use from here on: close and reopen both, select the note
    // again, leave and come back.
    await page.getByTestId('control-button-versions').click()
    await page.getByTestId('control-button-versions').click()
    await expect(page.getByTestId('timeline-list')).toBeVisible()
    await page.getByTestId('control-button-notes').click()
    await page.getByTestId('control-button-notes').click()
    await expect(page.getByTestId('list-notes')).toBeVisible()
    await openFirstNote(page)
    expect(await requests.takeSettled(page), 'Notes and Versions again').toEqual({})

    // Versions is still open, so A's first open also checks A's history: a
    // first ask, once. Notes is the same repository's, already kept.
    await openInApp(page, BOX_LINK, BOX_PATH, 'A', 'C')
    expect(await requests.takeSettled(page), 'first open of A, Versions open').toEqual({...FIRST_OPEN, commits: 1})
    // Back to C, Versions still open; then Notes again (an open closes it).
    await openInApp(page, OBJ_LINK, OBJ_PATH, 'C', 'A')
    await expect(page.getByTestId('timeline-list')).toBeVisible()
    await page.getByTestId('control-button-notes').click()
    await openFirstNote(page)
    expect(await requests.takeSettled(page), 'return to C, Versions and Notes read').toEqual({})
    expect(await isSameDocument(page), 'every open was in-app').toBe(true)
  })

  test('GitHub\'s rate limit says what it is, and is not asked again', async ({page, context}) => {
    const requests = recordGitHubRequests(context)

    await page.goto(RATE_LIMITED_PATH, {waitUntil: 'domcontentloaded'})
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('GitHub limit reached')).toBeVisible()
    await expect(dialog).toContainText('GitHub\'s hourly limit for signed-out requests from your network ' +
      '(60 requests an hour) has been reached.')
    // MSW's reset is 15 minutes out; a slow shard may round down a minute.
    await expect(dialog).toContainText(/It resets at .+, in about 1[45] minutes\./)
    await expect(dialog).toContainText('Sign in with GitHub to get a much higher limit.')
    // Not Octokit's own text, which named the user's IP.
    await expect(dialog).not.toContainText('HttpError')
    await expect(dialog).not.toContainText('203.0.113.7')
    const refused = await requests.takeSettled(page)
    expect(Object.values(refused).reduce((a, b) => a + b, 0), 'the refused open').toBeGreaterThan(0)

    // Close it (back to the demo) and try the model again: refused in the
    // page, with no request, until the limit resets.
    await dialog.getByRole('button', {name: 'action-button'}).filter({hasText: 'OK'}).click()
    await expect(page).toHaveURL(new RegExp(HOME_PATH))
    await waitForModelReady(page)
    await requests.takeSettled(page)
    await openFromSearchBar(page, RATE_LIMITED_LINK, RATE_LIMITED_PATH)
    await expect(dialog.getByText('GitHub limit reached')).toBeVisible()
    expect(await requests.takeSettled(page), 'the open tried again').toEqual({})
  })
})


/**
 * Log every api.github.com request in the context, by what it asks.
 *
 * @param context
 * @return the log's reader
 */
function recordGitHubRequests(context: BrowserContext) {
  const seen = new Set<Request>()
  const log: string[] = []
  let taken = 0
  context.on('request', (req) => {
    if (GITHUB_API.test(req.url()) && !seen.has(req)) {
      seen.add(req)
      log.push(`${classify(req.url())} ${req.url()}`)
    }
  })
  return {
    /**
     * @param page
     * @return the requests since the last take, counted by kind, once the
     *   page has had time to make any it was going to
     */
    takeSettled: async (page: Page) => {
      await page.waitForTimeout(SETTLE_MS)
      const counts: Record<string, number> = {}
      for (const line of log.slice(taken)) {
        const kind = line.split(' ')[0]
        counts[kind] = (counts[kind] ?? 0) + 1
      }
      taken = log.length
      return counts
    },
    all: () => [...log],
  }
}


/**
 * @param url
 * @return what the request asks GitHub
 */
function classify(url: string): string {
  const u = new URL(url)
  const path = decodeURIComponent(u.pathname)
  if (path.includes('/contents/')) {
    return 'contents'
  }
  if (path.endsWith('/commits')) {
    return u.searchParams.has('sha') ? 'commits@ref' : 'commits'
  }
  if (path.endsWith('/comments')) {
    return 'comments'
  }
  if (path.endsWith('/issues')) {
    return 'issues'
  }
  return `other:${path}`
}


/**
 * Open a hosted fixture in-app from the search bar and wait for it.
 *
 * @param page
 * @param link
 * @param path
 * @param name what to remember the new model as
 * @param left the model the open leaves
 */
async function openInApp(page: Page, link: string, path: string, name: string, left: string) {
  await openFromSearchBar(page, link, path)
  await waitForModelOtherThan(page, left)
  await rememberShownModel(page, name)
}


/**
 * Select the first note in the list, then go back to the list.
 *
 * @param page
 */
async function openFirstNote(page: Page) {
  await page.getByTestId('list-notes').locator('[data-testid="note-body"]').first().click()
  await expect(page.getByTestId('PanelTitle-Note')).toBeVisible()
  await page.getByTestId('Back to the list').click()
  await expect(page.getByTestId('list-notes')).toBeVisible()
}
