import {writeUnseenMarker} from '../../../src/utils/unseen.js'


/**
 * The News list the viewer's landing page reads for its badge (/news.json,
 * app/news.json/route.ts; src/Containers/Shell/landingNews.js), and the
 * visit that resets the badge (components/news/NewsVisit.tsx). The rule
 * for what is new is the viewer's: src/utils/unseen.js, design/new/
 * interface-shell.md D21.
 *
 * Plain data in an .mjs module, as pricingPlans.mjs, so
 * tools/marketing/newsList.test.js imports it under Node ESM.
 */


/** The unseen channel the landing page's badge reads (src/utils/unseen.js). */
export const NEWS_CHANNEL = 'news'


/**
 * @param {Array<{slug: string, date: string, draft?: boolean}>} posts
 * @return {{posts: Array<{slug: string, date: string}>}} the published
 *   posts, newest first, with only what the badge needs. Drafts are
 *   dropped here too, though listBlogPosts already drops them, since a
 *   draft in this file would be a badge for a post with no page.
 */
export function newsList(posts) {
  const published = posts.filter((post) => !post.draft)
  // Newest first; a stable sort keeps a day's posts in the order given.
  published.sort((a, b) => (a.date === b.date ? 0 : (a.date < b.date ? 1 : -1)))
  return {posts: published.map(({slug, date}) => ({slug, date}))}
}


/**
 * @param {{posts: Array<{slug: string, date: string}>}} list A newsList
 * @return {Array<{slug: string, date: string}>} its newest day's posts:
 *   all a visit's marker keeps (src/utils/unseen.js#unseenMarker)
 */
export function newestNews(list) {
  const newest = list.posts[0]?.date
  return list.posts.filter((post) => post.date === newest)
}


/**
 * Record a visit to the News index on this device, for the landing
 * page's badge. Never throws, also where site data is blocked: `storage`
 * has no default, so the page's localStorage is reached only inside
 * writeUnseenMarker's guard.
 *
 * @param {Array<{slug: string, date: string}>} newest newestNews of the list shown
 * @param {Storage} [storage] For tests; the page's localStorage when omitted
 * @param {Date} [now]
 */
export function recordNewsVisit(newest, storage, now = new Date()) {
  writeUnseenMarker(NEWS_CHANNEL, newest.map((post) => ({id: post.slug, date: post.date})), storage, now)
}
