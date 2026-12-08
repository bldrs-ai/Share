#!/usr/bin/env node
/**
 * Prints the News social calendar (marketing/SOCIAL.md):
 *
 *   bun run social-plan                     # from today, as Markdown
 *   bun run social-plan -- --start 2026-12-08 --json
 *
 * Reads content/blog/*.mdx frontmatter; the rules are in socialPlan.mjs.
 */
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import matter from 'gray-matter'
import {planSocial} from './socialPlan.mjs'


const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://bldrs.ai').replace(/\/$/, '')
const here = path.dirname(fileURLToPath(import.meta.url))
const contentDir = path.join(here, '..', 'content', 'blog')

const args = process.argv.slice(2)
const startIdx = args.indexOf('--start')
const start = startIdx >= 0 ? args[startIdx + 1] : new Date().toISOString().slice(0, 10)
const asJson = args.includes('--json')

const posts = fs.readdirSync(contentDir).filter((f) => f.endsWith('.mdx')).map((f) => {
  const {data} = matter(fs.readFileSync(path.join(contentDir, f), 'utf8'))
  // Frontmatter dates may be parsed as Date by YAML; normalise to the string.
  const date = data.date instanceof Date ? data.date.toISOString().slice(0, 10) : String(data.date)
  return {...data, date, slug: f.replace(/\.mdx$/, '')}
})
const bySlug = Object.fromEntries(posts.map((p) => [p.slug, p]))

const plan = planSocial(posts, {start}).map((e) => {
  const p = bySlug[e.slug]
  return {
    ...e,
    title: p.title,
    url: `${SITE_URL}/blog/${e.slug}`,
    hook: p.social.hook,
    hashtags: (p.tags ?? []).slice(0, 3).map((t) => `#${t.replace(/[^a-z0-9]/gi, '')}`),
  }
})

if (asJson) {
  console.log(JSON.stringify(plan, null, 2))
} else {
  console.log(`# News social calendar from ${start}\n`)
  for (const e of plan) {
    const verb = {pin: '📌 Post and pin', post: 'Post', unpin: 'Unpin'}[e.action]
    console.log(`- **${e.date}** · ${verb}: ${e.title}`)
    if (e.action !== 'unpin') {
      console.log(`  - ${e.hook} ${e.hashtags.join(' ')}`)
      console.log(`  - ${e.url}`)
    }
  }
}
