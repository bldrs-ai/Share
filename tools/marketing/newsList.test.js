import {readFileSync} from 'node:fs'
import {NEWS_CHANNEL, newsList, recordNewsVisit} from '../../marketing/src/lib/newsList.mjs'
import {UNSEEN_NEW, UNSEEN_NONE, readUnseenMarker, unseenState} from '../../src/utils/unseen.js'


// The marketing side of the landing page's News badge
// (design/new/interface-shell.md D21): the list /news.json carries, and
// the visit the /blog index records. The visit is read back with the
// viewer's own reader (src/utils/unseen.js), so the two sides can't drift
// apart on the key or the shape. Posts are synthetic.
const post = (slug, date, extra = {}) => ({slug, date, title: `Title ${slug}`, body: 'MDX', ...extra})


/** @return {Storage} an in-memory stand-in for localStorage */
function memoryStorage() {
  const values = new Map()
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }
}


/**
 * @param {{posts: Array<{slug: string, date: string}>}} list
 * @return {Array<{id: string, date: string}>} as the landing page reads it
 */
const asItems = (list) => list.posts.map(({slug, date}) => ({id: slug, date}))


/**
 * Drops JSX `{/* ... *\/}` blocks and `//` comments, so the static guard
 * below reads only code: a commented-out mount mounts nothing.
 *
 * @param {string} source
 * @return {string}
 */
const withoutComments = (source) => source
  .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '')


/** The index's mount, any whitespace inside it allowed. */
const NEWS_VISIT_MOUNT = /<NewsVisit\s+list=\{\s*newsList\(\s*all\s*\)\s*\}\s*\/>/


describe('marketing/newsList', () => {
  it('lists published posts newest first, with only slug and date, and no drafts', () => {
    const list = newsList([
      post('old', '2026-01-01'),
      post('unlaunched', '2026-03-01', {draft: true}),
      post('new', '2026-02-01'),
    ])
    expect(list).toEqual({posts: [{slug: 'new', date: '2026-02-01'}, {slug: 'old', date: '2026-01-01'}]})
  })

  it('records a visit the viewer reads as nothing new, then counts a post added after it', () => {
    const storage = memoryStorage()
    const seen = newsList([post('b', '2026-02-01'), post('a', '2026-01-01')])
    recordNewsVisit(seen, storage)
    const marker = readUnseenMarker(NEWS_CHANNEL, storage)
    expect(marker).toEqual({v: 2, ids: ['b', 'a']})
    expect(unseenState(asItems(seen), marker)).toEqual({kind: UNSEEN_NONE})
    // Added after the visit but dated between the two seen posts, as a
    // backdated post is.
    const later = newsList([post('c', '2026-01-15'), post('b', '2026-02-01'), post('a', '2026-01-01')])
    expect(unseenState(asItems(later), marker)).toEqual({kind: UNSEEN_NEW, count: 1})
  })

  it('records nothing, and does not throw, when reaching localStorage throws', () => {
    // Under Node there is no localStorage; stand one in whose getter throws,
    // as a browser that blocks site data does (#2608 review).
    let reads = 0
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        reads++
        throw new Error('SecurityError')
      },
    })
    try {
      expect(() => recordNewsVisit({posts: [{slug: 'a', date: '2026-01-01'}]})).not.toThrow()
      expect(reads).toBeGreaterThan(0)
    } finally {
      delete globalThis.localStorage
    }
  })

  // A static guard: the Playwright build has no marketing site, so nothing
  // else in the mocked suite fails when the index stops recording the visit
  // (src/Containers/Shell/newsVisit.test.js mounts the component itself;
  // LandingNews.live.spec.ts checks a deployed site).
  it('the /blog index mounts NewsVisit with the whole list, and a post page does not', () => {
    const index = withoutComments(readFileSync('marketing/src/app/blog/page.tsx', 'utf8'))
    expect(index).toMatch(/^import NewsVisit from '@\/components\/news\/NewsVisit'$/m)
    expect(index).toMatch(NEWS_VISIT_MOUNT)
    // `all` is the whole published list, not a filtered view of it.
    expect(index).toMatch(/const all = await listBlogPosts\(\)/)
    const postPage = readFileSync('marketing/src/app/blog/[slug]/page.tsx', 'utf8')
    expect(postPage).not.toMatch(/NewsVisit|recordNewsVisit/)
  })

  it('the guard sees through whitespace and not through a commented-out mount', () => {
    expect(withoutComments('<NewsVisit\n  list={newsList(all)} />')).toMatch(NEWS_VISIT_MOUNT)
    expect(withoutComments('{/* <NewsVisit list={newsList(all)}/> */}')).not.toMatch(NEWS_VISIT_MOUNT)
    expect(withoutComments('{/*\n  <NewsVisit list={newsList(all)}/>\n*/}')).not.toMatch(NEWS_VISIT_MOUNT)
    expect(withoutComments('// <NewsVisit list={newsList(all)}/>')).not.toMatch(NEWS_VISIT_MOUNT)
  })
})
