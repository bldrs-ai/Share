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
 * #2193 / #1672 / #2194. Its first, smaller step is here: under the new shell
 * a session is, for now, a saved chat about one model (Follow-up E, #2494),
 * and {@link groupSessions} gives the Sessions drawer its "Sessions" group
 * of them, above the projects and Recents, which stay as they are.
 *
 * Recents is ProjectsDrawer's Ungrouped: the models opened outside any
 * project, in the order each caller names (`recentsOrder`).
 */


/** Recents as WorkspaceSlice stores them: the first recorded first */
export const RECENTS_OLDEST_FIRST = 'oldestFirst'


/** Recents reversed: the last recorded first */
export const RECENTS_NEWEST_FIRST = 'newestFirst'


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
 * - Recents: the ungrouped models in `recentsOrder` (WorkspaceSlice
 *   appends a model the first time it is recorded and leaves it in place
 *   after, so its own order is RECENTS_OLDEST_FIRST), expanded unless
 *   `isRecentsCollapsed`.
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
 * @param {string} args.recentsOrder RECENTS_OLDEST_FIRST or RECENTS_NEWEST_FIRST
 * @param {Function} args.labelOf A model entry's name (workspaceModelLabel)
 * @param {boolean} [args.isRecentsCollapsed] ShellSlice's; a drawer without
 *   a Recents collapse leaves it out
 * @param {string} [args.query] The drawer's search text; a drawer without a
 *   search leaves it out
 * @return {{isSearching: boolean, projects: Array<ProjectGroup>,
 *   recents: {isExpanded: boolean, models: Array<ModelRow>}}}
 */
export function groupByProject({
  projects,
  ungrouped,
  expandedProjectIds,
  recentsOrder,
  labelOf,
  isRecentsCollapsed = false,
  query = '',
}) {
  if (recentsOrder !== RECENTS_OLDEST_FIRST && recentsOrder !== RECENTS_NEWEST_FIRST) {
    throw new Error(`groupByProject: unknown recentsOrder ${recentsOrder}`)
  }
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

  const recentRows = rowsOf(recentsOrder === RECENTS_NEWEST_FIRST ? [...ungrouped].reverse() : ungrouped)
  const recents = isSearching ?
    {isExpanded: true, models: recentRows.filter((row) => matches(row.label))} :
    {isExpanded: !isRecentsCollapsed, models: recentRows}

  return {isSearching, projects: projectGroups, recents}
}


/**
 * @typedef {object} SessionRow
 * @property {object} session A saved chat, assistForward.js
 *   `listSavedAssistChats`' row `{key, modelRoute, path, summary, updatedAt}`
 * @property {string} label What the row says: the chat's summary
 * @property {string} modelName Its model's name, as the list shows it
 */


/**
 * The Sessions drawer's "Sessions" group: the saved chats in the order given
 * (newest first, as listed), each with its label and its model's name. A
 * search (`query`, trimmed, case-insensitive) keeps the chats whose label or
 * model name contains it, and the group is expanded while it does, as
 * {@link groupByProject}'s groups are.
 *
 * @param {object} args
 * @param {Array<object>} args.sessions the saved chats
 * @param {Function} args.labelOf `(session) => string`, the row's label
 * @param {Function} args.modelNameOf `(session) => string`, its model's name
 * @param {boolean} [args.isCollapsed] ShellSlice's `isSavedChatsCollapsed`
 * @param {string} [args.query] the drawer's search text
 * @return {{isExpanded: boolean, rows: Array<SessionRow>}}
 */
export function groupSessions({sessions, labelOf, modelNameOf, isCollapsed = false, query = ''}) {
  const needle = query.trim().toLowerCase()
  const rows = sessions.map((session) => ({session, label: labelOf(session), modelName: modelNameOf(session)}))
  if (needle === '') {
    return {isExpanded: !isCollapsed, rows}
  }
  return {
    isExpanded: true,
    rows: rows.filter((row) => row.label.toLowerCase().includes(needle) || row.modelName.toLowerCase().includes(needle)),
  }
}
