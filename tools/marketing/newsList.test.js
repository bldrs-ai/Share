import {NEWS_CHANNEL, newestNews, newsList, recordNewsVisit} from '../../marketing/src/lib/newsList.mjs'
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


describe('marketing/newsList', () => {
  it('lists published posts newest first, with only slug and date, and no drafts', () => {
    const list = newsList([
      post('old', '2026-01-01'),
      post('unlaunched', '2026-03-01', {draft: true}),
      post('new', '2026-02-01'),
    ])
    expect(list).toEqual({posts: [{slug: 'new', date: '2026-02-01'}, {slug: 'old', date: '2026-01-01'}]})
  })

  it('records a visit the viewer reads as nothing new, then counts a later post', () => {
    const storage = memoryStorage()
    const seen = newsList([post('b', '2026-02-01'), post('a', '2026-01-01')])
    recordNewsVisit(newestNews(seen), storage, new Date('2026-02-01T12:00:00Z'))
    const marker = readUnseenMarker(NEWS_CHANNEL, storage)
    expect(marker).toEqual({v: 1, day: '2026-02-01', ids: ['b']})
    expect(unseenState(asItems(seen), marker)).toEqual({kind: UNSEEN_NONE})
    // Published later the same day as the visit.
    const later = newsList([post('c', '2026-02-01'), post('b', '2026-02-01'), post('a', '2026-01-01')])
    expect(unseenState(asItems(later), marker)).toEqual({kind: UNSEEN_NEW, count: 1})
  })

  it('passes only the newest day to the visit', () => {
    const list = newsList([post('a', '2026-01-01'), post('c', '2026-02-01'), post('b', '2026-02-01')])
    expect(newestNews(list).map((p) => p.slug)).toEqual(['c', 'b'])
    expect(newestNews(newsList([]))).toEqual([])
  })
})
