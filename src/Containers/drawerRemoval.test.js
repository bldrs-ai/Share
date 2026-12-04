import {closeRemovedModels} from './drawerRemoval'


describe('Containers/drawerRemoval', () => {
  /**
   * @param {string|null} shownPath the path of the model on screen
   * @return {object} a host double whose closePath says whether it closed the one on screen
   */
  function makeHost(shownPath = null) {
    return {closePath: jest.fn((path) => path === shownPath)}
  }

  const empty = {workspaceProjects: [], ungroupedModels: []}

  it('closes the model of a removed entry no other entry holds', () => {
    const host = makeHost()
    expect(closeRemovedModels(['/share/v/p/a.ifc'], empty, host)).toBe(false)
    expect(host.closePath).toHaveBeenCalledWith('/share/v/p/a.ifc')
  })

  it('leaves the model open while another entry, in a project or Ungrouped, still holds its path', () => {
    const host = makeHost()
    const left = {
      workspaceProjects: [{models: [{path: '/share/v/p/a.ifc'}]}],
      ungroupedModels: [{path: '/share/v/p/b.ifc'}],
    }
    expect(closeRemovedModels(['/share/v/p/a.ifc', '/share/v/p/b.ifc'], left, host)).toBe(false)
    expect(host.closePath).not.toHaveBeenCalled()
  })

  it('says when the model on screen is one closed, so the drawer navigates away from it', () => {
    const host = makeHost('/share/v/p/a.ifc')
    expect(closeRemovedModels(['/share/v/p/b.ifc', '/share/v/p/a.ifc'], empty, host)).toBe(true)
    expect(host.closePath.mock.calls.map(([path]) => path)).toEqual(['/share/v/p/b.ifc', '/share/v/p/a.ifc'])
  })

  it('closes a path once, however many removed entries named it (a project\'s rows)', () => {
    const host = makeHost()
    closeRemovedModels(['/share/v/p/a.ifc', '/share/v/p/a.ifc'], empty, host)
    expect(host.closePath).toHaveBeenCalledTimes(1)
  })
})
