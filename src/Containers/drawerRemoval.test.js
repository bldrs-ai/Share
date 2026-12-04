import modelKeyOfPath from '../routes/modelKeyOfPath'
import {closeRemovedModels} from './drawerRemoval'


describe('Containers/drawerRemoval', () => {
  /**
   * A host double keyed as the page's is, by each path's session key.
   *
   * @param {string|null} shownPath the path the model on screen was opened at
   * @return {object} a host whose closeRemoved says whether it named the one on screen
   */
  function makeHost(shownPath = null) {
    const shownKey = shownPath === null ? null : modelKeyOfPath(shownPath)
    return {closeRemoved: jest.fn((key) => key === shownKey)}
  }

  const empty = {workspaceProjects: [], ungroupedModels: []}
  const A = '/share/v/p/a.ifc'
  const B = '/share/v/p/b.ifc'

  it('closes the model of a removed entry no other entry holds', () => {
    const host = makeHost()
    expect(closeRemovedModels([A], empty, host)).toBe(false)
    expect(host.closeRemoved).toHaveBeenCalledWith(modelKeyOfPath(A))
  })

  it('leaves the model open while another entry, in a project or Ungrouped, still holds its path', () => {
    const host = makeHost()
    const left = {
      workspaceProjects: [{models: [{path: A}]}],
      ungroupedModels: [{path: B}],
    }
    expect(closeRemovedModels([A, B], left, host)).toBe(false)
    expect(host.closeRemoved).not.toHaveBeenCalled()
  })

  it('says when the model on screen is one closed, so the drawer navigates away from it', () => {
    const host = makeHost(A)
    expect(closeRemovedModels([B, A], empty, host)).toBe(true)
    expect(host.closeRemoved.mock.calls.map(([key]) => key)).toEqual([modelKeyOfPath(B), modelKeyOfPath(A)])
  })

  it('closes a model once, however many removed entries named it (a project\'s rows)', () => {
    const host = makeHost()
    closeRemovedModels([A, A], empty, host)
    expect(host.closeRemoved).toHaveBeenCalledTimes(1)
  })

  // Codex on #2456: one Drive file opened by its id and by its URL is two
  // entries, and one session (routes/google.ts gives both one download URL).
  describe('a model with two paths', () => {
    const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz'
    const BY_ID = `/share/v/g/${ID}`
    const BY_URL = `/share/v/g/https://drive.google.com/file/d/${ID}/view`

    it('is kept while the other path\'s entry holds it, and closed once both are removed', () => {
      expect(modelKeyOfPath(BY_ID), 'one model').toBe(modelKeyOfPath(BY_URL))
      const host = makeHost(BY_ID)
      // The entry the session was opened at goes; the other holds it.
      expect(closeRemovedModels([BY_ID], {workspaceProjects: [], ungroupedModels: [{path: BY_URL}]}, host))
        .toBe(false)
      expect(host.closeRemoved).not.toHaveBeenCalled()
      // Then the other.
      expect(closeRemovedModels([BY_URL], empty, host), 'the one on screen').toBe(true)
      expect(host.closeRemoved).toHaveBeenCalledWith(modelKeyOfPath(BY_ID))
    })

    it('is closed when both go at once (a project holding both)', () => {
      const host = makeHost()
      closeRemovedModels([BY_ID, BY_URL], empty, host)
      expect(host.closeRemoved.mock.calls).toEqual([[modelKeyOfPath(BY_ID)]])
    })
  })

  it('leaves alone a removed path that names no model, as a missed close is harmless', () => {
    const host = makeHost()
    expect(closeRemovedModels(['/share/v/x/a.ifc', '/share/v/p/notes.txt'], empty, host)).toBe(false)
    expect(host.closeRemoved).not.toHaveBeenCalled()
  })

  it('keeps a model whose very path is still listed, whatever its key', () => {
    const host = makeHost()
    closeRemovedModels([A], {workspaceProjects: [], ungroupedModels: [{path: A}]}, host, () => null)
    expect(host.closeRemoved).not.toHaveBeenCalled()
  })
})
