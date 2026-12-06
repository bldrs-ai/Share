import {RECENTS_NEWEST_FIRST, RECENTS_OLDEST_FIRST, groupByProject} from './groupByProject'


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
