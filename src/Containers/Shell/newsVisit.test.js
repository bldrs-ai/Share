import path from 'path'
import {unseenState, readUnseenMarker, UNSEEN_NEVER, UNSEEN_NEW, UNSEEN_NONE} from '../../utils/unseen'
import NewsVisit from '../../../marketing/src/components/news/NewsVisit'


// A hook only runs under the renderer of the React it was imported from, so
// this test takes React from wherever the component's own `import 'react'`
// resolves: the marketing site's (19) once its packages are installed
// (`bun run build`, CI's build job), and the viewer's (18) in a checkout
// that has only run the root `bun install`, where marketing/node_modules
// does not exist. Naming marketing/node_modules outright would fail the
// pre-commit gate in that second checkout.
const COMPONENT_DIR = path.resolve(__dirname, '../../../marketing/src/components/news')
const fromComponent = (name) => require(require.resolve(name, {paths: [COMPONENT_DIR]}))
const React = fromComponent('react')
const {createElement} = React
const {createRoot} = fromComponent('react-dom/client')
// React 19 exports `act` itself; 18 has it in react-dom/test-utils, which 19
// keeps only as a deprecated alias that warns.
const act = React.act ?? fromComponent('react-dom/test-utils').act


// The real visit, end to end on one side of the seam: the /blog index's
// NewsVisit component writes the marker, and the landing page's reader
// (utils/unseen.js) reads it back. The Playwright build has no marketing
// site, so this, tools/marketing/newsList.test.js (the page mounts it with
// the whole list) and LandingNews.live.spec.ts (a deployed site) are what
// cover the real component; LandingNews.spec.ts uses a stand-in.
const LIST = [
  {id: 'post-c', date: '2026-03-03'},
  {id: 'post-b', date: '2026-02-02'},
]
// The list as the index passes it, from /news.json's own shape.
const NEWS = {posts: LIST.map(({id, date}) => ({slug: id, date}))}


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
    act(() => root.render(createElement(NewsVisit, {list: NEWS})))
    expect(unseenState(LIST, readUnseenMarker('news'))).toEqual({kind: UNSEEN_NONE})
    // A post added after the visit is counted, also one dated before the
    // newest post seen (backdated).
    expect(unseenState([...LIST, {id: 'post-d', date: '2026-02-20'}], readUnseenMarker('news')))
      .toEqual({kind: UNSEEN_NEW, count: 1})
    expect(container.childNodes).toHaveLength(0)
  })
})
