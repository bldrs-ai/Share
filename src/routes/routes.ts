import {splitAroundExtensionRemoveFirstSlash} from '../Filetype'
import debug from '../utils/debug'
import {APP_MODEL_ROUTE, isAppModelPath, isLocalOnlyPath} from './localOnly'
import processGithubParams, {isGithubParams, GithubParams, GithubResult} from './github'
import processGoogleUrl, {GoogleResult, processGoogleFileId} from './google'


/**
 * What the user is told when a route names no file Share can open — an
 * unrecognized extension, or a path with no filename at all. Lives here
 * rather than at the catch in Share.jsx because this module owns the rule
 * being violated (`splitAroundExtension`'s FilenameParseError), and its
 * own message names the internal extension regex.
 */
export const UNSUPPORTED_FILE_ALERT =
  'This link does not point to a model file Share can open. ' +
  'Check the file path, and that its type is one of the supported model formats.'


/**
 * Converts routes to route results with extracted attributes.
 *
 * e.g.:
 *   /share/v/gh/:org/:repo/:branch/path/to/file.ext/1/2/3
 *
 * becomes:
 *   {
 *     '*': 'path/to/file.ext/1/2/3',
 *     'org': 'o',
 *     'repo': 'r',
 *     'branch': 'b',
 *     'path': 'path/to/file.ext',
 *     'eltPath': '1/2/3',
 *     ...
 *   }
 *
 * @param pathPrefix e.g. /share/v/p or /share/v/local-only or /share/v/gh or /share/v/u
 * @param routeParams e.g. from ReactRouter useParams
 * @return RouteResult or null
 * @throws FilenameParseError when the path names no supported model file.
 *   Callers must handle it — see Share.jsx, which turns it into
 *   UNSUPPORTED_FILE_ALERT rather than letting it reach the ErrorBoundary.
 */
export function handleRoute(pathPrefix: string, routeParams: RouteParams): RouteResult | null {
  debug().log('Share#handleRoute: is a remote GitHub file:', pathPrefix, routeParams)

  const originalUrl = new URL(pathPrefix, window.location.origin)
  let result: RouteResult = null
  // See ShareRoutes.jsx for filepath, here for quick reference, it's the '*' in each route:
  // - Hosted project file: /share/v/p/*
  // - Local-only file via DnD or Open: /share/v/local-only/* (#1959; the
  //   legacy /share/v/new/* is redirected there by ShareRoutes, but still
  //   parses the same in case it is reached before the redirect lands)
  // - GitHub file: /share/v/gh/:org/:repo/:branch/*
  // - Generic URL: /share/v/u/*
  const filepath: string = routeParams['*'] || ''
  if (filepath === '') {
    return null
  }

  // Hosted project file or local-only file via DnD or Open
  if (pathPrefix.endsWith('/p')) {
    // hosted project file
    result = processFile(originalUrl, filepath)
  } else if (isLocalOnlyPath(pathPrefix)) {
    // local-only file via DnD or Open
    result = processFile(originalUrl, filepath)
  } else if (isAppModelPath(pathPrefix)) {
    // a model an app makes live
    result = processAppModel(originalUrl, filepath)
  } else if (pathPrefix.endsWith('/gh')) {
    // github file
    if (isGithubParams(routeParams)) {
      result = processGithubParams(originalUrl, filepath, routeParams as GithubParams) as GithubResult
      debug().log('Share#handleRoute: is a remote GitHub file:', result)
    }
  } else if (pathPrefix.endsWith('/u')) {
    // generic url
    return processExternalUrl(originalUrl, filepath)
  } else if (pathPrefix.endsWith('/g')) {
    // shortcut to google drive file id or url
    if (filepath.startsWith('http')) {
      result = processGoogleUrl(originalUrl, new URL(filepath)) as GoogleResult
      debug().log('Share#handleRoute: is a remote Google Drive file url:', result)
    } else {
      result = processGoogleFileId(originalUrl, filepath) as GoogleResult
      debug().log('Share#handleRoute: is a remote Google Drive file id:', result)
    }
  }

  return result
}


