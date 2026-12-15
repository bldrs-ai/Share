'use client'
import {useEffect} from 'react'
// Relative, not `@/lib/...`: the viewer's Jest mounts this component
// (src/Containers/Shell/newsVisit.test.js) and has no `@/` alias.
import {recordNewsVisit} from '../../lib/newsList.mjs'


/**
 * Records a visit to the News index on this device, so the viewer's
 * landing page counts only posts that were not listed at it (its News badge,
 * src/Containers/Shell/Landing.jsx; design/new/interface-shell.md D21).
 * Every visit counts, a direct one too, not only a click on the badge.
 * A post's own page doesn't reset the count. Renders nothing.
 *
 * What it stores is a user-interface state, kept on the device and never
 * sent (design/new/analytics-consent.md, "Where the line is").
 */
export default function NewsVisit({list}: {list: {posts: Array<{slug: string, date: string}>}}) {
  useEffect(() => {
    recordNewsVisit(list)
  }, [list])
  return null
}
