import {useEffect, useRef} from 'react'
import {getIssues} from '../../net/github/Issues'
import {GitHubRateLimitError, rateLimitMessage} from '../../net/github/rateLimit'
import useStore from '../../store/useStore'
import debug from '../../utils/debug'
import {getHashParams, getObjectParams} from '../../utils/location'
import {MARKER_COLOR_ACTIVE, MARKER_COLOR_INACTIVE} from '../Markers/component'
import {parsePlacemarkFromIssue, getActivePlaceMarkHash, parsePlacemarkFromURL} from '../Markers/hashState'
import {HASH_PREFIX_NOTES, HASH_PREFIX_COMMENT} from './hashState'


/**
 * One GitHub issue as a note in the store's `notes`. The one mapping for
 * this hook's fetch and for the new shell's list refresh after it creates
 * an issue (issuesToNotes, NoteCardCreate `isHosted`).
 *
 * @param {object} issue An issue from the GitHub API
 * @param {number} index Its place in the list, oldest first
 * @return {object} the note
 */
function issueToNote(issue, index) {
  return {
    index,
    id: issue.id,
    number: issue.number,
    title: issue.title || '',
    body: issue.body || '',
    date: issue.created_at,
    username: issue.user.login,
    avatarUrl: issue.user.avatar_url,
    numberOfComments: issue.comments,
    locked: issue.locked,
    synched: true,
  }
}


/**
 * The repository's issues as the store's `notes`, in this hook's order
 * (oldest first). Reads only: no markers, no selection.
 *
 * @param {Array<object>} issueArr Issues from the GitHub API, newest first
 * @return {Array<object>} the notes
 */
export function issuesToNotes(issueArr) {
  // A copy: the list is the page's kept answer (net/github/keptReads.js).
  return [...issueArr].reverse().map((issue, index) => issueToNote(issue, index))
}


/**
 * The notes work that outlives any button: fetches the repository's issues
 * as notes while Notes is open, turns their placemark links (and a `#m:` in
 * the URL that matches none of them) into the store's `markers`, which
 * usePlacemarks puts down in the scene, scrolls to the note and comment the
 * hash selects, and follows `hashchange` for them.
 *
 * A connector, mounted once for the page by app/PanelHashes.jsx, so a
 * placemark link shows its marker in either shell and whichever Notes button
 * (or none) is drawn (design/new/interface-shell.md Slice 1; DESIGN.md
 * §"Controllers are not components"). It was NotesControl's, and then
 * ShellMounts' as well.
 *
 * @param {boolean} [isBound] Whether Notes is switched on for this page
 *   (`isNotesEnabled`, once the viewer is up). While false the hook fetches
 *   nothing and listens to nothing, as when no NotesControl was mounted.
 */
