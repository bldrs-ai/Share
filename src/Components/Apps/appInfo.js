// What the Apps listing says about a registry entry (AppsRegistry.json),
// derived here so both shells' rows, headers and menus say the same thing.

const PERMISSION_LABELS = {
  openModel: 'Opens models',
}

const GITHUB_PAGES_HOST = /^([a-z0-9-]+)\.github\.io$/i


/**
 * The name shown for an app. `appName` is the entry's id (test ids, the
 * pinned-apps list and the running list key on it), so it stays out of the
 * UI when the entry has a display `name`.
 *
 * @param {object} app A registry entry
 * @return {string}
 */
export function appTitle(app) {
  return app.name || app.appName
}


/**
 * Where an app's page is served from, in a few words: "Built in" for a page
 * of Share's own origin, `owner/repo` for a GitHub Pages project site, the
 * host otherwise. Derived from the entry's `action`, so the line can't
 * claim an origin the frame doesn't load.
 *
 * @param {object} app A registry entry
 * @param {string} [base] What a relative `action` resolves against
 * @return {string}
 */
export function appSource(app, base = window.location.origin) {
  let url
  try {
    url = new URL(app.action, base)
  } catch {
    return ''
  }
  if (url.origin === new URL(base).origin) {
    return 'Built in'
  }
  const pages = GITHUB_PAGES_HOST.exec(url.hostname)
  const repo = url.pathname.split('/').filter(Boolean)[0]
  return pages && repo ? `${pages[1]}/${repo}` : url.hostname
}


/**
 * What the entry's `permissions` let the app do, in the listing's words.
 * A permission with no label here is left out rather than shown raw.
 *
 * @param {object} app A registry entry
 * @return {Array<string>}
 */
export function appGrants(app) {
  return (app.permissions ?? []).map((permission) => PERMISSION_LABELS[permission]).filter(Boolean)
}


/**
 * A row's third line: the source, then each grant.
 *
 * @param {object} app A registry entry
 * @return {string}
 */
export function appMeta(app) {
  return [appSource(app), ...appGrants(app)].filter(Boolean).join(' · ')
}
