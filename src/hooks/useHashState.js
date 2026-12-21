import {useEffect, useRef} from 'react'
import {useLocation} from 'react-router-dom'
import {
  addHashParams,
  getHashParams,
  hasHashParams,
  hashBodyWithSet,
  removeHashParams,
  removeHashParamsInPlace,
  replaceHash,
  replaceHashParams,
} from '../utils/location'


/**
 * Custom hook to manage hash state synchronization with component state
 *
 * The component's state wins: when it and the hash disagree, the hash is
 * rewritten. How depends on what changed.
 * - The STATE changed (the user opened or closed the panel), or this is the
 *   first run: a new history entry, as it always was, so Back undoes it.
 * - Only the LOCATION changed (a Back or Forward, an in-app open of another
 *   model, a navigation that dropped the hash): the current entry is
 *   rewritten in place (utils/location.js#replaceHashParams), without a new
 *   one. A push there made a new entry after the one Back or Forward had
 *   just reached, which drops every entry ahead of it, so Forward had
 *   nowhere to go (open-205, #2021: a Back to the model the user had left
 *   with the search panel open stripped its `s:` with a push, and Forward to
 *   the next model was gone); and each in-app open with a panel open put
 *   its token back as an entry of its own.
 *
 * @param {string} hashPrefix The hash prefix to use for this state
 * @param {boolean} isStateActive Whether the state is currently active
 * @param {boolean} [isBound] Whether the hash is this hook's to write. While
 *   false it touches nothing, so a panel that is switched off (or not drawn in
 *   this shell) leaves a link's token alone rather than stripping it as
 *   "closed". Binding again counts as a first run, as a remount did when the
 *   control carrying the hook came and went (app/panelHashTable.js).
 * @param {string} [value] For a token that also carries a value which
 *   follows state (the open app in `apps:railing`): the value, '' for none.
 *   The token is then kept at exactly `prefix:value` while active, by the
 *   same two rules: a change of state or value is a new history entry, a
 *   change of location alone is rewritten in place. Left undefined, the
 *   token's value is not this hook's: whatever a link or another writer put
 *   after the prefix (a search's query in `s:`) stays.
 * @param {string} [stepKey] With `value`: the part of it whose change is a
 *   step the user took (which app is open), so a new history entry. A change
 *   to the value that leaves this alone (an app's state as its fields are
 *   typed into) is rewritten in place, like a change of location. Left
 *   undefined, every change of value is a step.
 * @return {void}
 */
export default function useHashState(hashPrefix, isStateActive, isBound = true, value = undefined, stepKey = undefined) {
  const location = useLocation()
  // The state the last run reconciled, undefined before the first run.
  const lastStateRef = useRef(undefined)
  useEffect(() => {
    if (!isBound) {
      lastStateRef.current = undefined
      return
    }
    // What the last run reconciled: open or closed, and the value if owned.
    const stateKey = `${isStateActive}:${stepKey ?? value ?? ''}`
    const isStateChange = lastStateRef.current !== stateKey
    lastStateRef.current = stateKey
    if (isStateActive && value !== undefined) {
      const token = `${hashPrefix}:${value}`
      if (getHashParams(window.location, hashPrefix) !== token) {
        const body = hashBodyWithSet(window.location, hashPrefix, value)
        if (isStateChange) {
          window.location.hash = body
        } else {
          replaceHash(window.location, body)
        }
      }
      return
    }
    // If state is active by initial value (e.g. About for isFirstTime)
    // or if hashPrefix is present
    const isActiveHash = hasHashParams(window.location, hashPrefix)
    if (isStateActive) {
      if (!isActiveHash) {
        if (isStateChange) {
          addHashParams(window.location, hashPrefix)
        } else {
          replaceHashParams(window.location, hashPrefix)
        }
      }
    } else if (isActiveHash) {
      if (isStateChange) {
        removeHashParams(window.location, hashPrefix)
      } else {
        removeHashParamsInPlace(window.location, hashPrefix)
      }
    }
  }, [hashPrefix, isStateActive, isBound, value, stepKey, location])
}
