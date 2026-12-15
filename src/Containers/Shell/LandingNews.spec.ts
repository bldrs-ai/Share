import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {homepageSetup, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * The landing page's News badge (design/new/interface-shell.md §2.9,
 * Follow-up AL, D21): a dot before the first visit to News, the number of
 * posts since the last visit, and nothing when there is nothing new.
 *
 * The Playwright build has no marketing site (SKIP_MARKETING=true), so the
 * list the marketing build emits (/news.json) is routed here, and the
 * visit's marker is seeded in localStorage as the /blog index writes it
 * (src/utils/unseen.js; the writer's own tests are
 * tools/marketing/newsList.test.js). The app's mock service worker is
 * blocked here: it would answer /news.json itself (passed on to the
 * server, a 404), and a page's routes don't see what a service worker
 * fetches. Nothing these tests read needs it; the home model is a local
 * file.
 */

const SHELL2 = '?feature=shell2'
const NEWS_KEY = 'bldrs:unseen:news'
const POSTS = {posts: [
  {slug: 'post-d', date: '2026-04-04'},
  {slug: 'post-c', date: '2026-03-03'},
  {slug: 'post-b', date: '2026-02-02'},
  {slug: 'post-a', date: '2026-01-01'},
]}
// A visit that saw post-b and post-a: post-c and post-d came after it.
const MARKER_AT_B = {v: 2, ids: ['post-b', 'post-a']}
const MARKER_AT_D = {v: 2, ids: ['post-d', 'post-c', 'post-b', 'post-a']}
const HTTP_OK = 200


/**
 * Serve the News list, and seed a visit's marker before the app starts.
 *
 * @param page Playwright page
 * @param marker The stored marker, or null for a first visit
 */
async function setupNews(page: Page, marker: object | null) {
  await page.route('**/news.json', (route) => route.fulfill({
    status: HTTP_OK,
    contentType: 'application/json',
    body: JSON.stringify(POSTS),
  }))
  if (marker) {
    await page.addInitScript(([key, value]) => {
      // Only where it isn't set yet, so a visit made during the test (the
      // last case below) isn't put back by the next document's load.
      if (window.localStorage.getItem(key) === null) {
        window.localStorage.setItem(key, value)
      }
    }, [NEWS_KEY, JSON.stringify(marker)])
  }
}


/**
 * @param page Playwright page
 */
async function openLanding(page: Page) {
  await setIsReturningUser(page.context())
  await page.goto(`/${SHELL2}`, {waitUntil: 'domcontentloaded'})
  await expect(page.getByTestId('Landing')).toBeVisible()
}


describeMobileAndDesktop('Landing News badge (?feature=shell2)', () => {
  test.use({serviceWorkers: 'block'})

  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  test('a first visit shows a dot with no number', async ({page}) => {
    await setupNews(page, null)
    await openLanding(page)
    const news = page.getByTestId('Landing-News')
    await expect(news).toHaveAttribute('aria-label', 'News, new')
    const badge = page.getByTestId('Landing-NewsBadge').locator('.MuiBadge-badge')
    await expect(badge).toBeVisible()
    await expect(news).toHaveAttribute('data-unseen', 'never')
    await expect(badge).toHaveText('')
    await expect(news).toHaveAttribute('href', '/blog')
  })

  test('two posts since the last visit read 2', async ({page}) => {
    await setupNews(page, MARKER_AT_B)
    await openLanding(page)
    await expect(page.getByTestId('Landing-News')).toHaveAttribute('aria-label', 'News, 2 new')
    const badge = page.getByTestId('Landing-NewsBadge').locator('.MuiBadge-badge')
    await expect(badge).toBeVisible()
    await expect(badge).toHaveText('2')
  })

  test('nothing new shows no badge', async ({page}) => {
    await setupNews(page, MARKER_AT_D)
    await openLanding(page)
    // `data-unseen` is absent until the list is in, so this waits for the
    // page's answer and not for the moment before it.
    await expect(page.getByTestId('Landing-News')).toHaveAttribute('data-unseen', 'none')
    await expect(page.getByTestId('Landing-News')).toHaveAttribute('aria-label', 'News')
    await expect(page.getByTestId('Landing-NewsBadge').locator('.MuiBadge-badge')).toHaveClass(/MuiBadge-invisible/)
  })

  test('News read in another tab clears the count without a reload', async ({page}) => {
    await setupNews(page, MARKER_AT_B)
    await openLanding(page)
    await expect(page.getByTestId('Landing-News')).toHaveAttribute('aria-label', 'News, 2 new')
    // A stand-in, not the real /blog index: a page whose script writes the
    // marker itself, so this test proves only the landing page's side (the
    // `storage` event from another tab). The Playwright build has no
    // marketing site. The real NewsVisit is covered by newsVisit.test.js
    // (mounted, read back by the viewer's reader),
    // tools/marketing/newsList.test.js (the index mounts it) and
    // LandingNews.live.spec.ts (a deployed site).
    const other = await page.context().newPage()
    await other.route('**/blog', (route) => route.fulfill({
      status: HTTP_OK,
      contentType: 'text/html',
      body: `<!doctype html><title>News</title><script>
        localStorage.setItem(${JSON.stringify(NEWS_KEY)}, ${JSON.stringify(JSON.stringify(MARKER_AT_D))})
      </script>`,
    }))
    await other.goto('/blog')
    await expect.poll(() => other.evaluate((key) => localStorage.getItem(key), NEWS_KEY)).toContain('post-d')
    await expect(page.getByTestId('Landing-News')).toHaveAttribute('data-unseen', 'none')
    await expect(page.getByTestId('Landing-News')).toHaveAttribute('aria-label', 'News')
    await expect(page.getByTestId('Landing-NewsBadge').locator('.MuiBadge-badge')).toHaveClass(/MuiBadge-invisible/)
    await other.close()
  })
})