/**
 * Processes a local file path (/local-only, legacy /new, and /p pathPrefixes).
 *
 * @param originalUrl - The original URL
 * @param filepath - The embedded file path to process
 * @return Object with original URL, download URL, filepath and eltPath
 */
export function processFile(originalUrl: URL, filepath: string): FileResult {
  debug().log('routes#processFile: is a local file:', filepath)
  const {parts, extension} = splitAroundExtensionRemoveFirstSlash(filepath)
  filepath = `${parts[0]}${extension}`
  const downloadUrl = new URL(filepath, originalUrl.origin)
  return {
    originalUrl,
    downloadUrl,
    kind: 'file',
    // Prefix-independent (localOnly.ts): a GitHub Pages install serves this
    // route at /Share/share/v/local-only/, which a `startsWith('/share/…')`
    // test missed.
    isUploadedFile: isLocalOnlyPath(originalUrl.pathname),
    filepath,
    ...(parts[1] ? {eltPath: `${parts[1]}`} : {}),
  }
}


/**
 * Processes an app-model path (/app pathPrefix): `<appId>/<name>.<ext>`, a
 * model the named app makes in this page (Components/Apps/appModels.js).
 * There is nothing to download. `downloadUrl` still has to be unique to the
 * model, since it is the model's identity (modelIdentity.ts), so it gets a
 * path of its own that no hosted file has.
 *
 * @param originalUrl - The original URL
 * @param filepath - The embedded path to process
 * @return The file result, marked `isAppModel` with its `appId`; null when
 *   the path names no app
 */
export function processAppModel(originalUrl: URL, filepath: string): FileResult | null {
  const result = processFile(originalUrl, filepath)
  const slash = result.filepath.indexOf('/')
  if (slash <= 0) {
    return null
  }
  return {
    ...result,
    downloadUrl: new URL(`/${APP_MODEL_ROUTE}-model/${result.filepath}`, originalUrl.origin),
    isUploadedFile: false,
    isAppModel: true,
    appId: result.filepath.substring(0, slash),
  }
}


/**
 * Processes a URL filepath for external content, currently supporting Google Drive.
 *
 * @param originalUrl - The original URL
 * @param maybeUrlParamStr - The embedded file path to process, should be a URL
 * @return The original URL, a Google File ID or null.
 */
export function processExternalUrl(originalUrl: URL, maybeUrlParamStr: string): GoogleResult | UrlResult | null {
  let urlParam: URL
  try {
    urlParam = new URL(maybeUrlParamStr)
  } catch {
    return null
  }
  const result: GoogleResult = processGoogleUrl(originalUrl, urlParam) as GoogleResult
  if (result) {
    return result
  }
  return {
    originalUrl,
    downloadUrl: urlParam,
    kind: 'url',
  } as UrlResult
}


// Types
// Everything from useParams is string | undefined.
// Include the splat as '*' (may be undefined if route has no splat).
export type BaseParams = Record<string, string | undefined> & {
  '*': string | undefined
}

export interface BaseResult {
  originalUrl: URL
  downloadUrl: URL
  mimeType?: string
  title?: string
}

export interface FileResult extends BaseResult {
  kind: 'file'
  isUploadedFile: boolean
  filepath: string
  eltPath?: string
  /** A model an app makes live (`/v/app/<appId>/<name>`), with its app's id. */
  isAppModel?: boolean
  appId?: string
  /** This copy is that model replaced in place (Share.jsx), not an open. */
  isAppModelUpdate?: boolean
}

export interface UrlResult extends BaseResult {
  kind: 'url'
}

// For external providers like GitHub or Google Drive
export interface ProviderResult extends BaseResult {
  kind: 'provider'
}

export type RouteParams = BaseParams & {
  '*': string | undefined
}

export type RouteResult = FileResult | UrlResult | GithubResult | GoogleResult | null
