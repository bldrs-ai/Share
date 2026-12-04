import modelKeyOfPath from '../routes/modelKeyOfPath'


/**
 * What the ProjectsDrawer's removals do to the models they name (#2455; the
 * owner's decision (a), 2026-12-04, design/reqs/workspace.md "Rules").
 *
 * Removing a model's entry (a project row's "Remove model", the Ungrouped
 * row's "Remove", or deleting a project, which drops its rows) closes that
 * model's session, unless another entry still holds the same model: the
 * drawer is the list of models the user has open, so the last entry going is
 * the user closing the model. A closed model's next open is a GLB cache hit
 * at the defaults (or at its link's own terms), where a model only switched
 * away from comes back as it was left.
 *
 * "The same model" is the session's key, not the entry's path: a Drive file
 * opened by its id and by its `drive.google.com` URL is two entries and one
 * session (Codex on #2456). Each path is resolved to that key by the view's
 * own parse (routes/modelKeyOfPath.ts).
 *
 * The OPFS artifact is not touched, so the reopen is still a cache hit.
 */


/**
 * Close the sessions of the removed entries' models that no entry left in
 * the drawer resolves to.
 *
 * Call it after the store's removal, with the lists as they are now: the
 * removal itself only edits the persisted list.
 *
 * A removed path that resolves to no key is left alone: which session it
 * named can't be told, and a missed close only keeps a view, where a wrong
 * one loses it. An entry left that resolves to no key holds no session, since
 * the view opens none for a path that names no model (Share.jsx sends it to
 * the home model); one with the very same path as a removed one still holds
 * it, as a guard.
 *
 * @param {Array<string>} paths the model paths of the entries removed
 * @param {object} entriesLeft the drawer's lists after the removal
 * @param {Array<{models: Array<{path: string}>}>} entriesLeft.workspaceProjects
 * @param {Array<{path: string}>} entriesLeft.ungroupedModels
 * @param {object} host the page's ModelSessionHost (`closeRemoved`)
 * @param {Function} [keyOf] a path's session key, or null
 * @return {boolean} whether the model on screen is one of them: it closes
 *   when it is left, so the caller navigates away from it
 */
export function closeRemovedModels(paths, {workspaceProjects, ungroupedModels}, host, keyOf = modelKeyOfPath) {
  const pathsLeft = new Set([
    ...workspaceProjects.flatMap((project) => project.models.map((model) => model.path)),
    ...ungroupedModels.map((model) => model.path),
  ])
  const keysLeft = new Set([...pathsLeft].map(keyOf).filter((key) => key !== null))
  const keysRemoved = new Set()
  for (const path of new Set(paths)) {
    const key = pathsLeft.has(path) ? null : keyOf(path)
    if (key !== null && !keysLeft.has(key)) {
      keysRemoved.add(key)
    }
  }
  let isShownClosed = false
  for (const key of keysRemoved) {
    if (host.closeRemoved(key)) {
      isShownClosed = true
    }
  }
  return isShownClosed
}
