import {unseenState, readUnseenMarker, UNSEEN_NEVER, UNSEEN_NEW, UNSEEN_NONE} from '../../utils/unseen'
import NewsVisit from '../../../marketing/src/components/news/NewsVisit'
// The marketing site's own React (19), not the viewer's (18): the component
// imports `react` from marketing/node_modules, and a hook only runs under
// the renderer of the React it was imported from.
import {act, createElement} from '../../../marketing/node_modules/react'
import {createRoot} from '../../../marketing/node_modules/react-dom/client'


// The real visit, end to end on one side of the seam: the /blog index's
// NewsVisit component writes the marker, and the landing page's reader
// (utils/unseen.js) reads it back. The Playwright build has no marketing
// site, so this, tools/marketing/newsList.test.js (the page mounts it with
// the newest posts) and LandingNews.live.spec.ts (a deployed site) are what
// cover the real component; LandingNews.spec.ts uses a stand-in.
const LIST = [
  {id: 'post-c', date: '2026-03-03'},
  {id: 'post-b', date: '2026-02-02'},
]
const NEWEST = [{slug: 'post-c', date: '2026-03-03'}]


describe('marketing NewsVisit', () => {
  let container
  let root

  beforeAll(() => {
    // React 19's act() warns without it.
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
  })

  beforeEach(() => {
    localStorage.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('records a visit that the landing page reads as nothing new', () => {
    expect(unseenState(LIST, readUnseenMarker('news'))).toEqual({kind: UNSEEN_NEVER})
    act(() => root.render(createElement(NewsVisit, {newest: NEWEST})))
    expect(unseenState(LIST, readUnseenMarker('news'))).toEqual({kind: UNSEEN_NONE})
    // A post published after the visit is counted.
    expect(unseenState([{id: 'post-d', date: '2026-03-03'}, ...LIST], readUnseenMarker('news')))
      .toEqual({kind: UNSEEN_NEW, count: 1})
    expect(container.childNodes).toHaveLength(0)
  })
})
