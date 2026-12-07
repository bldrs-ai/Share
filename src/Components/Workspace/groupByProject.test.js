import {RECENTS_NEWEST_FIRST, RECENTS_OLDEST_FIRST, groupByProject, groupSessionsByProject} from './groupByProject'


const maple = {
  id: 'p1',
  name: 'Maple Street',
  models: [{id: 'm1', label: 'box.ifc', path: '/v/box.ifc'}, {id: 'm2', label: 'wall.ifc', path: '/v/wall.ifc'}],
}
const oak = {id: 'p2', name: 'Oak Lane', models: [{id: 'm3', label: 'door.step', path: '/v/door.step'}]}
// Recorded in this order: first `first.ifc`, last `last.ifc`.
const ungrouped = [
  {id: 'u1', label: 'first.ifc', path: '/v/first.ifc'},
  {id: 'u2', label: 'middle.glb', path: '/v/middle.glb'},
  {id: 'u3', label: 'last.ifc', path: '/v/last.ifc'},
]
const labelOf = (model) => model.label
const base = {
  projects: [maple, oak],
  ungrouped,
  expandedProjectIds: ['p1'],
  recentsOrder: RECENTS_NEWEST_FIRST,
  isRecentsCollapsed: false,
  query: '',
  labelOf,
}
const idsOf = (rows) => rows.map((row) => row.model.id)


describe('groupByProject', () => {
  it('lists the projects in their order, each with its models and its own collapse state', () => {
    const groups = groupByProject(base)
    expect(groups.isSearching).toBe(false)
    expect(groups.projects.map((group) => [group.project.id, group.isExpanded, idsOf(group.models)])).toEqual([
      ['p1', true, ['m1', 'm2']],
      ['p2', false, ['m3']],
    ])
  })

  it('lists Recents as the ungrouped models, the last recorded first when asked', () => {
    expect(idsOf(groupByProject(base).recents.models)).toEqual(['u3', 'u2', 'u1'])
    // The store's list is left as it was.
    expect(ungrouped.map((model) => model.id)).toEqual(['u1', 'u2', 'u3'])
  })

  it('lists Recents in the store\'s order, the first recorded first, when asked', () => {
    expect(idsOf(groupByProject({...base, recentsOrder: RECENTS_OLDEST_FIRST}).recents.models))
      .toEqual(['u1', 'u2', 'u3'])
  })

  it('refuses an unknown order rather than picking one', () => {
    expect(() => groupByProject({...base, recentsOrder: undefined})).toThrow('recentsOrder')
  })

  it('without a search or a Recents collapse, shows every group by its own state', () => {
    const groups = groupByProject({
      projects: base.projects,
      ungrouped,
      expandedProjectIds: base.expandedProjectIds,
      recentsOrder: RECENTS_NEWEST_FIRST,
      labelOf,
    })
    expect(groups.isSearching).toBe(false)
    expect(groups.recents.isExpanded).toBe(true)
    expect(groups.projects.map((group) => group.isExpanded)).toEqual([true, false])
  })

  it('collapses Recents on its own flag', () => {
    expect(groupByProject(base).recents.isExpanded).toBe(true)
    expect(groupByProject({...base, isRecentsCollapsed: true}).recents.isExpanded).toBe(false)
  })

  it('names rows with labelOf, not the stored label', () => {
    const groups = groupByProject({...base, labelOf: (model) => `name of ${model.id}`})
    expect(groups.projects[0].models[0].label).toBe('name of m1')
    expect(groups.recents.models[0].label).toBe('name of u3')
  })

  it('keeps the models whose name matches a search, case-insensitive, and drops empty groups', () => {
    const groups = groupByProject({...base, query: '  IFC '})
    expect(groups.isSearching).toBe(true)
    expect(groups.projects.map((group) => [group.project.id, idsOf(group.models)])).toEqual([['p1', ['m1', 'm2']]])
    expect(idsOf(groups.recents.models)).toEqual(['u3', 'u1'])

    const one = groupByProject({...base, query: 'wall'})
    expect(one.projects.map((group) => [group.project.id, idsOf(group.models)])).toEqual([['p1', ['m2']]])
    expect(one.recents.models).toEqual([])
  })

  it('keeps every model of a project whose name matches, and an empty project too', () => {
    const empty = {id: 'p3', name: 'Oakwood', models: []}
    const groups = groupByProject({...base, projects: [maple, oak, empty], query: 'oak'})
    expect(groups.projects.map((group) => [group.project.id, idsOf(group.models)])).toEqual([
      ['p2', ['m3']],
      ['p3', []],
    ])
  })

  it('shows every matching group expanded while searching, whatever its collapse state', () => {
    const groups = groupByProject({...base, expandedProjectIds: [], isRecentsCollapsed: true, query: 'o'})
    expect(groups.projects.every((group) => group.isExpanded)).toBe(true)
    expect(groups.recents.isExpanded).toBe(true)
  })

  it('treats a blank search as none', () => {
    const groups = groupByProject({...base, query: '   ', isRecentsCollapsed: true})
    expect(groups.isSearching).toBe(false)
    expect(groups.projects[1].isExpanded).toBe(false)
    expect(groups.recents.isExpanded).toBe(false)
  })
})


