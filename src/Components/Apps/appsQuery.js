/**
 * Whether an app matches a search of the apps (design/new/interface-shell.md
 * §2.7: the new shell's Apps drawer has a search). One rule for the apps
 * listing (AppsListing's `query`) and the drawer's running apps, so the two
 * lists in the drawer can't filter differently. Matches the app's display name, its id
 * or its description, ignoring case; an empty query matches every app.
 *
 * @param {object} app An AppsRegistry.json entry
 * @param {string} [query]
 * @return {boolean}
 */
export function matchesAppQuery(app, query = '') {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return true
  }
  return [app.name, app.appName, app.description]
    .some((text) => typeof text === 'string' && text.toLowerCase().includes(needle))
}
