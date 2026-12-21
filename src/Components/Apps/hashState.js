import {parseAppsLink} from './appsLink'
import {getParams, hasParams, removeParams} from '../../utils/location'


/** The prefix to use for the apps state token */
export const HASH_PREFIX_APPS = 'apps'


/** Removes hash params for apps */
export function removeHashParams() {
  removeParams(HASH_PREFIX_APPS)
}


/** @return {boolean} */
export function isVisibleInitially() {
  return hasParams(HASH_PREFIX_APPS)
}


/**
 * What a link says of Apps beyond "open": the app it is open on, the other
 * running apps, and each one's state (appsLink.js has the grammar). A bare
 * `#apps:` is the listing with nothing running.
 *
 * @return {Array<object>} `{name, state}` entries as written, the open app
 *   (`name: ''` for the listing) first; empty without the token. The caller
 *   resolves names against the registry (appsListState.js#findApp)
 */
export function appsLinkInitially() {
  const token = getParams(HASH_PREFIX_APPS)
  if (!token) {
    return []
  }
  return parseAppsLink(token.substring(HASH_PREFIX_APPS.length + 1))
}
