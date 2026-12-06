/**
 * The workspace drawers' grouping seam (design/new/interface-shell.md §2.5,
 * Slice 6, D8): a pure function from the workspace's data to the groups and
 * rows a drawer draws. ProjectsDrawer (`?feature=workspace`) draws its
 * project groups from it, and the new shell's Sessions drawer
 * (`?feature=shell2`) draws its project groups and Recents from it.
 *
 * The owner's framing (2026-12-06): the two are one drawer with a different
 * grouping. Without sessions, models are grouped by project plus a default
 * Recents group (this function). Once sessions exist as data, a second
 * function over the same data (sessions, each with a model count and its
 * models as an indented sub-list) will feed the same row components; that is
 * #2193 / #1672 / #2194 and not built here.
 *
 * Recents is ProjectsDrawer's Ungrouped: the models opened outside any
 * project, newest first.
 */


/**
 * @typedef {object} ModelRow
 * @property {object} model A WorkspaceSlice model entry `{id, label, path}`
 * @property {string} label Its name, as the list shows it
 */


/**
 * @typedef {object} ProjectGroup
 * @property {object} project A WorkspaceSlice project `{id, name, models}`
 * @property {boolean} isExpanded Whether its models are shown
 * @property {Array<ModelRow>} models The rows it shows while expanded
 */


/**
 * The drawer's groups, by project.
 *
 * - Projects in their stored order, each expanded while its id is in
 *   `expandedProjectIds` (WorkspaceSlice, shared with ProjectsDrawer).
 * - Recents: the ungrouped models, the last recorded first (WorkspaceSlice
 *   appends a model the first time it is recorded and leaves it in place
 *   after), expanded unless `isRecentsCollapsed`.
 * - A search (`query`, trimmed, case-insensitive) keeps the models whose
 *   name contains it, and every model of a project whose name contains it.
 *   A group with nothing to show is left out, and the groups shown are
 *   expanded whatever their collapse state, so a match is never hidden
 *   inside a collapsed group (`isSearching` lets the drawer say so).
 *
 * @param {object} args
 * @param {Array<object>} args.projects WorkspaceSlice `workspaceProjects`
 * @param {Array<object>} args.ungrouped WorkspaceSlice `ungroupedModels`
 * @param {Array<string>} args.expandedProjectIds WorkspaceSlice's
 * @param {boolean} args.isRecentsCollapsed ShellSlice's
 * @param {string} args.query The drawer's search text
 * @param {Function} args.labelOf A model entry's name (workspaceModelLabel)
 * @return {{isSearching: boolean, projects: Array<ProjectGroup>,
 *   recents: {isExpanded: boolean, models: Array<ModelRow>}}}
 */
export function groupByProject({projects, ungrouped, expandedProjectIds, isRecentsCollapsed, query, labelOf}) {
  const needle = query.trim().toLowerCase()
  const isSearching = needle !== ''
  const matches = (text) => text.toLowerCase().includes(needle)
  const rowsOf = (models) => models.map((model) => ({model, label: labelOf(model)}))

  const projectGroups = []
  for (const project of projects) {
    const rows = rowsOf(project.models)
    if (!isSearching) {
      projectGroups.push({project, isExpanded: expandedProjectIds.includes(project.id), models: rows})
      continue
    }
    const shown = matches(project.name) ? rows : rows.filter((row) => matches(row.label))
    // A project matched by its name is kept even when it has no models, so
    // a search for it still finds it.
    if (shown.length > 0 || matches(project.name)) {
      projectGroups.push({project, isExpanded: true, models: shown})
    }
  }

  const recentRows = rowsOf([...ungrouped].reverse())
  const recents = isSearching ?
    {isExpanded: true, models: recentRows.filter((row) => matches(row.label))} :
    {isExpanded: !isRecentsCollapsed, models: recentRows}

  return {isSearching, projects: projectGroups, recents}
}
