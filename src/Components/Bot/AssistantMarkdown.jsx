import React, {ReactElement, useEffect, useState} from 'react'
import Markdown from 'react-markdown'
import {Box, Link} from '@mui/material'
import {REF_SCHEME, refOfLinkUri, splitMultiRefLinks} from '../../tools/refLinks'
import RefChip, {RefChipModelContext} from './RefChip'
import {loadMarkdownGfm, loadedMarkdownGfm} from './markdownGfm'


/**
 * Only http(s) links are followed, plus `ref:<ref>` element mentions (#1673;
 * tools/refLinks.js), which `LinkOrText` renders as chips. The default
 * allows `mailto:` and `tel:` too, which a model reply has no business
 * offering; anything else (a `javascript:` URL, a relative path that would
 * navigate Share itself, a `ref:` with a malformed ref) is rendered as plain
 * text by `LinkOrText`.
 *
 * @param {string} uri
 * @return {string} the URI if it is http(s) or a well-formed `ref:`, else ''
 */
export function allowedLinkUri(uri) {
  if (typeof uri === 'string' && uri.startsWith(REF_SCHEME)) {
    return refOfLinkUri(uri) === null ? '' : uri
  }
  try {
    const {protocol} = new URL(uri)
    return protocol === 'https:' || protocol === 'http:' ? uri : ''
  } catch {
    return ''
  }
}


/**
 * @param {object} props from react-markdown: `href`, `children`
 * @return {ReactElement}
 */
function LinkOrText({href, children}) {
  if (!href) {
    return <>{children}</>
  }
  const ref = refOfLinkUri(href)
  if (ref !== null) {
    return <RefChip refText={ref}>{children}</RefChip>
  }
  return <Link href={href} target='_blank' rel='noopener noreferrer'>{children}</Link>
}


/**
 * A wide table scrolls within the bubble instead of widening it.
 *
 * @param {object} props from react-markdown
 * @return {ReactElement}
 */
function ScrollTable({node, ...props}) {
  return (
    <Box sx={{overflowX: 'auto', maxWidth: '100%', my: 0.5}}>
      <table {...props}/>
    </Box>
  )
}


/**
 * The GFM plugin, once loaded; null until then, and if it can't be fetched.
 * Until it is, replies render as plain Markdown (a table shows as its pipes),
 * and re-render with it when it arrives. State is seeded from the module-level
 * cache, so a remount after the first load (BotChat re-parents a reply's bubble
 * when it becomes ratable, #2313) has it from its first commit.
 *
 * @return {?Function} the plugin
 */
function useGfm() {
  const [plugin, setPlugin] = useState(() => loadedMarkdownGfm())
  useEffect(() => {
    let isCurrent = true
    // On a seeded mount this resolves to the same reference, so setPlugin bails
    // out: a deliberate no-op, kept so the unseeded first load needs no branch.
    loadMarkdownGfm().then((loaded) => isCurrent && setPlugin(() => loaded), () => undefined)
    return () => {
      isCurrent = false
    }
  }, [])
  return plugin
}


/**
 * An assistant reply as Markdown (#assist-310). The text can be steered by a
 * model file's contents as much as by the model, so it is rendered as
 * untrusted: react-markdown builds React elements, never HTML strings, and
 * on top of that raw HTML is skipped, images are dropped (a remote image is
 * a tracking pixel), and links open in a new tab for http(s) only.
 *
 * A reply still streaming is re-rendered per chunk; an unclosed `**` or
 * fence is just text until its closer arrives, and a fence left open is a
 * code block to the end, which is what Markdown defines.
 *
 * @property {string} text the reply's Markdown
 * @property {string} [modelRoute] the model the reply was shown with, for its
 *   element chips (RefChip.jsx#RefChipModelContext); the new shell passes it
 * @return {ReactElement}
 */
export default function AssistantMarkdown({text, modelRoute}) {
  const gfm = useGfm()
  return (
    <RefChipModelContext.Provider value={modelRoute}>
      <Box
        sx={{
          'overflowWrap': 'anywhere',
          'minWidth': 0,
          '& > :first-of-type': {mt: 0},
          '& > :last-child': {mb: 0},
          '& p': {my: 0.75},
          '& h1, & h2, & h3, & h4, & h5, & h6': {fontSize: '1rem', fontWeight: 500, lineHeight: 1.4, mt: 1.25, mb: 0.5},
          '& ul, & ol': {my: 0.75, pl: 3},
          '& li': {my: 0.25},
          '& blockquote': {
            my: 0.75, mx: 0, pl: 1.5,
            borderLeft: (theme) => `3px solid ${theme.palette.divider}`,
            color: 'text.secondary',
          },
          '& code': {
            fontFamily: '"Roboto Mono", monospace',
            fontSize: '0.85em',
            px: 0.5,
            borderRadius: '4px',
            backgroundColor: (theme) => theme.palette.action.hover,
          },
          '& pre': {
            my: 0.75, p: 1, borderRadius: '4px', overflowX: 'auto', maxWidth: '100%',
            backgroundColor: (theme) => theme.palette.action.hover,
            // Scrolls rather than wraps, so the break rule above must not apply.
            overflowWrap: 'normal',
          },
          '& pre code': {p: 0, backgroundColor: 'transparent', fontSize: '0.85rem'},
          '& table': {borderCollapse: 'collapse', fontSize: '0.85rem'},
          '& th, & td': {
            border: (theme) => `1px solid ${theme.palette.divider}`, px: 1, py: 0.5, textAlign: 'left', verticalAlign: 'top',
          },
          '& th': {fontWeight: 500},
          '& hr': {border: 0, borderTop: (theme) => `1px solid ${theme.palette.divider}`, my: 1},
        }}
      >
        <Markdown
          remarkPlugins={gfm ? [gfm] : []}
          skipHtml
          disallowedElements={['img']}
          transformLinkUri={allowedLinkUri}
          components={{a: LinkOrText, table: ScrollTable}}
        >
          {splitMultiRefLinks(text)}
        </Markdown>
      </Box>
    </RefChipModelContext.Provider>
  )
}
