import {useEffect, useState} from 'react'


/**
 * The published News posts, newest first, as the marketing build lists
 * them (marketing/src/app/news.json/route.ts). Same origin: the viewer and
 * the marketing site are overlaid into one tree (tools/marketing/build.js),
 * so this is a static file beside /feed.xml, outside the app's `/share`.
 */
export const NEWS_LIST_PATH = '/news.json'


/** The latest the fetch waits for an idle moment. */
const IDLE_TIMEOUT_MS = 2000


/**
 * @param {*} json The parsed body
 * @return {Array<{id: string, date: string}>|null} the posts as unseen
 *   items (utils/unseen.js), or null when the body isn't the list
 */
export function newsItems(json) {
  if (!json || !Array.isArray(json.posts)) {
    return null
  }
  return json.posts
    .filter((post) => typeof post?.slug === 'string' && typeof post?.date === 'string')
    .map((post) => ({id: post.slug, date: post.date}))
}


/**
 * The News list for the landing page's badge, fetched once the page is
 * idle, so it never competes with the home model's load.
 *
 * Any failure gives null, and so no badge, and is not reported: a dev
 * server without `marketing/out` and the Playwright build
 * (SKIP_MARKETING=true) have no list, and a missing badge costs the user
 * nothing.
 *
 * @return {Array<{id: string, date: string}>|null}
 */
export function useNewsItems() {
  const [items, setItems] = useState(null)
  useEffect(() => {
    let isLive = true
    const load = async () => {
      try {
        const response = await fetch(NEWS_LIST_PATH)
        if (!response.ok) {
          return
        }
        const list = newsItems(await response.json())
        if (isLive && list !== null) {
          setItems(list)
        }
      } catch {
        // No list: no badge (above).
      }
    }
    let cancel
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(load, {timeout: IDLE_TIMEOUT_MS})
      cancel = () => window.cancelIdleCallback(handle)
    } else {
      // Safari before 18.
      const handle = setTimeout(load, 0)
      cancel = () => clearTimeout(handle)
    }
    return () => {
      isLive = false
      cancel()
    }
  }, [])
  return items
}