export default function useNotesSync(isBound = true) {
  const accessToken = useStore((state) => state.accessToken)

  const isNotesVisible = useStore((state) => state.isNotesVisible)

  const isCreateNoteVisible = useStore((state) => state.isCreateNoteVisible)

  const model = useStore((state) => state.model)
  const repository = useStore((state) => state.repository)
  const setNotes = useStore((state) => state.setNotes)
  const setSelectedNoteId = useStore((state) => state.setSelectedNoteId)
  const toggleIsLoadingNotes = useStore((state) => state.toggleIsLoadingNotes)
  const setSelectedCommentId = useStore((state) => state.setSelectedCommentId)
  const selectedNoteId = useStore((state) => state.selectedNoteId)

  const setSnackMessage = useStore((state) => state.setSnackMessage)
  const writeMarkers = useStore((state) => state.writeMarkers)
  const toggleSynchSidebar = useStore((state) => state.toggleSynchSidebar)
  const markers = useStore((state) => state.markers)
  let activePlaceMarkHash = getActivePlaceMarkHash()
  const inactiveColor = MARKER_COLOR_INACTIVE
  const activeColor = MARKER_COLOR_ACTIVE
  const setSelectedPlaceMarkId = useStore((state) => state.setSelectedPlaceMarkId)
  // The newest fetch's number. Only that fetch writes the notes: the effect
  // runs more than once as a model opens, and since the issues are the page's
  // kept answer (net/github/keptReads.js) the runs now resolve together. Each
  // write toggles `synchSidebar`, so two in one render batch toggled it back
  // to where it was, and usePlacemarks's placement (keyed on that toggle)
  // never put the markers down.
  const notesFetch = useRef(0)


  // Fetch issues/notes
  useEffect(() => {
    if (isBound && isNotesVisible) {
      if (!model || !repository) {
        return
      }

      // only want to get issues again if we are not in an issue thread.
      if (selectedNoteId !== null && markers.length > 0) {
        return
      }

      // Clear markers each time useEffect is called
      // writeMarkers(null)

      const thisFetch = ++notesFetch.current
      ;(async () => {
        toggleIsLoadingNotes()
        try {
          const newNotes = []
          let issueIndex = 0
          const issueArr = await getIssues(repository, accessToken)
          debug().log('Notes#useEffect: issueArr: ', issueArr)
          if (thisFetch !== notesFetch.current) {
            return
          }

          // Accumulate markers from all issues
          // A copy: the list is the page's kept answer (net/github/keptReads.js),
          // shared with every later fetch, and reverse() sorts in place.
          const allMarkers = [...issueArr].reverse().flatMap((issue) => {
            newNotes.push(issueToNote(issue, issueIndex++))
            return parseMarker(issue) // Collect markers from this issue
          })
          const tempMarker = parseTempMarker(allMarkers)
          setNotes(newNotes)
          toggleSynchSidebar()
          writeMarkers(tempMarker ? [tempMarker, ...allMarkers] : allMarkers)
        } catch (e) {
          if (thisFetch !== notesFetch.current) {
            return
          }
          // GitHub's hourly limit is not Notes' failure: say what it is and
          // when it ends (net/github/rateLimit.js), as the load alert does.
          setSnackMessage({
            text: e instanceof GitHubRateLimitError ? `Notes: ${rateLimitMessage(e)}` : 'Notes: Cannot fetch from GitHub',
            autoDismiss: true,
          })
        } finally {
          toggleIsLoadingNotes()
        }
      })()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBound, isNotesVisible, model, repository, isCreateNoteVisible, selectedNoteId])

  /**
   * Parses a temporary marker if no markers are active
   *
   * @param {Array} markers_ - Array of marker objects
   * @return {object[]} An array of marker objects with coordinates and other properties.
   */
  function parseTempMarker(markers_) {
    const hasActiveMarker = markers_.some((marker) => marker.isActive)

    if (!hasActiveMarker && activePlaceMarkHash) {
      const markArr = Object.values(getObjectParams(activePlaceMarkHash))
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

        setSelectedPlaceMarkId('temporary')

        return {
          id: 'temporary',
          commentId: null,
          coordinates: coordinates,
          isActive: true,
          activeColor: activeColor,
          inactiveColor: inactiveColor,
        }
      }
    }

    return null
  }

  /**
   * Parses marker from issue
   *
   * @param {object} issue - The issue object
   * @return {object[]} An array of marker objects with coordinates and other properties.
   */
  function parseMarker(issue) {
    const issuePlacemarkUrls = parsePlacemarkFromIssue(issue.body)

    // Accumulate markers for the current issue
    const markers_ = issuePlacemarkUrls.map((url) => {
      const hash = parsePlacemarkFromURL(url)
      const newHash = `${hash};${HASH_PREFIX_NOTES}:${issue.id}`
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
          setSelectedPlaceMarkId(issue.id)
        }

        return {
          id: issue.id,
          commentId: null,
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


  const selectedCommentId = useStore((state) => state.selectedCommentId)
  const lastScrolledCommentId = useRef(null)
  // Reference to the NoteCard element for scrolling
  const activeNoteCardId = useStore((state) => state.activeNoteCardId)


  /**
   * Scrolls to a specific comment within the NoteCard component.
   *
   * @param {number} commentId - The ID of the comment to scroll to.
   */
  function scrollToComment(commentId) {
    const commentElement = document.querySelector(`[data-comment-id="${commentId}"]`)
    if (commentElement) {
      commentElement.scrollIntoView({behavior: 'smooth', block: 'center'})
      // Uncomment the following if camera position setting is required
      // setCameraFromParams(firstCamera, cameraControls);
    }
  }

  /**
   * Scrolls to a specific Note within the NoteCard component.
   *
   * @param {number} noteId - The ID of the comment to scroll to.
   */
  function scrollToNote(noteId = -1) {
    const noteElement = document.querySelector(`[data-note-id="${noteId === -1 ? selectedNoteId : noteId}"]`)
    if (noteElement) {
      noteElement.scrollIntoView({behavior: 'smooth', block: 'start'})
      // setCameraFromParams(firstCamera, cameraControls); // Set camera position if required
    }
  }

  useEffect(() => {
    // Only proceed if `noteCardRef` is set and `selectedCommentId` has changed
    if (selectedCommentId) {
      if (selectedCommentId === -1) {
        scrollToNote()
      } else if (selectedCommentId) {
        scrollToComment(selectedCommentId)
      }
      // Store the last scrolled-to comment ID
      lastScrolledCommentId.current = selectedCommentId
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCommentId, activeNoteCardId])

  useEffect(() => {
  // When the selected note ID is set, scroll to that specific note
    if (selectedNoteId) {
      scrollToNote(selectedNoteId)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNoteId])

  // Selects the note and comment the URL hash names, on mount and on every
  // hashchange. The listener is made by listenForNoteIds, at module level:
  // it stays on `window` for this component's life (its deps are stable
  // setters), so made in this render it would keep this render's scope, and
  // with it the `model` of the render the hook mounted in, across an
  // in-app model switch (open-205, #2019).
  useEffect(
    () => isBound ? listenForNoteIds(setSelectedNoteId, setSelectedCommentId) : undefined,
    [isBound, setSelectedNoteId, setSelectedCommentId])


  useEffect(() => {
    if (isBound && isNotesVisible === false) {
      setSelectedNoteId(null)
    }
  }, [isBound, isNotesVisible, setSelectedNoteId])
}


/**
 * Select the note and comment the URL hash names, now and on each
 * `hashchange`, until the returned cleanup runs. See useNotesSync for why
 * this is at module level.
 *
 * @param {Function} setSelectedNoteId
 * @param {Function} setSelectedCommentId
 * @return {Function} removes the listener
 */
function listenForNoteIds(setSelectedNoteId, setSelectedCommentId) {
  const updateIdsFromHash = () => {
    // Retrieve the note ID from the URL hash
    const noteHash = getHashParams(window.location, HASH_PREFIX_NOTES)
    let noteId = null
    if (noteHash) {
      const noteParts = noteHash.split(':')
      if (noteParts[0] === 'i' && noteParts[1]) {
        noteId = parseInt(noteParts[1], 10)
      }
    }

    // Retrieve the comment ID from the URL hash
    const commentHash = getHashParams(window.location, HASH_PREFIX_COMMENT)
    let commentId = null
    if (commentHash) {
      const commentParts = commentHash.split(':')
      if (commentParts[0] === HASH_PREFIX_COMMENT && commentParts[1]) {
        commentId = parseInt(commentParts[1], 10)
      }
    }

    // Set selected note ID if a valid one is found
    if (noteId) {
      setSelectedNoteId(noteId)
    }

    // Set selected comment ID if a valid one is found
    if (commentId) {
      setSelectedCommentId(commentId)
    } else {
      setSelectedCommentId(-1)
    }
  }

  updateIdsFromHash()
  window.addEventListener('hashchange', updateIdsFromHash)
  return () => window.removeEventListener('hashchange', updateIdsFromHash)
}
