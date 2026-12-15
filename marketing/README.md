# Bldrs.ai marketing site

Next.js (App Router) + MUI v5. Server-side rendered, statically exported to plain
HTML at build time — crawlers, social-card scrapers, and humans get the real page,
not an SPA shell.

This is a **sibling build** to the viewer SPA in `../src`. The viewer keeps its
esbuild pipeline; this site owns specific marketing routes (listed below).
**Root `/` stays with the SPA** — it redirects through react-router to the
homepage IFC model at `/share/v/p/index.ifc` and must not be claimed here.

## Routes

| Path | Source |
|---|---|
| `/about` | `src/app/about/page.tsx` — primary marketing landing |
| `/pricing` | `src/app/pricing/page.tsx` |
| `/services` | `src/app/services/page.tsx` |
| `/privacy` | `src/app/privacy/page.tsx` |
| `/tos` | `src/app/tos/page.tsx` |
| `/help/native-cad-files` | `src/app/help/native-cad-files/page.tsx` — linked from the viewer's native-CAD alert |
| `/help/assistant-models` | `src/app/help/assistant-models/page.tsx` — linked from the assistant's settings (Share#2509) |
| `/blog` | `src/app/blog/page.tsx` — News: auto-listed from `content/blog/*.mdx`, major updates pinned; a visit resets the viewer's News badge (below) |
| `/blog/<slug>` | `src/app/blog/[slug]/page.tsx` |
| `/sitemap.xml` | `src/app/sitemap.ts` |
| `/robots.txt` | `src/app/robots.ts` |
| `/feed.xml` | `src/app/feed.xml/route.ts` — RSS |
| `/news.json` | `src/app/news.json/route.ts`: published posts' slug and date, newest first, for the viewer's News badge |

