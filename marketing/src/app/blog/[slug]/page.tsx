import type {Metadata} from 'next'
import {notFound} from 'next/navigation'
import Link from 'next/link'
import {Box, Link as MuiLink, Typography} from '@mui/material'
import NewsShell from '@/components/news/NewsShell'
import {PostMeta, PostNav} from '@/components/news/NewsCards'
import MdxContent from '@/components/MdxContent'
import {getBlogPost, getBlogPostWithNeighbours, listBlogPosts, toSummary} from '@/lib/blog'
import {OG_IMAGE, SITE_NAME, SITE_URL} from '@/lib/site'


/**
 * Pre-render every blog post at build time. New posts under content/blog/*.mdx
 * get static routes on the next build — no code change needed.
 */
export async function generateStaticParams() {
  const posts = await listBlogPosts()
  return posts.map((p) => ({slug: p.slug}))
}


export async function generateMetadata({
  params,
}: {
  params: Promise<{slug: string}>
}): Promise<Metadata> {
  const {slug} = await params
  const post = await getBlogPost(slug)
  if (!post) {
    return {title: 'Post not found'}
  }
  const url = `${SITE_URL}/blog/${post.slug}`
  const image = post.ogImage ? `${SITE_URL}${post.ogImage}` : OG_IMAGE
  return {
    title: post.title,
    description: post.description,
    alternates: {canonical: `/blog/${post.slug}`},
    openGraph: {
      title: `${post.title} — ${SITE_NAME}`,
      description: post.description,
      url,
      type: 'article',
      publishedTime: post.date,
      authors: post.author ? [post.author] : undefined,
      tags: post.tags,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${post.title} — ${SITE_NAME}`,
      description: post.description,
      images: [image],
    },
  }
}


export default async function BlogPostPage({
  params,
}: {
  params: Promise<{slug: string}>
}) {
  const {slug} = await params
  const {post, newer, older} = await getBlogPostWithNeighbours(slug)
  if (!post) {
    notFound()
  }

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    'headline': post.title,
    'description': post.description,
    'datePublished': post.date,
    'author': post.author ? {'@type': 'Person', 'name': post.author} : undefined,
    'publisher': {
      '@type': 'Organization',
      'name': SITE_NAME,
      'url': SITE_URL,
    },
    'mainEntityOfPage': `${SITE_URL}/blog/${post.slug}`,
    'image': post.ogImage ? `${SITE_URL}${post.ogImage}` : OG_IMAGE,
  }

  return (
    <NewsShell>
      {/* JSON-LD as a plain inline <script> — see about/page.tsx for rationale. */}
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{__html: JSON.stringify(jsonLd)}}
      />

      <Box component="article">
        <MuiLink
          component={Link}
          href="/blog"
          underline="hover"
          sx={{display: 'inline-block', mb: 3, fontSize: 14, color: 'text.secondary'}}
        >
          ← All news
        </MuiLink>
        <PostMeta post={toSummary(post)} author={post.author}/>
        <Typography
          component="h1"
          sx={{
            fontSize: {xs: 30, sm: 40},
            fontWeight: 500,
            lineHeight: 1.15,
            letterSpacing: '-0.015em',
            mt: 1.5,
            mb: 2,
          }}
        >
          {post.title}
        </Typography>
        <Typography sx={{fontSize: {xs: 17, sm: 19}, lineHeight: 1.5, color: 'text.secondary', mb: 4}}>
          {post.description}
        </Typography>
        <Box sx={{borderTop: 1, borderColor: 'divider', pt: 1}}>
          <MdxContent source={post.body}/>
        </Box>
      </Box>

      <PostNav newer={newer && toSummary(newer)} older={older && toSummary(older)}/>
    </NewsShell>
  )
}
