import {listBlogPosts} from '@/lib/blog'
import {newsList} from '@/lib/newsList.mjs'


// As feed.xml: a Route Handler is emitted under output:'export' only when
// it declares itself static. The file lands at out/news.json, overlaid
// beside the SPA at /news.json (tools/marketing/build.js), where the
// landing page's News badge reads it (src/Containers/Shell/landingNews.js).
export const dynamic = 'force-static'


export async function GET(): Promise<Response> {
  const list = newsList(await listBlogPosts())
  return new Response(JSON.stringify(list), {
    headers: {'content-type': 'application/json; charset=utf-8'},
  })
}
