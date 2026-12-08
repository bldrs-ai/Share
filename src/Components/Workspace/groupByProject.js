/**
 * The workspace drawers' grouping seam (design/new/interface-shell.md §2.5):
 * pure functions from the workspace's data to the groups and rows a drawer
 * draws.
 *
 * The owner's framing (2026-12-06): the two drawers are one drawer with a
 * different grouping. Without sessions, models are grouped by project plus a
 * default Recents group ({@link groupByProject}, ProjectsDrawer under
 * `?feature=workspace`). With sessions, the same projects and Recents group
 * sessions, each with a model count and its models as an indented sub-list
 * ({@link groupSessionsByProject}, the new shell's Sessions drawer under
 * `?feature=shell2`; interface-shell.md "Follow-up F", #2497). A session is
 * still the saved chat of Follow-up E (assistSessions.js), now holding
 * several models; the session document of #2193 / #1672 replaces that data
 * later, not this grouping.
 *
 * Recents is ProjectsDrawer's Ungrouped: the models opened outside any
 * project, in the order each caller names (`recentsOrder`), and, in the
 * Sessions drawer, the sessions placed in no project.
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
 * @typedef {object} SessionsDrawerRow
 * @property {string} kind 'session' (a saved chat) or 'model' (a workspace
 *   model no listed chat holds: listed as a session of one model, named
 *   after it, so every model the workspace keeps stays reachable)
 * @property {string} label What the row says
 * @property {Array<object>} models The session's models `{modelRoute, path}`
 *   (assistSessions.js); a model row's one model `{modelRoute: null, path}`
 * @property {object} [session] kind 'session': the listed row
 * @property {object} [model] kind 'model': the WorkspaceSlice entry `{id, label, path}`
 * @property {?string} [projectId] kind 'model': the project holding it, null in Recents
 * @property {boolean} isArchived Archived (interface-shell.md "Follow-up W",
 *   #2547): a session's row `archived`, a model row's workspace entry
 *   `archived`. Listed only where its group shows archived rows, or by a
 *   search; never moved by it
 */


/**
 * The Sessions drawer's groups (interface-shell.md "Follow-up F"): the
 * projects in their stored order and Recents, each listing sessions.
 *
 * Where a session sits:
 * - `projectId` stored on it (a move) wins: a string naming a project that
 *   still exists puts it there; null puts it in Recents.
 * - Otherwise (none stored, or its project was deleted) it sits with its
 *   first model: in the first project whose models hold that model's path,
 *   else in Recents. So a model filed in a project before sessions held
 *   models keeps its project.
 *
 * A workspace model (a project's or Recents') that no listed session holds
 * is listed as a row of kind 'model' in the group the workspace keeps it
 * in, after that group's sessions. Sessions come in the order given (the
 * index's newest change first), but for one never stored (`isUnsaved`:
 * the empty session of the model on screen), which takes its model's
 * row's place (Follow-up O, #2520).
 *
 * Archived rows (Follow-up W, #2547). The owner's invariant: every session
 * is in exactly one named project or in Recents, archived or not, so an
 * archived one is always found by a search or by its group's Show >
 * Archived. So archiving changes where a row is LISTED, never where it is
 * PLACED: the placement above doesn't read the flag, and an archived row
 * goes to the same group an unarchived one would (there is no third place,
 * and no row is ever dropped). Then:
 * - Without a search, a group lists its archived rows only while its id is
 *   in `showArchivedIn` ('' for Recents; `true` for every group), and
 *   counts the ones it hides (`hiddenArchived`), so the drawer can keep a
 *   group whose rows are all archived on screen and say so.
 * - A row's flag is read from the record that shows it: a session's
 *   saved-chat row, a model row's workspace entry, and, for the never-stored
 *   session in a model row's place, that entry (it is that row until it is
 *   stored, when assistForward.js#noteRow copies the flag onto its own row).
 * - A search matches archived rows by the same rule as the rest, whatever
 *   `showArchivedIn` says. A project matched by its name lists its rows
 *   as it would unsearched (archived ones only where shown), plus any
 *   archived row that matches by itself.
 *
 * A search (`query`, trimmed, case-insensitive) keeps the rows whose label
 * or one of whose models' names contains it, and every row of a project
 * whose name contains it; the groups shown are expanded, and a group left
 * with nothing to show is left out (a project matched by name stays, empty).
 * `isEmpty` says nothing at all is listed (hidden archived rows count as
 * something: their group is still drawn), so the drawer can say "No
 * sessions match." (searching) or show only its New row.
 *
 * @param {object} args
 * @param {Array<object>} args.sessions the listed sessions, each with `key`,
 *   `models` and, when stored, `projectId`
 * @param {Array<object>} args.projects WorkspaceSlice `workspaceProjects`
 * @param {Array<object>} args.ungrouped WorkspaceSlice `ungroupedModels`
 * @param {Array<string>} args.expandedProjectIds WorkspaceSlice's
 * @param {string} args.recentsOrder RECENTS_OLDEST_FIRST or RECENTS_NEWEST_FIRST,
 *   for the model rows of Recents
 * @param {Function} args.sessionLabelOf `(session) => string`
 * @param {Function} args.modelNameOf `({modelRoute, path}) => string`, a model's name
 * @param {Function} args.workspaceLabelOf a workspace entry's name (workspaceModelLabel)
 * @param {boolean} [args.isRecentsCollapsed]
 * @param {string} [args.query]
 * @param {Array<string>|boolean} [args.showArchivedIn] the groups listing
 *   their archived rows: project ids, '' for Recents; `true` for all
 * @return {{isSearching: boolean, isEmpty: boolean,
 *   projects: Array<{project: object, isExpanded: boolean, rows: Array<SessionsDrawerRow>,
 *     hiddenArchived: number}>,
 *   recents: {isExpanded: boolean, rows: Array<SessionsDrawerRow>, hiddenArchived: number}}}
 */
