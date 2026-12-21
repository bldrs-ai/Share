import {isNumeric} from './strings'
import {assertObject, assertString} from './assert'
import debug from './debug'


// Init
/** @type {{[key: string]: Function}} */
const hashListeners = {}
// Behind `typeof window`: the loader imports this module, and the session
// layer and everything below it load under Node with no DOM
// (design/tracks/open-t200/layering.md §6, src/session/headless.test.js).
if (typeof window !== 'undefined') {
  window.onhashchange = () => {
    // console.log('HASH CHANGE: ', window.location.hash)
    // TODO(pablo)
    /*
    Object.values(hashListeners).forEach((listener) => {
      listener()
    })*/
  }
}


// TODO(pablo): Ideally this would be handled by react-router
// location, but doesn't seem to be supported yet in v6.
// See also https://stackoverflow.com/a/71210781/3630172
/**
 * @param {string} name Name of listener.  Can be used to later remove
 *     listener via removeHashListener.
 * @param {Function} onHashCb Called when window.location.hash changes
 */
export function addHashListener(name, onHashCb) {
  hashListeners[name] = onHashCb
}


/**
 * Remove a previously-registered hash listener by name.
 *
 * @param {string} name
 */
export function removeHashListener(name) {
  delete hashListeners[name]
}

/**
 * Serialize the given paramObj and add it to the provided hash string.
 * If no params are provided, adds the key with no value.
 *
 * @param {string} hashString The original hash string (including `#`).
 * @param {string} name A unique name for the params.
 * @param {Record<string, any>} [params] The parameters to encode. If null or empty, adds key with no value.
 * @param {boolean} includeNames Whether or not to include the parameter names in the encoding.
 * @return {string} The updated hash string.
 */
export function setParamsToHash(hashString, name, params = {}, includeNames = false) {
  if (hashString === '') {
    hashString = '#'
  }

  if (!hashString.startsWith('#')) {
    throw new Error('Invalid hash string: must start with "#"')
  }

  const existingHash = hashString.substring(1) // Remove the `#` prefix
  // Serialize the new params or set the key with no value
  const encodedParams = params && Object.keys(params).length > 0 ?
    getEncodedParam(params, includeNames) :
    '' // Empty value for the key
  const newSet = encodedParams ? `${name}:${encodedParams}` : name
  return `#${replaceHashSet(existingHash, name, newSet)}`
}


/**
 * Passhtru to addHashParams, with window.location
 *
 * @param {string} name A unique name for the params
 * @param {Record<string, any>} params The parameters to encode
 * @param {boolean} includeNames Whether or not to include the
 *   parameter names in the encoding, default is false.
 */
export function addParams(name, params, includeNames = false) {
  addHashParams(window.location, name, params, includeNames)
}


/**
 * Serialize the given paramObj and add it to the current
 * location.hash
 *
 * @param {Location} location The window.location object
 * @param {string} name A unique name for the params
 * @param {Record<string, any>} params The parameters to encode
 * @param {boolean} includeNames Whether or not to include the
 *   parameter names in the encoding, default is false.
 */
export function addHashParams(location, name, params, includeNames = false) {
  debug().error('cur location hash:', window.location.hash, ', new params:', params)
  location.hash = mergedHashBody(location, name, params, includeNames)
}


/**
 * Like addHashParams — same merge into the named set, every other set passed
 * through as written — but REPLACES the current history entry instead of
 * navigating to a new fragment.
 *
 * For a value that streams while the user works, not for a user action that
 * should be its own step back: the live camera (Camera/liveCameraLink.js) and
 * a cut plane's drag (CutPlaneMenu.jsx#writeDraggedPlanes). Assigning
 * `location.hash` there did two things a stream must not do: it pushed a
 * history entry per settle, so Back stepped through every pose, and it fired
 * `hashchange`/`popstate`, so react-router's location changed and
 * CameraControl's location effect re-applied the camera from the token's
 * ROUNDED coords, animated — a visible snap after every settle.
 * `history.replaceState` does neither: no new entry, and it fires no event,
 * so nothing re-reads the hash it wrote. It keeps `history.state`, which
 * react-router's history stores its entry key and index in.
 *
 * By design react-router doesn't hear of the write either: `useLocation().hash`
 * lags `window.location.hash` until the next navigation, which reads the real
 * URL again. Read a streamed token (`c:`, a dragged `cp:`) from
 * `window.location`, not from the router's location.
 *
 * A location-shaped double (`{hash}`, e.g. a test's or the Assist tool's
 * composed link) isn't the page's URL, so it just gets its `hash` set.
 *
 * @param {Location} location The window.location object, or a `{hash}` double
 * @param {string} name A unique name for the params
 * @param {Record<string, any>} params The parameters to encode
 * @param {boolean} includeNames Whether or not to include the
 *   parameter names in the encoding, default is false.
 */
