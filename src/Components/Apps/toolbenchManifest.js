/**
 * Validating and mapping a toolbench's `apps.json` into Apps registry
 * entries (design/tracks/apps-t300.md §"Toolbench sources"). Plain
 * functions over untrusted JSON: nothing here throws, a bad manifest is
 * skipped and counted, and the good ones around it still list.
 *
 * The manifest contract, as bio-tools and aec-tools build it (`dist/apps.json`
 * is `[{id, ...app.json}]`):
 * - `id`: the app's folder under the toolbench's base, `[a-z0-9][a-z0-9_-]*`
 * - `name`: shown in the drawer, and the app's key in `#apps:` and pins
 * - `description`: optional text
 * - `entry`: the page inside that folder, default `index.html`
 * - `bridge`: the bridge version the app speaks, only `1` is known
 * - `permissions`: strings the app asks for. Carried as the entry's
 *   `requested` and granting nothing: the entry's `permissions`, which the
 *   bridge reads, is only what the source's `grants` names (toolbenches.js).
 * - `icon`: optional, a path inside the app's folder
 */

/** Bridge versions Share can talk to; an app that speaks another is not listed. */
export const SUPPORTED_BRIDGE_VERSIONS = [1]

/** The icon of an app whose manifest has none (a built-in asset, same origin). */
export const DEFAULT_APP_ICON = '/icons/LogoB.svg'

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/i
// A path inside the app's folder: no scheme, no leading slash, no `..`, no
// query or fragment. Anything else could point an entry at another origin or
// another folder of the same one.
const INNER_PATH_PATTERN = /^[\w.-]+(\/[\w.-]+)*$/
const MAX_TEXT = 500


/**
 * @param {string} base A toolbench base URL
 * @return {boolean} whether it is an https URL ending in a slash
 */
function isHttpsBase(base) {
  try {
    const url = new URL(base)
    return url.protocol === 'https:' && base.endsWith('/')
  } catch {
    return false
  }
}


/**
 * @param {string} path
 * @return {boolean}
 */
function isInnerPath(path) {
  return typeof path === 'string' && INNER_PATH_PATTERN.test(path) && !path.split('/').includes('..')
}


/**
 * Map one manifest to a registry entry.
 *
 * @param {{id: string, base: string, grants: object}} source
 * @param {*} manifest One element of the toolbench's apps.json
 * @return {object|null} the entry, or null when the manifest is not valid
 */
export function manifestToEntry(source, manifest) {
  if (!isHttpsBase(source?.base) || !manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return null
  }
  const {id, name, description, bridge} = manifest
  const entry = manifest.entry ?? 'index.html'
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    return null
  }
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_TEXT) {
    return null
  }
  if (description !== undefined && (typeof description !== 'string' || description.length > MAX_TEXT)) {
    return null
  }
  if (!SUPPORTED_BRIDGE_VERSIONS.includes(bridge)) {
    return null
  }
  const permissions = manifest.permissions ?? []
  if (!Array.isArray(permissions) || !permissions.every((p) => typeof p === 'string')) {
    return null
  }
  if (!isInnerPath(entry)) {
    return null
  }
  const appBase = new URL(`${id}/`, source.base)
  let icon = DEFAULT_APP_ICON
  if (manifest.icon !== undefined) {
    if (!isInnerPath(manifest.icon)) {
      return null
    }
    icon = new URL(manifest.icon, appBase).href
  }
  // Own keys only: an app may be named `constructor`.
  const grants = Object.prototype.hasOwnProperty.call(source.grants ?? {}, id) ? source.grants[id] : []
  return {
    id: id.toLowerCase(),
    appName: name.trim(),
    description: description ?? '',
    action: new URL(entry, appBase).href,
    icon,
    image: icon,
    source: source.id,
    permissions: [...grants],
    requested: [...permissions],
    bridge,
  }
}


/**
 * Map a toolbench's whole apps.json.
 *
 * @param {{id: string, base: string}} source
 * @param {*} json The parsed apps.json
 * @return {{entries: Array<object>, rejected: number}} `rejected` counts the
 *   manifests skipped, or is 1 when the document is not a list at all
 */
export function manifestsToEntries(source, json) {
  if (!Array.isArray(json)) {
    return {entries: [], rejected: 1}
  }
  const entries = []
  let rejected = 0
  for (const manifest of json) {
    const entry = manifestToEntry(source, manifest)
    if (entry) {
      entries.push(entry)
    } else {
      rejected++
    }
  }
  return {entries, rejected}
}


/**
 * Make every appName unique across the registry, which keys running apps,
 * pins and rows by it. A toolbench app whose name is taken (by a built-in or
 * an earlier toolbench) is listed as `Name (source)`, which is stable for a
 * given source order, so a pin of it survives a reload.
 *
 * An `id` that is taken is dropped, so a link names that app by `appName`
 * and `findApp` can't resolve one link to two apps.
 *
 * @param {Array<object>} taken Entries already listed (the built-ins)
 * @param {Array<object>} entries Toolbench entries, in source order
 * @return {Array<object>} `entries`, renamed where needed
 */
export function namespaceCollisions(taken, entries) {
  const names = new Set(taken.map((app) => app.appName))
  const ids = new Set(taken.map((app) => app.id))
  return entries.map((entry) => {
    let appName = entry.appName
    if (names.has(appName)) {
      appName = `${entry.appName} (${entry.source})`
    }
    // A second collision under the namespaced name too: drop the app rather
    // than list two rows that share a key.
    if (names.has(appName)) {
      return null
    }
    names.add(appName)
    const id = ids.has(entry.id) ? undefined : entry.id
    ids.add(entry.id)
    return appName === entry.appName && id === entry.id ? entry : {...entry, appName, id}
  }).filter(Boolean)
}


/**
 * Whether an app's page is on another origin than Share's, which is what
 * decides sandboxing and where the bridge's port may go (AppIFrame.jsx,
 * AppsMessagesHandler.js).
 *
 * @param {string} action An app's `action`
 * @param {string} [pageOrigin] Share's origin; defaults to this window's
 * @return {boolean} true for a URL on another origin; a relative or
 *   same-origin action is false. Anything unparseable is true: when in
 *   doubt the frame is sandboxed.
 */
export function isCrossOriginApp(action, pageOrigin = globalThis.location?.origin) {
  try {
    return new URL(action, pageOrigin).origin !== pageOrigin
  } catch {
    return true
  }
}
