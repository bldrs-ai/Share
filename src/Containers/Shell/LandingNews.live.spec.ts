import {expect, test} from '@playwright/test'
import {
  LIVE_TEST_TIMEOUT_MS,
  requireLive,
  setReturningVisitor,
  skipAllWithoutTarget,
  skipUnlessWebGL,
} from '../../tests/e2e/live/liveSession'


/**
 * Live smoke, no account: the landing page's News badge against a deployed
 * site, where the marketing build's `/news.json` and its real `/blog` index
 * are there (design/new/interface-shell.md Follow-up AL, D21;
 * design/new/live-browser-smoke.md). The mocked suite has no marketing site
 * (SKIP_MARKETING=true), so this is the one browser test of the real visit:
 * a fresh profile sees the dot, opens the News index, and back at the root
 * sees no badge.
 *
 * It reads the state off `data-unseen` (Components/UnseenBadge.jsx), not
 * a count, so it doesn't depend on how many posts are published. The page
 * is behind `?feature=shell2` until the new shell is on by default.
 */
const LANDING = '/?feature=shell2'
const NEWS_INDEX = '/blog/'
const NEWS_KEY = 'bldrs:unseen:news'


test.describe('Live smoke: landing News badge', () => {
  skipAllWithoutTarget()

  test('a first visit shows the dot, and a visit to News clears it', async ({page, context}, testInfo) => {
    test.setTimeout(LIVE_TEST_TIMEOUT_MS)
    const {target} = requireLive(testInfo)
    await setReturningVisitor(context, target)
    // The landing page sits over the home model's viewer, which can't
    // start without WebGL (#659).
    await skipUnlessWebGL(page)

    await page.goto(LANDING, {waitUntil: 'domcontentloaded'})
    await expect(page.getByTestId('Landing')).toBeVisible()
    // `data-unseen` appears only once /news.json is in: a missing list
    // fails here instead of passing as "no badge".
    await expect(page.getByTestId('Landing-News')).toHaveAttribute('data-unseen', 'never')
    await expect(page.getByTestId('Landing-NewsBadge').locator('.MuiBadge-dot')).toBeVisible()

    // The real index, with its own NewsVisit (marketing/src/app/blog/page.tsx).
    await page.goto(NEWS_INDEX, {waitUntil: 'domcontentloaded'})
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), NEWS_KEY)).not.toBeNull()

    await page.goto(LANDING, {waitUntil: 'domcontentloaded'})
    await expect(page.getByTestId('Landing')).toBeVisible()
    await expect(page.getByTestId('Landing-News')).toHaveAttribute('data-unseen', 'none')
    await expect(page.getByTestId('Landing-NewsBadge').locator('.MuiBadge-badge')).toHaveClass(/MuiBadge-invisible/)
  })
})