describe('groupSessionsByProject', () => {
  // A session holding box.ifc (filed in Maple Street) and last.ifc.
  const onBox = {key: 's1', summary: 'Count the windows', models: [
    {modelRoute: 'r-box', path: '/v/box.ifc'}, {modelRoute: 'r-last', path: '/v/last.ifc'},
  ]}
  // A session of first.ifc (Recents), moved to Oak Lane.
  const moved = {key: 's2', summary: 'Moved one', projectId: 'p2', models: [{modelRoute: 'r-first', path: '/v/first.ifc'}]}
  // A session of door.step (Oak Lane), moved to Recents.
  const toRecents = {key: 's3', summary: 'Door talk', projectId: null, models: [{modelRoute: 'r-door', path: '/v/door.step'}]}
  const name = (model) => (model.path ?? '').split('/').pop()
  const sessionBase = {
    projects: [maple, oak],
    ungrouped,
    expandedProjectIds: ['p1', 'p2'],
    recentsOrder: RECENTS_NEWEST_FIRST,
    sessionLabelOf: (session) => session.summary ?? name(session.models[0]),
    modelNameOf: name,
    workspaceLabelOf: labelOf,
  }
  const describeRows = (rows) => rows.map((row) => (row.kind === 'session' ? row.session.key : `model:${row.model.id}`))

  it('places a session by its first model\'s project, else in Recents, and a stored project wins', () => {
    const groups = groupSessionsByProject({...sessionBase, sessions: [onBox, moved, toRecents]})
    // Maple: the session on box.ifc, then wall.ifc, which no session holds.
    expect(describeRows(groups.projects[0].rows)).toEqual(['s1', 'model:m2'])
    // Oak: the moved session; door.step is held by s3, so no model row.
    expect(describeRows(groups.projects[1].rows)).toEqual(['s2'])
    // Recents: s3 (moved there), then the ungrouped models no session holds,
    // the last recorded first; first.ifc and last.ifc are held.
    expect(describeRows(groups.recents.rows)).toEqual(['s3', 'model:u2'])
    expect(groups.isEmpty).toBe(false)
  })

  it('lists the session of the model on screen, never stored, in its model\'s row\'s place (#2520)', () => {
    // middle.glb opened with no chat: its empty session is the open one.
    const unsaved = {key: 's8', summary: null, isUnsaved: true, models: [{modelRoute: 'r-mid', path: '/v/middle.glb'}]}
    const groups = groupSessionsByProject({...sessionBase, sessions: [toRecents, unsaved]})
    // Where middle.glb's model row was (between last.ifc and first.ifc),
    // after the saved chats, not first: opening it changed nothing.
    expect(describeRows(groups.recents.rows)).toEqual(['s3', 'model:u3', 's8', 'model:u1'])
    // In a project too: wall.ifc's.
    const onWall = {key: 's7', summary: null, isUnsaved: true, models: [{modelRoute: 'r-wall', path: '/v/wall.ifc'}]}
    const maple2 = groupSessionsByProject({...sessionBase, sessions: [onBox, onWall]}).projects[0]
    expect(describeRows(maple2.rows)).toEqual(['s1', 's7'])
    // A model in no group yet: first in its group.
    const fresh = {key: 's6', summary: null, isUnsaved: true, models: [{modelRoute: 'r-new', path: '/v/new.ifc'}]}
    const withFresh = groupSessionsByProject({...sessionBase, sessions: [toRecents, fresh]})
    expect(describeRows(withFresh.recents.rows)[0]).toBe('s6')
  })


  it('a stored project that no longer exists counts as none', () => {
    const orphan = {...moved, projectId: 'gone'}
    const groups = groupSessionsByProject({...sessionBase, sessions: [orphan]})
    expect(describeRows(groups.recents.rows)).toContain('s2')
    expect(groups.projects.flatMap((g) => describeRows(g.rows))).not.toContain('s2')
  })

  it('lists a model no session holds as a session of one model, named after it', () => {
    const groups = groupSessionsByProject({...sessionBase, sessions: []})
    const row = groups.projects[1].rows[0]
    expect(row).toMatchObject({kind: 'model', label: 'door.step', projectId: 'p2',
      models: [{modelRoute: null, path: '/v/door.step'}]})
    expect(groups.recents.rows[0]).toMatchObject({kind: 'model', label: 'last.ifc', projectId: null})
  })

  it('gives a session its label and its models, in their order', () => {
    const row = groupSessionsByProject({...sessionBase, sessions: [onBox]}).projects[0].rows[0]
    expect(row).toMatchObject({kind: 'session', label: 'Count the windows'})
    expect(row.models.map((m) => m.modelRoute)).toEqual(['r-box', 'r-last'])
    const empty = {key: 's9', summary: null, models: [{modelRoute: 'r-mid', path: '/v/middle.glb'}]}
    expect(groupSessionsByProject({...sessionBase, sessions: [empty]}).recents.rows[0].label).toBe('middle.glb')
  })

  it('searches session labels and model names, and keeps every row of a project matched by name', () => {
    const byModel = groupSessionsByProject({...sessionBase, sessions: [onBox, moved, toRecents], query: 'LAST'})
    expect(describeRows(byModel.projects.flatMap((g) => g.rows))).toEqual(['s1'])
    expect(byModel.recents.rows).toEqual([])
    const byLabel = groupSessionsByProject({...sessionBase, sessions: [onBox, moved, toRecents], query: 'door t'})
    expect(byLabel.projects).toEqual([])
    expect(describeRows(byLabel.recents.rows)).toEqual(['s3'])
    const byProject = groupSessionsByProject({...sessionBase, sessions: [onBox], query: 'maple'})
    expect(describeRows(byProject.projects[0].rows)).toEqual(['s1', 'model:m2'])
    expect(byProject.projects.every((g) => g.isExpanded)).toBe(true)
  })

  it('says when nothing is listed: no match, or nothing at all', () => {
    const none = groupSessionsByProject({...sessionBase, sessions: [onBox], query: 'zzz'})
    expect(none).toMatchObject({isSearching: true, isEmpty: true, projects: []})
    expect(none.recents.rows).toEqual([])
    const bare = groupSessionsByProject({...sessionBase, projects: [{id: 'p3', name: 'Empty', models: []}],
      ungrouped: [], sessions: []})
    expect(bare.isEmpty).toBe(true)
    // The empty project is still listed, for its "No sessions yet."
    expect(bare.projects).toHaveLength(1)
    expect(bare.projects[0].rows).toEqual([])
  })

  it('collapses by the stored states unless searching', () => {
    const groups = groupSessionsByProject({...sessionBase, sessions: [], expandedProjectIds: ['p1'],
      isRecentsCollapsed: true})
    expect(groups.projects.map((g) => g.isExpanded)).toEqual([true, false])
    expect(groups.recents.isExpanded).toBe(false)
  })
})
