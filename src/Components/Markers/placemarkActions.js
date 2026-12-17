import {HASH_PREFIX_COMMENT, HASH_PREFIX_NOTES} from '../Notes/hashState'
import {HASH_PREFIX_PLACE_MARK} from './hashState'


/**
 * The URL hash that names a selected note marker: its coordinates, its note
 * and comment, and the camera token the note carries.
 *
 * @param {object} marker A store marker `{id, commentId, coordinates}`
 * @param {string} [cameraHash] The store's `cameraHash` (a `c:` set)
 * @return {string}
 */
export function selectedMarkerHash({id, commentId, coordinates}, cameraHash) {
  const coordinatesHash = `#${HASH_PREFIX_PLACE_MARK}:${coordinates.join(',')}`
  const issueHash = `;${HASH_PREFIX_NOTES}:${id}${commentId ? `;${HASH_PREFIX_COMMENT}:${commentId}` : ''}`
  return `${coordinatesHash}${issueHash}${cameraHash ? `;${cameraHash}` : ''}`
}


/**
 * Make the URL show the selected placemark. A note's marker writes its
 * coordinates, note, comment and camera as a new history entry (a selection
 * is a step of its own); a temporary marker (one just dropped, not yet in a
 * note) writes its own id.
 *
 * @param {object} args
 * @param {string|number|null} args.selectedPlaceMarkId The store's selected id
 * @param {Array<object>} args.markers The store's markers
 * @param {string} [args.cameraHash]
 * @param {Function} args.isTemporaryMarker `(id) => boolean`, whether the
 *   PlaceMark holds an unsaved marker of that id
 * @param {object} [args.location] Where to write, the page's by default
 * @return {boolean} whether a hash was written
 */
export function writeSelectedPlaceMarkHash({
  selectedPlaceMarkId, markers, cameraHash, isTemporaryMarker, location = window.location,
}) {
  if (!selectedPlaceMarkId || !markers || markers.length === 0) {
    return false
  }
  const selectedMarker = markers.find((marker) =>
    marker.id === selectedPlaceMarkId || marker.commentId === selectedPlaceMarkId)
  if (selectedMarker) {
    location.hash = selectedMarkerHash(selectedMarker, cameraHash)
    return true
  }
  if (isTemporaryMarker(selectedPlaceMarkId)) {
    location.hash = `#${selectedPlaceMarkId}`
    return true
  }
  return false
}
