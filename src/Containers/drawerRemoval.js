/**
 * What the ProjectsDrawer's removals do to the models they name (#2455; the
 * owner's decision (a), 2026-12-04, design/reqs/workspace.md "Rules").
 *
 * Removing a model's entry (a project row's "Remove model", the Ungrouped
 * row's "Remove", or deleting a project, which drops its rows) closes that
 * model's session, unless another entry still holds the same model path: the
 * drawer is the list of models the user has open, so the last entry going is
 * the user closing the model. A closed model's next open is a GLB cache hit
 * at the defaults (or at its link's own terms), where a model only switched
 * away from comes back as it was left.
 *
 * The OPFS artifact is not touched, so the reopen is still a cache hit.
 */


/**
 * Close the sessions of the removed entries' models that no entry left in
 * the drawer holds.
 *
 * Call it after the store's removal, with the lists as they are now: the
 * removal itself only edits the persisted list.
 *
 * @param {Array<string>} paths the model paths of the entries removed
 * @param {object} entriesLeft the drawer's lists after the removal
 * @param {Array<{models: Array<{path: string}>}>} entriesLeft.workspaceProjects
 * @param {Array<{path: string}>} entriesLeft.ungroupedModels
 * @param {object} host the page's ModelSessionHost (`closePath`)
 * @return {boolean} whether the model on screen is one of them: it closes
 *   when it is left, so the caller navigates away from it
 */
export function closeRemovedModels(paths, {workspaceProjects, ungroupedModels}, host) {
  const stillHeld = new Set([
    ...workspaceProjects.flatMap((project) => project.models.map((model) => model.path)),
    ...ungroupedModels.map((model) => model.path),
  ])
  let isShownClosed = false
  for (const path of new Set(paths)) {
    if (!stillHeld.has(path) && host.closePath(path)) {
      isShownClosed = true
    }
  }
  return isShownClosed
}