export function replaceHashParams(location, name, params, includeNames = false) {
  replaceHash(location, mergedHashBody(location, name, params, includeNames))
}


/**
 * Set the whole hash in place: `history.replaceState`, so no history entry
 * and no `hashchange`/`popstate` ({@link replaceHashParams} explains why that
 * matters). For a writer that composes the hash itself, like the `#d:`
 * token's (Residency/displayHash.js#mergeDisplayTerms).
 *
 * @param {Location} location The window.location object, or a `{hash}` double
 * @param {string} hash with or without its leading `#`; '' for none
 */
export function replaceHash(location, hash) {
  const body = hash.startsWith('#') ? hash.substring(1) : hash
  const isPageLocation = typeof Location !== 'undefined' && location instanceof Location
  if (isPageLocation && typeof window.history?.replaceState === 'function') {
    const url = `${location.pathname}${location.search}${body ? `#${body}` : ''}`
    window.history.replaceState(window.history.state, '', url)
    return
  }
  location.hash = body
}


/**
 * The hash body (no leading `#`) with `params` merged into the named set's
 * existing params, and every other set untouched (replaceHashSet).
 *
 * @param {Location} location
 * @param {string} name
 * @param {Record<string, any>} params
 * @param {boolean} includeNames
 * @return {string}
 */
function mergedHashBody(location, name, params, includeNames) {
  const hashGlobalParams = getHashParams(location, name)
  let objectGlobalParams = {}
  if (hashGlobalParams) {
    objectGlobalParams = getObjectParams(hashGlobalParams)
  }

  for (const paramName in params) {
    if (!Object.prototype.hasOwnProperty.call(params, paramName)) {
      continue
    }
    // @ts-ignore
    objectGlobalParams[paramName] = params[paramName]
  }

  const encodedParams = getEncodedParam(objectGlobalParams, includeNames)
  return replaceHashSet(location.hash.substring(1), name, `${name}:${encodedParams}`)
}


/**
 * The hash body (no leading `#`) with the named set written as exactly
 * `name:value`, whatever it held, and every other set untouched. For a
 * token whose whole value follows one piece of state (the open app in
 * `apps:railing`, hooks/useHashState.js), where merging into the set's old
 * params, as {@link addHashParams} does, would keep the old value.
 *
 * @param {Location} location The window.location object, or a `{hash}` double
 * @param {string} name the set to write
 * @param {string} [value] its value; '' for the bare token (`name:`)
 * @return {string} the new hash body
 */
export function hashBodyWithSet(location, name, value = '') {
  return replaceHashSet(location.hash.substring(1), name, `${name}:${value}`)
}


/**
 * Replace (or append) one named set in a hash string, passing every other set
 * through exactly as written. Re-serializing the others through a name→value
 * map changed them: a bare set (`n`) came back as `n:undefined` from one
 * writer, and a `n:` came back as a bare `n` — which `getHashParams('n')`,
 * matching on `n:`, no longer finds — from another. A set's name ends at its
 * first `:` (values may contain more).
 *
 * @param {string} hashBody hash without the leading `#`
 * @param {string} name the set to replace
 * @param {string} newSet its full new text, e.g. `d:color=src`
 * @return {string} the new hash body
 */
function replaceHashSet(hashBody, name, newSet) {
  const out = []
  let replaced = false
  for (const set of hashBody.split(FEATURE_SEP)) {
    if (set === '') {
      continue
    }
    const colon = set.indexOf(':')
    const setName = colon === -1 ? set : set.substring(0, colon)
    if (setName === name) {
      if (!replaced) {
        out.push(newSet)
        replaced = true
      }
      continue
    }
    out.push(set)
  }
  if (!replaced) {
    out.push(newSet)
  }
  return out.join(FEATURE_SEP)
}


