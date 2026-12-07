'use client'
// Client for the same reason as NewsShell: sx callbacks read the theme.
import Link from 'next/link'
import {Box, ButtonBase, Stack, Typography} from '@mui/material'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import {MONO_FONT_FAMILY} from '@/lib/theme'
import {MonoLabel} from './NewsShell'


/** The fields a card shows; a subset of BlogPost so no MDX body is sent to the client. */
export interface PostSummary {
  slug: string
  title: string
  date: string
  description: string
  category: string
  tags?: string[]
  update?: 'major' | 'minor'
}


/** Words for the category chip; the frontmatter key stays the value. */
const CATEGORY_LABELS: Record<string, string> = {
  'tech': 'Tech',
  'company': 'Company',
  'ai-update': 'AI',
  'feature': 'Feature',
  'performance': 'Performance',
}


/**
 * `Dec 07, 2026`, in UTC: these pages are prerendered, and a date-only ISO
 * string parses as UTC midnight, so a build west of UTC would otherwise
 * print the day before (see the note in the old blog/page.tsx).
 *
 * @param iso YYYY-MM-DD
 * @return The display date
 */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  })
}


/**
 * The card's mono meta line: date · category.
 *
 * @param post The post
 * @param author Shown after the category on a post page
 */
export function PostMeta({post, author}: {post: PostSummary, author?: string}) {
  return (
    <MonoLabel sx={{fontSize: 11}}>
      <Box component="time" dateTime={post.date}>{formatDate(post.date)}</Box>
      {' · '}
      {CATEGORY_LABELS[post.category] ?? post.category}
      {post.update === 'major' ? ' · Major update' : ''}
      {author ? ` · ${author}` : ''}
    </MonoLabel>
  )
}


/**
 * One post in the index: a capsule like the landing page's sample cards
 * (Landing.jsx#SampleCard): paper fill, edge hairline, accent border on
 * hover and focus.
 *
 * @param post The post
 * @param isFeatured The newest post: larger title, full width
 */
export function PostCard({post, isFeatured = false}: {post: PostSummary, isFeatured?: boolean}) {
  return (
    <ButtonBase
      component={Link}
      href={`/blog/${post.slug}`}
      focusRipple
      sx={{
        'display': 'flex',
        'flexDirection': 'column',
        'alignItems': 'stretch',
        'justifyContent': 'flex-start',
        'textAlign': 'left',
        'height': '100%',
        'p': isFeatured ? {xs: 2.5, sm: 4} : 2.5,
        'gap': 1,
        'color': 'text.primary',
        'backgroundColor': (theme) => theme.palette.shell.paper,
        'border': 1,
        'borderColor': (theme) => theme.palette.shell.edge,
        'borderRadius': (theme) => `${theme.shape.borderRadius}px`,
        'transition': 'border-color 150ms cubic-bezier(0.4, 0, 0.2, 1)',
        '&:hover, &.Mui-focusVisible': {borderColor: (theme) => theme.palette.shell.accent},
        '&:hover .NewsCard-more': {color: (theme) => theme.palette.shell.accent},
      }}
      data-testid={`NewsCard-${post.slug}`}
    >
      <PostMeta post={post}/>
      <Typography
        component="h2"
        sx={{
          fontSize: isFeatured ? {xs: 24, sm: 30} : 19,
          fontWeight: 500,
          lineHeight: 1.25,
          letterSpacing: '-0.01em',
        }}
      >
        {post.title}
      </Typography>
      <Typography sx={{fontSize: isFeatured ? 16 : 14.5, lineHeight: 1.55, color: 'text.secondary'}}>
        {post.description}
      </Typography>
      <Box sx={{flex: 1}}/>
      <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} sx={{mt: 1}}>
        <Typography
          noWrap
          sx={{fontFamily: MONO_FONT_FAMILY, fontSize: 11, color: 'text.secondary', minWidth: 0}}
        >
          {(post.tags ?? []).slice(0, 4).map((t) => `#${t}`).join('  ')}
        </Typography>
        <Typography
          className="NewsCard-more"
          sx={{display: 'inline-flex', alignItems: 'center', gap: 0.5, fontSize: 13, flex: '0 0 auto'}}
        >
          Read <ArrowForwardIcon sx={{fontSize: 15}}/>
        </Typography>
      </Stack>
    </ButtonBase>
  )
}


/**
 * Older/newer links at the foot of a post, as two cards.
 *
 * @param newer The next post forward in time, if any
 * @param older The previous post, if any
 */
export function PostNav({newer, older}: {newer?: PostSummary, older?: PostSummary}) {
  return (
    <Box
      component="nav"
      aria-label="More news"
      sx={{display: 'grid', gridTemplateColumns: {xs: '1fr', sm: '1fr 1fr'}, gap: 1.5, mt: 6}}
    >
      {[{post: older, label: 'Older', Icon: ArrowBackIcon}, {post: newer, label: 'Newer', Icon: ArrowForwardIcon}]
        .map(({post, label, Icon}) => post ? (
          <ButtonBase
            key={label}
            component={Link}
            href={`/blog/${post.slug}`}
            focusRipple
            sx={{
              'display': 'flex',
              'flexDirection': 'column',
              'alignItems': label === 'Newer' ? 'flex-end' : 'flex-start',
              'textAlign': label === 'Newer' ? 'right' : 'left',
              'gap': 0.5,
              'p': 2,
              'color': 'text.primary',
              'backgroundColor': (theme) => theme.palette.shell.paper,
              'border': 1,
              'borderColor': (theme) => theme.palette.shell.edge,
              'borderRadius': (theme) => `${theme.shape.borderRadius}px`,
              '&:hover, &.Mui-focusVisible': {borderColor: (theme) => theme.palette.shell.accent},
              'gridColumn': {sm: label === 'Newer' ? 2 : 1},
            }}
          >
            <MonoLabel sx={{fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 0.5}}>
              {label === 'Older' && <Icon sx={{fontSize: 13}}/>}
              {label}
              {label === 'Newer' && <Icon sx={{fontSize: 13}}/>}
            </MonoLabel>
            <Typography sx={{fontSize: 15, fontWeight: 500, lineHeight: 1.35}}>{post.title}</Typography>
          </ButtonBase>
        ) : null)}
    </Box>
  )
}
