import {useEffect, useState} from 'react'
import * as Sentry from '@sentry/react'
import debug from '../../utils/debug'
import {getIssueComments} from '../../net/github/Issues'
import {GitHubRateLimitError, rateLimitMessage} from '../../net/github/rateLimit'
import {getObjectParams} from '../../utils/location'
import useStore from '../../store/useStore'
import {parsePlacemarkFromIssue, getActivePlaceMarkHash, parsePlacemarkFromURL} from '../Markers/hashState'
import {HASH_PREFIX_NOTES, HASH_PREFIX_COMMENT} from './hashState'


/**
 * The selected note's comments and their placemarks: fetches the comments
 * of the note `selectedNoteId` names whenever it or `commentMutatedSignal`
 * changes, writes them to the store's `comments`, and writes the note's own
 * marker with the comments' markers to `markers`.
 *
 * One hook for both lists that show a note's thread, so the thread's data
 * flow is the same in either shell: the old shell's `Notes.jsx` and the new
 * shell's `HostedNotes.jsx` (design/new/interface-shell.md, "Follow-up B").
 * Moved here from `Notes.jsx` unchanged.
 *
 * @return {object} `{hasError, selectedNote}`: whether the fetch failed
 *   with an error other than GitHub's rate limit (the caller shows
 *   ApplicationError), and the selected note, or null
 */
export default function useNoteComments() {
  const accessToken = useStore((state) => state.accessToken)
  const notes = useStore((state) => state.notes)
  const repository = useStore((state) => state.repository)
  const selectedNoteId = useStore((state) => state.selectedNoteId)
  const setComments = useStore((state) => state.setComments)
  const commentMutatedSignal = useStore((state) => state.commentMutatedSignal)

  // Access markers and the necessary store functions
  const markers = useStore((state) => state.markers)
  const setSelectedPlaceMarkId = useStore((state) => state.setSelectedPlaceMarkId)
  const writeMarkers = useStore((state) => state.writeMarkers)

  const toggleSynchSidebar = useStore((state) => state.toggleSynchSidebar)
  const setSnackMessage = useStore((state) => state.setSnackMessage)

  const [hasError, setHasError] = useState(false)

  const selectedNote =
        (notes && selectedNoteId) ?
          notes.filter((issue) => issue.id === selectedNoteId)[0] :
          null

  const handleError = (err) => {
    if (!err) {
      return
    }
    // GitHub's hourly limit is expected and self-healing, not a fault to
    // fix: say what it is and when it ends, as NotesControl and the load
    // alert do, and keep it out of Sentry (net/github/rateLimit.js).
    if (err instanceof GitHubRateLimitError) {
      setSnackMessage({text: `Notes: ${rateLimitMessage(err)}`, autoDismiss: true})
      return
    }
    Sentry.captureException(err)
    setHasError(true)
  }


  // Fetch comments based on selected note id
  useEffect(() => {
    (async () => {
      try {
        if (!repository) {
          debug().warn('IssuesControl#Notes: 1, no repo defined')
          return
        }
        if (!selectedNoteId || !selectedNote) {
          return
        }

        const newComments = []
        const commentMarkers = [] // Array to store markers parsed from comments
        const commentArr = await getIssueComments(repository, selectedNote.number, accessToken)
        debug().log('Notes#useEffect: commentArr: ', commentArr)

        // Get the main issue marker
        const issueMarker = getMarkerById(selectedNoteId)

        // Process each comment
        if (commentArr) {
          commentArr.forEach((comment) => {
            newComments.push({
              id: comment.id,
              body: comment.body,
              date: comment.created_at,
              username: comment.user.login,
              avatarUrl: comment.user.avatar_url,
              synched: true,
            })

            // Parse marker data from the comment
            const commentMarker = parseComment(comment)
            // Check if commentMarker is an array and has coordinates
            if (Array.isArray(commentMarker) && commentMarker.length > 0) {
              commentMarkers.push(...commentMarker) // Spread the array elements into commentMarkers
            }
          })
        }

        // Combine the issue marker and comment markers
        const hasActiveMarker = commentMarkers.some((marker) => marker.isActive)

        if (issueMarker) {
          issueMarker.isActive = !(hasActiveMarker)
          if (issueMarker.isActive) {
            setSelectedPlaceMarkId(issueMarker.id)
          }
        }
        const allMarkers = issueMarker ? [issueMarker, ...commentMarkers] : commentMarkers

        // Update state with new comments and markers
        setComments(newComments)
        toggleSynchSidebar()
        writeMarkers(allMarkers)
      } catch (e) {
        debug().warn('failed to fetch comments: ', e)
        handleError(e)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNote, commentMutatedSignal])


  /**
   * Parses a comment to extract placemark markers.
   *
   * This function processes the body of a comment to extract placemark URLs,
   * generates marker data, and determines their active/inactive state.
   *
   * @param {object} comment The comment object containing the body and metadata.
   * @param {string} comment.body The text of the comment to parse for placemark URLs.
   * @param {number} comment.id The unique identifier for the comment.
   * @return {object[]} An array of marker objects with coordinates and other properties.
   */
  function parseComment(comment) {
    const inactiveColor = 0xA9A9A9
    const activeColor = 0xff0000
    const issuePlacemarkUrls = parsePlacemarkFromIssue(comment.body)
    let activePlaceMarkHash = getActivePlaceMarkHash()

    // Accumulate markers for the current issue
    const markers_ = issuePlacemarkUrls.map((url) => {
      const hash = parsePlacemarkFromURL(url)
      const newHash = `${hash};${HASH_PREFIX_NOTES}:${selectedNoteId};${HASH_PREFIX_COMMENT}:${comment.id}`
      let isActive = false

      const markArr = Object.values(getObjectParams(hash))
      const lastElement = markArr[5].split(';')[0]

      if (markArr.length === 6) {
        const coordinates = [
          parseFloat(markArr[0]),
          parseFloat(markArr[1]),
          parseFloat(markArr[2]),
          parseFloat(markArr[3]),
          parseFloat(markArr[4]),
          parseFloat(lastElement),
        ]

        if (activePlaceMarkHash && hash.startsWith(activePlaceMarkHash)) {
          activePlaceMarkHash = newHash
          isActive = true
          setSelectedPlaceMarkId(comment.id)
        }

        return {
          id: selectedNoteId,
          commentId: comment.id,
          coordinates: coordinates,
          isActive: isActive,
          activeColor: activeColor,
          inactiveColor: inactiveColor,
        }
      }
      return null
    }).filter(Boolean) // Filter out any null values

    return markers_ // Return accumulated markers for the issue
  }


  /**
   * Gets a marker given a marker ID
   *
   * @param {string} id - The marker ID
   * @return {object[]} An array of marker objects with coordinates and other properties.
   */
  function getMarkerById(id) {
    return markers.find((marker) => marker.id === id)
  }


  return {hasError, selectedNote}
}
