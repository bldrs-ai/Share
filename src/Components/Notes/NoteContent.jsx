import React, {ReactElement, useMemo} from 'react'
import Markdown from 'react-markdown'
import {Box, CardContent, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {panelText} from '../../Containers/Shell/panelText'
import {useIsMobile} from '../Hooks'
import useStore from '../../store/useStore'
import {modifyPlaceMarkHash, parsePlacemarkFromURL} from '../Markers/hashState'
import {getHashParamsFromHashStr, getObjectParams} from '../../utils/location'
import {HASH_PREFIX_CAMERA} from '../Camera/hashState'
import {HASH_PREFIX_NOTES, HASH_PREFIX_COMMENT} from './hashState'
import RefChip from '../Bot/RefChip'
import {refOfLinkUri} from '../../tools/refLinks'
import {noteLinkUri} from './noteMentions'


/**
 * @property {string} markdownContent The note text in markdown format
 * @property {boolean} [isHosted] Drawn in the new shell's Notes panel
 *   (NoteRow): no card padding, paragraphs at body2 with no margins, so
 *   the text sits in the row as the mocks draw it. Links and placemarks
 *   behave the same. Whatever the markdown holds stays inside the panel:
 *   code blocks (fenced and inline), long unbroken strings, wide tables and
 *   images wrap, scroll in their own box or shrink, and never widen the
 *   panel (`hostedContainSx`). An element mention, `[label](ref:<ref>)`
 *   (#2488, noteMentions.js), is drawn as the assistant's element chip
 *   (RefChip), which selects and frames the element, or shows why it can't.
 *   The old shell's Notes draw it as before (react-markdown drops the
 *   `ref:` link).
 * @return {ReactElement}
 */
export default function NoteContent({markdownContent, issueID, commentID, isHosted = false}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const setSelectedPlaceMarkInNoteIdData = useStore((state) => state.setSelectedPlaceMarkInNoteIdData)
  const setSelectedPlaceMarkId = useStore((state) => state.setSelectedPlaceMarkId)

  // eslint-disable-next-line no-unused-vars
  const {selectedPlaceMarkInNoteId, cameraHash, forceMarkerNoteSync} = useStore((state) => ({
    selectedPlaceMarkInNoteId: state.selectedPlaceMarkInNoteId,
    cameraHash: state.cameraHash,
    forceMarkerNoteSync: state.forceMarkerNoteSync,
  }))

  /**
   * @param {string} urlStr
   * @return {string} The transformed URL
   */
  function localizeUrl(urlStr) {
    if (urlStr.includes(location.pathname)) {
      return urlStr.substring(urlStr.indexOf('#'))
    }
    return urlStr
  }

  const noteContentLinksLocalized = useMemo(() => {
    return markdownContent.replace(/\((https?:\/\/[^)]+)\)/g, (_, url) => {
      return `(${modifyPlaceMarkHash(localizeUrl(url), issueID, commentID)})`
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markdownContent])

  /**
   * Handle hyperlink clicks
   *
   * @param {React.MouseEvent<HTMLAnchorElement, MouseEvent>} event
   */
  const handleLinkClick = (event) => {
    const urlStr = event.currentTarget.href

    const placeMarkUrl = parsePlacemarkFromURL(urlStr)

    if (placeMarkUrl) {
      const url = new URL(urlStr)
      const noteHash = getHashParamsFromHashStr(url.hash, HASH_PREFIX_NOTES)
      // Retrieve the note ID from the URL hash
      const commentHash = getHashParamsFromHashStr(url.hash, HASH_PREFIX_COMMENT)

      if (commentHash) {
        const params = Object.values(getObjectParams(`#${commentHash}`))

        if (params) {
          const cameraHash_ = getHashParamsFromHashStr(url.hash, HASH_PREFIX_CAMERA)
          setSelectedPlaceMarkInNoteIdData(params[0], cameraHash_, !forceMarkerNoteSync)
          setSelectedPlaceMarkId(Number(params[0]))
          event.preventDefault() // Prevent the default navigation
        }
      } else if (noteHash) {
        const params = Object.values(getObjectParams(`#${noteHash}`))

        if (params) {
          const cameraHash_ = getHashParamsFromHashStr(url.hash, HASH_PREFIX_CAMERA)
          setSelectedPlaceMarkInNoteIdData(params[0], cameraHash_, !forceMarkerNoteSync)
          setSelectedPlaceMarkId(Number(params[0]))
          event.preventDefault() // Prevent the default navigation
        }
      }
    }
  }

  const headerStyle = {
    fontWeight: 'bold',
    margin: '0.5em 0 0.5em 0',
  }

  const paragraphVariant = isHosted ? 'body2' : 'body1'
  const Wrapper = isHosted ? Box : CardContent
  const wrapperProps = isHosted ?
    {'data-testid': 'note-content', 'sx': hostedContainSx(theme, panelText(isMobile).smallTextSize)} :
    {}
  return (
    <Wrapper {...wrapperProps}>
      <Markdown
        {...(isHosted ? {transformLinkUri: noteLinkUri} : {})}
        components={{
          a: ({href, children, ...props}) => (isHosted && refOfLinkUri(href) !== null ?
            <RefChip refText={refOfLinkUri(href)}>{children}</RefChip> :
            <a
              href={href}
              onClick={handleLinkClick}
              {...props}
            >
              {children}
            </a>
          ),
          h1: ({children}) => <Typography variant='h1' sx={headerStyle}>{children}</Typography>,
          h2: ({children}) => <Typography variant='h2' sx={headerStyle}>{children}</Typography>,
          h3: ({children}) => <Typography variant='h3' sx={headerStyle}>{children}</Typography>,
          h4: ({children}) => <Typography variant='h4' sx={headerStyle}>{children}</Typography>,
          h5: ({children}) => <Typography variant='h5' sx={headerStyle}>{children}</Typography>,
          h6: ({children}) => <Typography variant='h6' sx={headerStyle}>{children}</Typography>,
          p: ({children}) => <Typography variant={paragraphVariant}>{children}</Typography>,
          ul: ({children}) => <Typography variant={paragraphVariant}><ul>{children}</ul></Typography>,
          ol: ({children}) => <Typography variant={paragraphVariant}><ol>{children}</ol></Typography>,
        }}
      >
        {noteContentLinksLocalized}
      </Markdown>
    </Wrapper>
  )
}


/**
 * What keeps a hosted note's markdown inside the panel (#2586). The body is
 * a flex item of a column, whose default `min-width: auto` lets a wide child
 * (a code line, a table) widen the whole thread, so the wrapper opts out of
 * that and each wide kind is contained in its own way:
 *
 * - `pre` (a fenced block) wraps, since a wrapped line still reads and a
 *   panel scrolling sideways does not; a line it cannot break (a hash) is
 *   broken anywhere. It scrolls inside its own box only as a last resort.
 * - inline `code` wraps the same way, in the same mono face.
 * - a `table` is its own scroller, so its columns keep their widths. The
 *   markdown here has no table extension (no remark-gfm), so a GitHub table
 *   arrives as a paragraph of pipes and wraps like any text; this rule is
 *   for the day a plugin renders a real one.
 * - an image shrinks to the panel.
 * - any other long unbroken string (a URL, a hash) breaks anywhere.
 *
 * The old shell's NoteContent (a CardContent) gets none of it.
 *
 * @param {object} theme
 * @param {number} codeSize The mono text's px size (the panel's small size)
 * @return {object} sx for the hosted wrapper
 */
export function hostedContainSx(theme, codeSize) {
  // The same monospace stack the load report card uses; the theme names no
  // Mono token yet.
  const mono = {fontFamily: 'monospace', fontSize: `${codeSize}px`}
  return {
    'minWidth': 0,
    'maxWidth': '100%',
    'overflowWrap': 'anywhere',
    '& img': {maxWidth: '100%', height: 'auto'},
    '& pre': {
      ...mono,
      margin: '4px 0',
      padding: '6px 8px',
      maxWidth: '100%',
      boxSizing: 'border-box',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
      overflowX: 'auto',
      borderRadius: `${theme.shape.borderRadius}px`,
      backgroundColor: theme.palette.action.hover,
    },
    '& code': {...mono, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'},
    '& table': {display: 'block', maxWidth: '100%', overflowX: 'auto', borderCollapse: 'collapse'},
  }
}