// don't export
const FEATURE_SEP = ';'


/**
 * @param {Record<string, any>} objectParams
 * @param {boolean} includeNames Whether or not to include the
 *   parameter names in the encoding, default is false.
 * @return {string}
 */
export function getEncodedParam(objectParams, includeNames = false) {
  const objectKeys = Object.keys(objectParams)
  /**
   * @type {string[]}
   */
  const encodedParams = []

  objectKeys.forEach((objectKey) => {
    if (includeNames) {
      // @ts-ignore
      const objectValue = objectParams[objectKey]
      encodedParams.push(objectValue ? `${objectKey}=${objectValue}` : objectKey)
    } else {
      // @ts-ignore
      encodedParams.push(`${objectParams[objectKey]}`)
    }
  })

  const encodedParam = encodedParams.join(',')
  return encodedParam
}


/**
 * @param {string} hashParams
 * @return {Record<string, any>}
 */
export function getObjectParams(hashParams) {
  if (!hashParams) {
    return {}
  }
  const parts = hashParams.split(':')
  if (!parts[0] || !parts[1]) {
    return {}
  }
  const params = parts[1].split(',')
  const objectGlobalParams = {}

  params.forEach((param, index) => {
    if (!param) {
      return
    }
    const paramParts = param.split('=')
    if (paramParts.length < 2) {
      if (isNumeric(paramParts[0])) {
        // @ts-ignore
        objectGlobalParams[index] = paramParts[0]
      } else {
        // @ts-ignore
        objectGlobalParams[paramParts[0]] = 0
      }
    } else {
      // @ts-ignore
      objectGlobalParams[paramParts[0]] = paramParts[1]
    }
  })

  return objectGlobalParams
}


/**
 * Passthru to getHashParams, with window.location
 *
 * @param {string} name prefix of the params to fetch
 * @return {string|undefined} The encoded params (e.g. p:x=0,y=0)
 */
export function getParams(name) {
  return getHashParams(window.location, name)
}


/**
 * @param {Location} location
 * @param {string} name prefix of the params to fetch
 * @return {string|undefined} The encoded params (e.g. p:x=0,y=0)
 */
export function getHashParams(location, name) {
  return getHashParamsFromHashStr(location.hash.substring(1), name)
}


/**
 * @param {string} url
 * @param {string} name prefix of the params to fetch
 * @return {string|undefined} The encoded params (e.g. p:x=0,y=0)
 */
export function getHashParamsFromUrl(url, name) {
  assertString(url)
  const splitUrl = url.split('#')
  if (!splitUrl[1]) {
    return undefined
  }
  return getHashParamsFromHashStr(splitUrl[1], name)
}


/**
 * @param {string} hashStr
 * @param {string} name prefix of the params to fetch
 * @return {string|undefined} The encoded params (e.g. p:x=0,y=0)
 */
export function getHashParamsFromHashStr(hashStr, name) {
  assertString(hashStr)
  const sets = hashStr.split(FEATURE_SEP)
  const prefix = `${name}:`
  for (let i = 0; i < sets.length; i++) {
    const set = sets[i]
    if (set.startsWith('#') ? set.substring(1, set.length).startsWith(prefix) : set.startsWith(prefix)) {
      return set
    }
  }
  return undefined
}


/**
 * Passthru to hasHashParams, with window.location
 *
 * @param {string} name prefix of the params to fetch
 * @return {boolean} True if and only if getHashParams(location, name) !== undefined
 */
export function hasParams(name) {
  return hasHashParams(window.location, name)
}


/**
 * @param {Location} location
 * @param {string} name prefix of the params to fetch
 * @return {boolean} True if and only if getHashParams(location, name) !== undefined
 */
export function hasHashParams(location, name) {
  return getHashParams(location, name) !== undefined
}


/**
 * Passthru to removeHashParams, with window.location
 *
 * @param {string} name prefix of the params to fetch
 * @param {Array<string>} paramKeys param keys to remove from hash
 *     params. if empty, then remove all params
 */
export function removeParams(name, paramKeys = []) {
  removeHashParams(window.location, name, paramKeys)
}

/**
 * Batches multiple hash updates into a single URL change.
 *
 * @param {Location} location The window.location object.
 * @param {Array<Function>} hashUpdaters Array of hash update functions that modify the hash string.
 */
