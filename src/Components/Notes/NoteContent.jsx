import React, {ReactElement, useMemo} from 'react'
import Markdown from 'react-markdown'
import {Box, CardContent, Typography} from '@mui/material'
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
 *   behave the same. An element mention, `[label](ref:<ref>)` (#2488,
 *   noteMentions.js), is drawn as the assistant's element chip (RefChip),
 *   which selects and frames the element, or shows why it can't. The old
 *   shell's Notes draw it as before (react-markdown drops the `ref:` link).
 * @return {ReactElement}
 */
export default function NoteContent({markdownContent, issueID, commentID, isHosted = false}) {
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
    {'data-testid': 'note-content', 'sx': {'overflowWrap': 'anywhere', '& img': {maxWidth: '100%'}}} :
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
