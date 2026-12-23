import {matchPath} from 'react-router-dom'
import modelIdentity from './modelIdentity'
import {handleRoute} from './routes'
import type {RouteParams} from './routes'


/**
 * The model routes ShareRoutes.jsx mounts under the app prefix, as React
 * Router patterns: each is matched here as it is there, so `handleRoute`
 * gets the same `pathPrefix` and params the view's parse gets. Keep in step
 * with ShareRoutes.jsx (modelKeyOfPath.test.ts reads its `v/…` routes and
 * fails when the two lists differ). The legacy `/v/new/*` is redirected to `local-only`
 * there, and `handleRoute` parses it the same (routes/localOnly.ts).
 */
export const MODEL_ROUTES = [
  {kind: 'local-only', pattern: 'v/local-only/*'},
  {kind: 'new', pattern: 'v/new/*'},
  {kind: 'app', pattern: 'v/app/*'},
  {kind: 'p', pattern: 'v/p/*'},
  {kind: 'gh', pattern: 'v/gh/:org/:repo/:branch/*'},
  {kind: 'u', pattern: 'v/u/*'},
  {kind: 'g', pattern: 'v/g/*'},
]

// The app prefix (BaseRoutes.jsx: `${installPrefix}/share`) before the view
// route. Lazy, so `/Share/share/v/…` (GitHub Pages) gives `/Share/share`.
const APP_PREFIX = /^(.*?\/share)\/v\//


/**
 * The key the page's model sessions are held under (ModelSession#modelKey)
 * for the model an in-app path opens: the path parsed as the view parses it
 * (routes.ts#handleRoute), then `modelIdentity`, as CadView keys its
 * sessions (design/tracks/open-t200/layering.md §4.5a: one way only, the
 * drawer keeps its path and derives the key when it needs one).
 *
 * Two paths can give one key: a Drive file by its id and by its
 * `drive.google.com` URL, or a hosted file by `/p` and by a `/u` URL to it.
 * That is what this is for (the drawer's removal, #2455).
 *
 * The key is internal: never a label, and never sent anywhere (layering.md
 * §4.5a "The key is internal").
 *
 * @param pathname an in-app model path, e.g. a drawer entry's
 * @return the key, or null when the path names no model the view would open
 *   (no model route, an unsupported file, a bad Drive id)
 */
export default function modelKeyOfPath(pathname: string): string | null {
  const prefix = APP_PREFIX.exec(pathname)
  if (prefix === null) {
    return null
  }
  const appPrefix = prefix[1]
  const installPrefix = appPrefix.slice(0, -'/share'.length)
  for (const {kind, pattern} of MODEL_ROUTES) {
    const match = matchPath(`${appPrefix}/${pattern}`, pathname)
    if (match === null) {
      continue
    }
    try {
      const route = handleRoute(`${appPrefix}/v/${kind}`, match.params as RouteParams)
      return route === null ? null : modelIdentity(route, installPrefix)
    } catch {
      // FilenameParseError: a path that names no supported file, which the
      // view sends to the home model (Share.jsx), so no session has it.
      return null
    }
  }
  return null
}
