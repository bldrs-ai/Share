import fs from 'node:fs/promises'
import path from 'node:path'
import matter from 'gray-matter'


/**
 * Blog post categories drive the /blog filter UI and RSS categorization.
 * Add a new value here when introducing a new content stream (e.g. 'release').
 */
export type BlogCategory = 'ai-update' | 'company' | 'tech' | 'feature' | 'performance'

/**
 * How big a post's news is. A major update is pinned at the top of the
 * News index and pinned on social for a while; a minor one goes out in the
 * regular drip (marketing/SOCIAL.md, scripts/socialPlan.mjs). Unset reads
 * as minor, so the two pre-2026 posts need no field.
 */
export type UpdateWeight = 'major' | 'minor'

/** A post's social copy; see marketing/SOCIAL.md. */
export interface SocialFrontmatter {
  /** The post's lead line on social, at most 280 characters with the link. */
  hook: string
}

export interface BlogFrontmatter {
  title: string
  slug: string
  date: string
  description: string
  author?: string
  category: BlogCategory
  tags?: string[]
  ogImage?: string
  update?: UpdateWeight
  social?: SocialFrontmatter
  /**
   * Written but not published: a post about a feature that hasn't launched.
   * A draft gets no route, no index card, no sitemap or RSS entry and no
   * slot on the social calendar; delete the line to publish it.
   */
  draft?: boolean
}

export interface BlogPost extends BlogFrontmatter {
  /** Raw MDX source — compiled per-page by next-mdx-remote. */
  body: string
}

const CONTENT_DIR = path.join(process.cwd(), 'content', 'blog')

/** All posts, newest-first. Read at build time (RSC + generateStaticParams). */
export async function listBlogPosts(): Promise<BlogPost[]> {
  const entries = await fs.readdir(CONTENT_DIR)
  const mdxFiles = entries.filter((f) => f.endsWith('.mdx'))
  const posts = await Promise.all(
    mdxFiles.map(async (file) => {
      const source = await fs.readFile(path.join(CONTENT_DIR, file), 'utf8')
      const {data, content} = matter(source)
      const fm = data as BlogFrontmatter
      // Trust the filename, not the frontmatter, for the URL slug — keeps
      // routes and frontmatter from drifting if someone edits one but not
      // the other.
      const slug = file.replace(/\.mdx$/, '')
      return {...fm, slug, body: content}
    }),
  )
  // Every reader of posts (index, routes, sitemap, RSS) comes through here,
  // so dropping drafts here unpublishes them everywhere at once.
  return posts.filter((p) => !p.draft).sort((a, b) => (a.date < b.date ? 1 : -1))
}

/**
 * A post and its neighbours in time, for the older/newer links at its foot.
 *
 * @param slug The post's slug
 * @return The post (null when there is none) and its neighbours
 */
export async function getBlogPostWithNeighbours(slug: string): Promise<{
  post: BlogPost | null, newer?: BlogPost, older?: BlogPost,
}> {
  const posts = await listBlogPosts()
  const i = posts.findIndex((p) => p.slug === slug)
  if (i < 0) {
    return {post: null}
  }
  // Newest-first: the newer post is the one before this in the list.
  return {post: posts[i], newer: posts[i - 1], older: posts[i + 1]}
}

/**
 * Only what a card shows, so a client component's props don't carry every
 * post's MDX body into the page's payload.
 *
 * @param post A post
 * @return Its card fields
 */
export function toSummary(post: BlogPost) {
  const {slug, title, date, description, category, tags} = post
  return {slug, title, date, description, category, tags, update: post.update ?? 'minor'}
}

export async function getBlogPost(slug: string): Promise<BlogPost | null> {
  const posts = await listBlogPosts()
  return posts.find((p) => p.slug === slug) ?? null
}
