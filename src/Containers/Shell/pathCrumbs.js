import {decodeIFCString} from '@bldrs-ai/ifclib'
import {labelForModelPath} from '../../app/modelDisplayName'
import {entityTypeName} from '../../Components/Properties/itemProperties'
import {getValidExtension} from '../../Filetype'
import {prettyType} from '../../utils/ifc'
import {modelPathFromPathname} from '../../workspace/modelPath'


/**
 * What the two top bars say about where you are: the workspace TopBar's
 * breadcrumb (`?feature=workspace`, story #1663) and the new shell's path
 * capsule (`?feature=shell2`, design/new/interface-shell.md §2.1, Slice 3).
 * Extracted from TopBar.jsx unchanged so both bars name a model and an
 * element the same way until the old bar goes (§5, rollout step 3).
 */


// Model routes all live under the viewer path segment — same test the
// ProjectsDrawer capture effect uses.
const MODEL_ROUTE_RE = /\/v\//


/**
 * @param {string} pathname The router's pathname
 * @return {string|null} The model's route without the element segments, or
 *   null off a model route. Element selections append numeric segments to
 *   the pathname; the crumb names the *model*, not the selected element's
 *   expressID.
 */
export function modelPathOfPathname(pathname) {
  return MODEL_ROUTE_RE.test(pathname) ? modelPathFromPathname(pathname) : null
}


/**
 * The model crumb: the model's own name where the loader extracted one
 * ('Bldrs' for index.ifc), else the filename; the filename stays reachable
 * as the tooltip either way.
 *
 * @param {string|null} modelPath From modelPathOfPathname
 * @param {object|null} model The read model (IFCSlice#selectReadModel)
 * @return {{key: string, label: string, tip: string}|null}
 */
export function modelCrumb(modelPath, model) {
  if (!modelPath) {
    return null
  }
  const fileLabel = labelForModelPath(modelPath)
  const label = model?.name || fileLabel
  return label ? {key: 'model', label, tip: fileLabel} : null
}


/**
 * Selected-element crumb: named elements show their name ('Together'),
 * anonymous ones their prettified type and expressID; the tooltip always
 * carries 'Type: expressID' for orientation.
 *
 * @param {object|null} model The read model
 * @param {object|null} selectedElement The store's selected element
 * @return {{key: string, label: string, tip: string}|null}
 */
export function elementCrumb(model, selectedElement) {
  if (!selectedElement) {
    return null
  }
  const typeLabel = prettyType(entityTypeName(model, selectedElement)) || 'Element'
  const name = decodeIFCString(selectedElement.Name?.value || '')
  const tip = `${typeLabel}: ${selectedElement.expressID}`
  return {key: 'element', label: name || tip, tip}
}


/**
 * The breadcrumb, in order: the project the model is filed in (when one
 * is), the model, the selected element. The element only shows on a model
 * route.
 *
 * @param {object} args
 * @param {string} args.pathname The router's pathname
 * @param {object|null} args.model The read model
 * @param {object|null} args.selectedElement The store's selected element
 * @param {Array<object>} [args.workspaceProjects] WorkspaceSlice's projects;
 *   none leaves the project crumb out
 * @return {object} `{modelPath, crumbs}`: the model's route (modelPathOfPathname)
 *   and the crumbs, each `{key, label, tip}`
 */
export function pathCrumbs({pathname, model, selectedElement, workspaceProjects = []}) {
  const modelPath = modelPathOfPathname(pathname)
  const project = modelPath ?
    workspaceProjects.find((p) => p.models.some((m) => m.path === modelPath)) :
    null
  const crumbs = []
  if (project) {
    crumbs.push({key: 'project', label: project.name, tip: 'Project'})
  }
  const modelItem = modelCrumb(modelPath, model)
  if (modelItem) {
    crumbs.push(modelItem)
  }
  const elementItem = modelPath ? elementCrumb(model, selectedElement) : null
  if (elementItem) {
    crumbs.push(elementItem)
  }
  return {modelPath, crumbs}
}


/** The source chip's kinds (§2.1). */
export const SOURCE_GITHUB = 'github'
export const SOURCE_LOCAL = 'local'
export const SOURCE_HOSTED = 'hosted'
export const SOURCE_APP = 'app'
export const SOURCE_DRIVE = 'drive'
export const SOURCE_URL = 'url'


/**
 * Where the model lives, for the shell's source chip (§2.1). The label is
 * lower case on purpose: the mocks read the bar like a URL, host first.
 *
 * Provenance comes from the store's route result (routes/routes.ts), the
 * same field ShareControl reads for a local file (`isUploadedFile`), not
 * the loader's UUID heuristic.
 *
 * @param {object|null} routeResult The store's `modelPath`
 * @return {{kind: string, label: string, tip: string}|null}
 */
export function sourceOf(routeResult) {
  if (!routeResult) {
    return null
  }
  if (routeResult.kind === 'provider' && routeResult.provider === 'github') {
    return {
      kind: SOURCE_GITHUB,
      label: SOURCE_GITHUB,
      tip: `Source: GitHub, ${routeResult.org}/${routeResult.repo} at ${routeResult.branch}`,
    }
  }
  if (routeResult.kind === 'provider' && routeResult.provider === 'google') {
    return {kind: SOURCE_DRIVE, label: SOURCE_DRIVE, tip: 'Source: Google Drive'}
  }
  if (routeResult.isAppModel) {
    // `/share/v/app/<id>/…`: made in this page by a listed app, from the
    // state in the link.
    return {kind: SOURCE_APP, label: SOURCE_APP, tip: 'Source: made by an app, from its settings in the link'}
  }
  if (routeResult.kind === 'file') {
    return routeResult.isUploadedFile ?
      {kind: SOURCE_LOCAL, label: SOURCE_LOCAL, tip: 'Source: this device. Save to GitHub to keep versions'} :
      // `/share/v/p/…`: served from Share's own deployment (the home model,
      // the samples).
      {kind: SOURCE_HOSTED, label: SOURCE_HOSTED, tip: 'Source: hosted by Bldrs'}
  }
  if (routeResult.kind === 'url') {
    return {kind: SOURCE_URL, label: SOURCE_URL, tip: `Source: ${routeResult.downloadUrl?.host || 'a web link'}`}
  }
  return null
}


/**
 * The format the user opened, for the shell's format chip (§2.1): the
 * route's file extension, since `model.type` says 'glb' for a GLB cache hit
 * of an IFC or STEP model (Loader.js, "Used for GA stats"). Falls back to
 * `model.type` where the route has no extension (a Drive file, a URL
 * without one) or names only the container (a `.zip` or `.ifczip`, whose model is
 * opened by its content and is never served from the cache).
 *
 * @param {object|null} routeResult The store's `modelPath`
 * @param {object|null} model The read model
 * @return {string|null} Upper case, e.g. 'IFC', or null when unknown
 */
export function formatOf(routeResult, model) {
  const path = routeResult?.filepath ?? routeResult?.downloadUrl?.pathname
  let ext = null
  // Only a dot in the last segment is an extension: getValidExtension
  // matches the whole path when there is none, so a Drive id or a URL
  // ending `/objects` would read as OBJ.
  const lastSegment = path?.replace(/\.gz$/i, '').split('/').pop()
  if (lastSegment?.includes('.')) {
    try {
      ext = getValidExtension(path)
    } catch {
      ext = null
    }
  }
  if (ext && ext !== 'zip' && ext !== 'ifczip') {
    return ext.toUpperCase()
  }
  return model?.type ? String(model.type).toUpperCase() : null
}