export function groupSessionsByProject({
  sessions,
  projects,
  ungrouped,
  expandedProjectIds,
  recentsOrder,
  sessionLabelOf,
  modelNameOf,
  workspaceLabelOf,
  isRecentsCollapsed = false,
  query = '',
  showArchivedIn = [],
}) {
  if (recentsOrder !== RECENTS_OLDEST_FIRST && recentsOrder !== RECENTS_NEWEST_FIRST) {
    throw new Error(`groupSessionsByProject: unknown recentsOrder ${recentsOrder}`)
  }
  const needle = query.trim().toLowerCase()
  const isSearching = needle !== ''
  const matches = (text) => text.toLowerCase().includes(needle)
  const projectIds = new Set(projects.map((project) => project.id))
  const projectOfPath = (path) => projects.find((project) => project.models.some((m) => m.path === path))?.id ?? null

  const placeOf = (session) => {
    if (Object.prototype.hasOwnProperty.call(session, 'projectId')) {
      if (session.projectId === null) {
        return null
      }
      if (projectIds.has(session.projectId)) {
        return session.projectId
      }
    }
    const first = session.models[0]
    return first?.path ? projectOfPath(first.path) : null
  }

  // Keyed by project id, '' for Recents.
  const byPlace = new Map([['', []], ...projects.map((project) => [project.id, []])])
  const heldPaths = new Set()
  // `standsFor`: the workspace entry whose row a never-stored session
  // takes (below). Such a session has no record of its own, so it is
  // archived exactly while that entry is: an archived model opened again
  // stays archived (Follow-up W, #2547).
  const sessionRow = (session, standsFor = null) => ({
    kind: 'session',
    session,
    label: sessionLabelOf(session),
    models: session.models,
    isArchived: standsFor ? standsFor.archived === true : session.archived === true,
  })
  // A session never stored (`isUnsaved`: the empty one of the model on
  // screen) has no change to be listed by (assistSessions.js
  // sessionChangedAt), so it takes its model's row's place: opening a model
  // doesn't move it (#2520). With no such row, it goes first in its group.
  const unsavedByPath = new Map()
  for (const session of sessions) {
    for (const model of session.models) {
      if (model.path) {
        heldPaths.add(model.path)
      }
    }
    const first = session.models[0]
    if (session.isUnsaved && first?.path) {
      unsavedByPath.set(first.path, session)
      continue
    }
    byPlace.get(placeOf(session) ?? '').push(sessionRow(session))
  }
  const modelRow = (model, projectId) => ({
    kind: 'model',
    model,
    projectId,
    label: workspaceLabelOf(model),
    models: [{modelRoute: null, path: model.path}],
    isArchived: model.archived === true,
  })
  const placeModel = (model, projectId) => {
    const unsaved = unsavedByPath.get(model.path)
    if (unsaved && (placeOf(unsaved) ?? '') === (projectId ?? '')) {
      unsavedByPath.delete(model.path)
      byPlace.get(projectId ?? '').push(sessionRow(unsaved, model))
    } else if (!heldPaths.has(model.path)) {
      byPlace.get(projectId ?? '').push(modelRow(model, projectId))
    }
  }
  for (const project of projects) {
    for (const model of project.models) {
      placeModel(model, project.id)
    }
  }
  const recentModels = recentsOrder === RECENTS_NEWEST_FIRST ? [...ungrouped].reverse() : ungrouped
  for (const model of recentModels) {
    placeModel(model, null)
  }
  for (const session of unsavedByPath.values()) {
    byPlace.get(placeOf(session) ?? '').unshift(sessionRow(session))
  }

  const rowMatches = (row) => matches(row.label) || (row.kind === 'session' &&
    row.models.some((model) => matches(modelNameOf(model))))
  const isShownIn = (place) => showArchivedIn === true || (Array.isArray(showArchivedIn) && showArchivedIn.includes(place))
  // A group's rows as listed unsearched: its archived ones only while it
  // shows them, and how many it hides.
  const listed = (rows, place) => {
    const isShown = isShownIn(place)
    const shown = isShown ? rows : rows.filter((row) => !row.isArchived)
    return {shown, hiddenArchived: rows.length - shown.length}
  }
  const projectGroups = []
  for (const project of projects) {
    const rows = byPlace.get(project.id)
    const {shown: unsearched, hiddenArchived} = listed(rows, project.id)
    if (!isSearching) {
      projectGroups.push({project, isExpanded: expandedProjectIds.includes(project.id), rows: unsearched, hiddenArchived})
      continue
    }
    const isNamed = matches(project.name)
    // Named: what it lists unsearched, plus any archived row matching by
    // itself; else only the rows that match, archived or not.
    const shown = isNamed ?
      rows.filter((row) => unsearched.includes(row) || rowMatches(row)) :
      rows.filter(rowMatches)
    if (shown.length > 0 || isNamed) {
      projectGroups.push({project, isExpanded: true, rows: shown, hiddenArchived: 0})
    }
  }
  const recentRows = byPlace.get('')
  const recentsListed = listed(recentRows, '')
  const recents = isSearching ?
    {isExpanded: true, rows: recentRows.filter(rowMatches), hiddenArchived: 0} :
    {isExpanded: !isRecentsCollapsed, rows: recentsListed.shown, hiddenArchived: recentsListed.hiddenArchived}
  const isEmpty = recents.rows.length === 0 && recents.hiddenArchived === 0 &&
    projectGroups.every((group) => group.rows.length === 0 && group.hiddenArchived === 0) &&
    (isSearching ? projectGroups.length === 0 : true)
  return {isSearching, isEmpty, projects: projectGroups, recents}
}