export function batchUpdateHash(location, hashUpdaters) {
  const currentHash = location.hash
  let newHash = currentHash

  // Apply all hash updates in sequence
  hashUpdaters.forEach((updateFn) => {
    newHash = updateFn(newHash)
  })

  // Apply the final hash string once
  if (newHash !== currentHash) {
    location.hash = newHash
  }
}


/**
 * Removes specific parameters from a hash string.
 *
 * @param {string} hashString The full hash string to process (including `#`).
 * @param {string} name The prefix of the params to match.
 * @param {Array<string>} paramKeys Keys to remove from the hash params. If empty, removes the entire set.
 * @return {string} The updated hash string.
 */
export function removeParamsFromHash(hashString, name, paramKeys = []) {
  if (!hashString.startsWith('#') && hashString !== '') {
    throw new Error('Invalid hash string: must start with "#"')
  }

  // Remove `#` and split by FEATURE_SEP
  const sets = hashString.substring(1).split(FEATURE_SEP)
  const prefix = `${name}:`
  const newSets = []

  for (let i = 0; i < sets.length; i++) {
    const set = sets[i]

    // Match the target prefix
    if (set.startsWith(prefix)) {
      if (!paramKeys.length) {
        // If no specific keys, skip this entire set
        continue
      }

      // Handle `m`-style values or key-value pairs
      const [key, value] = set.split(':')
      if (value.includes(',')) {
        // For coordinate-like values, retain the prefix and skip removal
        newSets.push(set)
      } else {
        // For key-value style sets, filter out specified param keys
        /** @type {{[key: string]: any}} */
        const objectSet = getObjectParams(set)
        paramKeys.forEach((paramKey) => {
          delete objectSet[paramKey]
        })
        const subSets = Object.entries(objectSet).map(
          ([k, v]) => (v ? `${k}=${v}` : k),
        )
        if (subSets.length > 0) {
          newSets.push(`${key}:${subSets.join(',')}`)
        }
      }
    } else {
      // Add non-matching sets directly
      newSets.push(set)
    }
  }

  const newHash = newSets.join(FEATURE_SEP)
  return newHash ? `#${newHash}` : ''
}


/**
 * Removes the given named hash param and constructs a modified hash string.
 *
 * @param {Location} location The location object to extract the hash from.
 * @param {string} name The prefix of the params to fetch.
 * @param {Array<string>} paramKeys Keys to remove from the hash params.
 *     If empty, then remove all params under the given name.
 * @return {string} The modified hash string.
 */
export function stripHashParams(location, name, paramKeys = []) {
  assertObject(location)
  const sets = location.hash.substring(1).split(FEATURE_SEP)
  const prefix = `${name}:`
  let newParamsEncoded = ''

  for (let i = 0; i < sets.length; i++) {
    let set = sets[i]

    if (set.startsWith(prefix)) {
      if (!paramKeys.length) {
        continue // Skip this set entirely if no paramKeys and matches prefix
      }


      /** @type {Record<string, any>} */
      const objectSet = getObjectParams(set)
      paramKeys.forEach((paramKey) => {
        delete objectSet[paramKey] // Remove the specified param keys
      })
      /** @type {string[]} */
      const subSets = []
      Object.entries(objectSet).forEach(([key, value]) => {
        subSets.push(value ? `${key}=${value}` : key)
      })
      set = `${prefix}${subSets.join(',')}`
    }

    const separator = newParamsEncoded.length === 0 ? '' : FEATURE_SEP
    newParamsEncoded += separator + set
  }

  return newParamsEncoded ? `#${newParamsEncoded}` : ''
}


/**
 * Removes the given named hash param
 *
 * @param {Location} location
 * @param {string} name prefix of the params to fetch
 * @param {Array<string>} paramKeys param keys to remove from hash
 *     params. if empty, then remove all params
 */