**The News badge.** The viewer's landing page badges its News link with the
posts listed now that weren't listed when this device last opened `/blog`
(a dot before the first visit), so a backdated post still counts. It reads `/news.json`; the `/blog` index records the visit in
`localStorage` (`src/components/news/NewsVisit.tsx`, through
`src/lib/newsList.mjs`, which uses the viewer's own `src/utils/unseen.js`).
A post's own page doesn't reset it. The rule and its reasons:
`design/new/interface-shell.md` Follow-up AL and D21.

Routes that **don't** live here:

- `/` — SPA, redirects to the homepage IFC model
- `/share/*` — SPA (the viewer)

## Dev loop

```bash
cd marketing
bun install
bun run dev            # http://localhost:3000
bun run build          # emits ./out/ (static HTML)
bun run typecheck      # tsc --noEmit
bun run lint           # next lint
```

`bun run build` produces `out/` with one `index.html` per route. No Node server is
needed to serve the result.

## Adding a blog post

1. Create `content/blog/<YYYY-MM-DD-slug>.mdx`.
2. Frontmatter (required keys):
   ```yaml
   ---
   title: "Post title"
   date: "2026-05-01"
   description: "One-sentence summary — used for meta description, OG, RSS."
   author: "Name"
   category: "ai-update" | "company" | "tech" | "feature" | "performance"
   tags: ["tag1", "tag2"]
   ogImage: "/blog/post-slug-og.png"   # optional, defaults to /og-default.png
   update: "major" | "minor"           # optional, defaults to minor; see SOCIAL.md
   social:
     hook: "One line for social"        # optional; posts without one stay off the calendar
   draft: true                          # optional: written but unlisted until the feature launches
   ---
   ```
3. Write the body in MDX. Headings, lists, code blocks, links all map to the
   site's MUI typography automatically (see `src/components/MdxContent.tsx`).
4. `bun run build` picks it up — no code changes needed. The route, sitemap, and
   RSS feed and `/news.json` all update.

Back-dated posts are fine: date a post by when its work shipped. The index
sorts by `date`. Major updates are pinned above the rest, and
[SOCIAL.md](SOCIAL.md) says when each post goes out on social.

Every page is drawn to match the new app shell's landing page
(`?feature=shell2`, `design/new/interface-shell.md` §2.9): the sheet-grid
ground (`SiteGround`), the nav (`SiteNav`) and the footer (`SiteFooter`) in
`src/components/`. News uses `news/NewsShell.tsx`; privacy, terms and help use
`PageShell`; about, pricing and services compose the three parts themselves.
Colours come from `theme.palette.shell` (`src/lib/theme.ts`, mirrored from the
SPA's `src/theme/Palette.js`). A server component can't pass an `sx` callback,
so it names a shell colour by palette path (`'shell.accent'`,
`'shell.edge'`); a client component may read `theme.palette.shell` directly.

MDX has no GFM plugin here: write lists, not Markdown tables, and keep a
bare `<` or `{` out of the text.

The filename's `-` slug (minus `.mdx`) is the URL slug. Frontmatter `slug` is
ignored to keep filenames and routes in sync.

### AI-generated posts workflow

The recommended pipeline for the regular AI-update cadence:

1. Scheduled GitHub Action runs the generator → produces a new `.mdx` under
   `content/blog/`.
2. Action opens a PR with the new file.
3. Human reviewer edits/approves/merges.
4. Production rebuild emits the new post.

No CMS, no DB. PRs are the audit trail.

## SEO checklist

What this scaffold already delivers:

- ✅ Per-page `<title>`, meta description, canonical URL (`generateMetadata`).
- ✅ Open Graph + Twitter Card on every page.
- ✅ JSON-LD `SoftwareApplication` (about) and `Article` (blog posts).
- ✅ Auto-generated `sitemap.xml` and `robots.txt`.
- ✅ RSS at `/feed.xml`.
- ✅ Static HTML output — crawlers see real content, not a loading skeleton.

What still needs you:

- ⚠️ Drop a real `public/og-default.png` (1200×630). Currently referenced but
  not committed. Per-post `ogImage` overrides this.
- ⚠️ `SITE_URL` in `src/lib/site.ts` defaults to `https://bldrs.ai`. Override
  via `NEXT_PUBLIC_SITE_URL` at build time for staging deploys.
- ⚠️ Set up Google Search Console → submit the sitemap once deployed.

## Deploy

The marketing build is chained into the root SPA build, not a sibling
process. `bun run build` runs `build-share` → `build-marketing`
(`tools/marketing/build.js`). Playwright's webServer sets
`SKIP_MARKETING=true` so that script exits before the Next.js
install+export — no flow spec loads marketing routes. Production
builds still overlay. The script:

1. `bun install --frozen-lockfile` inside `marketing/`.
2. `bun run build` inside `marketing/` → `marketing/out/`.
3. `cpSync('marketing/out', 'docs', {recursive: true})` to overlay.

The same script runs for `bun run serve` (the dev loop already builds the
SPA before serving — marketing piggybacks on that), and for Netlify
deploys via `netlify.toml`. One pipeline, no dev↔prod drift.

Marketing routes land in their own subdirectories
(`/about/index.html`, `/pricing/index.html`, …). Netlify (and the dev
proxy) resolve static files before consulting `public/_redirects`, so
those win as 200 pre-rendered HTML. `public/_redirects` carries an
explicit SPA allowlist (`/share/*`, `/ipsum`, `/popup-auth`,
`/popup-callback`) so unmatched paths 404 instead of returning the SPA
shell with HTTP 200 — a soft-404 SEO trap. Add a new entry there when
adding a top-level SPA route; both Netlify and `tools/esbuild/proxy.js`
read the same file via `tools/netlify/redirects.js`.

The marketing build deliberately emits no `out/index.html` (root
`page.tsx` was removed), so the overlay does not clobber the SPA's
`docs/index.html` — `/` keeps its react-router redirect to the
homepage IFC model.

### Local preview options

Marketing-only iteration with HMR (no viewer):

```bash
cd marketing
bun install
bun run dev                         # http://localhost:3000
```

Full prod-shape preview (viewer + marketing, merged tree):

```bash
bun run serve                       # builds both, serves on :8080
```

Just the marketing static export, no viewer:

```bash
cd marketing && bun run build
npx serve out                    # http://localhost:3000
```

### GitHub Pages

Workable but messier — the existing SPA-on-GH-Pages 404 redirect hack in
`../public/index.html` conflicts with marketing's static HTML. If going
this route, use a custom 404 only inside `/share/`.

## Why not extend the SPA's esbuild build?

- The SPA bundle pulls in Three.js, Conway WASM, web-ifc, Auth0, Sentry,
  Zustand, MUI. Marketing pages need none of it. Two builds = marketing pages
  are 50KB of HTML+CSS+font, not 5MB of viewer.
- esbuild has no first-class SSR. Helmet metadata stays runtime-only — invisible
  to crawlers and social-card scrapers, which is the whole point of the move.
- The viewer's global `overflow:hidden`/`position:fixed` body styling fights
  document-flow layouts. PR #1473's `MarketingLayout` worked around this in a
  `useEffect`. A separate build sidesteps the problem entirely.

## Why not a Next.js monorepo for both?

- Porting the Three.js + WASM + Conway pipeline into Next.js's webpack/Turbopack
  is multi-week work with zero SEO upside (the viewer doesn't need crawling).
- The SPA's bundling is tuned and stable; this scaffold keeps that intact.
