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
 * The app a link opens Apps on: the token's value, `railing` in
 * `#apps:railing`. A bare `#apps:` opens the listing.
 *
 * @return {string|undefined} the name as written; the caller resolves it
 *   against the registry (appsListState.js#findApp)
 */
export function appNameInitially() {
  const token = getParams(HASH_PREFIX_APPS)
  if (!token) {
    return undefined
  }
  const value = token.substring(HASH_PREFIX_APPS.length + 1).split(',')[0]
  try {
    return decodeURIComponent(value) || undefined
  } catch {
    return undefined
  }
}
