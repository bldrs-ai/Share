import type {Metadata} from 'next'
import {Box, Typography} from '@mui/material'
import NewsShell, {MonoLabel} from '@/components/news/NewsShell'
import {PostCard} from '@/components/news/NewsCards'
import NewsVisit from '@/components/news/NewsVisit'
import {listBlogPosts, toSummary} from '@/lib/blog'
import {newestNews, newsList} from '@/lib/newsList.mjs'
import {SITE_NAME, SITE_URL} from '@/lib/site'


const TITLE = 'News'
const DESCRIPTION =
  'What we\'ve shipped in Bldrs Share and the Conway engine: features, performance work, tech talks and company news.'

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: {
    canonical: '/blog',
    types: {'application/rss+xml': `${SITE_URL}/feed.xml`},
  },
  openGraph: {
    title: `${TITLE} — ${SITE_NAME}`,
    description: DESCRIPTION,
    url: `${SITE_URL}/blog`,
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: `${TITLE} — ${SITE_NAME}`,
    description: DESCRIPTION,
  },
}


/**
 * The News index, in the shell2 landing page's look (NewsShell): a hero
 * with the landing's mono overline and letterspaced title, the newest post
 * as a wide card, then the rest grouped by year in a two-column grid.
 */
export default async function BlogIndexPage() {
  const all = await listBlogPosts()
  const posts = all.map(toSummary)
  // Major updates are pinned above everything else: the newest as a wide
  // card, the rest of them beside each other under it. Minor updates
  // follow, grouped by year. (marketing/SOCIAL.md: the same split drives
  // what is pinned on social and what goes out in the drip.)
  const majors = posts.filter((p) => p.update === 'major')
  const [latest, ...otherMajors] = majors
  const rest = posts.filter((p) => p.update !== 'major')
  const years = [...new Set(rest.map((p) => p.date.slice(0, 4)))]
  return (
    <NewsShell wide>
      {/* Resets the viewer's News badge on this device (D21); only the
          newest day's posts are passed, all the visit's marker keeps. */}
      <NewsVisit newest={newestNews(newsList(all))}/>
      <Box sx={{textAlign: 'center', mb: {xs: 4, md: 6}}}>
        <MonoLabel sx={{mb: 1.5}}>Fastest browser-based CAD</MonoLabel>
        <Typography
          component="h1"
          sx={{
            fontSize: {xs: 26, sm: 34},
            fontWeight: 400,
            letterSpacing: '0.22em',
            textTransform: 'uppercase',
          }}
        >
          Bldrs News
        </Typography>
        <Typography sx={{fontSize: 16, lineHeight: 1.5, mt: 1.5, mx: 'auto', maxWidth: 560, color: 'text.secondary'}}>
          {DESCRIPTION}
        </Typography>
      </Box>

      {latest && (
        <Box component="section" aria-label="Major updates" sx={{mb: {xs: 4, md: 6}}}>
          <MonoLabel component="h2" sx={{mb: 1}}>Major updates</MonoLabel>
          <PostCard post={latest} isFeatured/>
          {otherMajors.length > 0 && (
            <Box
              component="ul"
              sx={{
                listStyle: 'none',
                p: 0,
                m: 0,
                mt: 1.5,
                display: 'grid',
                gridTemplateColumns: {xs: '1fr', sm: '1fr 1fr'},
                gap: 1.5,
              }}
            >
              {otherMajors.map((post) => (
                <Box component="li" key={post.slug}><PostCard post={post}/></Box>
              ))}
            </Box>
          )}
        </Box>
      )}

      {rest.length > 0 && <MonoLabel component="h2" sx={{mb: 2, fontSize: 13}}>Updates</MonoLabel>}

      {years.map((year) => (
        <Box key={year} component="section" aria-label={year} sx={{mb: {xs: 4, md: 5}}}>
          <MonoLabel component="h3" sx={{mb: 1, fontSize: 11}}>{year}</MonoLabel>
          <Box
            component="ul"
            sx={{
              listStyle: 'none',
              p: 0,
              m: 0,
              display: 'grid',
              gridTemplateColumns: {xs: '1fr', sm: '1fr 1fr'},
              gap: 1.5,
            }}
          >
            {rest.filter((p) => p.date.startsWith(year)).map((post) => (
              <Box component="li" key={post.slug}>
                <PostCard post={post}/>
              </Box>
            ))}
          </Box>
        </Box>
      ))}
    </NewsShell>
  )
}