export function removeHashParams(location, name, paramKeys = []) {
  assertObject(location)
  const sets = location.hash.substring(1).split(FEATURE_SEP)
  const prefix = `${name}:`
  let newParamsEncoded = ''

  for (let i = 0; i < sets.length; i++) {
    let set = sets[i]

    if (set.startsWith(prefix)) {
      if (!paramKeys.length) {
        continue
      }
      const objectSet = getObjectParams(set)
      paramKeys.forEach((paramKey) => {
        // @ts-ignore
        delete objectSet[paramKey]
      })
      /**
       * @type {string[]}
       */
      const subSets = []
      Object.entries(objectSet).forEach((entry) => {
        const [key, value] = entry
        subSets.push(value ? `${key}=${value}` : key)
      })
      set = `${prefix}${subSets.join(',')}`
    }

    const separator = newParamsEncoded.length === 0 ? '' : FEATURE_SEP
    newParamsEncoded += separator + set
  }

  location.hash = newParamsEncoded
  // An empty hash leaves a bare `#` in the URL; drop it from the entry the
  // assignment just made. In place: a push here made a second entry for the
  // one removal, so Back from it landed on the same page with a `#` (#2479).
  if (location.hash === '') {
    history.replaceState(
      history.state, document.title, window.location.pathname + window.location.search)
  }
}


/**
 * Like removeHashParams for a whole set — every other set passed through as
 * written (removeParamsFromHash) — but REPLACES the current history entry
 * instead of making a new one, as replaceHashParams does for a write. For a
 * rewrite that only brings the URL in line with the page after a navigation
 * (hooks/useHashState.js), which must not be a step of its own.
 *
 * @param {Location} location The window.location object
 * @param {string} name prefix of the set to remove
 */
export function removeHashParamsInPlace(location, name) {
  const hash = removeParamsFromHash(location.hash, name)
  if (hash === location.hash) {
    return
  }
  const isPageLocation = typeof Location !== 'undefined' && location instanceof Location
  if (isPageLocation && typeof window.history?.replaceState === 'function') {
    window.history.replaceState(window.history.state, '', `${location.pathname}${location.search}${hash}`)
    return
  }
  location.hash = hash
}


/**
 * Passthru to setHashParams, with window.location
 *
 * @param {string} name A unique name for the params
 * @param {Record<string, any>} params The parameters to encode
 * @param {boolean} includeNames Whether or not to include the
 *   parameter names in the encoding, default is false.
 */
export function setParams(name, params, includeNames = false) {
  setHashParams(window.location, name, params, includeNames)
}


/**
 * Equivalent to remove of the named param, then add params to name.
 *
 * @param {Location} location The window.location object
 * @param {string} name A unique name for the params
 * @param {Record<string, any>} params The parameters to encode
 * @param {boolean} includeNames Whether or not to include the
 *   parameter names in the encoding, default is false.
 */
export function setHashParams(location, name, params, includeNames = false) {
  assertObject(location)
  removeHashParams(location, name)
  addHashParams(location, name, params, includeNames)
}


/**
 * Removes the given named hash param.
 *
 * @param {string} org
 * @param {string} repo
 * @param {string} branchName
 * @param {string} filePath
 * @return {string} path to the model
 */
export function navigateBaseOnModelPath(org, repo, branchName, filePath) {
  // TODO(oleg):remove leading slash from filepath requirement
  return `/share/v/gh/${org}/${repo}/${branchName}${filePath}`
}


/**
 * @param {string} url
 * @return {string|undefined}
 */
export function getAllHashParams(url) {
  const splitHref = url ? url.split('#') : window.location.href.split('#')
  const allHashParams = splitHref[1]
  return allHashParams
}


/**
 * @param {string} path the pathname part of a url, e.g. `/the/path/to/file.ifc`
 * @return {{
 * owner: string,
 * repo: string,
 * branch: string,
 * filePath: string,
 * isPublic: boolean
 * }} owner, repo, branch, filePath, isPublic
 */
export function parseGitHubPath(path) {
  const decodedPath = decodeURIComponent(path)
  const parts = decodedPath.split('/').filter((component) => component.length > 0)
  let owner = null
  let repo = null
  let branch = null
  let filePath = null
  let isPublic = null
  if (parts[0] === 'r') {
    // Extract the owner, repo, and filePath
    owner = parts[1]
    repo = parts[2]
    branch = parts[3]
    // Join the remaining parts to form the filePath
    filePath = parts.slice(4).join('/')
    // get commit hash
    isPublic = true
  } else {
    // Extract the owner, repo, and filePath
    owner = parts[0]
    repo = parts[1]
    branch = parts[2]
    // Join the remaining parts to form the filePath
    filePath = parts.slice(3).join('/')
    isPublic = false
  }
  return {isPublic, owner, repo, branch, filePath}
}
